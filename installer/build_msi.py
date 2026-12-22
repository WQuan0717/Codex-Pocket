"""Build a per-user MSI from the verified portable release. Build with Windows CPython 3.12."""
import ctypes as ct
import hashlib
import json
import re
import sys
import uuid
import zipfile
from pathlib import Path, PurePosixPath

import msilib as m
from msilib import schema, sequence

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]).resolve()
VERSION = sys.argv[2]
APP = "Codex Pocket"
UPGRADE = "{E5442D93-6C3F-4035-BB1C-F74EA17B8FFB}"
assert re.fullmatch(r'\d+\.\d+\.\d+', VERSION)
MSI = OUT / ("Codex-Pocket-" + VERSION + ".msi")
PAYLOAD = ROOT / "dist" / ("Codex-Pocket-Windows-" + VERSION + ".zip")
EXE = "Codex Pocket.exe"


def guid(name):
    return "{" + str(uuid.uuid5(uuid.UUID(UPGRADE), name)).upper() + "}"


def short(index, name):
    if re.fullmatch(r'[A-Za-z0-9_]{1,8}(?:\.[A-Za-z0-9_]{1,3})?', name):
        return name
    ext = name.rpartition(".")[2]
    ext = "." + ext[:3] if "." in name and ext.isascii() and ext.isalnum() else ""
    return f"CP{index:06d}{ext}|{name}"


def codepage():
    # Explicitly set the database's string pool for Chinese filenames.
    (OUT / "code.idt").write_bytes(b"\r\n\r\n936\t_ForceCodepage\r\n")
    api = ct.WinDLL("msi")
    h = ct.c_uint()
    def check(rc):
        if rc:
            raise OSError(rc, "MSI code page initialization failed")
    check(api.MsiOpenDatabaseW(str(MSI), ct.c_void_p(1), ct.byref(h)))
    try:
        check(api.MsiDatabaseImportW(h, str(OUT), "code.idt"))
        check(api.MsiDatabaseCommit(h))
    finally:
        api.MsiCloseHandle(h)


