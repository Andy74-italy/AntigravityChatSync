import * as fs from 'fs';
import * as path from 'path';
import initSqlJs, { SqlJsStatic } from 'sql.js';

let sqlPromise: Promise<SqlJsStatic> | undefined;

/** Inizializza sql.js (WASM) una sola volta. Il .wasm è copiato in dist/ da esbuild.mjs. */
export function getSql(): Promise<SqlJsStatic> {
  if (!sqlPromise) {
    const wasm = fs.readFileSync(path.join(__dirname, 'sql-wasm.wasm'));
    sqlPromise = initSqlJs({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });
  }
  return sqlPromise;
}

export async function openReadOnly(file: string) {
  const SQL = await getSql();
  return new SQL.Database(fs.readFileSync(file));
}

function readVarint(buf: Buffer, offset: number): { value: number; next: number } | undefined {
  let value = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    value |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) {
      return { value: value >>> 0, next: pos };
    }
    shift += 7;
    if (shift > 35) {
      return undefined;
    }
  }
  return undefined;
}

function writeVarint(n: number): Buffer {
  const out: number[] = [];
  let v = n >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Buffer.from(out);
}

/**
 * Sostituisce ricorsivamente stringhe URI in un blob protobuf (wire-type 2)
 * aggiornando correttamente i prefissi di lunghezza varint.
 */
export function replaceProtoStrings(buf: Buffer, targets: Set<string>, replacement: string): { buf: Buffer; changed: boolean } {
  const chunks: Buffer[] = [];
  let pos = 0;
  let changed = false;

  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    if (!tag) {
      return { buf, changed: false };
    }
    const tagBytes = buf.subarray(pos, tag.next);
    const wireType = tag.value & 0x07;
    pos = tag.next;

    if (wireType === 0) {
      const v = readVarint(buf, pos);
      if (!v) {
        return { buf, changed: false };
      }
      chunks.push(tagBytes, buf.subarray(pos, v.next));
      pos = v.next;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) {
        return { buf, changed: false };
      }
      chunks.push(tagBytes, buf.subarray(pos, pos + 8));
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) {
        return { buf, changed: false };
      }
      chunks.push(tagBytes, buf.subarray(pos, pos + 4));
      pos += 4;
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len || len.next + len.value > buf.length) {
        return { buf, changed: false };
      }
      const payload = buf.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;

      const asStr = payload.toString('utf8');
      if (targets.has(asStr)) {
        const repBuf = Buffer.from(replacement, 'utf8');
        chunks.push(tagBytes, writeVarint(repBuf.length), repBuf);
        changed = true;
      } else {
        const nested = replaceProtoStrings(payload, targets, replacement);
        if (nested.changed) {
          chunks.push(tagBytes, writeVarint(nested.buf.length), nested.buf);
          changed = true;
        } else {
          chunks.push(tagBytes, writeVarint(payload.length), payload);
        }
      }
    } else {
      return { buf, changed: false };
    }
  }

  return changed ? { buf: Buffer.concat(chunks), changed: true } : { buf, changed: false };
}


/**
 * Aggiorna il percorso workspace dentro `trajectory_metadata_blob` di un file `.db`.
 */
export async function updateDbWorkspaceUri(dbPath: string, oldUri: string | undefined, newUri: string): Promise<boolean> {
  if (!fs.existsSync(dbPath) || !oldUri || oldUri === newUri) {
    return false;
  }
  const targets = new Set<string>([oldUri]);
  // Aggiunge varianti comuni su Windows (c:/ vs c%3A/)
  targets.add(oldUri.replace(/^file:\/\/\/([a-zA-Z]):/, 'file:///$1%3A'));
  targets.add(oldUri.replace(/^file:\/\/\/([a-zA-Z])%3A/, 'file:///$1:'));

  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(dbPath));
  let updated = false;
  try {
    const res = db.exec('SELECT id, data FROM trajectory_metadata_blob');
    for (const row of res[0]?.values ?? []) {
      const id = String(row[0]);
      const data = row[1];
      if (!(data instanceof Uint8Array)) {
        continue;
      }
      const { buf, changed } = replaceProtoStrings(Buffer.from(data), targets, newUri);
      if (changed) {
        db.run('UPDATE trajectory_metadata_blob SET data = ? WHERE id = ?', [buf, id]);
        updated = true;
      }
    }
    if (updated) {
      fs.writeFileSync(dbPath, Buffer.from(db.export()));
    }
  } catch {
    /* tabella assente o formato diverso */
  } finally {
    db.close();
  }
  return updated;
}
