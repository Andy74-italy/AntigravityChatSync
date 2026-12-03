import * as fs from 'fs';
import { summaryDbCandidates } from '../paths';
import { atomicWrite, sidecarsActive } from './lockGuard';
import { getSql, openReadOnly } from './sqlite';

export interface SummaryMeta {
  title: string;
  workspaceUri?: string;
  modified?: Date;
  steps?: number;
  row?: Record<string, unknown>;
}

function parseTime(v: unknown): Date | undefined {
  if (v == null || v === '') {
    return undefined;
  }
  if (typeof v === 'number') {
    return new Date(v > 1e12 ? v : v * 1000);
  }
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? undefined : d;
}

/** Serializza una riga SQLite in JSON (blob -> {"$b64": ...}). */
function toJsonRow(row: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    o[k] = v instanceof Uint8Array ? { $b64: Buffer.from(v).toString('base64') } : v;
  }
  return o;
}

function fromJsonValue(v: unknown): unknown {
  if (v && typeof v === 'object' && '$b64' in (v as object)) {
    return new Uint8Array(Buffer.from((v as { $b64: string }).$b64, 'base64'));
  }
  return v;
}

/** Legge tutte le righe di conversation_summaries (snapshot: i dati ancora nel -wal non sono visibili). */
export async function readSummaries(root: string): Promise<Map<string, SummaryMeta>> {
  const out = new Map<string, SummaryMeta>();
  for (const file of summaryDbCandidates(root)) {
    try {
      const db = await openReadOnly(file);
      const stmt = db.prepare('SELECT * FROM conversation_summaries');
      while (stmt.step()) {
        const r = stmt.getAsObject() as Record<string, unknown>;
        const id = String(r.conversation_id ?? '').toLowerCase();
        if (!id || out.has(id)) {
          continue;
        }
        const ws = /file:\/\/\/[^\s",\]\[]+/.exec(String(r.workspace_uris ?? ''));
        out.set(id, {
          title: String(r.title ?? ''),
          workspaceUri: ws?.[0],
          modified: parseTime(r.last_modified_time),
          steps: Number(r.step_count ?? 0),
          row: toJsonRow(r)
        });
      }
      stmt.free();
      db.close();
    } catch {
      /* DB assente/illeggibile: si ripiega su proto/mtime */
    }
  }
  return out;
}

export type UpsertResult = 'updated' | 'deferred' | 'no-index';

/**
 * Inserisce/aggiorna la riga in conversation_summaries.db.
 * Se il DB ha -wal/-shm attivi (daemon in esecuzione) NON si scrive, per evitare corruzione:
 * sql.js non può cooperare con i lock di SQLite nativo.
 */
export async function upsertSummary(
  root: string,
  uuid: string,
  saved: Record<string, unknown> | undefined,
  fallback: { title: string; workspaceUri?: string; modified: Date }
): Promise<UpsertResult> {
  const files = summaryDbCandidates(root);
  if (!files.length) {
    return 'no-index';
  }
  const file = files[0];
  if (sidecarsActive(file)) {
    return 'deferred';
  }
  const SQL = await getSql();
  const db = new SQL.Database(fs.readFileSync(file));
  try {
    const cols = new Set<string>();
    const info = db.exec('PRAGMA table_info(conversation_summaries)');
    info[0]?.values.forEach((r) => cols.add(String(r[1])));
    const iso = fallback.modified.toISOString();
    const row: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(saved ?? {})) {
      row[k] = fromJsonValue(v);
    }
    row.conversation_id = uuid;
    row.title ??= fallback.title;
    row.last_modified_time ??= iso;
    row.last_user_input_time ??= iso;
    row.workspace_uris ??= fallback.workspaceUri ?? '';
    const keys = Object.keys(row).filter((k) => cols.has(k));
    const sql = `INSERT OR REPLACE INTO conversation_summaries (${keys.map((k) => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    db.run(sql, keys.map((k) => row[k] as never));
    atomicWrite(file, db.export());
    return 'updated';
  } finally {
    db.close();
  }
}
