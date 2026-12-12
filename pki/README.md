# pki/ — offline-recovered PKI material (SOPS-encrypted, never applied to the cluster)

`wazuh-indexer-ca.sops.yaml` holds the wazuh indexer **root CA key + cert** re-created
under card 4ed324dd-9d03-401d-9e1f-9f3a8fcda259 on 2026-12-12 (the original install-time CA key
was never stored anywhere and is lost — rotation, not reissue, was the only fix).

This directory is **not** part of any Flux Kustomization; nothing here is ever applied.
Leaves are signed by this CA and delivered as SOPS-encrypted Secrets under
`flux/infrastructure/security/wazuh/secret-wazuh-*.yaml`. CA expires 2029-12-11, leaves 2028-01-12.
