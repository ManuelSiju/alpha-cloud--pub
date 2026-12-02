#!/usr/bin/env python3
"""alpha-ctl: the only way the Alpha Cloud backend can change anything on the host.

Runs as root under systemd (alpha-ctl.service) and listens on a Unix socket,
/run/alpha-cloud/ctl/ctl.sock, mode 0660, group "alphactl" (shared only with the
backend container's user). The backend never gets the Docker socket.

Protocol: one line, one of exactly these words, no arguments:
    qb_start   start the qBittorrent container, open peer port 6881 in the
               firewall (firewalld or ufw, if either is active), publish
               its Web UI on the tailnet (:8443)
    qb_stop    the reverse: Web UI off the tailnet, port closed, container stopped
    qb_status  report the above
Anything else is rejected and logged. Every command runs fixed argv lists with
no shell. Reply: one JSON line.

Also usable from a terminal (as root): alpha-ctl.py --client qb_status
"""

import grp
import json
import os
import socket
import struct
import subprocess
import sys
import syslog

SOCKET_DIR = os.environ.get("ALPHA_CTL_DIR", "/run/alpha-cloud/ctl")
SOCKET_PATH = os.path.join(SOCKET_DIR, "ctl.sock")
GROUP = os.environ.get("ALPHA_CTL_GROUP", "alphactl")
ROOT = os.environ.get("ALPHA_ROOT", "/opt/alpha-cloud/server")
CONTAINER = "qbittorrent"
PEER_PORTS = ("6881/tcp", "6881/udp")
WEBUI_PORT = "8443"
WEBUI_TARGET = "http://127.0.0.1:8090"
COMMANDS = ("qb_start", "qb_stop", "qb_status")
# The backend container's user, plus root for `make qb-*`.
ALLOWED_UIDS = {0, int(os.environ.get("ALPHA_APP_UID", "1001"))}


def log(msg):
    syslog.syslog(syslog.LOG_INFO, msg)


def run(argv, timeout=180):
    """Runs a fixed command (never a shell). Returns (ok, output)."""
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, cwd=ROOT)
        return p.returncode == 0, (p.stdout + p.stderr).strip()[-500:]
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)[-500:]


def have(cmd):
    return any(os.access(os.path.join(d, cmd), os.X_OK) for d in os.environ.get("PATH", "/usr/bin:/bin").split(":"))


def compose(*args):
    ok, _ = run(["docker", "compose", "version"], timeout=20)
    base = ["docker", "compose"] if ok else ["docker-compose"]
    return run(base + ["--profile", "torrents"] + list(args))


def firewall_tool():
    """The active firewall: "firewalld", "ufw" or "none" (nothing to open)."""
    if have("firewall-cmd") and run(["firewall-cmd", "--state"], timeout=15)[0]:
        return "firewalld"
    if have("ufw"):
        ok, out = run(["ufw", "status"], timeout=15)
        if ok and "Status: active" in out:
            return "ufw"
    return "none"


def firewall(add, tool=None):
    tool = tool or firewall_tool()
    if tool == "none":
        return True, "no active firewall"
    ok_all = True
    out = []
    for port in PEER_PORTS:
        if tool == "firewalld":
            # Runtime only: a reboot always comes back closed.
            flag = "--add-port" if add else "--remove-port"
            ok, o = run(["firewall-cmd", "--zone=public", f"{flag}={port}"], timeout=30)
            ok_all = ok_all and (ok or "NOT_ENABLED" in o or "ALREADY_ENABLED" in o)
        else:
            # ufw rules persist; serve() closes the port again at boot.
            argv = ["ufw", "allow", port] if add else ["ufw", "delete", "allow", port]
            ok, o = run(argv, timeout=30)
            ok_all = ok_all and (ok or "Could not delete non-existent rule" in o)
        out.append(o)
    return ok_all, " ".join(out)


def port_open(tool=None):
    tool = tool or firewall_tool()
    if tool == "firewalld":
        return run(["firewall-cmd", "--zone=public", "--query-port=6881/tcp"], timeout=15)[0]
    if tool == "ufw":
        ok, out = run(["ufw", "status"], timeout=15)
        return ok and any(line.startswith("6881/tcp") and "ALLOW" in line for line in out.splitlines())
    return None


def container_state():
    ok, out = run(["docker", "inspect", "-f", "{{.State.Running}} {{.State.StartedAt}}", CONTAINER], timeout=20)
    if not ok:
        return False, None
    running, _, started = out.partition(" ")
    return running == "true", (started if running == "true" else None)


