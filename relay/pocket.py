"""Pocket relay v2. Runs on loopback behind HTTPS Nginx. No remote admin API."""
import argparse
import asyncio as aio
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from pathlib import Path

TOKEN = re.compile(r'[A-Za-z0-9_-]{43}')
PROOF = re.compile(r'[0-9]{8,10}\.[A-Za-z0-9_-]{43}')
BASE = '/pocket/v2/'
DB = Path(os.environ.get('POCKET_DATA','/var/lib/pocket-relay-v2')) / 'registry.db'
def hashed(value):
    return hashlib.sha256(value.encode('ascii')).hexdigest()

def registry():
    os.umask(0o077)
    DB.parent.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(DB, timeout=3)
    db.row_factory=sqlite3.Row
    db.executescript("""
    CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY, label TEXT NOT NULL, code TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, label TEXT NOT NULL, host TEXT NOT NULL UNIQUE, route TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS presence(id TEXT PRIMARY KEY, seen INTEGER NOT NULL DEFAULT 0, paired INTEGER,
        used INTEGER NOT NULL DEFAULT 0, links INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 0, online INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, device TEXT, label TEXT, kind TEXT NOT NULL);
    """)
    return db

def event(db,ident,label,kind):
    db.execute('INSERT INTO events(stamp,device,label,kind) VALUES (?,?,?,?)',
               (int(time.time()),ident,label,kind))
    db.execute('DELETE FROM events WHERE seq <= (SELECT max(seq)-100 FROM events)')

def summary(db):
    now=int(time.time())
    rows=[]
    for r in db.execute("""SELECT d.id,d.label,d.created,p.seen,p.paired,p.used,p.links,p.active,p.online
                            FROM devices d LEFT JOIN presence p ON p.id=d.id ORDER BY d.created DESC"""):
        dev=dict(r)
        dev['online']=bool(dev['online'] and now-40<=dev['seen']<=now+5)
        if not dev['online']:dev['active']=0
        rows.append(dev)
    return dict(devices=rows,invites=[dict(r) for r in db.execute(
        'SELECT id,label,expires FROM invites WHERE expires>? ORDER BY expires',(now,))],
        events=[dict(r) for r in db.execute('SELECT * FROM events ORDER BY seq DESC LIMIT 100')],now=now)

def issue(db,label,hours):
    if not 1<=hours<=168 or not re.fullmatch(r'[\w .-]{1,48}',label) or not label.strip():
        raise ValueError('Expected a short device name and 1–168 hours')
    code='PK1-'+secrets.token_urlsafe(32)
    ident=secrets.token_hex(8)
    expiry=int(time.time())+hours*3600
    with db:
        db.execute('DELETE FROM invites WHERE expires<=?', (int(time.time()),))
        db.execute('INSERT INTO invites VALUES (?,?,?,?)',(ident,label,hashed(code),expiry))
        event(db,ident,label,'invited')
    return dict(id=ident,code=code,expires=expiry)

def rename(db,ident,label):
    if not re.fullmatch(r'[0-9a-f]{16}',ident) or not re.fullmatch(r'[^\W_][\w .-]{0,47}',label):
        raise ValueError('Expected a device ID and a short name')
    with db:
        db.execute('BEGIN IMMEDIATE')
        row=db.execute('SELECT label FROM devices WHERE id=?',(ident,)).fetchone()
        if not row:return dict(renamed=False)
        if row['label']!=label:
            db.execute('UPDATE devices SET label=? WHERE id=?',(label,ident))
            event(db,ident,label,'renamed')
        return dict(renamed=True,id=ident,label=label)

def enroll(db,secret,route,code):
    if not TOKEN.fullmatch(secret) or not TOKEN.fullmatch(route) or secret==route or not re.fullmatch('PK1-'+TOKEN.pattern,code):
        return False
    # A failed HTTP response may be retried with the same local keys.
    host,addr=hashed(secret),hashed(route)
    try:
        with db:
            db.execute('BEGIN IMMEDIATE')
            if db.execute('SELECT 1 FROM devices WHERE host=? AND route=?',(host,addr)).fetchone():
                return True
            now=int(time.time())
            inv=db.execute('SELECT * FROM invites WHERE code=? AND expires>?',(hashed(code),now)).fetchone()
            if not inv:return False
            db.execute('INSERT INTO devices VALUES (?,?,?,?,?)',(inv['id'],inv['label'],host,addr,now))
            db.execute('DELETE FROM invites WHERE id=?',(inv['id'],))
            event(db,inv['id'],inv['label'],'registered')
            return True
    except sqlite3.IntegrityError:
        return False

def revoke(db,ident):
    with db:
        db.execute('BEGIN IMMEDIATE')
        record=db.execute('SELECT label FROM invites WHERE id=? UNION ALL SELECT label FROM devices WHERE id=?',(ident,ident)).fetchone()
        a=db.execute('DELETE FROM invites WHERE id=?',(ident,)).rowcount
        b=db.execute('DELETE FROM devices WHERE id=?',(ident,)).rowcount
        db.execute('DELETE FROM presence WHERE id=?',(ident,))
        if record:event(db,ident,record['label'],'revoked' if b else 'cancelled')
        return a+b

