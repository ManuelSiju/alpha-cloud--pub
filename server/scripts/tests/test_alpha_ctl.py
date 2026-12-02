"""Tests for scripts/alpha-ctl.py: only the three exact commands run; nothing else."""
import importlib.util
import json
import os
import socket
import tempfile
import threading
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))


def load():
    spec = importlib.util.spec_from_file_location("alpha_ctl", os.path.join(HERE, "..", "alpha-ctl.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class Protocol(unittest.TestCase):
    def setUp(self):
        self.ctl = load()
        self.calls = []
        self.ctl.HANDLERS = {name: (lambda n=name: self.calls.append(n) or {"ok": True, "did": n})
                             for name in self.ctl.COMMANDS}
        self.ctl.ALLOWED_UIDS = {os.getuid()}
        self.ctl.log = lambda msg: self.calls.append(("log", msg))

    def ask(self, payload):
        a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        t = threading.Thread(target=self.ctl.handle, args=(a,))
        t.start()
        b.sendall(payload)
        b.shutdown(socket.SHUT_WR)
        data = b.recv(4096)
        t.join(5)
        a.close()
        b.close()
        return json.loads(data)

    def test_exact_commands_run(self):
        for cmd in ("qb_start", "qb_stop", "qb_status"):
            self.assertEqual(self.ask(cmd.encode() + b"\n")["did"], cmd)
        self.assertEqual([c for c in self.calls if isinstance(c, str)], ["qb_start", "qb_stop", "qb_status"])

    def test_anything_else_is_rejected_and_logged(self):
        for bad in (b"qb_start now\n", b"qb_start;rm -rf /\n", b"QB_START\n", b"rm -rf /\n", b"\n", b"x" * 500):
            reply = self.ask(bad)
            self.assertFalse(reply["ok"])
            self.assertEqual(reply["error"], "unknown command")
        self.assertFalse([c for c in self.calls if isinstance(c, str)])
        self.assertTrue(any(isinstance(c, tuple) and "rejected" in c[1] for c in self.calls))

    def test_other_users_are_rejected(self):
        self.ctl.ALLOWED_UIDS = {999999}
        reply = self.ask(b"qb_status\n")
        self.assertEqual(reply, {"ok": False, "error": "not allowed"})


class Commands(unittest.TestCase):
    def setUp(self):
        self.ctl = load()
        self.argvs = []

        def fake_run(argv, timeout=180):
            self.argvs.append(argv)
            if argv[:2] == ["docker", "inspect"]:
                return True, "false "
            if argv[:3] == ["tailscale", "serve", "status"]:
                return True, json.dumps({"Web": {}})
            return True, ""

        self.ctl.run = fake_run
        self.ctl.have = lambda cmd: True

    def test_start_and_stop_use_fixed_argv_without_a_shell(self):
        self.ctl.qb_start()
        self.ctl.qb_stop()
        for argv in self.argvs:
            self.assertIsInstance(argv, list)
            self.assertNotIn("sh", argv[0])
        flat = [" ".join(a) for a in self.argvs]
        self.assertIn("firewall-cmd --zone=public --add-port=6881/tcp", flat)
        self.assertIn("firewall-cmd --zone=public --remove-port=6881/udp", flat)
        self.assertIn("tailscale serve --bg --https=8443 http://127.0.0.1:8090", flat)
        self.assertIn("tailscale serve --https=8443 off", flat)
        self.assertTrue(any(a.endswith("up -d --no-build qbittorrent") for a in flat))
        self.assertTrue(any(a.endswith("stop qbittorrent") for a in flat))

    def test_ufw_is_used_when_firewalld_is_absent(self):
        def fake_run(argv, timeout=180):
            self.argvs.append(argv)
            if argv[:2] == ["ufw", "status"]:
                return True, "Status: active"
            if argv[:2] == ["docker", "inspect"]:
                return True, "false "
            return True, ""
        self.ctl.run = fake_run
        self.ctl.have = lambda cmd: cmd != "firewall-cmd"
        self.ctl.qb_start()
        self.ctl.qb_stop()
        flat = [" ".join(a) for a in self.argvs]
        self.assertIn("ufw allow 6881/tcp", flat)
        self.assertIn("ufw delete allow 6881/udp", flat)
        self.assertEqual(self.ctl.qb_status()["firewall"], "ufw")

    def test_no_firewall_is_fine(self):
        self.ctl.have = lambda cmd: cmd not in ("firewall-cmd", "ufw")
        self.assertEqual(self.ctl.firewall(True), (True, "no active firewall"))
        status = self.ctl.qb_status()
        self.assertEqual((status["firewall"], status["portOpen"]), ("none", None))

    def test_socket_permissions(self):
        d = tempfile.mkdtemp()
        with mock.patch.dict(os.environ, {"ALPHA_CTL_DIR": d}):
            ctl = load()
        ctl.GROUP = __import__("grp").getgrgid(os.getgid()).gr_name
        with mock.patch.object(ctl.os, "chown"), mock.patch.object(ctl.socket.socket, "accept", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                ctl.serve()
        self.assertEqual(oct(os.stat(ctl.SOCKET_PATH).st_mode & 0o777), "0o660")
        self.assertEqual(oct(os.stat(d).st_mode & 0o777), "0o750")


if __name__ == "__main__":
    unittest.main()
