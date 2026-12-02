#!/usr/bin/env python3
"""alpha-diskd: plug-in disks for Alpha Cloud (runs as root under systemd).

What it does
  * Watches for USB disks (udev starts alpha-disk-scan.service on plug/unplug,
    which runs `alpha-diskd.py --poke`; a 3-second rescan is the fallback).
  * Mounts each new USB filesystem READ-ONLY with noexec,nosuid,nodev at
    /run/alpha-cloud/disks/<id>. Nothing else happens until someone taps a
    button in the app.
  * Never touches a disk that is mounted elsewhere or listed in /etc/fstab
    (the server's own storage), and never formats anything on its own.

Socket: /run/alpha-cloud/disk/disk.sock, mode 0660, group alphactl (shared
only with the backend container's user). One JSON object per line:
    {"cmd": "list"}                         disks, space, mount state
    {"cmd": "rw", "disk": ID}               remount read-write (backup only)
    {"cmd": "ro", "disk": ID}               back to read-only
    {"cmd": "prepare", "disk": ID}          create "Alpha Cloud Backup" (rw only)
    {"cmd": "lock", "disk": ID, "path": P}  chattr +i one backed-up file (ext4)
    {"cmd": "eject", "disk": ID}            sync, unmount, power off if possible
    {"cmd": "format", "disk": ID, "fstype": "ext4"|"exfat"}   admin, typed confirm in app
    {"cmd": "smart"}                        SMART health of the disks behind hot/cold storage
    {"cmd": "caps"}                         which host tools exist (chattr, smartctl, cryptsetup, NUT, mkfs)
    {"cmd": "rescan"}                       root only (udev)
Every command runs fixed argv lists, never a shell. Unknown commands, bad
arguments and other callers are rejected and logged.
"""

import grp
import json
import os
import re
import socket
import stat
import struct
import subprocess
import sys
import syslog
import threading
import time

BASE = os.environ.get("ALPHA_DISK_BASE", "/run/alpha-cloud")
SOCKET_DIR = os.path.join(BASE, "disk")
SOCKET_PATH = os.path.join(SOCKET_DIR, "disk.sock")
MOUNT_ROOT = os.path.join(BASE, "disks")
GROUP = os.environ.get("ALPHA_CTL_GROUP", "alphactl")
APP_UID = int(os.environ.get("ALPHA_APP_UID", "1001"))
ALLOWED_UIDS = {0, APP_UID}
BACKUP_DIR = "Alpha Cloud Backup"
SUPPORTED_FS = {"ext4", "exfat", "vfat", "ntfs", "ntfs3"}
# The server's own storage folders (older installs used ALPHA_SSD / ALPHA_HDD).
HOT_PATH = os.environ.get("STORAGE_HOT") or os.environ.get("ALPHA_SSD")
COLD_PATH = os.environ.get("STORAGE_COLD") or os.environ.get("ALPHA_HDD")
SYSTEM_PATHS = [p for p in (HOT_PATH, COLD_PATH) if p]
LUKS = os.environ.get("BACKUP_DISK_LUKS", "false") == "true"
LUKS_KEY = os.environ.get("BACKUP_DISK_KEY", "/opt/alpha-cloud/secrets/backup-disk.key")
ID_RE = re.compile(r"^[A-Za-z0-9-]{1,64}$")

lock = threading.RLock()
mounted = {}   # id -> {"device", "fstype", "mountpoint", "mountedAt", "rw"}
# When each disk was mounted, kept across restarts of this helper (its mounts
# outlive it), so a restart doesn't announce the same plug-in again.
STATE_PATH = os.path.join(SOCKET_DIR, "mounted.json")
ejected = set()  # ids unplugged safely but still attached; ignored until removed


def log(msg):
    syslog.syslog(syslog.LOG_INFO, msg)


def run(argv, timeout=120):
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
        return p.returncode == 0, (p.stdout + p.stderr).strip()[-2000:]
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)


def have(cmd):
    return any(os.access(os.path.join(d, cmd), os.X_OK)
               for d in os.environ.get("PATH", "/usr/sbin:/usr/bin:/sbin:/bin").split(":"))


def disk_id(dev):
    raw = dev.get("uuid") or dev.get("name") or ""
    return re.sub(r"[^A-Za-z0-9-]", "", raw)[:64]


def fstab_sources():
    out = set()
    try:
        with open("/etc/fstab") as f:
            for line in f:
                part = line.split("#", 1)[0].split()
                if part:
                    out.add(part[0])
    except OSError:
        pass
    return out


