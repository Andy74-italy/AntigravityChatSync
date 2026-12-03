import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import * as vscode from 'vscode';
import { CodeChallengeMethod, OAuth2Client, Credentials } from 'google-auth-library';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKENS_KEY = 'chatSync.tokens';
const SECRET_KEY = 'chatSync.oauthClientSecret';

export class NotLoggedInError extends Error {
  constructor(msg = 'Non hai effettuato il login a Google Drive. Esegui "Chat Sync: Login Google Drive".') {
    super(msg);
  }
}

export class AuthManager {
  constructor(private readonly ctx: vscode.ExtensionContext) {}

  private clientId(): string {
    return vscode.workspace.getConfiguration('chatSync').get<string>('oauthClientId', '').trim();
  }

  /** Chiede Client ID (-> settings) e Client Secret (-> SecretStorage cifrato). */
  async configureCredentials(): Promise<boolean> {
    const id = await vscode.window.showInputBox({
      title: 'OAuth Client ID (App desktop)',
      value: this.clientId(),
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'Obbligatorio')
    });
    if (!id) {
      return false;
    }
    const secret = await vscode.window.showInputBox({
      title: 'OAuth Client Secret',
      password: true,
      ignoreFocusOut: true,
      placeHolder: 'Lascia vuoto per mantenere quello esistente',
      prompt: 'Salvato cifrato in SecretStorage, mai nei settings.'
    });
    await vscode.workspace.getConfiguration('chatSync').update('oauthClientId', id.trim(), vscode.ConfigurationTarget.Global);
    if (secret) {
      await this.ctx.secrets.store(SECRET_KEY, secret.trim());
    }
    return true;
  }

  /** Legge installed.client_id / installed.client_secret da un client_secret_*.json di Google Cloud. */
  async importCredentialsFile(file: string): Promise<void> {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { installed?: { client_id?: string; client_secret?: string } };
    const id = json.installed?.client_id;
    const secret = json.installed?.client_secret;
    if (!id || !secret) {
      throw new Error('JSON non valido: servono installed.client_id e installed.client_secret (client OAuth "App desktop").');
    }
    await vscode.workspace.getConfiguration('chatSync').update('oauthClientId', id, vscode.ConfigurationTarget.Global);
    await this.ctx.secrets.store(SECRET_KEY, secret);
  }

  async importCredentialsJson(): Promise<boolean> {
    const sel = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: { JSON: ['json'] },
      openLabel: 'Importa client_secret_*.json',
      title: 'Seleziona il JSON delle credenziali OAuth scaricato da Google Cloud'
    });
    if (!sel?.[0]) {
      return false;
    }
    await this.importCredentialsFile(sel[0].fsPath);
    vscode.window.showInformationMessage('Credenziali OAuth importate (secret salvato cifrato).');
    return true;
  }

  /** Solo in modalità Development: importa automaticamente client_secret*.json dalla root del progetto se mancano credenziali. */
  async autoImportForDebug(): Promise<void> {
    if (this.ctx.extensionMode !== vscode.ExtensionMode.Development) {
      return;
    }
    if (this.clientId() && (await this.ctx.secrets.get(SECRET_KEY))) {
      return;
    }
    const dir = this.ctx.extensionPath;
    const f = fs.readdirSync(dir).find((n) => /^client_secret.*\.json$/i.test(n));
    if (f) {
      await this.importCredentialsFile(path.join(dir, f));
    }
  }

  async isLoggedIn(): Promise<boolean> {
    return !!(await this.ctx.secrets.get(TOKENS_KEY));
  }

  async logout(): Promise<void> {
    await this.ctx.secrets.delete(TOKENS_KEY);
  }

  async login(): Promise<void> {
    if (!this.clientId() || !(await this.ctx.secrets.get(SECRET_KEY))) {
      const choice = await vscode.window.showQuickPick(
        [
          { label: '$(file) Importa client_secret_*.json', id: 'json' },
          { label: '$(edit) Inserisci manualmente', id: 'manual' }
        ],
        { placeHolder: 'Credenziali OAuth mancanti' }
      );
      if (!choice) {
        return;
      }
      const ok = choice.id === 'json' ? await this.importCredentialsJson() : await this.configureCredentials();
      if (!ok) {
        return;
      }
    }
    const clientId = this.clientId();
    const clientSecret = (await this.ctx.secrets.get(SECRET_KEY)) ?? '';
    const state = Math.random().toString(36).slice(2);

    const server = http.createServer();
    await new Promise<void>((res) => server.listen(0, '127.0.0.1', res));
    const port = (server.address() as { port: number }).port;
    const redirectUri = `http://127.0.0.1:${port}`;
    const client = new OAuth2Client({ clientId, clientSecret, redirectUri });
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();

    const codePromise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Login scaduto (3 minuti).')), 180000);
      server.on('request', (req, res) => {
        const u = new URL(req.url ?? '/', redirectUri);
        const code = u.searchParams.get('code');
        const err = u.searchParams.get('error');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(code && u.searchParams.get('state') === state ? '<h3>Login completato. Puoi chiudere questa scheda.</h3>' : '<h3>Login non riuscito.</h3>');
        if (err) {
          clearTimeout(timer);
          reject(new Error(`OAuth: ${err}`));
        } else if (code && u.searchParams.get('state') === state) {
          clearTimeout(timer);
          resolve(code);
        }
      });
    });

    try {
      const url = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: [SCOPE],
        state,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256
      });
      await vscode.env.openExternal(vscode.Uri.parse(url));
      const code = await codePromise;
      const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
      await this.ctx.secrets.store(TOKENS_KEY, JSON.stringify(tokens));
    } finally {
      server.close();
    }
  }

  async client(): Promise<OAuth2Client> {
    const raw = await this.ctx.secrets.get(TOKENS_KEY);
    const secret = await this.ctx.secrets.get(SECRET_KEY);
    if (!raw || !secret || !this.clientId()) {
      throw new NotLoggedInError();
    }
    const c = new OAuth2Client({ clientId: this.clientId(), clientSecret: secret });
    c.setCredentials(JSON.parse(raw) as Credentials);
    c.on('tokens', (t) => {
      const merged = { ...(JSON.parse(raw) as Credentials), ...t };
      void this.ctx.secrets.store(TOKENS_KEY, JSON.stringify(merged));
    });
    return c;
  }
}
