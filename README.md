# Antigravity Chat Sync

[Read in Italian / Leggi in Italiano](README.it.md)

Selectively synchronize individual **Antigravity IDE** conversations across **Windows, Linux, and macOS** using your own **Google Drive** account.

---

## Visual Overview

![Antigravity Chat Sync Sidebar](media/screenshot-sidebar.jpeg)

### Icon Color Legend

- **Local Chats**
  - **Gray**: Local only — not yet uploaded to Google Drive.
  - **White**: Synced and aligned with Google Drive.
  - **Amber**: Local modifications ready to upload.
- **Google Drive Chats**
  - **Blue**: Newer `syncVersion` available on Drive or not yet downloaded on this machine.
  - **White**: Aligned with the local copy.

---

## Key Features & How It Works

- **Per-UUID Archives (`.zip`)**: Each chat is packaged into `<name>__<UUID>.zip` containing the SQLite conversation database (`.db`), active WAL sidecars (`-wal`/`-shm`), the `brain/<UUID>` artifacts folder, and a `manifest.json`.
- **Deterministic Versioning**: Every upload increments `syncVersion` (`v1`, `v2`, …) and computes a SHA-256 `contentHash` over the conversation payload, preventing accidental overwrites and showing exact sync status in the sidebar.
- **Cross-OS Workspace Mapping**: Remembers `UUID -> local workspace` per machine in `globalState`. On download, it automatically updates `agyhub_summaries_proto.pb` and rewrites internal workspace paths in the `.db` so imported chats appear in the native IDE sidebar.
- **Safe Backups & Lock Protection**: Refuses to overwrite a chat that is currently open (`-wal`/`-shm` active) and creates a single pre-overwrite local backup (`autoBackupBeforeOverwrite`) with one-click restore.
- **Pure JS/WASM**: Built with `@googleapis/drive`, `jszip`, and `sql.js` — zero native C++ dependencies.

---

## Quick Start: Google Cloud OAuth Setup

1. Open [Google Cloud Console](https://console.cloud.google.com/), create or select a project, and enable the **Google Drive API** (*APIs & Services → Library*).
2. Configure the **OAuth consent screen** (*External* user type) and add your Google account under **Test users**.
3. Go to **Credentials → Create Credentials → OAuth client ID**, select **Desktop app**, and download the `client_secret_*.json` file.
4. In Antigravity IDE, open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run **`Antigravity Sync: Import Credentials from JSON`**, then select your `client_secret_*.json` file.
   - The `client_id` is saved in settings and the `client_secret` is stored encrypted in VS Code `SecretStorage`.
   - Once imported, you can safely delete `client_secret_*.json` from disk.
5. Run **`Antigravity Sync: Login to Google Drive`** (or click **Sign in to Google Drive…** in the sidebar) to authorize access (`drive.file` scope).

---

## Commands & Settings Reference

### Commands

| Command | Description |
|---|---|
| `Antigravity Sync: Login to Google Drive` | Authenticate with Google Drive via OAuth2 PKCE |
| `Antigravity Sync: Import Credentials from JSON` | Import `client_id` and `client_secret` from `client_secret_*.json` |
| `Antigravity Sync: Configure OAuth Credentials` | Manually enter `client_id` and `client_secret` |
| `Antigravity Sync: Logout` | Clear stored OAuth tokens |
| `Antigravity Sync: Sync Chat (Up & Down)` | Smart bidirectional sync by UUID |
| `Antigravity Sync: Upload Chat` | Upload a local chat to Google Drive |
| `Antigravity Sync: Download Chat` | Download and import a chat from Google Drive |
| `Antigravity Sync: Delete from Drive` | Permanently delete a chat archive from Drive |
| `Antigravity Sync: Restore Local Backup` | Restore the pre-overwrite local backup |
| `Antigravity Sync: Repair Local Chat Index (.pb)` | Reindex local `.db` chats missing from `agyhub_summaries_proto.pb` |
| `Antigravity Sync: Refresh` | Refresh both Local and Google Drive chat lists |
| `Antigravity Sync: Open Settings` | Open `chatSync` extension settings |

### Settings

| Setting | Default | Description |
|---|---|---|
| `chatSync.driveFolderName` | `AntigravityChatSync` | Google Drive folder name for chat archives |
| `chatSync.oauthClientId` | `""` | Google Cloud OAuth2 Client ID (Desktop app) |
| `chatSync.autoBackupBeforeOverwrite` | `true` | Create a single local backup before overwriting |
| `chatSync.confirmBeforeUploadOverwrite` | `true` | Ask confirmation before overwriting on Drive |
| `chatSync.confirmBeforeDownloadOverwrite` | `true` | Ask confirmation before overwriting local chat |
| `chatSync.dataRoot` | `""` | Custom Antigravity data root (empty = `~/.gemini/antigravity`) |

---

## License

MIT
