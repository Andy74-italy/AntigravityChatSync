import * as vscode from 'vscode';
import { AuthManager, NotLoggedInError } from './auth/oauth';
import { DriveService } from './drive/driveClient';
import { ChatOpenError } from './local/lockGuard';
import { SyncEngine } from './sync/engine';
import { DriveChatsProvider, LocalChatsProvider } from './ui/providers';

export function activate(ctx: vscode.ExtensionContext) {
  const auth = new AuthManager(ctx);
  const drive = new DriveService(auth, () => vscode.workspace.getConfiguration('chatSync').get<string>('driveFolderName', 'AntigravityChatSync'));

  let localView: LocalChatsProvider;
  let driveView: DriveChatsProvider;

  const refresh = () => {
    localView?.refresh();
    driveView?.refresh();
  };

  const engine = new SyncEngine(ctx, drive, refresh);
  localView = new LocalChatsProvider(engine);
  driveView = new DriveChatsProvider(drive, auth, engine);

  const guard = (fn: (...a: any[]) => Promise<unknown>) => async (...a: any[]) => {
    try {
      await fn(...a);
    } catch (e) {
      if (e instanceof NotLoggedInError) {
        const r = await vscode.window.showWarningMessage(e.message, 'Login');
        if (r === 'Login') {
          await vscode.commands.executeCommand('chatSync.login');
        }
      } else if (e instanceof ChatOpenError) {
        vscode.window.showWarningMessage(e.message);
      } else {
        vscode.window.showErrorMessage(`Chat Sync: ${(e as Error).message}`);
      }
    }
  };

  const uuidOf = (node: unknown): string | undefined => (node as { uuid?: string } | undefined)?.uuid;

  const reg = (id: string, fn: (...a: any[]) => Promise<unknown>) => ctx.subscriptions.push(vscode.commands.registerCommand(id, guard(fn)));

  reg('chatSync.configureCredentials', async () => {
    await auth.configureCredentials();
  });
  reg('chatSync.importCredentialsJson', async () => {
    await auth.importCredentialsJson();
  });
  reg('chatSync.login', async () => {
    await auth.login();
    refresh();
    if (await auth.isLoggedIn()) {
      vscode.window.showInformationMessage('Logged in to Google Drive.');
    }
  });
  reg('chatSync.logout', async () => {
    await auth.logout();
    refresh();
    vscode.window.showInformationMessage('Logged out from Google Drive.');
  });
  reg('chatSync.refresh', async () => refresh());
  reg('chatSync.openSettings', async () => {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'chatSync');
  });
  reg('chatSync.repairIndex', async () => {
    const n = await engine.repairIndex();
    vscode.window.showInformationMessage(n > 0 ? `Reindexed ${n} chats in agyhub_summaries_proto.pb.` : 'Index is already up to date: no missing chats.');
  });
  reg('chatSync.upload', async (node?: unknown) => {
    const u = uuidOf(node);
    const chat = u ? (await import('./local/chatScanner')).scanLocalChats(engine.root()).then((l) => l.find((c) => c.uuid === u)) : engine.pickLocal('Select a chat to upload');
    const c = await chat;
    if (c) {
      await engine.upload(c);
    }
  });
  reg('chatSync.sync', async (node?: unknown) => {
    const u = uuidOf(node);
    if (u) {
      await engine.syncByUuid(u);
    } else {
      const c = await engine.pickLocal('Select a chat to sync');
      if (c) {
        await engine.sync(c);
      }
    }
  });
  reg('chatSync.download', async (node?: any) => {
    await engine.download(node && node.id && node.uuid ? node : undefined);
  });
  reg('chatSync.deleteFromDrive', async (node?: any) => {
    if (node && node.id && node.uuid) {
      await engine.deleteFromDrive(node);
    }
  });
  reg('chatSync.restoreBackup', async (node?: any) => {
    const u = uuidOf(node);
    if (u) {
      await engine.restoreLocalBackup(u, node?.title);
    } else {
      const c = await engine.pickLocal('Select a chat to restore its local backup');
      if (c) {
        await engine.restoreLocalBackup(c.uuid, c.title);
      }
    }
  });
  reg('chatSync.showMenu', async () => {
    const items = [
      { label: '$(sync) Sync Chat…', cmd: 'chatSync.sync' },
      { label: '$(cloud-upload) Upload Chat…', cmd: 'chatSync.upload' },
      { label: '$(cloud-download) Download Chat from Drive…', cmd: 'chatSync.download' },
      { label: '$(sign-in) Login to Google Drive', cmd: 'chatSync.login' },
      { label: '$(gear) Open Settings', cmd: 'chatSync.openSettings' },
      { label: '$(refresh) Repair Local Chat Index (.pb)', cmd: 'chatSync.repairIndex' },
      { label: '$(file) Import Credentials from JSON', cmd: 'chatSync.importCredentialsJson' },
      { label: '$(key) Configure OAuth Credentials', cmd: 'chatSync.configureCredentials' },
      { label: '$(sign-out) Logout', cmd: 'chatSync.logout' }
    ];
    const p = await vscode.window.showQuickPick(items, { placeHolder: 'Antigravity Chat Sync' });
    if (p) {
      await vscode.commands.executeCommand(p.cmd);
    }
  });

  const localTree = vscode.window.createTreeView('chatSync.local', { treeDataProvider: localView });
  localTree.description = `v${(ctx.extension.packageJSON as { version: string }).version}`;

  ctx.subscriptions.push(
    localTree,
    vscode.window.registerTreeDataProvider('chatSync.drive', driveView)
  );
  void auth.autoImportForDebug().catch((e) => vscode.window.showWarningMessage(`Chat Sync: ${(e as Error).message}`));
}

export function deactivate() {}