def webui_published():
    ok, out = run(["tailscale", "serve", "status", "--json"], timeout=20)
    if not ok:
        return None
    try:
        web = json.loads(out or "{}").get("Web") or {}
    except ValueError:
        return None
    return any(k.endswith(":" + WEBUI_PORT) for k in web)


def qb_status():
    running, started = container_state()
    tool = firewall_tool()
    return {"ok": True, "running": running, "startedAt": started,
            "portOpen": port_open(tool), "webUi": webui_published(), "firewall": tool}


def qb_start():
    ok, out = compose("up", "-d", "--no-build", CONTAINER)
    if not ok:
        return {"ok": False, "error": "Could not start qBittorrent", "detail": out}
    fw_ok, fw_out = firewall(True)
    ts_ok, ts_out = run(["tailscale", "serve", "--bg", f"--https={WEBUI_PORT}", WEBUI_TARGET], timeout=30)
    status = qb_status()
    status.update({"ok": True, "warnings": [w for w, good in
                                            (("firewall: " + fw_out, fw_ok), ("tailscale serve: " + ts_out, ts_ok))
                                            if not good]})
    return status


def qb_stop():
    run(["tailscale", "serve", f"--https={WEBUI_PORT}", "off"], timeout=30)
    firewall(False)
    ok, out = compose("stop", CONTAINER)
    status = qb_status()
    status["ok"] = ok and not status["running"]
    if not status["ok"]:
        status["error"] = "Could not stop qBittorrent"
        status["detail"] = out
    return status


HANDLERS = {"qb_start": qb_start, "qb_stop": qb_stop, "qb_status": qb_status}


def peer(conn):
    creds = conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i"))
    return struct.unpack("3i", creds)  # pid, uid, gid


def handle(conn):
    conn.settimeout(5)
    pid, uid, _gid = peer(conn)
    data = b""
    try:
        while b"\n" not in data and len(data) < 64:
            chunk = conn.recv(64)
            if not chunk:
                break
            data += chunk
    except socket.timeout:
        pass
    line = data.split(b"\n", 1)[0].decode("ascii", "replace").strip()
    if uid not in ALLOWED_UIDS:
        log(f"rejected uid={uid} pid={pid} command={line[:32]!r}")
        reply = {"ok": False, "error": "not allowed"}
    elif line not in COMMANDS:
        log(f"rejected unknown command from uid={uid} pid={pid}: {line[:32]!r}")
        reply = {"ok": False, "error": "unknown command"}
    else:
        log(f"{line} requested by uid={uid} pid={pid}")
        conn.settimeout(None)
        reply = HANDLERS[line]()
        log(f"{line} -> {'ok' if reply.get('ok') else 'failed'}")
    try:
        conn.sendall((json.dumps(reply) + "\n").encode())
    except OSError:
        pass


def serve():
    syslog.openlog("alpha-ctl")
    gid = grp.getgrnam(GROUP).gr_gid
    os.makedirs(SOCKET_DIR, exist_ok=True)
    os.chown(SOCKET_DIR, 0, gid)
    os.chmod(SOCKET_DIR, 0o750)
    if os.path.exists(SOCKET_PATH):
        os.unlink(SOCKET_PATH)
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    old = os.umask(0o117)
    srv.bind(SOCKET_PATH)
    os.umask(old)
    os.chown(SOCKET_PATH, 0, gid)
    os.chmod(SOCKET_PATH, 0o660)
    srv.listen(4)
    log(f"listening on {SOCKET_PATH} (group {GROUP})")
    # qBittorrent is off after a boot; make sure the peer port is too.
    if not container_state()[0]:
        firewall(False)
    while True:
        conn, _ = srv.accept()
        try:
            handle(conn)  # one at a time: start/stop never overlap
        except Exception as e:  # keep serving
            log(f"error: {e}")
        finally:
            conn.close()


def client(command):
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(240)
    s.connect(SOCKET_PATH)
    s.sendall((command + "\n").encode())
    data = b""
    while not data.endswith(b"\n"):
        chunk = s.recv(4096)
        if not chunk:
            break
        data += chunk
    print(data.decode().strip())
    return 0 if json.loads(data or b"{}").get("ok") else 1


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--client":
        sys.exit(client(sys.argv[2]))
    if len(sys.argv) == 1:
        serve()
    print(__doc__)
    sys.exit(2)
