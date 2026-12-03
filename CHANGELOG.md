# Changelog

## [0.1.0] - 2026-12-03

### Added
- Selective per-UUID synchronization of Antigravity IDE conversations via Google Drive (`<name>__<UUID>.zip` archives with `.db`, `-wal`/`-shm` sidecars, `brain/<UUID>`, and `manifest.json`).
- Deterministic versioning (`syncVersion` + SHA-256 `contentHash`) with color-coded status icons in the **Local Chats** and **Google Drive Chats** sidebar views.
- Cross-OS workspace mapping (`UUID -> local workspace`) persisted in `globalState`, with automatic updates to `agyhub_summaries_proto.pb` and internal `.db` workspace paths on download.
- OAuth2 PKCE authentication with `Antigravity Sync: Import Credentials from JSON` (`client_secret_*.json` stored encrypted in VS Code `SecretStorage`).
- Pre-overwrite single local backup (`autoBackupBeforeOverwrite`) with one-click restore (`Antigravity Sync: Restore Local Backup`) and open-chat lock protection.
- Index repair command (`Antigravity Sync: Repair Local Chat Index (.pb)`) and quick settings button (`Antigravity Sync: Open Settings`).