def output(argv, timeout=60):
    """Like run(), but returns the whole stdout: for JSON from lsblk and
    smartctl, which is often longer than run()'s 2000-character tail."""
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout)
        return p.returncode, p.stdout, p.stderr.strip()[-200:]
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, "", str(e)[-200:]


def lsblk():
    code, out, err = output(["lsblk", "-J", "-b", "-o",
                             "NAME,PATH,PKNAME,TYPE,TRAN,HOTPLUG,FSTYPE,UUID,LABEL,SIZE,MODEL,VENDOR,MOUNTPOINT"], timeout=20)
    if code != 0:
        log(f"lsblk failed: {err}")
        return []
    try:
        return json.loads(out).get("blockdevices", [])
    except ValueError as e:
        log(f"lsblk output unreadable: {e}")
        return []


def flatten(devs, parent=None):
    for d in devs:
        d = dict(d)
        d["_disk"] = parent or d
        yield d
        yield from flatten(d.get("children") or [], parent or d)


def candidates(tree=None):
    """USB filesystems that belong to nobody else."""
    tree = lsblk() if tree is None else tree
    fstab = fstab_sources()
    result = []
    for top in tree:
        nodes = list(flatten([top]))
        is_usb = (top.get("tran") == "usb") or str(top.get("hotplug")) in ("1", "True", "true")
        if not is_usb:
            continue
        # Any part of this disk mounted elsewhere (e.g. the server's cold storage)?
        foreign = any(n.get("mountpoint") and not str(n["mountpoint"]).startswith(MOUNT_ROOT + "/") for n in nodes)
        in_fstab = any(n.get("path") in fstab or f"UUID={n.get('uuid')}" in fstab
                       or f"LABEL={n.get('label')}" in fstab for n in nodes if n.get("uuid") or n.get("path"))
        if foreign or in_fstab:
            continue
        for n in nodes:
            fs = (n.get("fstype") or "").lower()
            if fs in SUPPORTED_FS or (fs == "crypto_luks" and LUKS):
                result.append({
                    "id": disk_id(n), "device": n.get("path"), "fstype": fs, "label": n.get("label") or "",
                    "size": int(n.get("size") or 0),
                    "model": " ".join(x for x in ((top.get("vendor") or "").strip(), (top.get("model") or "").strip()) if x) or "USB disk",
                    "disk": top.get("path"),
                })
    return result


def selinux_context():
    """Label mounts for containers only where SELinux actually enforces."""
    if not have("getenforce"):
        return False
    ok, out = run(["getenforce"], timeout=5)
    return ok and out.strip() == "Enforcing"


def mount_opts(fstype, rw):
    opts = ["rw" if rw else "ro", "noexec", "nosuid", "nodev"]
    if fstype in ("vfat", "exfat", "ntfs", "ntfs3"):
        opts += [f"uid={APP_UID}", f"gid={APP_UID}", "fmask=0133", "dmask=0022"]
    if selinux_context():
        opts.append("context=system_u:object_r:container_file_t:s0")
    return ",".join(opts)


def our_mounts():
    """{mountpoint: (source, options)} of everything mounted under MOUNT_ROOT now."""
    out = {}
    try:
        with open("/proc/self/mounts") as f:
            for line in f:
                parts = line.split()
                if len(parts) >= 4 and parts[1].startswith(MOUNT_ROOT + "/"):
                    out[parts[1].replace("\\040", " ")] = (parts[0], parts[3].split(","))
    except OSError:
        pass
    return out


def load_state():
    try:
        with open(STATE_PATH) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state():
    try:
        tmp = STATE_PATH + ".tmp"
        with open(tmp, "w") as f:
            json.dump({i: m["mountedAt"] for i, m in mounted.items()}, f)
        os.replace(tmp, STATE_PATH)
    except OSError:
        pass


def drop_mount(mp):
    run(["umount", "-l", mp], timeout=30)
    try:
        os.rmdir(mp)
    except OSError:
        pass


def do_mount(dev, rw=False):
    mp = os.path.join(MOUNT_ROOT, dev["id"])
    os.makedirs(mp, exist_ok=True)
    if not os.path.ismount(mp):
        os.chmod(mp, 0o755)
    types = [dev["fstype"]]
    if dev["fstype"] == "ntfs":
        types = ["ntfs3", "ntfs-3g"]
    last = ""
    for t in types:
        ok, last = run(["mount", "-t", t, "-o", mount_opts(dev["fstype"], rw), dev["device"], mp], timeout=60)
        if ok:
            return mp
    try:
        os.rmdir(mp)
    except OSError:
        pass
    raise RuntimeError(f"mount failed: {last[-200:]}")


