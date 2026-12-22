"""Non-installed, bounded smoke test. Run from an isolated directory on Ubuntu."""
import os, pathlib, select, socket, subprocess, sys, time
from pathlib import Path
root=Path.cwd()
assert root.parent==Path('/root') and root.name.startswith('pocket-1.0-stage-')
os.umask(0o077)
for port in [18762,18763]:
    with socket.socket() as s:s.bind(('127.0.0.1',port))
(root/'test-locations.conf').write_text((root/'nginx.conf').read_text().replace('127.0.0.1:18761','127.0.0.1:18762'))
cfg=root/'test-nginx.conf'
cfg.write_text(f"""daemon off;
master_process off;
pid {root}/stage.pid;
error_log {root}/stage-error.log warn;
events {{ worker_connections 512; }}
http {{
 access_log off;
 include {root}/zones.conf;
 server {{
  listen 127.0.0.1:18763;
  location / {{ return 404; }}
  include {root}/test-locations.conf;
 }}
}}
""")
jobs=[]
try:
    jobs.append(subprocess.Popen(['/usr/bin/python3','-I','-B','pocket.py','serve','--port','18762'],env=dict(os.environ,POCKET_DATA=str(root/'isolated')),stdout=subprocess.DEVNULL))
    jobs.append(subprocess.Popen(['/usr/sbin/nginx','-p',str(root),'-c',str(cfg)]))
    time.sleep(.5)
    if any(p.poll() is not None for p in jobs):raise RuntimeError('staging service unavailable')
    print('READY',flush=True)
    select.select([sys.stdin],[],[],165)
finally:
    for p in reversed(jobs):
        if p.poll() is None:p.terminate()
        p.wait(timeout=5)
