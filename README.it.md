# Antigravity Chat Sync

[Read in English / Leggi in Inglese](README.md)

Sincronizza selettivamente singole conversazioni di **Antigravity IDE** tra **Windows, Linux e macOS** utilizzando il tuo account **Google Drive**.

---

## Panoramica Visiva

![Antigravity Chat Sync Sidebar](media/screenshot-sidebar.jpeg)

### Legenda Colori delle Icone

- **Local Chats (Chat Locali)**
  - **Grigio**: Solo locale — non ancora caricata su Google Drive.
  - **Bianco**: Sincronizzata e allineata con Google Drive.
  - **Ambra**: Modifiche locali pronte per l'upload.
- **Google Drive Chats (Chat su Google Drive)**
  - **Blu**: Versione `syncVersion` più recente su Drive o non ancora scaricata su questo PC.
  - **Bianco**: Allineata con la copia locale.

---

## Funzionalità Principali & Funzionamento

- **Archivi per singolo UUID (`.zip`)**: Ogni chat viene impacchettata in `<nome>__<UUID>.zip` contenente il database SQLite della conversazione (`.db`), i sidecar WAL attivi (`-wal`/`-shm`), la cartella degli artefatti `brain/<UUID>` e un `manifest.json`.
- **Versioning Deterministico**: Ogni upload incrementa `syncVersion` (`v1`, `v2`, …) e calcola uno SHA-256 `contentHash` sul contenuto, evitando sovrascritture accidentali e mostrando lo stato esatto nella sidebar.
- **Mappatura Workspace Cross-OS**: Memorizza `UUID -> workspace locale` per ogni PC in `globalState`. Al download aggiorna automaticamente `agyhub_summaries_proto.pb` e riscrive i percorsi workspace interni nel `.db` affinché la chat compaia nella sidebar nativa dell'IDE.
- **Backup Sicuri & Protezione Lock**: Rifiuta la sovrascrittura se la chat è attualmente aperta (`-wal`/`-shm` attivi) e crea un backup locale singolo pre-sovrascrittura (`autoBackupBeforeOverwrite`) ripristinabile con un clic.
- **Solo JS/WASM**: Basata su `@googleapis/drive`, `jszip` e `sql.js` — zero dipendenze native C++.

---

## Guida Rapida: Configurazione OAuth Google Cloud

1. Apri [Google Cloud Console](https://console.cloud.google.com/), crea o seleziona un progetto e abilita **Google Drive API** (*API e servizi → Libreria*).
2. Configura la **Schermata consenso OAuth** (tipo *Esterno*) e aggiungi il tuo account Google tra gli **Utenti di test**.
3. Vai su **Credenziali → Crea credenziali → ID client OAuth**, scegli **App desktop** e scarica il file `client_secret_*.json`.
4. In Antigravity IDE apri la Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) ed esegui **`Antigravity Sync: Import Credentials from JSON`**, selezionando il file `client_secret_*.json`.
   - Il `client_id` viene salvato nei settings e il `client_secret` viene cifrato nel `SecretStorage` di VS Code.
   - Dopo l'importazione puoi eliminare `client_secret_*.json` dal disco.
5. Esegui **`Antigravity Sync: Login to Google Drive`** (o clicca **Sign in to Google Drive…** nella sidebar) per autorizzare l'accesso (scope `drive.file`).

---

## Riferimento Comandi & Impostazioni

### Comandi

| Comando | Descrizione |
|---|---|
| `Antigravity Sync: Login to Google Drive` | Autenticazione Google Drive tramite OAuth2 PKCE |
| `Antigravity Sync: Import Credentials from JSON` | Importa `client_id` e `client_secret` da `client_secret_*.json` |
| `Antigravity Sync: Configure OAuth Credentials` | Inserimento manuale di `client_id` e `client_secret` |
| `Antigravity Sync: Logout` | Rimuove i token OAuth salvati |
| `Antigravity Sync: Sync Chat (Up & Down)` | Sincronizzazione bidirezionale tramite UUID |
| `Antigravity Sync: Upload Chat` | Carica una chat locale su Google Drive |
| `Antigravity Sync: Download Chat` | Scarica e importa una chat da Google Drive |
| `Antigravity Sync: Delete from Drive` | Elimina definitivamente l'archivio da Drive |
| `Antigravity Sync: Restore Local Backup` | Ripristina il backup locale pre-sovrascrittura |
| `Antigravity Sync: Repair Local Chat Index (.pb)` | Reindicizza le chat `.db` mancanti da `agyhub_summaries_proto.pb` |
| `Antigravity Sync: Refresh` | Aggiorna entrambe le liste |
| `Antigravity Sync: Open Settings` | Apre le impostazioni `chatSync` |

### Impostazioni

| Impostazione | Default | Descrizione |
|---|---|---|
| `chatSync.driveFolderName` | `AntigravityChatSync` | Nome cartella su Google Drive per gli archivi |
| `chatSync.oauthClientId` | `""` | Google Cloud OAuth2 Client ID (App desktop) |
| `chatSync.autoBackupBeforeOverwrite` | `true` | Crea un backup locale singolo prima di sovrascrivere |
| `chatSync.confirmBeforeUploadOverwrite` | `true` | Chiede conferma prima di sovrascrivere su Drive |
| `chatSync.confirmBeforeDownloadOverwrite` | `true` | Chiede conferma prima di sovrascrivere in locale |
| `chatSync.dataRoot` | `""` | Radice dati Antigravity personalizzata (vuoto = `~/.gemini/antigravity`) |

---

## Licenza

MIT
