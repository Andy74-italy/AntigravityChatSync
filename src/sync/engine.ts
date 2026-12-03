import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { DriveChat, DriveService } from '../drive/driveClient';
import { archiveName } from '../drive/naming';
import { restoreBackup } from '../local/backup';
import { LocalChat, scanLocalChats } from '../local/chatScanner';
import { parseHubProto, upsertHubProto } from '../local/hubProto';
import { assertChatClosed } from '../local/lockGuard';
import { upsertSummary } from '../local/summaryIndex';
import { convDir, hubProtoPath, resolveRoot } from '../paths';
import { buildPackage, computeLocalHash } from '../pack/pack';
import { importPackage, readManifest } from '../pack/unpack';

interface Link {
  fileId: string;
  hash: string;
  name: string;
  syncVersion: number;
}

const LINKS_KEY = 'chatSync.links';
const WORKSPACE_MAP_KEY = 'chatSync.workspaceMap';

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
  getWorkspaceMap(): Record<string, string> {
    return this.ctx.globalState.get<Record<string, string>>(WORKSPACE_MAP_KEY, {});
  }
  getWorkspacePath(uuid: string): string | undefined {
    return this.getWorkspaceMap()[uuid.toLowerCase()];
  }
  async setWorkspacePath(uuid: string, localPath: string): Promise<void> {
    await this.ctx.globalState.update(WORKSPACE_MAP_KEY, { ...this.getWorkspaceMap(), [uuid.toLowerCase()]: localPath });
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
      throw new Error(`Local chat ${uuid} not found in ${this.root()}.`);
    }
    return c;
  }

  /** Upload: primo upload (chiede il nome) oppure aggiornamento se l'UUID è già su Drive. */
  async upload(chat: LocalChat): Promise<void> {
    const remote = await this.progress('Checking Google Drive…', () => this.drive.findByUuid(chat.uuid));
    let name: string | undefined;
    if (remote) {
      name = chat.title && !chat.title.startsWith('Chat ') ? chat.title : remote.name;
    } else {
      name = await vscode.window.showInputBox({
        title: 'Readable chat name',
        value: chat.title || chat.repo,
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() ? undefined : 'Name is required')
      });
      if (!name) {
        return;
      }
    }
    await this.doUpload(chat, name, remote);
  }

  private async doUpload(chat: LocalChat, name: string, remote?: DriveChat): Promise<void> {
    if (remote && this.cfg().get<boolean>('confirmBeforeUploadOverwrite', true)) {
      const steps = typeof chat.summaryRow?.step_count === 'number' ? chat.summaryRow.step_count : '?';
      const ans = await vscode.window.showWarningMessage(
        `Overwrite "${name}" on Google Drive?\nLocal: ${steps} steps · ${chat.modified.toLocaleString()}\nDrive: ${remote.modified.toLocaleString()}`,
        { modal: true },
        'Overwrite on Drive'
      );
      if (ans !== 'Overwrite on Drive') {
        return;
      }
    }
    const nextVersion = (remote?.syncVersion ?? this.getLink(chat.uuid)?.syncVersion ?? 0) + 1;
    const stepCount = typeof chat.summaryRow?.step_count === 'number' ? chat.summaryRow.step_count : 0;
    await this.progress(`Uploading "${name}"…`, async () => {
      const { zip, manifest } = await buildPackage(this.root(), chat, name, this.version(), nextVersion);
      const res = await this.drive.upload(
        zip,
        archiveName(name, chat.uuid),
        {
          uuid: chat.uuid,
          name,
          repo: chat.repo,
          title: chat.title,
          contentHash: manifest.contentHash,
          syncVersion: String(nextVersion),
          stepCount: String(stepCount)
        },
        remote?.id
      );
      await this.setLink(chat.uuid, { fileId: res.id, hash: manifest.contentHash, name, syncVersion: nextVersion });
    });
    vscode.window.showInformationMessage(`Chat "${name}" uploaded to Google Drive (v${nextVersion}).`);
    this.onChange();
  }

  async download(remote?: DriveChat): Promise<void> {
    if (!remote) {
      const list = await this.progress('Reading Google Drive…', () => this.drive.list());
      if (!list.length) {
        vscode.window.showInformationMessage('No chats found on Google Drive.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        list.map((c) => ({ label: c.name, description: c.repo, detail: `${c.modified.toLocaleString()} · ${c.uuid}`, chat: c })),
        { placeHolder: 'Select a chat to import', matchOnDetail: true }
      );
      remote = pick?.chat;
    }
    if (remote) {
      await this.doDownload(remote);
    }
  }

  private async resolveDownloadWorkspace(uuid: string, remoteWorkspaceUri?: string): Promise<string | undefined> {
    const mapped = this.getWorkspacePath(uuid);
    if (mapped && fs.existsSync(mapped)) {
      return vscode.Uri.file(mapped).toString();
    }
    if (remoteWorkspaceUri) {
      try {
        const origPath = vscode.Uri.parse(remoteWorkspaceUri).fsPath;
        if (origPath && fs.existsSync(origPath)) {
          await this.setWorkspacePath(uuid, origPath);
          return vscode.Uri.file(origPath).toString();
        }
      } catch {
        /* URI non valido su questo OS */
      }
    }
    const defaultUri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
      openLabel: 'Select local workspace',
      title: `Select the local workspace folder for "${uuid.slice(0, 8)}"`
    });
    if (!picked || !picked.length) {
      return undefined;
    }
    await this.setWorkspacePath(uuid, picked[0].fsPath);
    return picked[0].toString();
  }

  private async doDownload(remote: DriveChat): Promise<void> {
    assertChatClosed(this.root(), remote.uuid); // rifiuta se la chat è aperta
    const localExists =
      fs.existsSync(path.join(convDir(this.root()), `${remote.uuid}.db`)) ||
      fs.existsSync(path.join(convDir(this.root()), `${remote.uuid}.pb`));
    if (localExists && this.cfg().get<boolean>('confirmBeforeDownloadOverwrite', true)) {
      const steps = remote.stepCount ?? '?';
      const ans = await vscode.window.showWarningMessage(
        `Overwrite local chat "${remote.name}"?\nDrive: ${steps} steps · ${remote.modified.toLocaleString()}`,
        { modal: true },
        'Overwrite local'
      );
      if (ans !== 'Overwrite local') {
        return;
      }
    }
    const buf = await this.progress(`Downloading "${remote.name}"…`, () => this.drive.download(remote.id));
    const { manifest } = await readManifest(buf);
    const resolvedWs = await this.resolveDownloadWorkspace(remote.uuid, manifest.workspaceUri);
    if (!resolvedWs) {
      return;
    }
    const res = await this.progress(`Importing "${remote.name}"…`, async () => {
      const r = await importPackage(this.root(), buf, this.cfg().get<boolean>('autoBackupBeforeOverwrite', true), resolvedWs);
      const ver = r.manifest.syncVersion ?? remote.syncVersion ?? 1;
      const finalHash = computeLocalHash(this.root(), remote.uuid);
      await this.setLink(remote.uuid, { fileId: remote.id, hash: finalHash, name: r.manifest.title || remote.name, syncVersion: ver });
      return r;
    });
    const note =
      res.index === 'updated'
        ? 'Index (.pb and .db) updated.'
        : 'Index (.pb) updated (the daemon keeps .db open: reload or restart the IDE if it does not appear immediately).';
    this.onChange();
    const action = await vscode.window.showInformationMessage(
      `Chat "${remote.name}" imported. ${note}${res.backup ? ' Backup: ' + res.backup : ''}`,
      'Reload Window'
    );
    if (action === 'Reload Window') {
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
  }

  /** Up & Down automatico tramite UUID (nessuna richiesta di nome se già collegata). */
  async sync(chat: LocalChat): Promise<void> {
    const remote = await this.progress('Checking Google Drive…', () => this.drive.findByUuid(chat.uuid));
    if (!remote) {
      return this.upload(chat);
    }
    const local = computeLocalHash(this.root(), chat.uuid);
    const base = this.getLink(chat.uuid)?.hash;
    if (local === remote.contentHash) {
      await this.setLink(chat.uuid, { fileId: remote.id, hash: local, name: remote.name, syncVersion: remote.syncVersion || this.getLink(chat.uuid)?.syncVersion || 1 });
      vscode.window.showInformationMessage('Chat is already in sync.');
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
        `Different versions for "${remote.name}". Local: ${chat.modified.toLocaleString()} · Drive: ${remote.modified.toLocaleString()}.`,
        { modal: true },
        'Upload local to Drive',
        'Download from Drive'
      );
      dir = pick === 'Upload local to Drive' ? 'up' : pick === 'Download from Drive' ? 'down' : undefined;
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

  /** Reindicizza in agyhub_summaries_proto.pb tutte le chat locali mancanti dal .pb. */
  async repairIndex(): Promise<number> {
    const root = this.root();
    const chats = await scanLocalChats(root);
    let existing = new Set<string>();
    try {
      const fs = await import('fs');
      if (fs.existsSync(hubProtoPath(root))) {
        existing = new Set(parseHubProto(fs.readFileSync(hubProtoPath(root))).keys());
      }
    } catch {
      /* proto assente o illeggibile */
    }
    const currentWs = vscode.workspace.workspaceFolders?.[0]?.uri.toString();
    let count = 0;
    for (const c of chats) {
      if (existing.has(c.uuid)) {
        continue;
      }
      const stepCount = typeof c.summaryRow?.step_count === 'number' ? c.summaryRow.step_count : 1;
      upsertHubProto(root, c.uuid, {
        title: c.title,
        stepCount,
        modified: c.modified,
        workspaceUri: c.workspaceUri ?? currentWs
      });
      await upsertSummary(root, c.uuid, c.summaryRow, {
        title: c.title,
        workspaceUri: c.workspaceUri ?? currentWs,
        modified: c.modified
      });
      count++;
    }
    this.onChange();
    return count;
  }

  async deleteFromDrive(remote: DriveChat): Promise<void> {
    const ans = await vscode.window.showWarningMessage(
      `Permanently delete "${remote.name}" from Google Drive?`,
      { modal: true },
      'Delete from Drive'
    );
    if (ans !== 'Delete from Drive') {
      return;
    }
    await this.progress(`Deleting "${remote.name}"…`, () => this.drive.deleteFile(remote.id));
    vscode.window.showInformationMessage(`Chat "${remote.name}" deleted from Google Drive.`);
    this.onChange();
  }

  async restoreLocalBackup(uuid: string, title?: string): Promise<void> {
    assertChatClosed(this.root(), uuid);
    const label = title || uuid.slice(0, 8);
    const ans = await vscode.window.showWarningMessage(
      `Restore the previous local backup for "${label}"? Current files will be replaced.`,
      { modal: true },
      'Restore Backup'
    );
    if (ans !== 'Restore Backup') {
      return;
    }
    const ok = restoreBackup(this.root(), uuid);
    if (!ok) {
      vscode.window.showWarningMessage(`No backup found for "${label}".`);
      return;
    }
    this.onChange();
    const action = await vscode.window.showInformationMessage(`Backup restored for "${label}".`, 'Reload Window');
    if (action === 'Reload Window') {
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
  }
}
