# Alpha Cloud server

The backend (Node.js in Docker), its installer (`make`, logic in `scripts/alpha.sh`) and the optional Linux host helpers (`scripts/alpha-diskd.py`, `scripts/alpha-ctl.py`).

- **Try it / develop:** `make quickstart` on any machine with Docker. See [Quick start](../README.md#quick-start).
- **Home server:** `make install` on Linux. See [Home server setup](../README.md#home-server-setup-linux), and [docs/rocky-linux.md](../docs/rocky-linux.md) for Rocky Linux specifics.
- **Family members:** [docs/family-guide.md](../docs/family-guide.md).

Run `make` on its own for every command. Each run is logged to `logs/`; only one `make` runs at a time.

## Files

| File | What it is |
|------|------------|
| `docker-compose.yml` | The core: backend (and qBittorrent, off by default). Runs on any Docker host |
| `docker-compose.extras.yml` | Linux host extras: helper sockets and plug-in disk mounts. Added by `make` once `make ctl` has run |
| `docker-compose.quickstart.yml` | `make quickstart`: data in Docker volumes, one storage path |
| `.env` (not in git) | Written by `make`: `STORAGE_HOT`, `STORAGE_COLD`, `STORAGE_LAYOUT`, `ALPHA_DATA`, `ALPHA_CTL_GID`, `VOLUME_OPT`, `TZ` |
| `backend/.env` (not in git) | Secrets and preferences, from `backend/.env.example` (`make env`) |

## Host extras

Everything below is optional and Linux-only. The server detects at startup what is there and reports it at `GET /api/v1/system/capabilities` (each item `{ available, reason }`); the app hides what is missing and the matching routes answer `501 Not available on this server`. `make doctor` lists the same items with the reason.

| Capability | Needs | Without it |
|------------|-------|------------|
| `tiering` | `STORAGE_COLD` on a different filesystem than `STORAGE_HOT`, `TIERING_ENABLED=true` | Everything stays in hot storage |
| `plugInDisks` | `alpha-diskd` (systemd, `make ctl`); udev for instant detection (else a 3 s rescan) | No Disks screen; `/disks/:id/...` answer 501 |
| `diskFormat` | `mkfs.ext4` and/or `mkfs.exfat` (exfatprogs) on the host | No Format button; 501 |
| `fileLock` | `chattr` (e2fsprogs) | Backed-up files are made read-only but not immutable |
| `smart` | `smartctl` (smartmontools) | No SMART warning on the health card |
| `luks` | `BACKUP_DISK_LUKS=true`, `cryptsetup`, a 0600 key file at `BACKUP_DISK_KEY` | Encrypted backup disks stay locked and are ignored |
| `ups` | NUT (`upsmon`/`upsc`), see [docs/ups-nut.md](../docs/ups-nut.md) | No clean shutdown on power loss |
| `qbittorrentSwitch` | `alpha-ctl` (systemd, `make ctl`) | No qBittorrent section; `/torrents` and switching answer 501 |
| `firewallSwitch` | `alpha-ctl` plus an active firewalld or ufw | Nothing to open: port 6881 is reachable only if no firewall blocks it |

SELinux: `make` adds `:z` volume labels and a container context to disk mounts only when SELinux is **enforcing**.

### OS- and distro-specific pieces

All of them are optional or detected; the core needs only Docker.

| Piece | Where | Handling |
|-------|-------|----------|
| Package managers dnf / apt / pacman / zypper | `make deps` | Detected; Docker and Tailscale from distro packages or their signed repos, never `curl \| sh` |
| firewalld / ufw | `make firewall`, `alpha-ctl` | Detected; none is fine |
| SELinux (`:z`, mount `context=`) | compose `VOLUME_OPT`, `alpha-diskd` | Only when enforcing |
| systemd units (`alpha-ctl`, `alpha-diskd`, `alpha-disk-scan`) | `config/systemd/` | Installed by `make ctl` only with systemd; otherwise extras stay off |
| udev rule | `config/udev/` | Installed when `udevadm` exists |
| `chattr`, `smartctl`, `cryptsetup`/LUKS, `mkfs.*`, NUT | `alpha-diskd` | Reported by its `caps` command |
| `findmnt`, `lsblk`, LVM (`vgs`) | `make doctor`, `make hot-space` | Checks skipped when missing |
| `/run/alpha-cloud/...` sockets and mounts | `docker-compose.extras.yml` | Only used with the extras file |
| Storage paths | `.env` | `STORAGE_HOT` (+ optional `STORAGE_COLD`); no fixed mount points |

## Everyday tasks

Run these in the `server/` folder of your copy (for example `/opt/alpha-cloud/server`).

| Task | Command |
|------|---------|
| Is everything OK? | `make doctor` |
| Is it running? | `make status` |
| Follow the logs | `make logs` (Ctrl+C to stop) |
| Update to the newest version | `make update` |
| Undo the last update | `make rollback` |
| Hot storage is on a small system partition (once, after install) | `make hot-space` |
| Which optional features work on this machine | `make doctor` (end of its output) |
| Back up the database now | `make backup` |
| Put a database backup back | `make restore`, then `make restore FILE=database_….db.gz` |
| List users | `make users` |
| Make someone admin | In the app: Admin Panel → Users → tap them → **Make admin**. Or `make admin EMAIL=them@example.com` |
| Clear a forgotten PIN | `make reset-pin EMAIL=them@example.com` |
| Stop / start / restart | `make stop` / `make start` / `make restart` |

### Update to a new version

```bash
make update
```

This checks for uncommitted local changes, backs up the database, pulls the new code (`--ff-only`), then **re-runs itself with the new script** so new steps apply in the same update. That second half keeps the "one make at a time" lock. It adds any new settings to `backend/.env` (it never changes existing ones), reinstalls the host helpers (`make ctl`) and rebuilds. If the new version doesn't pass its health check, it rolls back to the previous version **and** the previous code automatically.

> **Updating a server installed before automatic admin existed:** that first `make update` still runs the old script, so it can't fill in `ADMIN_EMAILS`. Afterwards, run `make env` and then `make restart` once, or simply `make admin EMAIL=you@example.com`.

### Back up

The database (accounts, file list, PINs, face groups) is small. `make install` schedules a backup every night at 02:00. Run one now with:

```bash
make backup
```

Backups go to `/var/lib/alpha-cloud/backups` and are kept for 7 days.

To put one back (bad data after an update, accidental mass delete):

```bash
make restore                                       # lists backups, newest first
make restore FILE=database_20261027_020000.db.gz   # checks it, asks for "yes"
```

It checks the backup (gzip and SQLite integrity), keeps the current database as `database.before-restore-<date>.db`, restarts, and automatically puts the previous database back if the server doesn't come up healthy. Files uploaded after that backup stay on disk but are no longer listed.

> The photos and files themselves live in `STORAGE_HOT` (and `STORAGE_COLD`), see `server/.env`. Copy those folders and `backend/.env` to an external disk regularly. A backup on the same machine does not protect against a dead disk.

### Someone forgot their PIN

```bash
make reset-pin EMAIL=them@example.com
```

They create a new PIN the next time they open the app. This also clears any PIN lockout. An admin can also do this through the API with `POST /api/v1/users/<id>/reset-pin`.

### Give someone more storage

```bash
docker exec alpha-cloud-backend sqlite3 /app/data/database.db "UPDATE users SET storage_quota_gb=200 WHERE id=3;"
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| App says "Cannot reach the server" | Open the Tailscale app on the phone and check it says **Connected**. Check the address has no typo. On the server, run `docker compose ps` and `tailscale status`. |
| App says "Tailscale did not say who you are" | The address is wrong. Use the `…ts.net` address `make serve` printed, not a `100.x.x.x` IP or `:3000`. |
| `make serve` fails with an HTTPS error | HTTPS certificates are not enabled for the tailnet: Tailscale admin console → DNS → enable MagicDNS and HTTPS, then `make serve`. |
| Backend keeps restarting | Run `make logs`. "Refusing to start: set real values…" means `make env` was skipped. |
| "Permission denied" errors in logs | Run `make storage` again (folders must belong to UID 1001). With SELinux enforcing, `server/.env` must have `VOLUME_OPT=:z`; `make storage` writes it. |
| The build fails during `npm ci` | Usually a network hiccup. The build retries 3 times; just run `make install` again. |
| Something is wrong and you don't know what | Run `make doctor`. It checks everything and says what to fix. |
| "Another Alpha Cloud make command is already running" | Wait for the other command to finish. The lock is released automatically when it exits. If none seems to be running, run `fuser -v .alpha.lock` to see which process holds it, and stop that process. |
| qBittorrent web UI shows only "Unauthorized" | It rejects requests through `tailscale serve`. Run `make qb-webui`, then reload the page. (`make install` does this automatically.) |
| Torrents don't download, or qBittorrent rejects the login | Run `make qb-webui`. |
| Faces are never grouped | Run `make models`, check `FACE_RECOGNITION=true` in `backend/.env`, then `make restart`. The logs should say "Face recognition models loaded". |
| No **Admin** section in the app's Menu | You are not admin yet: check `ADMIN_EMAILS` in `backend/.env`, or run `make admin EMAIL=you@example.com`. `make doctor` warns when nobody is admin. |
| App warns "Archive disk not detected" | `STORAGE_COLD` is on the same filesystem as `STORAGE_HOT`: the second disk isn't mounted. Mount it (with `nofail` in `/etc/fstab`), or set `STORAGE_COLD` equal to `STORAGE_HOT` in `server/.env` for one path; then `make restart`. |
| App shows far less space than the disks | Hot storage is on a small system partition while a big `/home` partition on the same disk is unused (some installers do this). Run `make hot-space` (safe, keeps everything); `make doctor` points this out. |
| No Disks / qBittorrent in the app | That host extra isn't available on this server. `make doctor` says why (usually: no systemd, or `make ctl` not run). |
| Disk plugged in, nothing in the app | The app only receives notifications while it is open (toast + bell). `sudo /usr/bin/python3 -I /usr/local/lib/alpha-cloud/alpha-diskd.py --client list` shows what the helper mounted; `journalctl -u alpha-diskd -n 20` says why not. |
| Helper log: `unknown filesystem type 'ntfs'` | The host kernel has no NTFS driver (for example Rocky Linux). Use exFAT or ext4 backup disks. |
| Disk listed, but every folder looks empty | `findmnt /run/alpha-cloud/disks/<id>` must show the disk on the host. Run `make ctl` (the unit must not have a private mount namespace). |
| Photo has no preview | RAW camera files never do. For HEIC: `docker exec alpha-cloud-backend heif-convert <file> /tmp/t.jpg` shows the error. |
| Locked out after wrong PINs | Wait. The lock lasts 30 seconds and doubles with each further mistake, up to 1 hour. Restarting the backend clears it. |

---

## Privacy and security notes

- The server is reachable **only** through your Tailscale network, except the optional public share-link pages (`make funnel`, see "Public share links" under Reference), which serve nothing else. The API port listens on `127.0.0.1` only, so even devices on your home Wi-Fi can't reach it directly.
- `tailscale serve` adds each person's verified identity to every request and removes any forged identity. That's why phones must use the `…ts.net` address. The backend believes those headers only from `tailscale serve`'s own connection (loopback, or Docker's gateway), so another container such as qBittorrent can't pretend to be someone.
- **The app PIN is required by the server.** Entering the PIN (`POST /auth/verify-pin`, or setting it the first time) returns a signed session token valid for 2 hours. While the app is in use the server renews it quietly (new token in the `X-Session-Token` / `X-Session-Expires` response headers, at most every 15 minutes), up to 12 hours after the PIN was entered; then the PIN is needed again. It is bound to the user and their Tailscale login. Every API route except `GET /auth/whoami`, `POST /auth/setup-pin` and `POST /auth/verify-pin` needs it (`Authorization: Bearer …`; 401 `SESSION_REQUIRED` / `SESSION_EXPIRED` / `SESSION_REVOKED` otherwise). The app keeps it in the Android Keystore. Admin Panel → user → **Sign out all devices** (`POST /users/:id/sign-out-all`) ends all of that user's sessions at once. "Share" links to family members are signed per file (`POST /files/links`, 7 days) so they still open in a browser.
- **Web pages can't use the API.** A family member's browser is on the tailnet too, so a malicious website could otherwise send requests "as" them. The API sends no CORS headers (`CORS_ORIGIN=*` is ignored), accepts JSON only, refuses cross-site browser requests (`Sec-Fetch-Site` / `Origin`; opening a plain link still works), and serves uploaded files so they can never run in a browser (HTML, SVG and the like are always downloads, with `sandbox` CSP and `nosniff`).
- **Recommended: Tailscale access rules.** By default every tailnet device can reach every other one (laptops' file shares, SSH...). Limit family devices to the server with the template in [docs/tailscale-acl.md](../docs/tailscale-acl.md) (`tag:server`, port 443 for members, 8443 for admins). Turn on two-step verification for every family member's login account: that account *is* the key to the server.
- **Everyone in the family can view everyone's files** in the Family tab. Only the owner or an admin can delete a file.
- PINs are stored as salted PBKDF2 hashes. After 5 wrong PINs the account is locked for 30 seconds, doubling each time, up to 1 hour.
- In production the server refuses to start with the example passwords still in `backend/.env`.

---

## Reference

### API

Base URL: `https://<server>.ts.net/api/v1`. Every request needs the Tailscale identity headers, which `tailscale serve` adds.

| Method | Path | Who | Description |
|--------|------|-----|-------------|
| GET | /auth/whoami | any | Current user, storage used, `createdAt`, and `serverStorage` (real size and free space of each drive) |
| PATCH | /auth/me | any | Change your display name (`{ "name": "…" }`, 1-50 characters) |
| POST | /auth/setup-pin | any | Set PIN. Changing an existing PIN requires `currentPin` |
| POST | /auth/verify-pin | any | Check PIN. Locks out after 5 failures |
| GET | /files | any | Your files, or everyone's for admins (paginated). `type=photo,video` filters by one or more types; `folder=root` leaves out files that are in folders |
| GET | /files/search | any | Search the family's files: `q` (file name, uploader name, folder name or named face), `type`, `owner=me`, `from`/`to` (ISO times), `sort=date\|name\|size` |
| GET | /files/recent | any | Recently uploaded |
| GET | /files/family-stash | any | Everyone's files. `uploadedBy=<id>` shows one person's; `folder=root` only files not in a folder |
| POST | /files/move | owner | `{ fileIds, folderId }` put your own files into one of your folders (`folderId: null`: back to the top). All or nothing, up to 500 |
| GET | /folders | any | One level of folders: `scope=mine` (default, your top-level folders), `scope=family` (everyone's, `ownerId=` for one member), `parentId=` (inside a folder), `scope=tree` (all of yours, for "Move to") |
| POST | /folders | any | `{ name, parentId? }` new folder (1-60 characters, no `/`; unique per level, `409 FOLDER_EXISTS`); subfolders only in your own folders, 5 levels deep |
| GET | /folders/:id | any | Folder, breadcrumb `path`, subfolders, and `canEdit` (owner) / `canManage` (owner or admin) |
| GET | /folders/:id/files | any | Files directly inside (paginated, `type=` filter) |
| PATCH | /folders/:id | owner/admin | `{ name }` rename |
| DELETE | /folders/:id | owner/admin | Delete it and its subfolders; their files go to the Recycle Bin (restored files return to the top of My Stash) |
| POST, HEAD, PATCH, DELETE | /uploads, /uploads/:id | any (own uploads) | Upload a file (tus 1.0 resumable protocol). Metadata `folderId` uploads into one of your folders. `413` too large, `507` server full. See "Uploads and background jobs" |
| GET | /files/:id | any | File details |
| GET | /files/:id/download | any | Download |
| GET | /files/:id/stream | any | Stream, with HTTP range support |
| GET | /files/:id/thumbnail | any | Small JPEG preview |
| DELETE | /files/:id | owner/admin | Move to the Recycle Bin (restorable for 30 days) |
| GET | /files/trash | any | Recycle Bin: your deleted files (admins: everyone's), with `daysLeft` |
| POST | /files/:id/restore | owner/admin | Restore from the bin |
| DELETE | /files/:id/permanent | owner/admin | Delete forever (file, thumbnail, faces) |
| POST | /files/trash/empty | any | Empty your bin (admins: everything) |
| GET | /photos/people?view=main\|more\|hidden | any | People: `main` = named, linked or in 2+ photos; `more` = seen once; `hidden` |
| GET | /photos/people/suggestions | any | Unnamed people in 3+ photos ("Who is this?") |
| GET | /photos/people/:id | any | A person and one row per photo they're in |
| PATCH | /photos/people/:id | any | `{ name?, hidden?, isMe? }` rename, hide, link to yourself (one person per account) |
| POST | /photos/people/:id/merge | any | `{ into }` same person: moves all faces, keeps the name |
| DELETE | /photos/faces/:faceId/person | any | Not this person: takes one face out of its group |
| GET | /photos/faces/:faceId/crop | any | 192 px face close-up (cached) |
| POST | /photos/rescan | admin | Queue a low-priority face scan of photos never scanned |
| GET | /storage/stats | any | File counts (family-wide and yours), bytes per tier, and `disks` (real drive sizes) |
| GET | /users/family | any | Family members for filters: id, name, initials, file count. No emails |
| GET | /shares/config | any | Whether public links are set up, allowed durations |
| POST | /shares | owner/admin | `{ fileIds \| folderId, minutes: 15\|30\|60\|120 }` → `{ share, url, pin }` (PIN shown once). Members: own items; admins: anything. `503 SHARING_OFF` until `make funnel` |
| GET | /shares?scope=mine\|all | any | Your links; admins get everyone's with `scope=all`. Status `active` / `expired` / `withdrawn` |
| DELETE | /shares/:id | owner/admin | Withdraw a link now; its encrypted copy is deleted |
| GET | /admin/system | admin | Live storage, RAM and CPU figures |
| GET | /system/capabilities | any | Optional features this server has: `{ name: { available, reason } }` (see Host extras) |
| GET | /s/:token … (port 3001, public) | anyone with link + PIN | The public share pages; nothing else is served on that port |
| GET | /activity | admin (members: own only) | Activity log: `member`, `action=upload\|delete\|download`, `days`, `q`, paginated |
| GET, PUT, DELETE | /users, /users/:id | admin | List users, change role or name, remove a user |
| POST | /users/:id/reset-pin | admin | Clear a forgotten PIN |
| POST | /users/:id/sign-out-all | admin | End every app session of that person |
| GET | /disks | any | Plug-in disks: space, who is using them, last backup, `progress` of a running backup/import, allowed actions |
| GET | /disks/:id/browse | any | One folder (`path`, `page`, `limit`); entries have `image`/`video` preview flags |
| GET | /disks/:id/thumb | any | JPEG preview, `size=tile` (512 px) or `view` (1600 px) |
| POST | /disks/:id/check · /links · /import | any | Already in cloud? · signed download links · copy into My Stash |
| GET | /disks/:id/file | signed link | The original file (range requests) |
| POST | /disks/:id/backup · /format | admin | Back up the library to the disk · format it (`fstype`, `confirm`) |
| POST | /disks/:id/eject | any | Safely unplug (waits for running work) |
| GET · POST | /notifications · /notifications/:id/dismiss | any | Server notifications for this person · Ignore one |
| GET | /system/resources | any | Disk space, SMART health, last backup |
| GET, POST, PUT | /admin/qbittorrent · /keep-on · /settings | admin | qBittorrent on/off (PIN), keep on 2 h, auto-off hours |
| GET, POST, DELETE | /torrents… | admin | List, add, pause, resume, remove torrents |
| GET | /admin/dashboard | admin | Users, files, sessions, activity |

All timestamps are returned in ISO 8601 UTC (for example `2026-10-12T13:22:48Z`).

### Public share links (optional)

Share a photo, some files or a whole folder with someone **outside** the family, in any browser, without Tailscale or the app. Turn it on once with:

```bash
make funnel
```

That publishes **only** a separate listener (`127.0.0.1:3001`, serving nothing but `/s/<link>` pages) on the internet through Tailscale Funnel, port **10000**. The app API (443) and qBittorrent (8443) stay tailnet-only. If Funnel isn't allowed yet, the command says what to add to the tailnet policy (`"nodeAttrs": [{"target": ["autogroup:member"], "attr": ["funnel"]}]`). `make funnel-off` turns it off again; `make doctor` warns if 443 or 8443 were ever made public.

How a link works:

- In the app: **Share link** on a photo, video, selection or folder → choose **15 min, 30 min, 1 hour or 2 hours** (the server refuses anything longer) → the app shows the link and a **6-digit PIN once**. Send them separately.
- The visitor opens the link, sees only "Someone shared files with you" (no file names), types the PIN, then sees a page styled like the app with previews, a viewer (videos can seek) and Download buttons.
- **Who:** members share their own uploads and folders (from My Stash); only an **admin** can share items from the Family Stash (admins can share anything).
- **Withdraw:** the person who made it, or any admin, at any time: Menu → **Shared links**, or (admins) long-press the entry in the Activity Log. It stops at once, also for someone who already entered the PIN.
- **Encryption:** each link gets its own encrypted copy of the files: AES-256-GCM in 64 KB pieces, each authenticated, decrypted while streaming. The copy's key is wrapped with a key derived (scrypt) from the PIN *and* `SHARE_SECRET`; neither the PIN nor the link is stored (only an scrypt verifier and a SHA-256 of the link). Copies are deleted when a link ends or is withdrawn. Your main library on disk is not encrypted by this; use disk encryption (LUKS) for that.
- **Attack limits:** 5 wrong PINs lock the link for 30 minutes (tries are taken *before* checking, so parallel guesses still only get 5); per visitor address (from Funnel's `X-Forwarded-For`): 10 PIN tries and 40 unknown-link lookups per 15 minutes, 300 requests per minute, 4 downloads at once (32 for all visitors together). If Funnel ever stops passing visitor addresses, these per-address limits switch off rather than blocking everyone, the per-link lockout stays, and `make doctor` warns. Logs keep only a shortened address (`203.0.113.x`). Compressed request bodies are refused; at most 2 PIN checks run at a time; 1 KB request bodies, 10 s to send headers, 256 connections. Pages send a strict Content-Security-Policy, no referrer, `noindex`; HTML, SVG and other files a browser could run are always downloaded, never shown. A link holds up to 200 files and `SHARE_MAX_MB` (4 GB); each person can have 20 active links. Funnel itself absorbs floods before they reach the server, but no home server can promise to survive a large DDoS; turn sharing off with `make funnel-off` if one happens.

### Storage layout

```
$STORAGE_HOT/
  uploads/{photos,videos,documents}/   new uploads
  thumbnails/                          small previews
  torrents/downloading/
$STORAGE_COLD/                         (same folder as STORAGE_HOT with one path)
  archive/{photos,videos,documents}/   moved here nightly after ARCHIVE_AFTER_DAYS (tiering on)
  media/{movies,tv,music}/             finished torrents
$ALPHA_DATA/                           (default /var/lib/alpha-cloud)
  database.db                          SQLite (WAL mode)
  face-models/                         optional model files
  logs/  backups/
```

### Plug-in disks: browse, import, back up

**Plugging in:** any USB disk plugged into the server is opened **read-only** (`noexec,nosuid,nodev`) by `alpha-diskd`. Nothing runs until someone taps, every time, for new and known disks alike. The server's own storage, and anything in `/etc/fstab`, are never touched.
- Everyone gets a notification, "Disk plugged in: <model> <size>". Admins see **Back up**, **Browse**, **Ignore**, **Safely unplug**; members see the same without Back up. Ignore hides it for that person only.
- The Activity Log records the plug-in with a **Back up** button while the disk is connected ("Disk not connected" after). It also records browsed, imported N files, backup started/finished/stopped, and safely unplugged.

**Browse and import (anyone):**
- The disk stays read-only. Links are never followed, device files and FIFOs are hidden, paths can't leave the disk, and `$RECYCLE.BIN`, `System Volume Information` and `lost+found` are hidden.
- **Previews** (`GET /disks/:id/thumb?path=&size=tile|view`) are JPEGs made in the worker with a time and pixel limit and cached in hot storage: `tile` 512 px for the app's grids, `view` 1600 px for its full-screen viewer. Pictures (JPEG, PNG, WebP, GIF, AVIF, TIFF, BMP, HEIC/HEIF) and a frame of videos (MP4, MOV, M4V, WebM, MKV, AVI, 3GP); RAW files have none. Browse entries carry `image` and `video` flags.
- **Import** copies, never moves. Each file is checked by its content (programs and scripts refused), size and free space, and compared by SHA-256 with the library ("Already in cloud" is skipped). Copies go into the importer's My Stash folder "Imported from disk – <date>".
- Inside "Alpha Cloud Backup", members don't see `db/`, the journals and manifests, or other members' private copies. `BACKUP_FOLDER_PRIVACY=false` shows everything.

**Back up (admin only; others get 403):**
- **Direction:** one way, server → disk. Only files not already on the disk are copied; nothing on the disk is deleted, overwritten or renamed.
- **Each file:** written to a temp name, fsynced, SHA-256 read back and compared with the library, renamed into place, made read-only, and `chattr +i` on ext4. NTFS/exFAT can't lock files; the app says so.
- **Layout:** `Alpha Cloud Backup/<owner>/<YYYY>/<MM>/<name>`. A taken name gets a numeric suffix; changed content gets ` (v2)`.
- **Each run also writes:** `db/alpha-YYYYMMDD-HHMM.sqlite` (SQLite online backup) and `manifest-YYYYMMDD-HHMM.json` (file id, name, folder, owner, sha256), plus an append-only journal so a power cut or unplug loses at most one file and is reported at the next plug-in.
- **Read-write only while copying.** Warns at 90% full, stops at 95% keeping what was copied.
- **Notifications to admins:** Started, progress (also as a progress bar on the disk card, `progress` in `GET /disks`), Complete (the disk is read-only again and stays connected), Nothing new, and Stopped (with the reason and how many files were saved).

**Safely unplug (anyone):** waits for a running backup or import ("Mom is importing (12/40). We'll tell you when it's safe to unplug"), then unmounts and tells everyone. Nothing is unmounted automatically: not after a backup, not when idle.

**Format:** only from the app, admin only, with the disk name typed exactly (ext4 or exFAT). Never automatic.

**Health:**
- The Server health card shows the last backup, its result and the disk's free space, with a reminder after 14 days.
- It also shows a SMART warning if a disk behind hot or cold storage reports failure (`GET /system/resources`; needs the `smart` capability). `make disk-health` prints the full SMART summary (`make deps` tries to install smartmontools).

**Optional LUKS:** set `BACKUP_DISK_LUKS=true` in `backend/.env` and put a key file at `BACKUP_DISK_KEY` (default `/opt/alpha-cloud/secrets/backup-disk.key`, root, 0600; needs `cryptsetup`). An encrypted disk is then unlocked with it when plugged in.

**Optional UPS:** clean shutdown on low battery with NUT, see [docs/ups-nut.md](../docs/ups-nut.md).

**Mechanics:**
- `alpha-diskd` (`scripts/alpha-diskd.py`, systemd `alpha-diskd`) runs as root.
- The udev rule `90-alpha-cloud-disks.rules` starts `alpha-disk-scan.service` on USB plug/unplug, with a 3-second rescan as fallback.
- It accepts only fixed JSON commands on `/run/alpha-cloud/disk/disk.sock` (0660, group `alphactl`), with no shell. Mounts go to `/run/alpha-cloud/disks/<id>` and are shared into the backend container (`rslave`).
- **Its mounts must be visible to the host and the container**, so `alpha-diskd.service` has no options that create a private mount namespace (`ProtectKernelModules`, `ProtectControlGroups`, `PrivateTmp`, `ProtectSystem`…). Don't add them back.
- **Its mounts outlive it** (restart, `make update`). Each scan reads `/proc/self/mounts` under `/run/alpha-cloud/disks`: a read-only mount of a disk still present is kept, with its plug-in time from `/run/alpha-cloud/disk/mounted.json` (no second announcement); a dead mount (disk pulled out) or a writable one is lazily unmounted and mounted again. A disk out and back in under a new device name (`sdb` → `sdc`) is remounted.
- It reads `lsblk` and `smartctl` JSON whole (its general command runner keeps only the last 2,000 characters, for error messages).
- `make ctl` installs it, together with alpha-ctl.
- ext4 disks from another computer: files only readable by their original owner can't be read by the app; FAT/exFAT/NTFS are mounted readable for it.

### qBittorrent on/off

qBittorrent is **off** by default. An admin turns it on in the app (Admin Panel → qBittorrent, which asks for the PIN again) or with `make qb-on`; `make qb-off` and `make qb-status` too.
- **While on:** the container runs, peer port 6881 is open in the firewall (firewalld: runtime rule, so a reboot comes back closed; ufw: rule removed again when alpha-ctl starts after a reboot; no firewall: nothing to open) and the Web UI is on the tailnet at `:8443`.
- **While off:** all three are reversed, and the torrent routes answer 503 "qBittorrent is off. Ask the admin to turn it on."
- **Auto-off:** it turns itself off after `QB_AUTO_OFF_HOURS` (6; changeable in the app). Admins get "qBittorrent turns off in 10 minutes" with **Keep on 2 more hours**.
- **Records and limits:** every change goes to the Activity Log and to all admins. At most 5 switches per hour.
- **Security:** the switch never gives the backend the Docker socket. A small root helper, `alpha-ctl` (`scripts/alpha-ctl.py`, systemd unit `alpha-ctl`), listens on `/run/alpha-cloud/ctl/ctl.sock`. The socket is mode 0660, group `alphactl`, and the backend container joins that group. The helper accepts exactly `qb_start`, `qb_stop` and `qb_status`. Anything else, and any caller other than the backend user or root, is rejected and logged (`journalctl -u alpha-ctl`). It takes no arguments and never uses a shell. `make ctl` installs it; `make install`/`make update` do so automatically.
- **Pinned version:** the image tag is pinned in `docker-compose.yml`; change it there to update.

### Disk space and tiering

- Each drive reports `level`: `warning` from 90% in use, `full` from 95%. At 95% in hot storage (where uploads land) new uploads and share links are refused with "Server storage is full. Ask the admin to free space."; the app shows a warning on Home and a notification. Crossing 90% or 95% is logged and recorded in the Activity Log (checked every 15 minutes).
- **Tiering** (`TIERING_ENABLED`, default true) runs only with two storage paths on different filesystems. The nightly hot → cold move copies each file to `<name>.part`, fsyncs it, renames it, reads it back and compares SHA-256 with the source, updates the database, and only then deletes the hot original. A mismatch or read error keeps the original and logs an error; 95% full cold storage stops the run.
- Older installs used `SSD_PATH`/`HDD_PATH`/`AUTO_TIERING` and `ALPHA_SSD`/`ALPHA_HDD`; they are still read, and `make validate` rewrites `server/.env` with the new names. Migration 12 renames stored tiers `ssd`/`hdd` to `hot`/`cold`.
- Migrations run one at a time, each in a transaction. A failing migration is rolled back completely and stops the server, so `make update` sees it unhealthy and returns to the previous version (the database was backed up before the pull).

### Uploads and background jobs

- **No time limit:** the HTTP server's 5-minute request limit is turned off (`requestTimeout = 0`), so large videos on slow connections finish. The API listens on localhost only, behind `tailscale serve`.
- **Resumable uploads** (`src/routes/uploads.js`, tus 1.0 protocol with the creation and termination extensions): `POST /api/v1/uploads` creates an upload (`Upload-Length`, `Upload-Metadata` with `filename`, `filetype`, `uploadKey`), `PATCH` appends a piece at `Upload-Offset`, `HEAD` reports how many bytes arrived, `DELETE` cancels. Partial data lives in `$STORAGE_HOT/uploads/temp/<id>.part`; a cut-off piece keeps what arrived. On the last byte the file is registered like any upload and its id is returned in `X-File-Id`. The same `uploadKey` always continues (or returns) the same upload. Unfinished uploads untouched for 7 days are deleted by the worker. Any tus client works (the app uses `tus-js-client`).
- **Fast response:** finishing an upload only saves the file and records it. Thumbnails, video metadata and face detection are queued as a `process_file` job.
- **HEIC and BMP:** sharp's bundled libvips can't decode HEIC/HEIF (HEVC) or BMP. `src/utils/imageInput.js` converts them to a temporary JPEG first, decided by the file's first bytes: `heif-convert` (Debian `libheif-examples`, in the image) for HEIC, ffmpeg for BMP. Used for thumbnails, face scans, face close-ups and disk previews. The Docker media smoke test checks it.
- **Job queue** (`src/services/jobQueue.js`): a `jobs` table in SQLite. A worker process (`src/worker.js`, started and restarted by the server) runs one job at a time, retries failures with exponential backoff (30 s doubling, up to 1 hour, 5 attempts), requeues jobs interrupted by a restart, deletes finished jobs after 7 days and Activity Log entries after 180 days, and removes Recycle Bin files older than 30 days. A job running longer than 15 minutes (`JOB_TIMEOUT_MS`) is failed for retry and the worker restarts to stop it; a job interrupted 5 times is marked failed so one bad file can't crash-loop the worker. qBittorrent requests time out after 15 s. `make doctor` shows queued, running and failed counts.
- **Safe retries:** the same `uploadKey` always continues or returns the same upload, so nothing is stored twice.
- **Disk check:** uploads are refused up front if they wouldn't leave 1 GB free in hot storage.

### Face recognition

Faces are tags, not copies: each detected face is a row in `faces` pointing at its photo and a person id; names, hiding and "This is me" live in `people`. A person's page is a query, so a group photo shows up for everyone in it while stored once. Within one photo a person is used at most once (closest face first). The worker keeps known faces in memory and reloads them only when the app changes groups (merge, not-this-person), so matching stays fast as the library grows. Face scans of old photos run at low priority so new uploads always get thumbnails first, and the worker restarts itself every 1,000 jobs.

This uses `@vladmandic/face-api` on `@tensorflow/tfjs-node`. Each detected face joins the closest known person (Euclidean distance under 0.6) or starts a new, unnamed person. Name a person in the app, and the name applies to the whole group. Models load once at startup, so restart after adding them.

### Environment variables

See `backend/.env.example` for the full list. `docker-compose.yml` sets the container paths, and `backend/.env` holds your secrets and preferences.

### For developers

```bash
cd backend
npm ci --ignore-scripts && npm rebuild better-sqlite3   # once
npm run check   # syntax + undeclared-dependency check
npm test        # PIN lockout, auth, users, uploads, job queue + worker, search, activity, capabilities, ...
cd .. && python3 -I -m unittest discover -s scripts/tests   # host helpers
```

`make check` runs all of it. The repository's pre-commit hook (`.githooks/` at the root; enable once with `git config core.hooksPath .githooks`) runs these checks when files under `server/` are committed. GitHub Actions (`.github/workflows/server.yml` at the root) runs them when `server/` changes, builds the Docker image, smoke-tests `/health` with one storage path and no host helpers, and tests the video and thumbnail pipeline. `package.json` overrides pin `tar` and `adm-zip`, which only tfjs-node's installer uses, to patched versions.
