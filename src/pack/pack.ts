import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import JSZip from 'jszip';
import { LocalChat } from '../local/chatScanner';
import { brainDir, convDir } from '../paths';

export interface ManifestFile {
  path: string;
  size: number;
  sha256: string;
}

export interface Manifest {
  schemaVersion: 1;
  uuid: string;
  name: string;
  title: string;
  repo: string;
  workspaceUri?: string;
  createdAt: string;
  modifiedAt: string;
  uploadedAt: string;
  contentHash: string;
  syncVersion: number;
  sourceOs: NodeJS.Platform;
  ideRoot: string;
  format: 'db' | 'pb';
  files: ManifestFile[];
  summaryRow?: Record<string, unknown>;
  extensionVersion: string;
}

interface Entry {
  zipPath: string;
  abs: string;
}

function walk(dir: string, base: string, out: Entry[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(abs, base + '/' + e.name, out);
    } else if (e.isFile()) {
      out.push({ zipPath: base + '/' + e.name, abs });
    }
  }
}

/**
 * Snapshot coerente: .db, -wal e -shm vengono copiati insieme in una cartella temporanea
 * (nel minor tempo possibile), così gli ultimi messaggi presenti nel WAL non si perdono.
 */
function snapshotConversation(root: string, uuid: string): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chatsync-'));
  for (const ext of ['db', 'db-wal', 'db-shm', 'pb']) {
    const src = path.join(convDir(root), `${uuid}.${ext}`);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(tmp, `${uuid}.${ext}`));
    }
  }
  return tmp;
}

function collect(root: string, uuid: string, convSrc: string = convDir(root)): Entry[] {
  const out: Entry[] = [];
  for (const ext of ['db', 'db-wal', 'db-shm', 'pb']) {
    const abs = path.join(convSrc, `${uuid}.${ext}`);
    if (fs.existsSync(abs)) {
      out.push({ zipPath: `conversations/${uuid}.${ext}`, abs });
    }
  }
  const brain = brainDir(root, uuid);
  if (fs.existsSync(brain)) {
    walk(brain, `brain/${uuid}`, out);
  }
  return out;
}

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

export function hashOfFiles(files: ManifestFile[]): string {
  const h = crypto.createHash('sha256');
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    h.update(`${f.path}:${f.sha256}\n`);
  }
  return h.digest('hex');
}

/** Hash del contenuto locale (usato per decidere up/down). */
export function computeLocalHash(root: string, uuid: string): string {
  const snap = snapshotConversation(root, uuid);
  try {
    return hashEntries(collect(root, uuid, snap));
  } finally {
    fs.rmSync(snap, { recursive: true, force: true });
  }
}

function hashEntries(entries: Entry[]): string {
  const files = entries
    .filter((e) => !e.zipPath.endsWith('-shm')) // -shm è volatile: escluso dall'hash
    .map((e) => {
    const b = fs.readFileSync(e.abs);
    return { path: e.zipPath, size: b.length, sha256: sha(b) };
  });
  return hashOfFiles(files);
}

function hashManifestFiles(files: ManifestFile[]): string {
  return hashOfFiles(files.filter((f) => !f.path.endsWith('-shm')));
}

export async function buildPackage(
  root: string,
  chat: LocalChat,
  name: string,
  extVersion: string,
  syncVersion = 1
): Promise<{ zip: Buffer; manifest: Manifest }> {
  const zip = new JSZip();
  const files: ManifestFile[] = [];
  const snap = snapshotConversation(root, chat.uuid);
  const entries = collect(root, chat.uuid, snap);
  try {
  for (const e of entries) {
    const b = fs.readFileSync(e.abs);
    files.push({ path: e.zipPath, size: b.length, sha256: sha(b) });
    zip.file(e.zipPath, b);
  }
  } finally {
    fs.rmSync(snap, { recursive: true, force: true });
  }
  const now = new Date().toISOString();
  const manifest: Manifest = {
    schemaVersion: 1,
    uuid: chat.uuid,
    name,
    title: chat.title,
    repo: chat.repo,
    workspaceUri: chat.workspaceUri,
    createdAt: now,
    modifiedAt: chat.modified.toISOString(),
    uploadedAt: now,
    contentHash: hashManifestFiles(files),
    syncVersion,
    sourceOs: process.platform,
    ideRoot: path.basename(root),
    format: chat.format,
    files,
    summaryRow: chat.summaryRow,
    extensionVersion: extVersion
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { zip: buf, manifest };
}
