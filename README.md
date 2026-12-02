# Alpha Cloud

A private photo, video and file cloud for a family. The server runs on a computer at home; an Android app connects to it over [Tailscale](https://tailscale.com). Nothing is stored with Google, Apple or anyone else.

- Uploads that resume after lost connections, folders, a shared Family Stash, search
- People (face grouping), Recycle Bin, Activity Log, PIN-protected public share links
- Optional on a Linux home server: two-tier storage, plug-in USB disks (browse, import, back up), SMART health, a qBittorrent on/off switch, UPS shutdown

## Repository layout

```
server/   Node.js backend (Docker), installer and Linux host helpers   -> server/README.md
app/      React Native Android app                                     -> app/README.md
docs/     Guides: family members, Tailscale access rules, Rocky Linux, UPS
Makefile  Pass-through: make server-<target>, make app-<target>
```

## How it works

```
 Phone                                Home server
 ┌──────────────────┐   Tailscale    ┌────────────────────────────────────────────┐
 │ Tailscale app    │  (encrypted,   │ tailscale serve (HTTPS, adds who you are)  │
 │ Alpha Cloud app  │ ─private──────▶│        │                                   │
 └──────────────────┘   network)     │        ▼  127.0.0.1:3000                   │
                                     │ Alpha Cloud backend (Docker)  ── core      │
                                     │        │            ╲                      │
                                     │        ▼             ╲ optional, Linux     │
                                     │ STORAGE_HOT           alpha-diskd,         │
                                     │ (+ STORAGE_COLD)      alpha-ctl helpers    │
                                     └────────────────────────────────────────────┘
```

- **Identity:** there are no accounts or passwords. `tailscale serve` adds each person's verified Tailscale login to every request; the backend trusts those headers only from `tailscale serve`'s own connection. Each person also sets a 4-digit app PIN, which the server requires.
- **Core:** the backend container, SQLite and the storage folders. Runs on any Docker host.
- **Storage:** `STORAGE_HOT` holds new uploads, thumbnails and caches. `STORAGE_COLD` is optional: with a second disk, files older than `ARCHIVE_AFTER_DAYS` move there (`TIERING_ENABLED`, on by default). With one path, everything stays on one disk.
- **Host extras (Linux only, optional):** two small root helpers on the host, reached through Unix sockets: `alpha-diskd` (USB disks, SMART, formatting, LUKS) and `alpha-ctl` (qBittorrent on/off, torrent port in the firewall). The server checks at startup what this machine supports and reports it at `GET /api/v1/system/capabilities`; the app hides anything that isn't there, and those routes answer `501 Not available on this server`.

## Quick start

Any machine with Docker (Linux, macOS, or Windows with WSL). This runs the core on `127.0.0.1` only, in **loopback-only dev mode**: no Tailscale, and every request is one local admin user. Use it to try Alpha Cloud or to develop; never put real family data on it.

```bash
cd server
make quickstart
```

It creates a development `server/backend/.env` (random secrets, `NODE_ENV=development`, `DEV_AUTH_BYPASS=true`, face recognition off), builds the image (10 to 30 minutes the first time), starts it with data in Docker volumes (one storage path, tiering off) and waits until `http://127.0.0.1:3000/health` answers.

```bash
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/api/v1/system/capabilities   # what this server supports
```

**Connect the app** (a debug build, see [app/README.md](app/README.md#run-in-development)) from an Android emulator or a USB phone:

```bash
adb reverse tcp:3000 tcp:3000
```

In the app, type the server address `http://localhost:3000` and create a PIN.

Stop it with `docker compose -f docker-compose.yml -f docker-compose.quickstart.yml down` (add `-v` to delete its data).

## Home server setup (Linux)

For real use: an always-on Linux machine, Tailscale for the phones, and optionally a second disk and the host extras. The installer does every step below, checks each one, and can be re-run safely.

**You need:** a 64-bit Linux machine (x86_64 for face recognition), 4 GB RAM or more, Docker-capable, with `git` and `make`; a free [Tailscale](https://tailscale.com) account; an Android phone per person.

### 1. Storage

One disk is enough. Pick a folder for `STORAGE_HOT` (default `/srv/alpha-cloud/hot`). For a second disk (for example a big HDD next to a fast SSD), format and mount it yourself, add it to `/etc/fstab` with `nofail`, and use a folder on it as `STORAGE_COLD`. The installer never formats or mounts disks.

### 2. Install

```bash
sudo mkdir -p /opt/alpha-cloud && sudo chown "$USER": /opt/alpha-cloud
# put this repository in /opt/alpha-cloud (git clone <your copy> /opt/alpha-cloud)
cd /opt/alpha-cloud/server
make install                                           # one storage path
make install STORAGE_HOT=/srv/fast STORAGE_COLD=/srv/big   # or two
```

What it does, in order (`make <step>` runs one):

| Step | What happens |
|------|--------------|
| `preflight` | CPU, memory, free space, ports 3000/8090; prints the package manager, firewall and SELinux mode it found |
| `deps` | git, curl, sqlite, python3, openssl via **dnf, apt, pacman or zypper**; Docker and Compose from distro packages (Docker's signed repo on RHEL-like systems); optional extras smartmontools and exfatprogs |
| `tailscale` | Installs Tailscale from its signed package repository (no `curl \| sh`), logs the machine in (prints a link) |
| `storage` | Creates the folders, owned by the app user (UID 1001); saves paths to `server/.env` |
| `firewall` | firewalld or ufw: trusts `tailscale0`, keeps the torrent port closed. Nothing to do without either (the API listens on 127.0.0.1 only) |
| `env` | `server/backend/.env` with random secrets; `ADMIN_EMAILS` = the Tailscale login of the machine's owner |
| `models` | Face recognition model files (checked by size) |
| `ctl` | Host extras, only with systemd: installs `alpha-diskd` and `alpha-ctl`, the udev rule, and enables `docker-compose.extras.yml`. Without systemd it says so and skips; the core is unaffected |
| `deploy` | Builds and starts the containers; rolls back to the last healthy image if the new one fails its health check |
| `serve` | `tailscale serve` on HTTPS 443, then tests the address |
| `cron` | Nightly database backup |

SELinux labels (`:z` on volumes, a container context on disk mounts) are applied only when SELinux is **enforcing**.

### 3. Tailscale

In the Tailscale admin console: enable **MagicDNS** and **HTTPS certificates** (the installer tells you if they're missing, then run `make serve`). Invite each family member. Restricting what family devices can reach is recommended: see [docs/tailscale-acl.md](docs/tailscale-acl.md).

### 4. Check, and see which extras work here

```bash
make doctor
```

It checks containers, health, storage, Tailscale, secrets and backups, then lists each host extra as **available** or **not available, and why**: tiering, plug-in disks, disk format, file lock (`chattr`), SMART, LUKS backup disks, UPS shutdown (NUT), qBittorrent switch, torrent port switch.

### 5. App and family

Build the APK once ([app/README.md](app/README.md)) and send it to the family together with the server address `make install` printed (`<machine>.<tailnet>.ts.net`). Family members follow [docs/family-guide.md](docs/family-guide.md).

Everyday operations (update, backup, restore, PIN reset, public share links, qBittorrent) are in [server/README.md](server/README.md).

## Which operating system

| Where | What works | Notes |
|-------|-----------|-------|
| **Linux with systemd** (Ubuntu, Debian, Linux Mint, Fedora, Rocky/Alma/RHEL, Arch, openSUSE) | Everything: `make install`, Tailscale, host extras | Recommended for a home server. The installer picks **dnf, apt, pacman or zypper** itself. Choose an LTS / long-supported release (Ubuntu LTS, Debian stable, Rocky/Alma 9) so it can run for years with only security updates. |
| Linux without systemd (Alpine, Devuan, …) | Core only | Host extras (plug-in disks, qBittorrent switch) are skipped; `make doctor` says why. |
| Raspberry Pi / ARM64 Linux | Core, host extras (not tested) | Face recognition needs x86_64: set `FACE_RECOGNITION=false` in `server/backend/.env` (`make preflight` warns about it). |
| macOS, Windows (WSL) | `make quickstart` only | Dev mode on 127.0.0.1, one local user. Not for family data. |

Other things to pick when installing the OS:

- **64-bit**, 4 GB RAM or more, and the machine set to power on after a power cut (BIOS: "Restore on AC power loss").
- **A server or minimal install is enough**; no desktop needed. Enable SSH so you can manage it from another computer.
- **Storage folders on a Linux filesystem** (ext4, XFS or Btrfs). Not NTFS or exFAT: they lose file ownership (the app runs as UID 1001) and `chattr` file locks. exFAT/NTFS are fine for *plug-in backup disks*.
- **Give `/` or the data disk enough room.** Some installers (Rocky, Fedora) give `/` only ~70 GB; see [docs/rocky-linux.md](docs/rocky-linux.md#partitions).
- SELinux (Rocky, Fedora, RHEL) and AppArmor (Ubuntu, Debian) can stay on; the installer handles SELinux labels.

## Moving to another OS or machine

Switching the OS is safe. Nothing in the data depends on the distribution: the database stores paths *inside the container* (`/app/storage/...`), not host paths, and the container is the same everywhere. What you must carry over:

| Keep | Where | Why |
|------|-------|-----|
| Photos and files | `STORAGE_HOT` and `STORAGE_COLD` (see `server/.env`) | The library itself |
| Database, logs, backups, face models | `ALPHA_DATA` (default `/var/lib/alpha-cloud`) | File list, people, folders, PINs, activity |
| **`server/backend/.env`** | In the repository | **Holds `PIN_SALT`, `SESSION_SECRET`, `SHARE_SECRET`.** Lose it and every PIN stops working, everyone is logged out, and public share links break. |
| `server/.env` | In the repository | Storage paths; easy to re-create with `make install STORAGE_HOT=… STORAGE_COLD=…` |
| LUKS key file (if used) | `BACKUP_DISK_KEY`, default `/opt/alpha-cloud/secrets/backup-disk.key` | Without it, encrypted backup disks can't be opened |

> **Warning:** reinstalling the OS on the system disk erases everything on it. If `STORAGE_HOT`, `ALPHA_DATA` or `/opt/alpha-cloud` are on that disk (the defaults are), copy them to another disk **before** you reinstall, and check the copy.

### Steps

1. **On the old system**, take a fresh database backup and stop the server so nothing changes during the copy:

   ```bash
   cd /opt/alpha-cloud/server
   make backup
   docker compose down
   ```

2. **Copy the data** to an external disk or straight to the new machine. Keep ownership (UID 1001) with `--numeric-ids`:

   ```bash
   sudo rsync -aHAX --numeric-ids /srv/alpha-cloud/      /mnt/usb/alpha-cloud/storage/
   sudo rsync -aHAX --numeric-ids /var/lib/alpha-cloud/  /mnt/usb/alpha-cloud/data/
   sudo cp /opt/alpha-cloud/server/backend/.env /opt/alpha-cloud/server/.env /mnt/usb/alpha-cloud/
   ```

   (Use your own paths from `server/.env`. With separate data disks that you keep, only `ALPHA_DATA` and the two `.env` files need copying.)

3. **Install the new OS**, then `git`, `make`, and this repository in `/opt/alpha-cloud` (as in [Install](#2-install)). If you reuse data disks, mount them again at the **same** folders and add them to `/etc/fstab` with `nofail`.

4. **Put the data back before installing**, so the installer keeps it instead of creating new secrets:

   ```bash
   sudo rsync -aHAX --numeric-ids /mnt/usb/alpha-cloud/storage/ /srv/alpha-cloud/
   sudo rsync -aHAX --numeric-ids /mnt/usb/alpha-cloud/data/    /var/lib/alpha-cloud/
   cp /mnt/usb/alpha-cloud/.env /opt/alpha-cloud/server/backend/.env   # the backend/.env copy
   ```

5. **Tailscale: keep the same address.** In the Tailscale admin console, **remove the old machine** first, then give the new one the same hostname (`sudo hostnamectl set-hostname <old-name>`). Otherwise Tailscale names it `<old-name>-1` and every phone needs the new address.

6. **Run the installer** with the same paths, then check:

   ```bash
   cd /opt/alpha-cloud/server
   make install STORAGE_HOT=/srv/alpha-cloud ALPHA_DATA=/var/lib/alpha-cloud   # add STORAGE_COLD=… if you had two
   make doctor
   ```

   It keeps the existing `backend/.env`, fixes folder ownership, applies SELinux labels if the new OS enforces them, and runs any database migrations.

7. Open the app on a phone: photos, folders and the PIN should all be there. If the address changed, each person changes it in the app: **Account & Settings → Server address**.

### What can go wrong

| Problem | Cause | Fix |
|---------|-------|-----|
| Everyone's PIN is "wrong" | New `backend/.env` was generated (new `PIN_SALT`) | Put the old `backend/.env` back, `make restart`. Without it: `make reset-pin EMAIL=them@example.com` for each person |
| Photos listed but don't open | Storage mounted at a different folder, or copied without `--numeric-ids` | Fix the path in `server/.env` or run `make storage` (re-applies ownership), then `make restart` |
| "Permission denied" in logs on Rocky/Fedora | SELinux labels missing on copied folders | `make storage`, then `make restart` |
| Phones can't connect | Tailscale address changed (`-1` suffix) or HTTPS not enabled for the new machine | Rename as in step 5, then `make serve` |
| Plug-in disks / qBittorrent switch gone | New OS has no systemd, or `make ctl` didn't run | `make doctor` shows the reason |
| qBittorrent settings reset | Its config lives in a Docker volume, not copied | Set it up again in its web UI |
| UPS shutdown stops working | NUT config is per-OS (`/etc/nut` vs `/etc/ups`) | Redo [docs/ups-nut.md](docs/ups-nut.md) |

Moving between architectures (x86_64 → ARM) works the same way, but set `FACE_RECOGNITION=false` in `backend/.env` first; existing face groups stay in the database.

## Tested on

Only what was actually run for this release:

| What | Where | Result |
|------|-------|--------|
| Backend tests (Jest, 157), host helper tests (Python unittest, 17) | Linux Mint 22.3 (Ubuntu 24.04 base), Node.js 24.15, Python 3.12 | pass |
| `make quickstart`: image build, one storage path, tiering off, no host helpers; `/health`, `/system/capabilities`, PIN setup, resumable upload, thumbnail, 501 on disk and torrent routes | Same machine, Docker 29.1, docker-compose 1.29 | pass |
| `make doctor` without sudo: not-installed machine, and two paths on one filesystem (lists each host extra with its reason) | Same machine | pass |
| App typecheck, lint, tests (64), debug APK build | Same machine, JDK 17, Android SDK 34 | pass |
| Debug app on an Android emulator against the quickstart server: connect, PIN, Home, Menu (Disks hidden), Admin Panel (qBittorrent hidden, no archive warning) | Android emulator (x86_64), `adb reverse` | pass |

Not tested in this release: `make install` on any distribution, the host extras (alpha-diskd, alpha-ctl) on real hardware, macOS or Windows Docker hosts. Notes from earlier use on Rocky Linux 9 are in [docs/rocky-linux.md](docs/rocky-linux.md).

## Development

```bash
make server-check     # backend syntax + tests, host helper tests
make app-check        # typecheck, lint, tests
make help             # all pass-through targets
```

CI (`.github/workflows/`) runs the server and app workflows only when files under `server/` or `app/` change.

## License

[MIT](LICENSE) © Manuel Siju (aka x3alpha). The bundled Inter font is under the SIL Open Font License (`Inter-LICENSE.txt`).
