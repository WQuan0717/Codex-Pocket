"""Bundle only reviewed release files, never a workspace snapshot."""
from hashlib import sha256
import json
import re
from pathlib import Path
from xml.etree.ElementTree import parse
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
VERSION = parse(ROOT / 'app/src/main/AndroidManifest.xml').getroot().attrib[
    '{http://schemas.android.com/apk/res/android}versionName']
DESKTOP = json.loads((ROOT / 'windows/package.json').read_text('utf-8'))
WINDOWS = DESKTOP['version']
# The Windows shelf pins the Android build shipped alongside that Windows version.
# Independently published phone patches are distributed via the release downloads.
PREFIX = 'Codex-Pocket-'
RELAY = ['pocket.py','admin','pocket-relay-v2.service','deploy.sh','nginx.conf','zones.conf',
         'monitor.html','monitor.mjs','Manage-Pocket.ps1','管理员说明.md','README.md','LICENSE']

def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def bundle():
    apk = DIST / (PREFIX+VERSION+'.apk')
    setup = DIST / (PREFIX+'Setup-'+WINDOWS+'.exe')
    portable = DIST / (PREFIX+'Windows-'+WINDOWS+'.zip')
    phone = apk.with_suffix('.zip')
    service = DIST / (PREFIX+'Relay-'+VERSION+'.zip')
    pinned = DIST / (PREFIX+DESKTOP['pocketApkVersion']+'.apk')
    for path in {apk,setup,portable,pinned}:
        if digest(path) != Path(str(path)+'.sha256').read_text('utf-8-sig').split()[0].lower():
            raise ValueError('Unexpected checksum for '+path.name)
    with ZipFile(portable) as z:
        if (digest(pinned).encode() not in z.read('windows/files.mjs') or
                json.loads(z.read('windows/package.json'))['version'] != WINDOWS or
                'windows/connections.mjs' not in z.namelist()):
            raise ValueError('Rebuild Windows after the APK')
    with ZipFile(phone,'w') as z:
        z.write(apk,apk.name)
    with ZipFile(service,'w') as z:
        for name in RELAY:
            path=ROOT/'relay'/name
            if path.is_symlink() or not path.is_file():
                raise ValueError(name)
            data=path.read_text('utf-8').encode()
            info=ZipInfo('relay/'+name)
            info.create_system=3
            info.external_attr=(0o100755 if name in ('admin','deploy.sh') else 0o100644)<<16
            if (re.search(rb'PK1-[A-Za-z0-9_-]{43}|-----BEGIN [^\r\n]*PRIVATE KEY-----',data) or
                    any(s in data for s in (b'@101.',b'monitor.wquan',b'C:\\Users\\'))):
                raise ValueError('Review deployment details in '+name)
            z.writestr(info,data,compress_type=ZIP_DEFLATED)
    with ZipFile(service) as z:
        assert z.testzip() is None and len(z.namelist())==len(RELAY)
        compile(z.read('relay/pocket.py'),'pocket.py','exec')
    with ZipFile(phone) as z:
        assert z.namelist()==[apk.name] and z.read(apk.name)==apk.read_bytes()
    files=[apk,setup,portable,phone,service]
    for path in (phone,service):
        Path(str(path)+'.sha256').write_text(digest(path)+'  '+path.name+'\n','ascii')
    (DIST/'SHA256SUMS.txt').write_text(''.join(digest(p)+'  '+p.name+'\n' for p in files),'ascii',newline='\n')
    print('PASS release checksums, Windows APK allowlist, APK copy and relay source bundle')

if __name__ == '__main__':
    bundle()