def do_umount(mp):
    run(["sync"], timeout=120)
    ok, out = run(["umount", mp], timeout=120)
    if not ok:
        raise RuntimeError(f"unmount failed: {out[-200:]}")
    try:
        os.rmdir(mp)
    except OSError:
        pass


def luks_open(dev):
    if not (os.path.exists(LUKS_KEY) and (os.stat(LUKS_KEY).st_mode & 0o077) == 0):
        log(f"LUKS disk {dev['id']}: key file missing or not 0600; left locked")
        return
    name = f"alpha-luks-{dev['id'][:12]}"
    if not os.path.exists(f"/dev/mapper/{name}"):
        ok, out = run(["cryptsetup", "open", "--key-file", LUKS_KEY, dev["device"], name], timeout=60)
        log(f"LUKS disk {dev['id']}: {'unlocked' if ok else 'unlock failed: ' + out[-100:]}")


def rescan():
    """Mount new disks read-only; forget ones that are gone."""
    with lock:
        found = candidates()
        for dev in found:
            if dev["fstype"] == "crypto_luks":
                luks_open(dev)
        found = candidates()
        by_id = {d["id"]: d for d in found}
        ids = set(by_id)
        # Pulled out without Safely unplug, or out and back in (a new device name).
        for gone in [i for i in mounted if i not in ids or by_id[i]["device"] != mounted[i]["device"]]:
            drop_mount(mounted.pop(gone)["mountpoint"])
            log(f"disk {gone} removed")
        ejected.intersection_update(ids)
        # Mounts this helper doesn't track: made before it restarted. Keep a
        # read-only mount of a disk that is still here; anything else (a dead
        # device, a disk left writable) is unmounted and done again.
        tracked = {m["mountpoint"] for m in mounted.values()}
        state = None
        for mp, (src, opts) in our_mounts().items():
            if mp in tracked:
                continue
            i = os.path.basename(mp)
            dev = by_id.get(i)
            if dev and dev["device"] == src and "ro" in opts and i not in ejected:
                state = load_state() if state is None else state
                when = state.get(i)
                mounted[i] = {**dev, "mountpoint": mp, "rw": False,
                              "mountedAt": when if isinstance(when, int) else int(time.time() * 1000)}
                log(f"disk {i}: kept its mount from before a restart")
            else:
                drop_mount(mp)
                log(f"removed a stale mount at {mp}")
        for dev in found:
            if dev["fstype"] == "crypto_luks" or dev["id"] in mounted or dev["id"] in ejected or not dev["id"]:
                continue
            try:
                mp = do_mount(dev, rw=False)
                mounted[dev["id"]] = {**dev, "mountpoint": mp, "mountedAt": int(time.time() * 1000), "rw": False}
                log(f"disk {dev['id']} ({dev['model']}) mounted read-only at {mp}")
            except RuntimeError as e:
                log(f"disk {dev['id']}: {e}")
        save_state()


def space(mp):
    try:
        s = os.statvfs(mp)
        return s.f_blocks * s.f_frsize, s.f_bavail * s.f_frsize
    except OSError:
        return None, None


def cmd_list(_req):
    disks = []
    for i, d in mounted.items():
        total, free = space(d["mountpoint"])
        disks.append({"id": i, "model": d["model"], "label": d["label"], "fstype": d["fstype"],
                      "size": d["size"], "totalBytes": total, "freeBytes": free, "rw": d["rw"],
                      "mountpoint": d["mountpoint"], "mountedAt": d["mountedAt"],
                      "canLock": d["fstype"] == "ext4"})
    return {"ok": True, "disks": disks}


def need(req):
    i = req.get("disk")
    if not isinstance(i, str) or not ID_RE.match(i) or i not in mounted:
        raise ValueError("unknown disk")
    return mounted[i]


def remount(d, rw):
    # Unmount and mount again rather than "-o remount": works for every
    # filesystem, FUSE (ntfs-3g) included. A failed rw mount falls back to ro.
    do_umount(d["mountpoint"])
    try:
        d["mountpoint"] = do_mount(d, rw=rw)
        d["rw"] = rw
    except RuntimeError:
        d["mountpoint"] = do_mount(d, rw=False)
        d["rw"] = False
        raise


