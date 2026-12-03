import * as vscode from 'vscode';
import { AuthManager } from '../auth/oauth';
import { DriveChat, DriveService } from '../drive/driveClient';
import { hasBackup } from '../local/backup';
import { LocalChat, scanLocalChats } from '../local/chatScanner';
import { computeLocalHash } from '../pack/pack';
import { SyncEngine } from '../sync/engine';

function formatCompactDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

export class LocalChatsProvider implements vscode.TreeDataProvider<LocalChat> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(private readonly engine: SyncEngine) {}
  refresh() {
    this.emitter.fire();
  }
  async getChildren(): Promise<LocalChat[]> {
    try {
      return await scanLocalChats(this.engine.root());
    } catch {
      return [];
    }
  }
  getTreeItem(c: LocalChat): vscode.TreeItem {
    const root = this.engine.root();
    const link = this.engine.getLink(c.uuid);
    let dirty = !link;
    if (link) {
      try {
        dirty = computeLocalHash(root, c.uuid) !== link.hash;
      } catch {
        dirty = true;
      }
    }
    const steps = typeof c.summaryRow?.step_count === 'number' ? c.summaryRow.step_count : undefined;
    const stepLabel = steps !== undefined ? `${steps} msg` : undefined;
    const verLabel = link ? `v${link.syncVersion}` : undefined;
    const item = new vscode.TreeItem(c.title, vscode.TreeItemCollapsibleState.None);
    item.description = [verLabel, stepLabel, formatCompactDate(c.modified), c.isOpen ? '(open)' : ''].filter(Boolean).join(' · ');

    const localPath = this.engine.getWorkspacePath(c.uuid) || c.workspaceUri || 'N/A';
    item.tooltip = [
      `Title: ${c.title}`,
      `ID: ${c.uuid.slice(0, 8)} (${c.uuid})`,
      link ? `Version: v${link.syncVersion}` : undefined,
      steps !== undefined ? `Messages/Steps: ${steps}` : undefined,
      `Workspace: ${localPath}`,
      `Last modified: ${c.modified.toLocaleString()}`,
      !link ? 'Status: local only (not on Drive)' : dirty ? 'Status: local changes ready to upload' : 'Status: aligned with Drive'
    ]
      .filter(Boolean)
      .join('\n');

    item.iconPath = !link
      ? new vscode.ThemeIcon('cloud-upload', new vscode.ThemeColor('disabledForeground'))
      : dirty
        ? new vscode.ThemeIcon('cloud-upload', new vscode.ThemeColor('charts.orange'))
        : new vscode.ThemeIcon('cloud-upload', new vscode.ThemeColor('foreground'));
    item.contextValue = hasBackup(root, c.uuid) ? 'localChatWithBackup' : 'localChat';
    item.command = undefined;
    (item as vscode.TreeItem & { uuid?: string }).uuid = c.uuid;
    return item;
  }
}

type DriveNode = DriveChat | { login: true } | { error: string };

export class DriveChatsProvider implements vscode.TreeDataProvider<DriveNode> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(
    private readonly drive: DriveService,
    private readonly auth: AuthManager,
    private readonly engine: SyncEngine
  ) {}
  refresh() {
    this.emitter.fire();
  }
  async getChildren(): Promise<DriveNode[]> {
    if (!(await this.auth.isLoggedIn())) {
      return [{ login: true }];
    }
    try {
      return await this.drive.list();
    } catch (e) {
      return [{ error: (e as Error).message }];
    }
  }
  getTreeItem(n: DriveNode): vscode.TreeItem {
    if ('login' in n) {
      const i = new vscode.TreeItem('Sign in to Google Drive…');
      i.command = { command: 'chatSync.login', title: 'Login' };
      i.iconPath = new vscode.ThemeIcon('sign-in');
      return i;
    }
    if ('error' in n) {
      const i = new vscode.TreeItem(`Error: ${n.error}`);
      i.iconPath = new vscode.ThemeIcon('error');
      return i;
    }
    const localVer = this.engine.getLink(n.uuid)?.syncVersion ?? 0;
    const remoteVer = n.syncVersion || 1;
    const hasUpdate = remoteVer > localVer || !this.engine.getLink(n.uuid);

    const stepLabel = n.stepCount !== undefined ? `${n.stepCount} msg` : undefined;
    const i = new vscode.TreeItem(n.name);
    i.description = [`v${remoteVer}`, stepLabel, formatCompactDate(n.modified)].filter(Boolean).join(' · ');

    const localPath = this.engine.getWorkspacePath(n.uuid);
    i.tooltip = [
      `Name: ${n.name}`,
      `ID: ${n.uuid.slice(0, 8)} (${n.uuid})`,
      `Version: v${remoteVer}`,
      n.stepCount !== undefined ? `Messages/Steps: ${n.stepCount}` : undefined,
      localPath ? `Local workspace: ${localPath}` : undefined,
      `Last modified: ${n.modified.toLocaleString()}`,
      hasUpdate ? 'Status: update available to download' : 'Status: aligned with local copy'
    ]
      .filter(Boolean)
      .join('\n');

    i.iconPath = hasUpdate
      ? new vscode.ThemeIcon('cloud-download', new vscode.ThemeColor('charts.blue'))
      : new vscode.ThemeIcon('cloud-download', new vscode.ThemeColor('foreground'));
    i.contextValue = 'driveChat';
    return i;
  }
}
