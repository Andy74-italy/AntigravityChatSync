import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import { backupChat } from '../local/backup';
import { upsertHubProto } from '../local/hubProto';
import { assertChatClosed } from '../local/lockGuard';
import { repoFromUri } from '../local/chatScanner';
import { upsertSummary, UpsertResult } from '../local/summaryIndex';
import { updateDbWorkspaceUri } from '../local/sqlite';
import { backupDir, brainDir, convDir, doneMarker, UUID_RE } from '../paths';
import { Manifest } from './pack';

export interface ImportResult {
  manifest: Manifest;
  index: UpsertResult;
  backup?: string;
}

export async function readManifest(buf: Buffer): Promise<{ zip: JSZip; manifest: Manifest }> {
  const zip = await JSZip.loadAsync(buf);
  const mf = zip.file('manifest.json');
  if (!mf) {
    throw new Error('Invalid archive: manifest.json is missing.');
  }
  const manifest = JSON.parse(await mf.async('string')) as Manifest;
  if (manifest.schemaVersion !== 1 || !UUID_RE.test(manifest.uuid)) {
    throw new Error('Unsupported manifest.json or invalid UUID.');
  }
  return { zip, manifest };
}

function allowed(p: string, uuid: string): boolean {
  if (p.includes('..') || p.startsWith('/') || p.includes('\\')) {
    return false;
  }
  return p.startsWith(`brain/${uuid}/`) || /^conversations\/[0-9a-f-]{36}\.(db|db-wal|db-shm|pb)$/i.test(p) && p.startsWith(`conversations/${uuid}.`);
}

export async function importPackage(
  root: string,
  buf: Buffer,
  autoBackup: boolean,
  currentWorkspaceUri?: string
): Promise<ImportResult> {
  const { zip, manifest } = await readManifest(buf);
  const uuid = manifest.uuid.toLowerCase();
  assertChatClosed(root, uuid);

  // Verifica integrità prima di toccare il disco.
  const payload = new Map<string, Buffer>();
  for (const f of manifest.files) {
    if (!allowed(f.path, uuid)) {
      throw new Error(`Disallowed path in archive: ${f.path}`);
    }
    const entry = zip.file(f.path);
    if (!entry) {
      throw new Error(`Missing file in archive: ${f.path}`);
    }
    const data = await entry.async('nodebuffer');
    if (crypto.createHash('sha256').update(data).digest('hex') !== f.sha256) {
      throw new Error(`Checksum mismatch: ${f.path}`);
    }
    payload.set(f.path, data);
  }

  const backup = autoBackup ? backupChat(root, uuid) : undefined;

  // Rimuove sidecar e brain precedenti (la chat è chiusa: un -wal stale corromperebbe il nuovo .db).
  for (const ext of ['db', 'db-wal', 'db-shm', 'pb']) {
    fs.rmSync(path.join(convDir(root), `${uuid}.${ext}`), { force: true });
  }
  fs.rmSync(brainDir(root, uuid), { recursive: true, force: true });

  fs.mkdirSync(convDir(root), { recursive: true });
  fs.mkdirSync(brainDir(root, uuid), { recursive: true });
  for (const [p, data] of payload) {
    if (p.endsWith('-shm')) {
      continue; // l'indice shared-memory è locale alla macchina: SQLite lo ricostruisce dal -wal
    }
    const dest = path.join(root, ...p.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  }
  fs.writeFileSync(doneMarker(root, uuid), '');
  void backupDir;

  const title = manifest.title || manifest.name;
  const modified = new Date(manifest.modifiedAt);
  const stepCount = typeof manifest.summaryRow?.step_count === 'number' ? manifest.summaryRow.step_count : 1;
  const workspaceUri = currentWorkspaceUri || manifest.workspaceUri;

  if (workspaceUri) {
    await updateDbWorkspaceUri(path.join(convDir(root), `${uuid}.db`), manifest.workspaceUri, workspaceUri);
  }

  upsertHubProto(root, uuid, {
    title,
    stepCount,
    modified,
    workspaceUri
  });

  const index = await upsertSummary(root, uuid, manifest.summaryRow, {
    title,
    workspaceUri,
    modified
  });
  void repoFromUri;
  return { manifest, index, backup };
}
