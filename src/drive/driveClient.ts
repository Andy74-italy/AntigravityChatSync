import { Readable } from 'stream';
import { drive, drive_v3 } from '@googleapis/drive';
import { AuthManager } from '../auth/oauth';

export interface DriveChat {
  id: string;
  fileName: string;
  name: string;
  uuid: string;
  repo: string;
  title: string;
  contentHash: string;
  syncVersion: number;
  stepCount?: number;
  modified: Date;
  size: number;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function toChat(f: drive_v3.Schema$File): DriveChat {
  const p = f.appProperties ?? {};
  return {
    id: f.id ?? '',
    fileName: f.name ?? '',
    name: p.name ?? (f.name ?? '').replace(/__.*$/, ''),
    uuid: (p.uuid ?? '').toLowerCase(),
    repo: p.repo ?? '',
    title: p.title ?? '',
    contentHash: p.contentHash ?? '',
    syncVersion: Number(p.syncVersion ?? 0) || 0,
    stepCount: p.stepCount ? Number(p.stepCount) : undefined,
    modified: new Date(f.modifiedTime ?? 0),
    size: Number(f.size ?? 0)
  };
}

const FIELDS = 'id,name,modifiedTime,size,appProperties';

export class DriveService {
  private folderId?: string;
  private folderFor?: string;

  constructor(private readonly auth: AuthManager, private readonly folderName: () => string) {}

  private async api(): Promise<drive_v3.Drive> {
    return drive({ version: 'v3', auth: await this.auth.client() });
  }

  async ensureFolder(): Promise<string> {
    const name = this.folderName();
    if (this.folderId && this.folderFor === name) {
      return this.folderId;
    }
    const api = await this.api();
    const r = await api.files.list({
      q: `name='${esc(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
      fields: 'files(id)',
      pageSize: 1
    });
    let id = r.data.files?.[0]?.id ?? undefined;
    if (!id) {
      const c = await api.files.create({ requestBody: { name, mimeType: 'application/vnd.google-apps.folder' }, fields: 'id' });
      id = c.data.id ?? undefined;
    }
    if (!id) {
      throw new Error('Failed to create the folder on Google Drive.');
    }
    this.folderId = id;
    this.folderFor = name;
    return id;
  }

  async list(): Promise<DriveChat[]> {
    const api = await this.api();
    const folder = await this.ensureFolder();
    const out: DriveChat[] = [];
    let pageToken: string | undefined;
    do {
      const r = await api.files.list({
        q: `'${folder}' in parents and trashed=false`,
        fields: `nextPageToken,files(${FIELDS})`,
        pageSize: 200,
        pageToken
      });
      for (const f of r.data.files ?? []) {
        const c = toChat(f);
        if (!c.uuid) {
          const m = /__([0-9a-f-]{36})\.zip$/i.exec(c.fileName);
          c.uuid = m ? m[1].toLowerCase() : '';
        }
        if (c.uuid) {
          out.push(c);
        }
      }
      pageToken = r.data.nextPageToken ?? undefined;
    } while (pageToken);
    return out.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  }

  async findByUuid(uuid: string): Promise<DriveChat | undefined> {
    return (await this.list()).find((c) => c.uuid === uuid.toLowerCase());
  }

  async upload(buf: Buffer, fileName: string, props: Record<string, string>, existingId?: string): Promise<DriveChat> {
    const api = await this.api();
    const media = { mimeType: 'application/zip', body: Readable.from([buf]) };
    const trimmed: Record<string, string> = {};
    for (const [k, v] of Object.entries(props)) {
      trimmed[k] = v.slice(0, 100); // limite Drive: key+value <= 124 byte
    }
    if (existingId) {
      const r = await api.files.update({ fileId: existingId, requestBody: { name: fileName, appProperties: trimmed }, media, fields: FIELDS });
      return toChat(r.data);
    }
    const folder = await this.ensureFolder();
    const r = await api.files.create({ requestBody: { name: fileName, parents: [folder], appProperties: trimmed }, media, fields: FIELDS });
    return toChat(r.data);
  }

  async download(fileId: string): Promise<Buffer> {
    const api = await this.api();
    const r = await api.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' });
    return Buffer.from(r.data as ArrayBuffer);
  }

  async deleteFile(fileId: string): Promise<void> {
    const api = await this.api();
    await api.files.delete({ fileId });
  }
}
