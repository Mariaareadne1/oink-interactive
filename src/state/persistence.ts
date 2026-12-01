import { parseDoc, serializeDoc, type OinkDoc } from './document';

const KEY = 'oink.scene';
/** Scenes are a few KB; anything far bigger isn't one of ours. */
const MAX_FILE = 512 * 1024;

/** Read the saved meadow; null when there is none or it cannot be trusted. */
export function loadDoc(): OinkDoc | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseDoc(JSON.parse(raw)) : null;
  } catch {
    return null; // private mode, blocked storage or corrupt JSON: start fresh
  }
}

export function saveDoc(doc: OinkDoc): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(serializeDoc(doc)));
    return true;
  } catch {
    return false;
  }
}

export function clearSaved(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to clear
  }
}

export function exportDocFile(doc: OinkDoc): void {
  const blob = new Blob([JSON.stringify(serializeDoc(doc), null, 2)], { type: 'application/json' });
  downloadBlob(blob, 'oink-scene.json');
}

export async function importDocFile(file: File): Promise<OinkDoc> {
  if (file.size > MAX_FILE) throw new Error('That file is too large to be a meadow.');
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const doc = parseDoc(json);
  if (!doc) throw new Error('That file is not an OINK scene.');
  return doc;
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
