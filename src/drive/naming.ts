const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f]/g;

export function sanitizeName(name: string): string {
  return name.replace(FORBIDDEN, '-').replace(/__+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'chat';
}

export function archiveName(name: string, uuid: string): string {
  return `${sanitizeName(name)}__${uuid}.zip`;
}

export function parseArchiveName(file: string): { name: string; uuid: string } | undefined {
  const m = /^(.*)__([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.zip$/i.exec(file);
  return m ? { name: m[1], uuid: m[2].toLowerCase() } : undefined;
}
