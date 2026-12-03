# Boggle — deployment

## Stack layout

- **Image:** `ghcr.io/jgruber/boggle:<tag>` (multi-arch). `:latest` tracks
  `main`; `:X.Y.Z` and `:X.Y` are published per tag.
- **Host port:** `3100` on compute3 is published and forwarded to the
  container's `3000`. Port 3000 on compute3 is taken by wheeloffortune.
- **Reverse proxy:** Traefik on gateway0 routes
  `https://boggle.grubernet.org` → `http://192.168.0.13:3100` via a file
  provider entry in `/var/traefik/config/dynamic/boggle.yml`. TLS is
  issued by LetsEncrypt (the default cert resolver on the `websecure`
  entrypoint).

## Files

- `boggle-stack.yml` — compose file for the Portainer stack on compute3.
- `traefik-dynamic.yml` — Traefik file-provider route to drop onto
  gateway0 as `/var/traefik/config/dynamic/boggle.yml`.
