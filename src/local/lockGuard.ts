import * as fs from 'fs';
import { dbPath } from '../paths';

export class ChatOpenError extends Error {
  constructor(uuid: string) {
    super(`La chat ${uuid} risulta aperta nell'IDE (file -wal/-shm attivi o database bloccato). Chiudi la scheda della chat e riprova.`);
  }
}

function nonEmpty(p: string): boolean {
  try {
    return fs.statSync(p).size > 0;
  } catch {
    return false;
  }
}

/** Una chat è "aperta" se esistono -wal non vuoto / -shm, o se il .db non è apribile in scrittura. */
export function isChatOpen(root: string, uuid: string): boolean {
  const db = dbPath(root, uuid);
  if (nonEmpty(db + '-wal') || fs.existsSync(db + '-shm')) {
    return true;
  }
  if (fs.existsSync(db)) {
    try {
      fs.closeSync(fs.openSync(db, 'r+'));
    } catch {
      return true;
    }
  }
  return false;
}

export function assertChatClosed(root: string, uuid: string): void {
  if (isChatOpen(root, uuid)) {
    throw new ChatOpenError(uuid);
  }
}

export function sidecarsActive(file: string): boolean {
  return nonEmpty(file + '-wal') || fs.existsSync(file + '-shm');
}

export function atomicWrite(file: string, data: Uint8Array): void {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
