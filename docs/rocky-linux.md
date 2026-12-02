# Rocky Linux 9 notes

Alpha Cloud was first run on Rocky Linux 9. These notes collect what is specific to it. The generic steps are in the main [README](../README.md#home-server-setup-linux); `make install` handles everything below automatically, except formatting disks.

> These notes come from earlier use. This release was not re-tested on Rocky Linux (see "Tested on" in the README).

## Install and update

1. Download Rocky Linux 9 ("DVD ISO", x86_64) from https://rockylinux.org/download and install it. Create a user and tick "Make this user administrator".
2. Update and install basics:

```bash
sudo dnf update -y
sudo dnf install -y git make
```

## Docker

Rocky has no Docker package of its own; `make deps` adds Docker's signed repository:

```bash
sudo dnf -y install dnf-plugins-core
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"     # then log out and back in
```

## Tailscale

`make deps` adds Tailscale's repository for RHEL 9:

```bash
sudo dnf config-manager --add-repo https://pkgs.tailscale.com/stable/rhel/9/tailscale.repo
sudo dnf install -y tailscale
sudo systemctl enable --now tailscaled
sudo tailscale up
```

## SELinux

Rocky enforces SELinux by default. `make` detects this and:

- adds `:z` to Docker volumes (`VOLUME_OPT=:z` in `server/.env`), so the container may use the storage folders;
- mounts plug-in disks with `context=system_u:object_r:container_file_t:s0`.

"Permission denied" in the backend logs usually means a folder was created by hand without a label: run `make storage` again.

## firewalld

Active by default. `make firewall` trusts `tailscale0` and keeps the torrent port closed; `alpha-ctl` opens 6881 as a runtime-only rule while qBittorrent is on, so a reboot always comes back closed.

## Partitions

Rocky's automatic partitioning gives `/` about 70 GB and the rest of the disk to `/home`. If hot storage is on `/`, `make doctor` points this out; `make hot-space` moves it onto `/home` with a bind mount (nothing is deleted, the old copy is kept until you remove it). The installer may also leave unused space in the LVM volume group; `make doctor` prints the `lvextend` command.

## Two disks

Example with a fast SSD and a big HDD (replace `sdb`/`sdc` with yours from `lsblk`; **formatting erases the disk**):

```bash
sudo mkfs.ext4 -L alpha-hot /dev/sdb
sudo mkfs.ext4 -L alpha-cold /dev/sdc
sudo mkdir -p /srv/hot /srv/cold
echo 'LABEL=alpha-hot  /srv/hot  ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab
echo 'LABEL=alpha-cold /srv/cold ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab
sudo systemctl daemon-reload && sudo mount -a
make install STORAGE_HOT=/srv/hot/alpha-cloud STORAGE_COLD=/srv/cold/alpha-cloud
```

## Plug-in disks

- NTFS isn't supported by Rocky's kernel out of the box; use exFAT or ext4 backup disks.
- `exfatprogs` (for formatting exFAT) and `smartmontools` come from the base repositories; `make deps` installs them.

## UPS (NUT)

NUT is in EPEL: `sudo dnf install -y epel-release && sudo dnf install -y nut`. Then follow [ups-nut.md](ups-nut.md) (config in `/etc/ups/`).
