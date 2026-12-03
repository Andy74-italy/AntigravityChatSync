# Antigravity Chat Sync

Sincronizza singole chat di Antigravity IDE tramite Google Drive (Windows/Linux, solo JS/WASM).

## 1. Credenziali Google Cloud
1. Console Google Cloud → crea/seleziona un progetto → **API e servizi → Libreria** → abilita **Google Drive API**.
2. **Schermata consenso OAuth**: tipo *Esterno*, aggiungi il tuo account come utente di test.
3. **Credenziali → Crea credenziali → ID client OAuth → Tipo: App desktop**.
4. Copia *Client ID* e *Client secret*.

## 2. Build e test
```
npm install
npm run build
```
Apri la cartella nell'IDE e premi **F5** (Extension Development Host).

## 3. Primo utilizzo
1. `Chat Sync: Login Google Drive` — al primo avvio chiede Client ID (salvato in `chatSync.oauthClientId`) e Client Secret (cifrato in SecretStorage; comando dedicato: `Chat Sync: Configura credenziali OAuth`). Il browser si apre e il codice è catturato da un server loopback temporaneo su `127.0.0.1`.
2. Vista **Chat Sync** nell'Activity Bar: *Chat Locali* e *Chat su Google Drive*.
3. **Upload** (primo): chiede un nome → `<nome>__<UUID>.zip`. **Sync** successivi: riconosce l'UUID, nessun nome richiesto. **Download**: scegli dalla lista.

## Note
- Upload: `.db`, `-wal`, `-shm` sono copiati insieme in una cartella temporanea prima dello zip, così gli ultimi messaggi non si perdono. Al download i sidecar locali residui vengono eliminati e `-shm` non viene ripristinato.
- Download/sovrascrittura rifiutati se la chat è aperta (`-wal`/`-shm` attivi): chiudi la scheda della chat.
- Backup prima di sovrascrivere: `<radice>/chat-sync-backups/<UUID>/` (`autoBackupBeforeOverwrite`).
- Dopo un import con IDE aperto l'indice potrebbe non aggiornarsi: riavvia l'IDE.
- Settings: `chatSync.driveFolderName`, `chatSync.oauthClientId`, `chatSync.autoBackupBeforeOverwrite`, `chatSync.dataRoot`.
- Pacchetto `.vsix`: `npm run package` (usa `npx @vscode/vsce`, vedi sotto).