def cmd_rw(req):
    d = need(req)
    if not d["rw"]:
        remount(d, True)
    return {"ok": True, "rw": True}


def cmd_ro(req):
    d = need(req)
    if d["rw"]:
        run(["sync"], timeout=120)
        remount(d, False)
    return {"ok": True, "rw": False}


def cmd_prepare(req):
    d = need(req)
    if not d["rw"]:
        raise ValueError("disk is read-only")
    root = os.path.join(d["mountpoint"], BACKUP_DIR)
    os.makedirs(root, exist_ok=True)
    st = os.lstat(root)
    if not stat.S_ISDIR(st.st_mode):
        raise ValueError("Alpha Cloud Backup exists and is not a folder")
    if d["fstype"] == "ext4":
        os.chown(root, APP_UID, APP_UID)
        os.chmod(root, 0o755)
    return {"ok": True}


def inside_backup(d, rel):
    if not isinstance(rel, str) or not rel or len(rel) > 1024 or "\x00" in rel:
        raise ValueError("bad path")
    root = os.path.realpath(os.path.join(d["mountpoint"], BACKUP_DIR))
    full = os.path.realpath(os.path.join(d["mountpoint"], rel))
    if not full.startswith(root + os.sep):
        raise ValueError("path outside the backup folder")
    st = os.lstat(full)
    if not stat.S_ISREG(st.st_mode):
        raise ValueError("not a regular file")
    return full


def cmd_lock(req):
    d = need(req)
    if d["fstype"] != "ext4":
        return {"ok": True, "locked": False}
    full = inside_backup(d, req.get("path"))
    ok, out = run(["chattr", "+i", full], timeout=30)
    if not ok:
        raise RuntimeError(f"chattr failed: {out[-100:]}")
    return {"ok": True, "locked": True}


def cmd_eject(req):
    d = need(req)
    do_umount(d["mountpoint"])
    mounted.pop(d["id"], None)
    ejected.add(d["id"])
    if d["device"].startswith("/dev/mapper/"):
        run(["cryptsetup", "close", d["device"]], timeout=30)
    if have("udisksctl") and d.get("disk"):
        run(["udisksctl", "power-off", "-b", d["disk"]], timeout=30)
    log(f"disk {d['id']} unplugged safely")
    return {"ok": True}


def cmd_format(req):
    d = need(req)
    fs = req.get("fstype")
    if fs not in ("ext4", "exfat"):
        raise ValueError("fstype must be ext4 or exfat")
    dev = d["device"]
    # Only a device that is still one of our USB candidates.
    if dev not in {c["device"] for c in candidates()}:
        raise ValueError("not a plug-in disk")
    do_umount(d["mountpoint"])
    mounted.pop(d["id"], None)
    argv = ["mkfs.ext4", "-F", "-L", "AlphaCloud", dev] if fs == "ext4" else ["mkfs.exfat", "-L", "AlphaCloud", dev]
    ok, out = run(argv, timeout=1800)
    log(f"disk {d['id']} format {fs}: {'ok' if ok else 'failed'}")
    if not ok:
        raise RuntimeError(f"format failed: {out[-200:]}")
    return {"ok": True}


def backing_disk(path):
    ok, src = run(["findmnt", "-n", "-o", "SOURCE", "--target", path], timeout=10)
    if not ok or not src.startswith("/dev/"):
        return None
    src = src.split("[")[0]
    ok, pk = run(["lsblk", "-n", "-o", "PKNAME", src], timeout=10)
    name = (pk.strip().splitlines() or [""])[0].strip() if ok else ""
    return f"/dev/{name}" if name else src


def cmd_smart(_req):
    if not have("smartctl"):
        return {"ok": True, "available": False, "disks": []}
    seen = {}
    for label, path in (("hot", HOT_PATH), ("cold", COLD_PATH)):
        if not path:
            continue
        dev = backing_disk(path)
        if not dev or dev in seen:
            continue
        # smartctl's exit code is a bit mask (non-zero even when it worked).
        _code, out, _err = output(["smartctl", "-H", "-A", "-i", "-j", dev], timeout=60)
        try:
            j = json.loads(out)
        except ValueError:
            j = {}
        passed = (j.get("smart_status") or {}).get("passed")
        seen[dev] = {"name": label, "device": dev, "model": j.get("model_name") or "",
                     "passed": passed, "temperature": (j.get("temperature") or {}).get("current"),
                     "powerOnHours": (j.get("power_on_time") or {}).get("hours")}
    return {"ok": True, "available": True, "disks": list(seen.values())}


