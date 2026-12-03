# antigravity-chat-sync — Architettura

## 0. Risultati Fase 0 (verificati, sola lettura, Windows)

| Elemento | Esito |
|---|---|
| `~/.gemini/antigravity-ide/conversations/<UUID>.db` | SQLite. Tabelle: `steps`, `trajectory_meta(trajectory_id,cascade_id,…)`, `trajectory_metadata_blob`, `gen_metadata`, `executor_metadata`, `parent_references`, `battle_mode_infos`. **Nessun titolo/workspace dentro la chat.** |
| `~/.gemini/antigravity/conversation_summaries.db` (radice *agent*, WAL) | Tabella `conversation_summaries(conversation_id PK, title, preview, step_count, last_modified_time, workspace_uris, status, project_id, last_user_input_time, raw_summary blob, group_id, …)` + FTS5 `conversations_fts`. **Fonte di titolo / timestamp / workspace.** Non esiste in `antigravity-ide/`. |
| `~/.gemini/antigravity-ide/agyhub_summaries_proto.pb` | Protobuf non documentato. Entry: `{1: uuid, 2: {1: titolo, 2: step, 3: {1: epoch sec}, … file:///workspace}}` (annidata in wrapper field 1). Decodificato con parser minimale (`local/hubProto.ts`, testato). **Fonte per la radice IDE.** |
| `%APPDATA%\Antigravity IDE\User\globalStorage\state.vscdb` | Esiste (300 KB) ma è bloccato dall'IDE in esecuzione; non contiene l'indice chat (indice = file sopra). Non usato. |
| Lock | Chat aperta ⇒ `<UUID>.db-wal`/`-shm` presenti. `conversation_summaries.db` ha `-wal/-shm` finché il daemon gira. |

