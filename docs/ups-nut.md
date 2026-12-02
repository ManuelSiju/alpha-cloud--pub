# Optional: clean shutdown on UPS low battery (NUT)

Only if the server is on a USB UPS. Not installed by `make install`. `make doctor` shows "UPS shutdown (NUT)" as available once `upsmon`/`upsc` exist on the host.

Example files are in `server/config/nut/`. Config paths differ by distribution: `/etc/ups/` (Fedora, Rocky, openSUSE, Arch) or `/etc/nut/` (Debian, Ubuntu).

```bash
# 1. Install NUT
sudo dnf install -y nut              # Fedora; Rocky/Alma: enable EPEL first (see docs/rocky-linux.md)
sudo apt install -y nut              # Debian/Ubuntu
sudo pacman -S nut                   # Arch
sudo zypper install nut              # openSUSE

# 2. Configure (use /etc/nut on Debian/Ubuntu)
NUT=/etc/ups
sudo cp server/config/nut/ups.conf "$NUT/ups.conf"
sudo cp server/config/nut/upsmon.conf "$NUT/upsmon.conf"   # then set a password in it
echo 'MODE=standalone' | sudo tee "$NUT/nut.conf"
# and in $NUT/upsd.users:
#   [upsmon]
#     password = <the same password>
#     upsmon primary

# 3. Start and check
sudo systemctl enable --now nut-server nut-monitor   # unit names vary; see your distribution
upsc alpha@localhost                                 # shows battery charge
```

On low battery `upsmon` runs `shutdown -h`, so Docker stops the backend cleanly (SQLite in WAL mode is safe) and a backup in progress stops; its journal on the disk lets the next one continue.
