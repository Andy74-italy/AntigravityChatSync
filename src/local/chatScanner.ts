import * as fs from 'fs';
import * as path from 'path';
import { convDir, hubProtoPath, UUID_RE } from '../paths';
import { HubEntry, parseHubProto } from './hubProto';
import { isChatOpen } from './lockGuard';
import { readSummaries } from './summaryIndex';

export interface LocalChat {
  uuid: string;
  title: string;
  workspaceUri?: string;
  repo: string;
  modified: Date;
  format: 'db' | 'pb';
  isOpen: boolean;
  summaryRow?: Record<string, unknown>;
}

export function repoFromUri(uri?: string): string {
  if (!uri) {
    return '';
  }
  try {
    const p = decodeURIComponent(uri.replace(/^file:\/\/\//, '')).replace(/\/+$/, '');
    return path.posix.basename(p);
  } catch {
    return '';
  }
}

export async function scanLocalChats(root: string): Promise<LocalChat[]> {
  const dir = convDir(root);
  if (!fs.existsSync(dir)) {
    return [];
  }
  const summaries = await readSummaries(root);
  let hub = new Map<string, HubEntry>();
  try {
    hub = parseHubProto(fs.readFileSync(hubProtoPath(root)));
  } catch {
    /* proto assente */
  }
  const chats: LocalChat[] = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^(.+)\.(db|pb)$/.exec(f);
    if (!m || !UUID_RE.test(m[1])) {
      continue;
    }
    const uuid = m[1].toLowerCase();
    const st = fs.statSync(path.join(dir, f));
    const s = summaries.get(uuid);
    const h = hub.get(uuid);
    const ws = s?.workspaceUri ?? h?.workspace;
    chats.push({
      uuid,
      title: s?.title || h?.title || `Chat ${uuid.slice(0, 8)}`,
      workspaceUri: ws,
      repo: repoFromUri(ws),
      modified: s?.modified ?? h?.modified ?? st.mtime,
      format: m[2] as 'db' | 'pb',
      isOpen: isChatOpen(root, m[1]),
      summaryRow: s?.row
    });
  }
  return chats.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}
