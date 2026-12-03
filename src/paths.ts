import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function geminiHome(): string {
  return path.join(os.homedir(), '.gemini');
}

/** Radice dati: override > ~/.gemini/antigravity > ~/.gemini/antigravity-ide */
export function resolveRoot(override?: string): string {
  if (override && override.trim()) {
    return override.trim();
  }
  const ag = path.join(geminiHome(), 'antigravity');
  if (fs.existsSync(ag)) {
    return ag;
  }
  return path.join(geminiHome(), 'antigravity-ide');
}

export const convDir = (root: string) => path.join(root, 'conversations');
export const brainDir = (root: string, uuid: string) => path.join(root, 'brain', uuid);
export const dbPath = (root: string, uuid: string) => path.join(convDir(root), `${uuid}.db`);
export const doneMarker = (root: string, uuid: string) => path.join(convDir(root), `.${uuid}.done`);
export const backupDir = (root: string, uuid: string) => path.join(root, 'chat-sync-backups', uuid);

/** Possibili file conversation_summaries.db (radice scelta, poi radice agent). */
export function summaryDbCandidates(root: string): string[] {
  const list = [path.join(root, 'conversation_summaries.db'), path.join(geminiHome(), 'antigravity', 'conversation_summaries.db')];
  return list.filter((p, i) => list.indexOf(p) === i && fs.existsSync(p));
}

export function hubProtoPath(root: string): string {
  return path.join(root, 'agyhub_summaries_proto.pb');
}
