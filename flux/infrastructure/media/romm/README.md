# romm

RomM — ROM library manager & browser emulator at https://romm.becklab.cloud.

- App + bundled MariaDB (spotweb pattern), image pinned `rommapp/romm:5.5.2`.
- Library + save files on `media-roms` + `media-roms-assets` LVM claims (`/mnt/media/roms`, RWX, worker-1).
- Secrets sops-encrypted in `secret-romm.yaml`; first login = Setup Wizard.
- Docs k8s gotchas (serviceLinks, DB race, scan RAM) documented in `romm.yaml`.
