"""Tests for scripts/alpha-diskd.py: which disks are used, how, and what is refused."""
import importlib.util
import json
import os
import socket
import tempfile
import threading
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


def load(base):
    os.environ["ALPHA_DISK_BASE"] = base
    spec = importlib.util.spec_from_file_location("alpha_diskd", os.path.join(HERE, "..", "alpha-diskd.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def usb(name, fs, uuid, mountpoint=None, tran="usb", children=None):
    node = {"name": name, "path": f"/dev/{name}", "type": "disk", "tran": tran, "hotplug": tran == "usb",
            "fstype": None, "uuid": None, "label": None, "size": 1000, "model": "Passport", "vendor": "WD",
            "mountpoint": None, "children": children or []}
    if fs:
        node["children"].append({"name": name + "1", "path": f"/dev/{name}1", "type": "part", "fstype": fs,
                                 "uuid": uuid, "label": "BK", "size": 1000, "mountpoint": mountpoint})
    return node


class Disks(unittest.TestCase):
    def setUp(self):
        self.base = tempfile.mkdtemp()
        self.d = load(self.base)
        self.calls = []

        def fake_run(argv, timeout=120):
            self.calls.append(argv)
            if argv[0] == "getenforce":
                return True, "Disabled"
            return True, ""

        self.d.run = fake_run
        self.d.log = lambda m: None
        self.d.fstab_sources = lambda: {"UUID=fstab-uuid"}

    def test_caps_reports_missing_tools(self):
        self.d.have = lambda cmd: cmd in ("chattr", "mkfs.ext4")
        caps = self.d.cmd_caps({})
        self.assertTrue(caps["chattr"])
        self.assertFalse(caps["smartctl"])
        self.assertFalse(caps["nut"])
        self.assertEqual(caps["mkfs"], {"ext4": True, "exfat": False})
        self.assertFalse(caps["selinuxEnforcing"])

    def test_only_free_usb_filesystems_are_candidates(self):
        tree = [
            usb("sdb", "exfat", "AAAA-1111"),                       # a stick: yes
            usb("sda", "ext4", "cold-uuid", mountpoint="/srv/cold"),  # the server's own USB storage: never
            usb("sdc", "ext4", "fstab-uuid"),                       # listed in fstab: never
            usb("nvme0n1", "ext4", "root-uuid", tran="nvme"),       # internal: never
            usb("sdd", "iso9660", "cd"),                            # unsupported: no
        ]
        ids = [c["id"] for c in self.d.candidates(tree)]
        self.assertEqual(ids, ["AAAA-1111"])

    def test_long_lsblk_output_is_read_whole(self):
        # A server with LVM and several disks prints far more than 2000 characters.
        tree = [usb(f"sd{c}", None, None, tran="sata") for c in "acdefghijklmnopqrstu"]
        tree.append(usb("sdb", "vfat", "1A2B-3C4D"))
        out = json.dumps({"blockdevices": tree})
        self.assertGreater(len(out), 4000)

        class P:
            returncode = 0
            stdout = out
            stderr = ""
        real = self.d.subprocess.run
        self.d.subprocess.run = lambda *a, **k: P()
        try:
            self.d.fstab_sources = lambda: set()
            ids = [c["id"] for c in self.d.candidates()]
            # The old way (run(), last 2000 characters) could not parse it.
            tail = out[-2000:]
            with self.assertRaises(ValueError):
                json.loads(tail)
        finally:
            self.d.subprocess.run = real
        self.assertEqual(ids, ["1A2B-3C4D"])

    def _disk(self, device):
        return {"id": "54FD-E49C", "device": device, "fstype": "vfat", "label": "USB STICK",
                "size": 1000, "model": "Realtek RTL9210 NVME", "disk": device[:-1]}

    def test_dead_mount_left_by_a_restart_is_replaced(self):
        # Helper restarted, disk pulled out and plugged back in as sdc: the old
        # read-only mount of sdb is still in the folder.
        mp = os.path.join(self.base, "disks", "54FD-E49C")
        self.d.candidates = lambda tree=None: [self._disk("/dev/sdc1")]
        self.d.our_mounts = lambda: {mp: ("/dev/sdb1", ["ro", "nosuid"])}
        self.d.rescan()
        self.assertIn(["umount", "-l", mp], self.calls)
        mount = next(a for a in self.calls if a[0] == "mount")
        self.assertEqual(mount[-2:], ["/dev/sdc1", mp])
        self.assertEqual(self.d.mounted["54FD-E49C"]["device"], "/dev/sdc1")

    def test_restart_keeps_a_live_mount_and_its_plug_in_time(self):
        mp = os.path.join(self.base, "disks", "54FD-E49C")
        os.makedirs(os.path.dirname(self.d.STATE_PATH), exist_ok=True)
        with open(self.d.STATE_PATH, "w") as f:
            json.dump({"54FD-E49C": 1234}, f)
        self.d.candidates = lambda tree=None: [self._disk("/dev/sdc1")]
        self.d.our_mounts = lambda: {mp: ("/dev/sdc1", ["ro", "noexec"])}
        self.d.rescan()
        self.assertFalse(any(a[0] in ("mount", "umount") for a in self.calls))
        self.assertEqual(self.d.mounted["54FD-E49C"]["mountedAt"], 1234)  # not announced again

    def test_out_and_back_in_while_tracked_mounts_the_new_device(self):
        mp = os.path.join(self.base, "disks", "54FD-E49C")
        self.d.mounted["54FD-E49C"] = {**self._disk("/dev/sdb1"), "mountpoint": mp, "mountedAt": 1, "rw": False}
        self.d.candidates = lambda tree=None: [self._disk("/dev/sdc1")]
        self.d.our_mounts = lambda: {}
        self.d.rescan()
        self.assertIn(["umount", "-l", mp], self.calls)
        self.assertEqual(self.d.mounted["54FD-E49C"]["device"], "/dev/sdc1")

    def test_mounts_are_read_only_noexec_nosuid_nodev(self):
        dev = {"id": "AAAA-1111", "device": "/dev/sdb1", "fstype": "exfat"}
        self.d.do_mount(dev)
        argv = next(a for a in self.calls if a[0] == "mount")
        opts = argv[argv.index("-o") + 1].split(",")
        self.assertEqual(opts[:4], ["ro", "noexec", "nosuid", "nodev"])
        self.assertIn("uid=1001", opts)
        self.assertTrue(argv[-1].startswith(os.path.join(self.base, "disks")))

    def test_lock_only_inside_the_backup_folder(self):
        mp = os.path.join(self.base, "disks", "X")
        os.makedirs(os.path.join(mp, "Alpha Cloud Backup", "mom"))
        good = os.path.join(mp, "Alpha Cloud Backup", "mom", "a.jpg")
        open(good, "w").close()
        open(os.path.join(mp, "outside.txt"), "w").close()
        os.symlink("/etc/passwd", os.path.join(mp, "Alpha Cloud Backup", "link"))
        self.d.mounted["X"] = {"id": "X", "fstype": "ext4", "mountpoint": mp, "rw": True, "device": "/dev/sdb1"}
        self.assertEqual(self.d.cmd_lock({"disk": "X", "path": "Alpha Cloud Backup/mom/a.jpg"}), {"ok": True, "locked": True})
        for bad in ("outside.txt", "Alpha Cloud Backup/../outside.txt", "Alpha Cloud Backup/link", "/etc/passwd", ""):
            with self.assertRaises((ValueError, OSError)):
                self.d.cmd_lock({"disk": "X", "path": bad})
        self.assertEqual(sum(1 for a in self.calls if a[0] == "chattr"), 1)

    def test_unknown_disks_and_commands_are_refused(self):
        with self.assertRaises(ValueError):
            self.d.need({"disk": "../../etc"})
        with self.assertRaises(ValueError):
            self.d.need({"disk": "missing"})
        a, b = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        self.d.ALLOWED_UIDS = {os.getuid()}
        t = threading.Thread(target=self.d.handle, args=(a,))
        t.start()
        b.sendall(json.dumps({"cmd": "format", "disk": "X", "fstype": "ext4", "extra": "rm -rf"}).encode() + b"\n")
        reply = json.loads(b.recv(4096))
        t.join(5)
        self.assertEqual(reply["error"], "unknown command")
        a2, b2 = socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM)
        t = threading.Thread(target=self.d.handle, args=(a2,))
        t.start()
        b2.sendall(b'{"cmd": "rescan"}\n')
        reply = json.loads(b2.recv(4096))
        t.join(5)
        if os.getuid() != 0:
            self.assertEqual(reply["error"], "not allowed")  # rescan is for udev (root) only
        for s in (a, b, a2, b2):
            s.close()

    def test_format_refuses_non_candidates_and_odd_types(self):
        self.d.mounted["X"] = {"id": "X", "fstype": "exfat", "mountpoint": "/x", "rw": False, "device": "/dev/sda1"}
        self.d.candidates = lambda tree=None: []
        with self.assertRaises(ValueError):
            self.d.cmd_format({"disk": "X", "fstype": "xfs"})
        with self.assertRaises(ValueError):
            self.d.cmd_format({"disk": "X", "fstype": "ext4"})
        self.assertFalse(any(a[0].startswith("mkfs") for a in self.calls))


if __name__ == "__main__":
    unittest.main()
