# Dependency shims

React Native 0.73's tooling depends on packages with known advisories and no
compatible fixed release. `package.json` `overrides` swap them for these
small local replacements. Delete this folder and the overrides after
upgrading React Native to a version that no longer pulls them in.

| Package | Used by | Shim |
|---------|---------|------|
| `ip` | RN CLI (Hermes profiler) | `address()` via `os.networkInterfaces()` |
| `image-size` | Metro asset sizing | Wraps patched `image-size@2` (root devDependency `image-size-patched`), keeps the old sync path API |
| `decode-uri-component` | `query-string` in React Navigation | Linear-time decoder, same behavior |
