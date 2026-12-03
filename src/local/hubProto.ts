import { UUID_RE } from '../paths';

/** Lettore protobuf minimale (nessuna dipendenza), sufficiente per agyhub_summaries_proto.pb. */
interface Field {
  n: number;
  w: number;
  v: number | Buffer;
}

function readVarint(b: Buffer, i: number): [number, number] | null {
  let result = 0;
  let mul = 1;
  for (let k = 0; k < 10; k++) {
    if (i >= b.length) {
      return null;
    }
    const byte = b[i++];
    result += (byte & 0x7f) * mul;
    mul *= 128;
    if (!(byte & 0x80)) {
      return [result, i];
    }
  }
  return null;
}

function readFields(b: Buffer): Field[] | null {
  const out: Field[] = [];
  let i = 0;
  while (i < b.length) {
    const key = readVarint(b, i);
    if (!key) {
      return null;
    }
    i = key[1];
    const n = Math.floor(key[0] / 8);
    const w = key[0] % 8;
    if (n === 0) {
      return null;
    }
    if (w === 0) {
      const v = readVarint(b, i);
      if (!v) {
        return null;
      }
      out.push({ n, w, v: v[0] });
      i = v[1];
    } else if (w === 2) {
      const len = readVarint(b, i);
      if (!len || len[1] + len[0] > b.length) {
        return null;
      }
      out.push({ n, w, v: b.subarray(len[1], len[1] + len[0]) });
      i = len[1] + len[0];
    } else if (w === 1 || w === 5) {
      const size = w === 1 ? 8 : 4;
      if (i + size > b.length) {
        return null;
      }
      out.push({ n, w, v: b.subarray(i, i + size) });
      i += size;
    } else {
      return null;
    }
  }
  return out;
}

export interface HubEntry {
  title: string;
  workspace?: string;
  modified?: Date;
}

/**
 * Struttura osservata (non documentata, ricavata da dump reale):
 *   M { 1: string uuid, 2: Summary { 1: string title, 2: varint steps, 3: Timestamp{1: sec}, ... file:///workspace ... } }
 * M compare annidato (wrapper field 1) e viene cercato ricorsivamente.
 */
export function parseHubProto(buf: Buffer): Map<string, HubEntry> {
  const out = new Map<string, HubEntry>();
  const walk = (b: Buffer, depth: number) => {
    if (depth > 6) {
      return;
    }
    const fields = readFields(b);
    if (!fields) {
      return;
    }
    const f1 = fields.find((f) => f.n === 1 && f.w === 2 && Buffer.isBuffer(f.v) && f.v.length === 36 && UUID_RE.test(f.v.toString('latin1')));
    const f2 = fields.find((f) => f.n === 2 && f.w === 2 && Buffer.isBuffer(f.v));
    if (f1 && f2) {
      const sub = readFields(f2.v as Buffer);
      if (sub) {
        const t = sub.find((f) => f.n === 1 && f.w === 2);
        const ts = sub.find((f) => f.n === 3 && f.w === 2);
        const tsf = ts ? readFields(ts.v as Buffer) : null;
        const sec = tsf?.find((f) => f.n === 1 && f.w === 0);
        const ws = /file:\/\/\/[\x21-\x7e]+/.exec((f2.v as Buffer).toString('latin1'));
        out.set((f1.v as Buffer).toString('latin1').toLowerCase(), {
          title: t ? (t.v as Buffer).toString('utf8') : '',
          workspace: ws?.[0],
          modified: sec ? new Date((sec.v as number) * 1000) : undefined
        });
      }
    }
    for (const f of fields) {
      if (f.w === 2 && Buffer.isBuffer(f.v) && f.v.length > 2) {
        walk(f.v, depth + 1);
      }
    }
  };
  walk(buf, 0);
  return out;
}