def luks_key_ok():
    try:
        st = os.stat(LUKS_KEY)
    except OSError:
        return False
    return stat.S_ISREG(st.st_mode) and (st.st_mode & 0o077) == 0


def cmd_caps(_req):
    """Which optional host tools exist, for the app's capability list."""
    return {"ok": True, "chattr": have("chattr"), "smartctl": have("smartctl"),
            "cryptsetup": have("cryptsetup"), "luksEnabled": LUKS, "luksKey": luks_key_ok(),
            "nut": have("upsmon") or have("upsc"),
            "mkfs": {"ext4": have("mkfs.ext4"), "exfat": have("mkfs.exfat")},
            "selinuxEnforcing": selinux_context()}


def cmd_rescan(_req):
    rescan()
    return {"ok": True}


HANDLERS = {"list": cmd_list, "rw": cmd_rw, "ro": cmd_ro, "prepare": cmd_prepare, "lock": cmd_lock,
            "eject": cmd_eject, "format": cmd_format, "smart": cmd_smart, "caps": cmd_caps,
            "rescan": cmd_rescan}
ROOT_ONLY = {"rescan"}


def handle(conn):
    conn.settimeout(10)
    pid, uid, _gid = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i")))
    data = b""
    try:
        while b"\n" not in data and len(data) < 4096:
            chunk = conn.recv(4096)
            if not chunk:
                break
            data += chunk
    except socket.timeout:
        pass
    try:
        req = json.loads(data.split(b"\n", 1)[0] or b"{}")
        if not isinstance(req, dict):
            raise ValueError
    except ValueError:
        req = {}
    cmd = req.get("cmd")
    if uid not in ALLOWED_UIDS or (cmd in ROOT_ONLY and uid != 0):
        log(f"rejected uid={uid} pid={pid} cmd={str(cmd)[:20]!r}")
        reply = {"ok": False, "error": "not allowed"}
    elif cmd not in HANDLERS or set(req) - {"cmd", "disk", "path", "fstype"}:
        log(f"rejected unknown request from uid={uid}: {data[:80]!r}")
        reply = {"ok": False, "error": "unknown command"}
    else:
        if cmd not in ("list", "smart", "caps", "rescan"):
            log(f"{cmd} disk={req.get('disk')!r} by uid={uid}")
        conn.settimeout(None)
        try:
            with lock:
                reply = HANDLERS[cmd](req)
        except (ValueError, RuntimeError, OSError) as e:
            reply = {"ok": False, "error": str(e)[:300]}
    try:
        conn.sendall((json.dumps(reply) + "\n").encode())
    except OSError:
        pass


def serve():
    syslog.openlog("alpha-diskd")
    gid = grp.getgrnam(GROUP).gr_gid
    for d, mode in ((SOCKET_DIR, 0o750), (MOUNT_ROOT, 0o755)):
        os.makedirs(d, exist_ok=True)
        os.chown(d, 0, gid)
        os.chmod(d, mode)
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    old = os.umask(0o117)
    srv.bind(SOCKET_PATH)
    os.umask(old)
    os.chown(SOCKET_PATH, 0, gid)
    os.chmod(SOCKET_PATH, 0o660)
    srv.listen(8)
    log(f"listening on {SOCKET_PATH}")

    def loop():
        while True:
            try:
                rescan()
            except Exception as e:  # keep going
                log(f"rescan error: {e}")
            time.sleep(3)
    threading.Thread(target=loop, daemon=True).start()
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=lambda c=conn: (handle(c), c.close()), daemon=True).start()


def client(req):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(1800)
    s.connect(SOCKET_PATH)
    s.sendall((json.dumps(req) + "\n").encode())
    data = b""
    while not data.endswith(b"\n"):
        chunk = s.recv(65536)
        if not chunk:
            break
        data += chunk
    print(data.decode().strip())
    return 0 if json.loads(data or b"{}").get("ok") else 1


if __name__ == "__main__":
    if sys.argv[1:] == ["--poke"]:
        sys.exit(client({"cmd": "rescan"}))
    if len(sys.argv) == 3 and sys.argv[1] == "--client":
        sys.exit(client({"cmd": sys.argv[2]}))
    if len(sys.argv) == 1:
        serve()
    print(__doc__)
    sys.exit(2)
