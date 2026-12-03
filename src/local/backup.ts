import * as fs from 'fs';
import * as path from 'path';
import { backupDir, brainDir, convDir } from '../paths';

/** Copia la chat locale in <root>/chat-sync-backups/<uuid>/ (un solo backup, sovrascritto). */
export function backupChat(root: string, uuid: string): string | undefined {
  const dst = backupDir(root, uuid);
  const hasAny = fs.existsSync(path.join(convDir(root), `${uuid}.db`)) || fs.existsSync(brainDir(root, uuid));
  if (!hasAny) {
    return undefined;
  }
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  for (const ext of ['db', 'db-wal', 'pb']) {
    const src = path.join(convDir(root), `${uuid}.${ext}`);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(dst, `${uuid}.${ext}.bak`));
    }
  }
  if (fs.existsSync(brainDir(root, uuid))) {
    fs.cpSync(brainDir(root, uuid), path.join(dst, 'brain.bak'), { recursive: true });
  }
  return dst;
}

export function hasBackup(root: string, uuid: string): boolean {
  const dst = backupDir(root, uuid);
  return fs.existsSync(dst) && fs.readdirSync(dst).length > 0;
}

/** Ripristina l'ultimo backup salvato per l'UUID specificato. */
export function restoreBackup(root: string, uuid: string): boolean {
  const dst = backupDir(root, uuid);
  if (!hasBackup(root, uuid)) {
    return false;
  }
  for (const ext of ['db', 'db-wal', 'db-shm', 'pb']) {
    fs.rmSync(path.join(convDir(root), `${uuid}.${ext}`), { force: true });
  }
  fs.rmSync(brainDir(root, uuid), { recursive: true, force: true });

  fs.mkdirSync(convDir(root), { recursive: true });
  for (const ext of ['db', 'db-wal', 'pb']) {
    const bak = path.join(dst, `${uuid}.${ext}.bak`);
    if (fs.existsSync(bak)) {
      fs.copyFileSync(bak, path.join(convDir(root), `${uuid}.${ext}`));
    }
  }
  const brainBak = path.join(dst, 'brain.bak');
  if (fs.existsSync(brainBak)) {
    fs.cpSync(brainBak, brainDir(root, uuid), { recursive: true });
  }
  return true;
}