def package():
    assert not MSI.exists()
    checksum = Path(str(PAYLOAD) + ".sha256").read_text("ascii").split()[0]
    if hashlib.sha256(PAYLOAD.read_bytes()).hexdigest() != checksum:
        raise ValueError("Payload ZIP failed integrity check")
    product = guid("Product-" + VERSION)
    db = m.init_database(str(MSI), schema, APP, product, VERSION, "WQuan")
    db.Close()
    codepage()
    db = m.OpenDatabase(str(MSI), m.MSIDBOPEN_TRANSACT)
    si = db.GetSummaryInformation(20)
    si.SetProperty(m.PID_CODEPAGE, 936)
    si.SetProperty(m.PID_TEMPLATE, "Intel;2052")
    si.SetProperty(m.PID_WORDCOUNT, 10)  # compressed long filenames, LUA package
    si.SetProperty(m.PID_PAGECOUNT, 500)
    si.SetProperty(m.PID_APPNAME, "Codex Pocket Setup")
    si.Persist()
    del si
    view = db.OpenView("UPDATE `Property` SET `Value`='2052' WHERE `Property`='ProductLanguage'")
    view.Execute(None)
    view.Close()
    del view

    def put(table, *rows):
        m.add_data(db, table, rows)

    # ALLUSERS is deliberately absent: only per-user directories and HKCU.
    put("Property", ("UpgradeCode", UPGRADE), ("ARPNOMODIFY", "1"),
        ("ARPPRODUCTICON", "Pocket.ico"), ("INSTALLLEVEL", "1"),
        ("SecureCustomProperties", "CP_PREVIOUS;CP_NEWER;CP_INSTALLDIR"))
    put("Upgrade", (UPGRADE, None, VERSION, None, 0, None, "CP_PREVIOUS"),
        (UPGRADE, VERSION, None, None, 2, None, "CP_NEWER"))
    put("LaunchCondition", ("NOT CP_NEWER OR Installed", "已经安装了更新版本的 Codex Pocket。"),
        ("NOT ALLUSERS", "此安装包只供当前用户使用。"))
    put("Icon", ("Pocket.ico", m.Binary(str(ROOT / "build/tray/pocket.ico"))))
    put("Directory", ("TARGETDIR", None, "SourceDir"),
        ("LocalAppDataFolder", "TARGETDIR", "."), ("ProgramMenuFolder", "TARGETDIR", "."),
        ("DesktopFolder", "TARGETDIR", "."), ("UserPrograms", "LocalAppDataFolder", "Programs"),
        ("PocketDir", "UserPrograms", "CPAPP|Codex Pocket"))
    put("Feature", ("Core", None, APP, None, 1, 1, "PocketDir", 24),
        ("DesktopIcon", None, "Desktop", None, 2, 100, None, 8))
    dirs = {"": "PocketDir"}
    components = {}

    def component(name, directory, feature="Core"):
        ident = "C_" + name
        key = "K_" + name
        put("Component", (ident, guid("Component-" + name), directory, 4, None, key))
        put("Registry", (key, 1, r"Software\WQuan\CodexPocket\Installer", name, VERSION, ident))
        put("FeatureComponents", (feature, ident))
        return ident

    def folder(path):
        if not path or path == ".":
            return "PocketDir"
        if path not in dirs:
            part = PurePosixPath(path)
            parent = folder(part.parent.as_posix())
            key = "D" + str(len(dirs))
            put("Directory", (key, parent, short(len(dirs), part.name)))
            dirs[path] = key
        return dirs[path]

    files = []
    manifest = {}
    with zipfile.ZipFile(PAYLOAD) as z:
        for n, entry in enumerate(z.infolist(), 1):
            name = entry.filename
            path = PurePosixPath(name)
            if (path.is_absolute() or path.as_posix() != name or ".." in path.parts or
                    re.search(r"[:\\]|\.private|\.p12|\.dpapi|\.pfx|devices\.json|\.lnk$|\.log$", name, re.I)
                    or name.casefold() in manifest):
                raise ValueError(name)
            raw = z.read(entry)
            if raw != (ROOT / path).read_bytes():
                raise ValueError("Portable release is stale: " + name)
            key = "PocketExe" if name == EXE else "F%04d" % n
            local = OUT / key
            local.write_bytes(raw)
            files.append((str(local), key))
            manifest[name.casefold()] = [name, key, hashlib.sha256(raw).hexdigest()]
            d = folder(path.parent.as_posix())
            if d not in components:
                components[d] = component(d, d)
            put("File", (key, components[d], short(n, path.name), len(raw),
                         VERSION + ".0" if name == EXE else None, None, 512, n))

    for d in dirs.values():
        if d not in components:
            components[d] = component(d, d)
        # Only remove empty owned folders, never user files or the profile.
        put("RemoveFile", ("Folder_" + d, components[d], None, d, 2))
    cab = OUT / "pocket.cab"
    m.FCICreate(str(cab), files)
    put("Media", (1, len(files), None, "#pocket.cab", None, None))
    m.add_stream(db, "pocket.cab", str(cab))
    for code, directory, feature in [("Start", "ProgramMenuFolder", "Core"),
                                     ("Desktop", "DesktopFolder", "DesktopIcon")]:
        c = component(code, directory, feature)
        put("Shortcut", ("Link" + code, directory, "CPAPP|Codex Pocket", c, "[#PocketExe]",
                        None, "打开 Codex Pocket 管理页", None, "Pocket.ico", 0, 1, "PocketDir"))

    # Maintenance from Windows Settings runs without the EXE. Restore the actual
    # installation directory before Windows Installer resolves component paths.
    location_key = r"Software\WQuan\CodexPocket\Installer"
    put("Registry", ("K_InstallLocation", 1, location_key, "InstallDir", "[PocketDir]", components["PocketDir"]))
    put("RegLocator", ("ExistingFolder", 1, location_key, "InstallDir", 2))
    put("AppSearch", ("PocketDir", "ExistingFolder"))
    # The tray helper only removes a startup link matching its own path and arguments.
    put("CustomAction", ("PocketSelectFolder", 51, "PocketDir", "[CP_INSTALLDIR]"),
        ("PocketLocation", 51, "ARPINSTALLLOCATION", "[PocketDir]"),
        ("ClearPocketStartup", 18 + 64, "PocketExe", "--disable-startup"))
    for t in ("InstallExecuteSequence", "InstallUISequence", "AdminExecuteSequence", "AdminUISequence"):
        actions = []
        for action, cond, number in getattr(sequence, t):
            if number < 0 or action in ("MigrateFeatureStates", "RemoveExistingProducts"):
                continue
            actions.append((action, cond, 50 if action == "FindRelatedProducts" else number))
        if t in ("InstallExecuteSequence", "InstallUISequence"):
            actions.append(("PocketSelectFolder", "CP_INSTALLDIR AND NOT PocketDir", 750))
        if t == "InstallExecuteSequence":
            actions.extend([("PocketLocation", None, 1101),
                            ("RemoveExistingProducts", "CP_PREVIOUS", 1501),
                            ("ClearPocketStartup", 'Installed AND REMOVE~="ALL" AND NOT UPGRADINGPRODUCTCODE', 1450)])
        put(t, *actions)
    db.Commit()
    db.Close()
    (OUT / "manifest.json").write_text(json.dumps(list(manifest.values()), ensure_ascii=False), "utf-8")
    # MSI can finish serializing its structured storage during process exit.
    # The parent reads the final hash only after this process returns.
    (OUT / "Product.cs.in").write_text(
        f'[assembly:System.Reflection.AssemblyVersion("{VERSION}.0")]\n'
        f'[assembly:System.Reflection.AssemblyFileVersion("{VERSION}.0")]\n'
        'namespace Pocket { static class Product { '
        f'public const string Id="{product}", Version="{VERSION}", Hash="@HASH@", Package="{MSI.name}";'
        f'public const int LongestFile={max(len(row[0]) for row in manifest.values())};'
        ' } }\n', "utf-8")
    print("Embedded", len(files), "files;", MSI.name, product)


if __name__ == "__main__":
    package()
