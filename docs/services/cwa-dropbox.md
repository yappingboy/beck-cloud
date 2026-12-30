# cwa-dropbox — SMB ingest share for Calibre-Web-Automated

> Status: deployed (flux `infrastructure`). Source: `flux/infrastructure/media/cwa-dropbox/`.

Gives books a network path onto CWA's ingest dropbox so multi-GB files never
touch the web UI (the web upload path has no app cap, but slow/lossy WAN
links make huge browser uploads fragile; dropbox ingest skips HTTP entirely).

## What it is

- `dperson/samba` Deployment in `media`, pinned to
  `ip-192-168-100-11` (same node as CWA — `media-books` PV is node-local).
  Stateless image (shares declared via args); `USERID/GROUPID=1000` map the
  samba default user onto CWA's uid/gid so guest-dropped files land owned
  1000:1000. (`lscr.io/linuxserver/samba` is retired upstream.)
- `hostNetwork: true` on **445**: Windows/macOS SMB clients refuse non-445
  ports, so NodePort is not an option. 445/139 verified free on the node.
- Share `cwa-dropbox` → media-books PVC `subPath .cwa-ingest` → `/data`.
  This is the exact directory mounted at `/cwa-book-ingest` in the
  `calibre-web-automated` pod; its inotify watcher imports anything dropped.
- Custom share config via Deployment args (`-s "cwa-dropbox;/data;yes;no;yes"`).
  No config PVC — image is stateless while guest-only.

## Access (LAN)

- Windows: `\\172.16.0.21\cwa-dropbox` (or `\\192.168.100.11\cwa-dropbox`)
- macOS: Finder ⌘K → `smb://172.16.0.21/cwa-dropbox`, connect as **Guest**
- Linux: `smb://172.16.0.21/cwa-dropbox`

Guest, read/write, one directory. No library read access here — writes only
into the ingest queue. Dropped files are subject to CWA's auto-convert rules
(see the `calibre-web-automated-ingest` runbook — e.g. PDFs convert to EPUB
unless `pdf` is in `auto_convert_ignored_formats`).

## Security notes

- Reachable by anything routable to the node's 445. Acceptable for the
  trusted LAN segments; if the node NICs ever gain untrusted reach, gate 445
  at the firewall or convert the share to authenticated: add `-u
  "<name>;<pass>;1000"` args (uid 1000 keeps file ownership correct) and
  flip the share's guest field to `no` plus a users list — keep the password
  out of git (sealed secret / manifests decision needed).
- Windows 11 can block guest SMB by default ("insecure guest logons"); if
  that bites, either flip the client policy or use the authenticated route
  above.

## Verify

```sh
kubectl -n media get pods -l app=cwa-dropbox -o wide   # Running on .11 node
kubectl -n media exec deploy/cwa-dropbox -- smbclient -L localhost -N | grep cwa-dropbox
```

End-to-end: drop a small test epub on the share, expect CWA logs to show it
being ingested (`kubectl -n media logs deploy/calibre-web-automated | grep -i ingest`).