Decisioni di conseguenza:
- Titolo/data/workspace: `conversation_summaries.db` → `agyhub_summaries_proto.pb` → mtime/`Chat <uuid8>`.
- Iniezione indice: upsert in `conversation_summaries.db` **solo se privo di `-wal/-shm` attivi** (sql.js non rispetta i lock nativi); altrimenti file copiati + avviso di riavviare l'IDE. Il `.pb` dell'IDE **non viene riscritto** (formato non documentato, rischio corruzione). La tabella FTS non viene toccata (la chat importata non è ricercabile finché l'app non reindicizza).
- ⚠️ **Non verificato end-to-end:** se l'IDE mostri subito la chat importata nella sidebar dipende dal suo reindex; da provare sul campo.
- Libreria Drive: `@googleapis/drive` + `google-auth-library` (stesso codice di `googleapis`, solo il modulo Drive, bundle ~800 KB).
- Backup: `<radice>/chat-sync-backups/<UUID>/` (`*.bak`, `brain.bak/`).
- Linux: stessi percorsi relativi a `os.homedir()`; non testato.


> Stato: **bozza in attesa di approvazione**. Nessun codice generato.
> Legenda: ✅ verificato sulla macchina · ⚠️ dedotto / da verificare (accesso bloccato dalla sandbox di analisi).

## 1. Percorsi trovati

Esistono **due** radici di dati (stessa struttura), perché l'installazione ha sia l'app/CLI sia l'IDE:

| Radice | Windows | Linux | Note |
|---|---|---|---|
| Agent (CLI/app) | `%USERPROFILE%\.gemini\antigravity\` | `~/.gemini/antigravity/` | ✅ esiste |
| **IDE** | `%USERPROFILE%\.gemini\antigravity-ide\` | `~/.gemini/antigravity-ide/` ⚠️ | ✅ esiste su Windows; è la radice target |
| Config condivisa | `%USERPROFILE%\.gemini\config\` (`config.json`, `mcp_config.json`, `plugins`, `projects`) | `~/.gemini/config/` ⚠️ | ✅ |
| Dati Electron IDE | `%APPDATA%\Antigravity IDE\` e `%APPDATA%\Antigravity\` | `~/.config/Antigravity/` ⚠️ | ⚠️ esistono ma l'accesso è stato negato: contenuto (`User/globalStorage/state.vscdb`, `workspaceStorage`) non ispezionato |

La radice va risolta a runtime (setting opzionale `dataRoot`, default auto-detect `antigravity-ide` poi `antigravity`).

### Elementi per radice (R = radice sopra)

| Elemento | Percorso | Stato |
|---|---|---|
| Conversazione | `R/conversations/<UUID>.db` (SQLite, ~0.6–32 MB; ✅ 29 `.db` in antigravity-ide) | ✅ |
| Sidecar SQLite | `<UUID>.db-wal`, `<UUID>.db-shm` (✅ presenti su 2 chat = IDE aperto/chat attiva) | ✅ |
| Marker | `R/conversations/.<UUID>.done` (file vuoto, ✅ 30) | ✅ |
| Formato legacy | `R/conversations/<UUID>.pb` (✅ 1 file) | ✅ |
| Artefatti | `R/brain/<UUID>/` con `.system_generated/` (log, transcript, task), `.user_uploaded/`, `scratch/`, `*.md` | ✅ |
| Indice riepilogo | `R/conversation_summaries.db` (+`-wal`,`-shm`) — presente in `antigravity/` | ✅ esiste, ⚠️ schema non letto |
| Riepilogo proto | `R/agyhub_summaries_proto.pb` | ✅ esiste, ⚠️ non decodificato |
| Altro stato | `antigravity_state.pbtxt`, `chapter_titles/`, `context_state/`, `implicit/`, `annotations/`, `knowledge/` | ✅ esistono |
| Indice IDE VS Code | `<dati Electron>/User/globalStorage/state.vscdb` (tabella `ItemTable`) | ⚠️ non verificato |

## 2. Lettura metadati e iniezione (piano + rischi)

> [!WARNING]
> La sandbox mi ha negato la lettura di `conversation_summaries.db`, `*.pb`, `%APPDATA%\Antigravity*` e di `antigravity/conversations`. Non ho aggirato il blocco. **Titolo, timestamp e workspace non sono ancora confermati**: serve una Fase 0 di scoperta (sotto).

Fonti candidate:
- **Titolo**: `conversation_summaries.db` / `agyhub_summaries_proto.pb` / `chapter_titles/<UUID>`; fallback: primo prompt utente nel `.db` della chat.
- **Timestamp**: mtime di `<UUID>.db` (+`-wal`) come fallback sicuro; preferire il valore nel riepilogo.
- **Workspace**: campo workspace/URI nel riepilogo o nel `.db`; fallback: `projects/` in `config`.
- **Iniezione**: (1) estrarre `<UUID>.db`, `brain/<UUID>`, `.done` nella radice; (2) fare upsert della riga nel riepilogo con `sql.js`; (3) forzare refresh IDE.
- **Lock**: SQLite in modalità WAL. Regole: non copiare `.db` senza `-wal` mentre la chat è attiva → fare checkpoint (`PRAGMA wal_checkpoint(TRUNCATE)`) su copia o usare `VACUUM INTO`; non scrivere su `conversation_summaries.db` se esiste `-wal` attivo / IDE aperto: scrittura in file temporaneo + rename atomico, oppure rifiutare e chiedere di chiudere l'IDE; rifiutare sovrascrittura di una chat attualmente aperta.
- `sql.js` lavora in memoria: leggere il file in buffer, modificare, riscrivere (nessun lock nativo).

**Fase 0 (da fare con tuo consenso):** concedere accesso in lettura a `~/.gemini/antigravity*` e alla cartella Electron, poi dumpare schema (`sqlite_master`) e decodificare il `.pb` per chiudere i ⚠️.

## 3. `manifest.json`

```json
{
  "schemaVersion": 1,
  "uuid": "122b9a64-7ac2-4993-9fa7-c2ff2628f892",
  "name": "nome leggibile scelto dall'utente",
  "title": "titolo originale chat",
  "repo": "nome-repo-o-workspace",
  "workspacePath": "c:/Temp/proj",
  "createdAt": "ISO-8601",
  "modifiedAt": "ISO-8601",
  "uploadedAt": "ISO-8601",
  "contentHash": "sha256 del contenuto (rileva chi è più recente)",
  "sourceOs": "win32|linux",
  "ideRoot": "antigravity-ide",
  "format": "db|pb",
  "files": [{ "path": "conversations/<UUID>.db", "size": 0, "sha256": "" }],
  "summaryRow": { "...": "riga estratta dall'indice per reiniezione" },
  "extensionVersion": "0.1.0"
}
```

Archivio: `<nome>__<UUID>.zip` → `manifest.json`, `conversations/<UUID>.db|pb`, `brain/<UUID>/**`. Il link tramite UUID: l'UUID è estratto dal suffisso del nome file e verificato col manifest; `appProperties.uuid` su Drive come indice di ricerca.

Sync: confronto `contentHash`/`modifiedAt` locale vs remoto → upload / download (con `.bak` se `autoBackupBeforeOverwrite`) / conflitto (chiedi all'utente).

## 4. Struttura moduli TypeScript

Dipendenze solo JS/WASM: `googleapis`, `jszip`, `sql.js`. Nessun modulo nativo. Bundle con esbuild.

```
antigravity-chat-sync/
├─ package.json            # contributes: viewsContainers, views, commands, configuration
├─ esbuild.mjs
└─ src/
   ├─ extension.ts         # activate(): registra comandi, viste, status bar
   ├─ config.ts            # driveFolderName, oauthClientId, autoBackupBeforeOverwrite
   ├─ paths.ts             # risoluzione radice Win/Linux
   ├─ auth/
   │  ├─ oauth.ts          # OAuth2 PKCE loopback, redirect localhost
   │  └─ tokenStore.ts     # context.secrets
   ├─ drive/
   │  ├─ driveClient.ts    # googleapis: cartella, list, upload, download (scope drive.file)
   │  └─ naming.ts         # <nome>__<UUID>.zip, parse UUID
   ├─ local/
   │  ├─ chatScanner.ts    # elenca chat: uuid, titolo, mtime, workspace
   │  ├─ summaryIndex.ts   # sql.js: lettura/upsert indice
   │  ├─ lockGuard.ts      # rilevamento WAL/IDE attivo, checkpoint, rename atomico
   │  └─ backup.ts         # .bak
   ├─ pack/
   │  ├─ manifest.ts       # tipi + validazione
   │  ├─ pack.ts           # jszip: crea zip
   │  └─ unpack.ts         # estrae + verifica hash
   ├─ sync/
   │  ├─ uploadFirst.ts    # prompt nome (precompilato)
   │  ├─ download.ts       # QuickPick (nome, repo, data) + import
   │  ├─ syncChat.ts       # up&down tramite UUID
   │  └─ linkStore.ts      # globalState: uuid → driveFileId
   └─ ui/
      ├─ localChatsProvider.ts
      ├─ driveChatsProvider.ts
      └─ statusBar.ts      # item cliccabile (stato sync/login)
```

Comandi: `chatSync.login`, `chatSync.upload`, `chatSync.download`, `chatSync.sync`, `chatSync.refresh`.

## 5. Punti aperti per te

1. Concedi l'accesso in lettura per la Fase 0 (schema riepilogo, `state.vscdb`)?
2. Radice target: `antigravity-ide` (IDE) o anche `antigravity` (agent)?
3. Sovrascrittura di una chat aperta: rifiutare (consigliato) o richiedere chiusura IDE?
4. Scope Drive `drive.file` (consigliato, solo file creati dall'estensione).
