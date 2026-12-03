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
