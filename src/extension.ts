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
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = 'chatSync.showMenu';

  const updateStatus = async () => {
    const ok = await auth.isLoggedIn();
    status.text = ok ? '$(cloud) Chat Sync' : '$(cloud) Chat Sync: login';
    status.tooltip = ok ? 'Antigravity Chat Sync — clic per il menu' : 'Clic per effettuare il login a Google Drive';
    status.show();
  };
  const refresh = () => {
    localView?.refresh();
    driveView?.refresh();
    void updateStatus();
  };

  const engine = new SyncEngine(ctx, drive, refresh);
  localView = new LocalChatsProvider(engine);
  driveView = new DriveChatsProvider(drive, auth);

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
      vscode.window.showInformationMessage('Login a Google Drive completato.');
    }
  });
  reg('chatSync.logout', async () => {
    await auth.logout();
    refresh();
  });
  reg('chatSync.refresh', async () => refresh());
  reg('chatSync.repairIndex', async () => {
    const n = await engine.repairIndex();
    vscode.window.showInformationMessage(n > 0 ? `Reindicizzate ${n} chat in agyhub_summaries_proto.pb.` : 'Indice già allineato: nessuna chat mancante.');
  });
  reg('chatSync.upload', async (node?: unknown) => {
    const u = uuidOf(node);
    const chat = u ? (await import('./local/chatScanner')).scanLocalChats(engine.root()).then((l) => l.find((c) => c.uuid === u)) : engine.pickLocal('Scegli la chat da caricare');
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
      const c = await engine.pickLocal('Scegli la chat da sincronizzare');
      if (c) {
        await engine.sync(c);
      }
    }
  });
  reg('chatSync.download', async (node?: any) => {
    await engine.download(node && node.id && node.uuid ? node : undefined);
  });
  reg('chatSync.showMenu', async () => {
    const items = [
      { label: '$(sync) Sincronizza chat…', cmd: 'chatSync.sync' },
      { label: '$(cloud-upload) Carica chat…', cmd: 'chatSync.upload' },
      { label: '$(cloud-download) Scarica chat da Drive…', cmd: 'chatSync.download' },
      { label: '$(sign-in) Login Google Drive', cmd: 'chatSync.login' },
      { label: '$(refresh) Ripara indice chat locali (.pb)', cmd: 'chatSync.repairIndex' },
      { label: '$(file) Importa credenziali da JSON', cmd: 'chatSync.importCredentialsJson' },
      { label: '$(key) Configura credenziali OAuth', cmd: 'chatSync.configureCredentials' },
      { label: '$(sign-out) Logout', cmd: 'chatSync.logout' }
    ];
    const p = await vscode.window.showQuickPick(items, { placeHolder: 'Antigravity Chat Sync' });
    if (p) {
      await vscode.commands.executeCommand(p.cmd);
    }
  });

  ctx.subscriptions.push(
    status,
    vscode.window.registerTreeDataProvider('chatSync.local', localView),
    vscode.window.registerTreeDataProvider('chatSync.drive', driveView)
  );
  void auth.autoImportForDebug().catch((e) => vscode.window.showWarningMessage(`Chat Sync: ${(e as Error).message}`));
  void updateStatus();
}

export function deactivate() {}
