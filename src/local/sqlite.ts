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
