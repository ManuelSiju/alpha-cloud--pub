#!/usr/bin/env bash
# Publishes Alpha Cloud to your tailnet (NOT the internet) with HTTPS.
# `tailscale serve` also adds verified Tailscale-User-* headers, which is how
# the server knows who each family member is. The qBittorrent web UI (:8443)
# is published by alpha-ctl only while qBittorrent is on.
set -euo pipefail

if ! command -v tailscale >/dev/null; then
  echo "Tailscale is not installed. See the README, \"Home server setup\"." >&2
  exit 1
fi

echo "Publishing the API on https://<this-machine>.<tailnet>.ts.net ..."
tailscale serve --bg --https=443 http://127.0.0.1:3000

echo
tailscale serve status
echo
DNS_NAME=$(tailscale status --json 2>/dev/null | python3 -c "import json,sys; print(json.load(sys.stdin)['Self']['DNSName'].rstrip('.'))" 2>/dev/null || true)
if [ -n "$DNS_NAME" ]; then
  echo "App server address:   $DNS_NAME"
fi
echo
echo "Do NOT run 'tailscale funnel' on 443 - that would put the app API on the public internet."
