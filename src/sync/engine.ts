import * as vscode from 'vscode';
import { DriveChat, DriveService } from '../drive/driveClient';
import { archiveName } from '../drive/naming';
import { LocalChat, scanLocalChats } from '../local/chatScanner';
import { assertChatClosed } from '../local/lockGuard';
import { buildPackage, computeLocalHash } from '../pack/pack';
import { importPackage } from '../pack/unpack';
import { resolveRoot } from '../paths';

interface Link {
  fileId: string;
  hash: string;
  name: string;
}

const LINKS_KEY = 'chatSync.links';

export class SyncEngine {
  constructor(
    private readonly ctx: vscode.ExtensionContext,
    private readonly drive: DriveService,
    private readonly onChange: () => void
  ) {}

  private cfg() {
    return vscode.workspace.getConfiguration('chatSync');
  }
  root(): string {
    return resolveRoot(this.cfg().get<string>('dataRoot'));
  }
  private links(): Record<string, Link> {
    return this.ctx.globalState.get<Record<string, Link>>(LINKS_KEY, {});
  }
  getLink(uuid: string): Link | undefined {
    return this.links()[uuid];
  }
  private async setLink(uuid: string, l: Link) {
    await this.ctx.globalState.update(LINKS_KEY, { ...this.links(), [uuid]: l });
  }
  private version(): string {
    return (this.ctx.extension.packageJSON as { version: string }).version;
  }

  private progress<T>(title: string, fn: () => Promise<T>): Thenable<T> {
    return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, fn);
  }

  async pickLocal(placeHolder: string): Promise<LocalChat | undefined> {
    const chats = await scanLocalChats(this.root());
    const pick = await vscode.window.showQuickPick(
      chats.map((c) => ({ label: c.title, description: c.repo, detail: `${c.modified.toLocaleString()} · ${c.uuid}`, chat: c })),
      { placeHolder, matchOnDetail: true }
    );
    return pick?.chat;
  }

  private async findLocal(uuid: string): Promise<LocalChat> {
    const c = (await scanLocalChats(this.root())).find((x) => x.uuid === uuid);
    if (!c) {
      throw new Error(`Chat locale ${uuid} non trovata in ${this.root()}.`);
    }
    return c;
  }

  /** Upload: primo upload (chiede il nome) oppure aggiornamento se l'UUID è già su Drive. */
  async upload(chat: LocalChat): Promise<void> {
    const remote = await this.progress('Controllo Drive…', () => this.drive.findByUuid(chat.uuid));
    let name: string | undefined;
    if (remote) {
      name = remote.name;
    } else {
      name = await vscode.window.showInputBox({
        title: 'Nome leggibile della chat',
        value: chat.title || chat.repo,
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() ? undefined : 'Il nome è obbligatorio')
      });
      if (!name) {
        return;
      }
    }
    await this.doUpload(chat, name, remote);
  }

  private async doUpload(chat: LocalChat, name: string, remote?: DriveChat): Promise<void> {
    await this.progress(`Upload "${name}"…`, async () => {
      const { zip, manifest } = await buildPackage(this.root(), chat, name, this.version());
      const res = await this.drive.upload(
        zip,
        archiveName(name, chat.uuid),
        { uuid: chat.uuid, name, repo: chat.repo, title: chat.title, contentHash: manifest.contentHash },
        remote?.id
      );
      await this.setLink(chat.uuid, { fileId: res.id, hash: manifest.contentHash, name });
    });
    vscode.window.showInformationMessage(`Chat "${name}" caricata su Google Drive.`);
    this.onChange();
  }

  async download(remote?: DriveChat): Promise<void> {
    if (!remote) {
      const list = await this.progress('Lettura Drive…', () => this.drive.list());
      if (!list.length) {
        vscode.window.showInformationMessage('Nessuna chat su Google Drive.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        list.map((c) => ({ label: c.name, description: c.repo, detail: `${c.modified.toLocaleString()} · ${c.uuid}`, chat: c })),
        { placeHolder: 'Scegli la chat da importare', matchOnDetail: true }
      );
      remote = pick?.chat;
    }
    if (remote) {
      await this.doDownload(remote);
    }
  }

  private async doDownload(remote: DriveChat): Promise<void> {
    assertChatClosed(this.root(), remote.uuid); // rifiuta se la chat è aperta
    const res = await this.progress(`Download "${remote.name}"…`, async () => {
      const buf = await this.drive.download(remote.id);
      const r = await importPackage(this.root(), buf, this.cfg().get<boolean>('autoBackupBeforeOverwrite', true));
      await this.setLink(remote.uuid, { fileId: remote.id, hash: r.manifest.contentHash, name: remote.name });
      return r;
    });
    const note =
      res.index === 'updated'
        ? 'Indice aggiornato.'
        : res.index === 'deferred'
          ? "Indice non modificato (database in uso): riavvia l'IDE per vederla nella sidebar."
          : "Indice non trovato: riavvia l'IDE.";
    vscode.window.showInformationMessage(`Chat "${remote.name}" importata. ${note}${res.backup ? ' Backup: ' + res.backup : ''}`);
    this.onChange();
  }

  /** Up & Down automatico tramite UUID (nessuna richiesta di nome se già collegata). */
  async sync(chat: LocalChat): Promise<void> {
    const remote = await this.progress('Controllo Drive…', () => this.drive.findByUuid(chat.uuid));
    if (!remote) {
      return this.upload(chat);
    }
    const local = computeLocalHash(this.root(), chat.uuid);
    const base = this.getLink(chat.uuid)?.hash;
    if (local === remote.contentHash) {
      await this.setLink(chat.uuid, { fileId: remote.id, hash: local, name: remote.name });
      vscode.window.showInformationMessage('Chat già sincronizzata.');
      this.onChange();
      return;
    }
    let dir: 'up' | 'down' | undefined;
    if (base && remote.contentHash === base) {
      dir = 'up';
    } else if (base && local === base) {
      dir = 'down';
    } else {
      const pick = await vscode.window.showWarningMessage(
        `Versioni diverse per "${remote.name}". Locale: ${chat.modified.toLocaleString()} · Drive: ${remote.modified.toLocaleString()}.`,
        { modal: true },
        'Carica locale su Drive',
        'Scarica da Drive'
      );
      dir = pick === 'Carica locale su Drive' ? 'up' : pick === 'Scarica da Drive' ? 'down' : undefined;
    }
    if (dir === 'up') {
      await this.doUpload(chat, remote.name, remote);
    } else if (dir === 'down') {
      await this.doDownload(remote);
    }
  }

  async syncByUuid(uuid: string): Promise<void> {
    return this.sync(await this.findLocal(uuid));
  }
}