async def reply(w,status):
    if status==101:
        w.write(b'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: pocket-tls\r\n\r\n')
    else:
        w.write(('HTTP/1.1 %d Result\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n'%status).encode('ascii'))
    await aio.wait_for(w.drain(),5)

async def headers(r):
    raw=await aio.wait_for(r.readuntil(b'\r\n\r\n'),6)
    if len(raw)>4096: raise ValueError()
    first,*lines=raw[:-4].decode('ascii').split('\r\n')
    method,path,version=first.split(' ')
    if version!='HTTP/1.1':raise ValueError()
    h={}
    for line in lines:
        name,sep,value=line.partition(':')
        name=name.lower()
        if not sep or name in h or not re.fullmatch('[a-z0-9-]+',name):raise ValueError()
        h[name]=value.strip()
    if 'origin' in h or 'transfer-encoding' in h or h.get('content-length','0')!='0':raise ValueError()
    return method,path,h

async def copy(r,w):
    while chunk:=await aio.wait_for(r.read(65536),90):
        w.write(chunk)
        await aio.wait_for(w.drain(),25)

async def splice(pc,phone):
    # Both ends use pinned inner TLS. There is no client-specified destination.
    jobs=[aio.create_task(copy(pc[0],phone[1])),aio.create_task(copy(phone[0],pc[1]))]
    try:await aio.wait(jobs,return_when=aio.FIRST_COMPLETED)
    finally:
        for j in jobs:j.cancel()
        await aio.gather(*jobs,return_exceptions=True)

