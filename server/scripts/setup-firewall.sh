#!/usr/bin/env bash
# Firewall for Alpha Cloud: firewalld or ufw, whichever is active; nothing
# to do without either.
# The API (3000) and qBittorrent UI (8090) listen on 127.0.0.1 only and are
# reached through `tailscale serve`, so no ports are opened for them.
# The torrent peer port (6881) stays closed: alpha-ctl opens it while
# qBittorrent is on and closes it again when it is turned off.
set -euo pipefail

if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  echo "Configuring firewalld for Alpha Cloud..."
  # Trust traffic arriving over Tailscale.
  firewall-cmd --permanent --zone=trusted --add-interface=tailscale0 2>/dev/null || true
  # Remove rules from earlier versions of this script.
  for port in 3000/tcp 8090/tcp; do
    firewall-cmd --permanent --zone=public --remove-port=$port 2>/dev/null || true
    firewall-cmd --permanent --zone=trusted --remove-port=$port 2>/dev/null || true
  done
  for port in 6881/tcp 6881/udp; do
    firewall-cmd --permanent --zone=public --remove-port=$port 2>/dev/null || true
  done
  firewall-cmd --reload
  echo "Done. Open ports:"
  firewall-cmd --list-ports --zone=public
elif command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  echo "Configuring ufw for Alpha Cloud..."
  ufw allow in on tailscale0 >/dev/null
  for port in 6881/tcp 6881/udp 6881; do
    ufw delete allow $port >/dev/null 2>&1 || true
  done
  echo "Done: Tailscale trusted; 6881 opens only while qBittorrent is on."
else
  echo "No active firewalld or ufw: nothing to configure."
  echo "The API listens on 127.0.0.1 only, so it is not exposed either way."
fi
