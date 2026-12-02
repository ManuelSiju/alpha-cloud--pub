# Tailscale access rules (template)

By default every device in a tailnet can reach every other one (laptops' file shares, SSH, ...). For Alpha Cloud, family devices only need the server's HTTPS port. This template limits them to that.

Use it as a starting point in the Tailscale admin console → **Access controls**. Replace the placeholders; nothing here is specific to any real tailnet.

## 1. Tag the server

Give the home server the tag `tag:server`. Either log it in with the tag:

```bash
sudo tailscale up --advertise-tags=tag:server
```

or, in the admin console, open the machine → **Edit ACL tags** → `tag:server`.

## 2. Policy

```jsonc
{
  // Who may assign tag:server to a machine (the tailnet admins).
  "tagOwners": {
    "tag:server": ["autogroup:admin"]
  },

  "acls": [
    // Every family member: the Alpha Cloud app (HTTPS 443) on the server only.
    { "action": "accept", "src": ["autogroup:member"], "dst": ["tag:server:443"] },

    // Admins only: the qBittorrent web UI (8443), published only while it is on.
    { "action": "accept", "src": ["autogroup:admin"], "dst": ["tag:server:8443"] }

    // Optional: SSH to the server for admins, e.g.
    // { "action": "accept", "src": ["autogroup:admin"], "dst": ["tag:server:22"] }
  ],

  // Only needed for public share links (`make funnel`): allows Tailscale
  // Funnel on the server. Funnel publishes port 10000 only.
  "nodeAttrs": [
    { "target": ["tag:server"], "attr": ["funnel"] }
  ]
}
```

Remove the default allow-all rule (`{"action": "accept", "src": ["*"], "dst": ["*:*"]}`) when you add these; otherwise it still allows everything.

## 3. Check

- From a family phone, the app still connects.
- From a family phone, other machines in the tailnet are no longer reachable.
- `make doctor` on the server warns if port 443 or 8443 was ever made public with Funnel.

## Also recommended

Turn on two-step verification for every family member's identity provider account (Google, Microsoft, GitHub, ...): that account is the key to the server.