class Hub:
    def __init__(self,db):
        self.db=db
        with db:db.execute('UPDATE presence SET online=0,active=0')
        self.idle={}
        self.active={}
        self.peers=0
    def arrival(self,ident,paired):
        now=int(time.time())
        with self.db as db:
            device=db.execute('SELECT label FROM devices WHERE id=?',(ident,)).fetchone()
            if not device:return
            prev=db.execute('SELECT paired FROM presence WHERE id=?',(ident,)).fetchone()
            state={'yes':1,'no':0}.get(paired)
            if state is not None and (prev is None or prev['paired']!=state):
                if state or (prev and prev['paired']==1):
                    event(db,ident,device['label'],'paired' if state else 'unpaired')
            db.execute('''INSERT INTO presence(id,seen,paired,online) VALUES (?,?,?,1)
                          ON CONFLICT(id) DO UPDATE SET seen=excluded.seen,paired=excluded.paired,online=1''',(ident,now,state))
    def traffic(self,ident,delta):
        now=int(time.time())
        with self.db as db:
            if delta>0:
                db.execute('UPDATE presence SET active=active+1, used=?,seen=?,links=links+1 WHERE id=?',(now,now,ident))
            else:
                db.execute('UPDATE presence SET active=max(0,active-1),used=?,seen=? WHERE id=?',(now,now,ident))
    async def monitor(self):
        beat=0
        while True:
            await aio.sleep(1)
            beat+=1
            if beat%15==0 and self.active:
                now=int(time.time())
                with self.db as db:
                    db.execute('UPDATE presence SET seen=?, used=CASE WHEN active>0 THEN ? ELSE used END WHERE online=1',(now,now))
            for ident,connections in list(self.active.items()):
                if not self.db.execute('SELECT 1 FROM devices WHERE id=?',(ident,)).fetchone():
                    for task in list(connections):task.cancel()
    async def host(self,ident,r,w,paired=None):
        group=self.active.setdefault(ident,set())
        if len(group)>=10:return await reply(w,429)
        self.arrival(ident,paired)
        task=aio.current_task()
        group.add(task)
        pool=self.idle.setdefault(ident,[])
        slot=lost=None
        committed=False
        try:
            await reply(w,101)
            while True:
                slot=aio.get_running_loop().create_future()
                pool.append(slot)
                # Observe EOF immediately. A dead machine must not remain
                # available to the next phone until the heartbeat deadline.
                lost=aio.create_task(r.read(1))
                await aio.wait([lost,slot],timeout=18,return_when=aio.FIRST_COMPLETED)
                if slot in pool:pool.remove(slot)
                lost.cancel()
                await aio.gather(lost,return_exceptions=True)
                if not lost.cancelled():return
                if not slot.done():
                    w.write(b'P\n')
                    await aio.wait_for(w.drain(),4)
                    if await aio.wait_for(r.readline(),6)!=b'p\n':return
                    continue
                if slot.cancelled():return
                reader,writer,proof,done,deadline=slot.result()
                if reader.at_eof() or writer.is_closing():return
                async with aio.timeout_at(min(deadline,aio.get_running_loop().time()+2.5)):
                    w.write(b'C '+proof.encode('ascii')+b'\n')
                    await w.drain()
                    decision=await r.readline()
                if decision not in (b'Y\n',b'N\n'):return
                # From this point a response may have reached the phone. Never
                # retry explicit denials, an upgraded socket or any payload.
                committed=True
                if decision==b'N\n':return await reply(writer,401)
                await reply(writer,101)
                self.traffic(ident,1)
                try:await splice((r,w),(reader,writer))
                finally:self.traffic(ident,-1)
                return
        finally:
            if lost and not lost.done():lost.cancel()
            if slot in pool:pool.remove(slot)
            if slot and slot.done() and not slot.cancelled():
                _,_,_,done,_=slot.result()
                if not done.done():done.set_result(committed)
            group.discard(task)
            if not group:
                self.active.pop(ident,None)
                self.idle.pop(ident,None)
                with self.db as db:
                    db.execute('UPDATE presence SET online=0,active=0 WHERE id=?',(ident,))
    async def phone(self,ident,r,w,proof):
        # A restarting host can register fresh connections while an old
        # connection's FIN is still in flight. Keep the phone socket here.
        loop=aio.get_running_loop()
        deadline=loop.time()+6.5
        tries=0
        while tries<3 and loop.time()<deadline:
            if r.at_eof() or w.is_closing():return
            pool=self.idle.get(ident)
            if pool:
                slot=pool.pop()
                if slot.done():continue
                tries+=1
                done=loop.create_future()
                slot.set_result((r,w,proof,done,deadline))
                if await done:return
                if not self.db.execute('SELECT 1 FROM devices WHERE id=?',(ident,)).fetchone():
                    return await reply(w,403)
                continue
            if ident not in self.active and not tries:break
            await aio.sleep(.06)
        await reply(w,503)
    async def handle(self,r,w):
        self.peers+=1
        try:
            if self.peers>256:return await reply(w,429)
            try:method,path,h=await headers(r)
            except (ValueError,aio.LimitOverrunError):return await reply(w,400)
            secret=h.get('authorization','')
            secret=secret[7:] if secret.startswith('Bearer ') else ''
            route=h.get('x-pocket-route','')
            if path==BASE+'enroll' and method=='POST':
                ok=enroll(self.db,secret,route,h.get('x-pocket-invite',''))
                return await reply(w,204 if ok else 403)
            if method!='GET' or h.get('upgrade')!='pocket-tls' or h.get('connection','').lower()!='upgrade':
                return await reply(w,400)
            if path==BASE+'host' and TOKEN.fullmatch(secret):
                device=self.db.execute('SELECT id FROM devices WHERE host=? AND route=?',(hashed(secret),hashed(route))).fetchone()
                if device:return await self.host(device['id'],r,w,h.get('x-pocket-paired'))
            proof=h.get('x-pocket-proof','')
            if path==BASE+'link' and TOKEN.fullmatch(route) and PROOF.fullmatch(proof):
                device=self.db.execute('SELECT id FROM devices WHERE route=?',(hashed(route),)).fetchone()
                if device:return await self.phone(device['id'],r,w,proof)
            await reply(w,403)
        except (OSError,TimeoutError,ValueError,aio.IncompleteReadError,ConnectionError):
            pass
        finally:
            w.close()
            self.peers-=1

async def serve(db,port):
    hub=Hub(db)
    server=await aio.start_server(hub.handle,'127.0.0.1',port,limit=65536)
    print('Pocket relay ready',server.sockets[0].getsockname()[1],flush=True)
    async with server:await aio.gather(server.serve_forever(),hub.monitor())

def main():
    ap=argparse.ArgumentParser()
    commands=ap.add_subparsers(dest='action',required=True)
    commands.add_parser('serve').add_argument('--port',type=int,default=18761)
    inv=commands.add_parser('invite')
    inv.add_argument('name')
    inv.add_argument('--hours',type=int,default=24)
    commands.add_parser('list')
    commands.add_parser('status')
    edit=commands.add_parser('rename')
    edit.add_argument('id')
    edit.add_argument('name')
    commands.add_parser('revoke').add_argument('id')
    args=ap.parse_args()
    db=registry()
    try:
        if args.action=='serve':aio.run(serve(db,args.port))
        elif args.action=='status':print(json.dumps(summary(db)))
        elif args.action=='invite':print(json.dumps(issue(db,args.name,args.hours)))
        elif args.action=='rename':print(json.dumps(rename(db,args.id,args.name.strip())))
        elif args.action=='revoke':print(json.dumps({'revoked':revoke(db,args.id)}))
        else:
            for kind,sql in [('computer','SELECT id,label,created FROM devices'),('invite','SELECT id,label,expires FROM invites WHERE expires>unixepoch()')]:
                for row in db.execute(sql):
                    print(json.dumps(dict(kind=kind,**row)))
    finally:db.close()

if __name__=='__main__':main()
