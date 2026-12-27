"""Exercise lost idle connections without a phone or any registered device."""
import asyncio as aio
import sys

from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'relay'))
import pocket
pocket.DB=Path(":memory:")

async def pair():
    future=aio.get_running_loop().create_future()
    def on_accept(r,w):
        future.set_result((r,w))
    server=await aio.start_server(on_accept,'127.0.0.1',0)
    try:
        peer=await aio.open_connection('127.0.0.1',server.sockets[0].getsockname()[1])
        return await future,peer
    finally:
        server.close()

async def run(mode):
    db=pocket.registry()
    db.execute("INSERT INTO devices VALUES ('pc','sample','host','route',0)")
    db.commit()
    hub=pocket.Hub(db)
    tasks=[]
    streams=[]
    async def pc():
        internal,outer=await pair()
        streams.extend([internal,outer])
        tasks.append(aio.create_task(hub.host('pc',*internal)))
        assert b'101 ' in await outer[0].readuntil(b'\r\n\r\n')
        return outer
    older=await pc()
    top=await pc()
    phone,external=await pair()
    streams.extend([phone,external])
    try:
        tasks.append(aio.create_task(hub.phone('pc',*phone,'ticket')))
        assert await top[0].readline()==b'C ticket\n'
        if mode=='dead':
            top[1].close()
            assert await older[0].readline()==b'C ticket\n'
            oldr,oldw=older
            oldw.write(b'Y\n')
            assert b'101 ' in await external[0].readuntil(b'\r\n\r\n')
            external[1].write(b'message')
            assert await oldr.readexactly(7)==b'message'
            oldw.close()
        elif mode=='denied':
            top[1].write(b'N\n')
            assert b'401 ' in await external[0].readuntil(b'\r\n\r\n')
        elif mode=='committed':
            top[1].write(b'Y\n')
            assert b'101 ' in await external[0].readuntil(b'\r\n\r\n')
            top[1].close()
        else:
            older[1].close()
            await aio.sleep(.05)
            top[1].close()
            assert b'503 ' in await external[0].readuntil(b'\r\n\r\n')
        await tasks[-1]
        if mode in ('denied','committed'):
            assert len(hub.idle['pc'])==1
        print('PASS',mode)
    finally:
        for t in tasks:t.cancel()
        await aio.gather(*tasks,return_exceptions=True)
        for r,w in streams:w.close()
        db.close()

async def main():
    for mode in ['dead','denied','committed','unavailable']:
        await aio.wait_for(run(mode),10)
aio.run(main())
