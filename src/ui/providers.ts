import * as vscode from 'vscode';
import { DriveChat, DriveService } from '../drive/driveClient';
import { AuthManager } from '../auth/oauth';
import { LocalChat, scanLocalChats } from '../local/chatScanner';
import { SyncEngine } from '../sync/engine';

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
    const linked = !!this.engine.getLink(c.uuid);
    const item = new vscode.TreeItem(c.title, vscode.TreeItemCollapsibleState.None);
    item.description = [c.repo, c.modified.toLocaleDateString(), c.isOpen ? '(aperta)' : ''].filter(Boolean).join(' · ');
    item.tooltip = `${c.uuid}\n${c.workspaceUri ?? ''}\nUltima modifica: ${c.modified.toLocaleString()}`;
    item.iconPath = new vscode.ThemeIcon(linked ? 'cloud' : 'comment-discussion');
    item.contextValue = 'localChat';
    item.command = undefined;
    (item as vscode.TreeItem & { uuid?: string }).uuid = c.uuid;
    return item;
  }
}

type DriveNode = DriveChat | { login: true } | { error: string };

export class DriveChatsProvider implements vscode.TreeDataProvider<DriveNode> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  constructor(private readonly drive: DriveService, private readonly auth: AuthManager) {}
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
      const i = new vscode.TreeItem('Accedi a Google Drive…');
      i.command = { command: 'chatSync.login', title: 'Login' };
      i.iconPath = new vscode.ThemeIcon('sign-in');
      return i;
    }
    if ('error' in n) {
      const i = new vscode.TreeItem(`Errore: ${n.error}`);
      i.iconPath = new vscode.ThemeIcon('error');
      return i;
    }
    const i = new vscode.TreeItem(n.name);
    i.description = [n.repo, n.modified.toLocaleDateString()].filter(Boolean).join(' · ');
    i.tooltip = `${n.fileName}\nUltima modifica: ${n.modified.toLocaleString()}`;
    i.iconPath = new vscode.ThemeIcon('cloud-download');
    i.contextValue = 'driveChat';
    return i;
  }
}
