import { MAX_ENCODED_CHARS, RAW_MAX_BYTES } from './upload.ts';

export type ScanFolder = FileSystemDirectoryHandle & {
  values(): AsyncIterable<FileSystemFileHandle | FileSystemDirectoryHandle>;
};
export type AutoUpload = (file: File, active: () => boolean) => Promise<string>;
export const AUTO_DURATION = 10 * 60_000;
const scanName = /\.(pdf|jpe?g|png)$/i;
export const scanKey = (file: File) => `${file.size}:${file.lastModified}:${file.name}`;
export const isPdf = (file: File) => /\.pdf$/i.test(file.name);

export function scanIssue(file: File) {
  if (!file.size || !scanName.test(file.name)) return 'Choose a nonempty PDF, JPG or PNG.';
  if (file.size > RAW_MAX_BYTES) return 'Over 12 MB. Scan at a lower resolution.';
  if (isPdf(file) && 4 * Math.ceil(file.size / 3) + 28 > MAX_ENCODED_CHARS) return 'Split the PDF into files under 9 MB.';
  return '';
}

// Keep unreadable names in the baseline: a locked file is not a new scan once it opens.
type Snapshot = Map<string, File | null>;
export async function readFolder(folder: ScanFolder, signal: AbortSignal): Promise<Snapshot> {
  const files: Snapshot = new Map();
  for await (const entry of folder.values()) {
    if (signal.aborted) break;
    if (entry.kind !== 'file' || !scanName.test(entry.name)) continue;
    if (files.size >= 200) throw new RangeError('Choose a smaller folder (up to 200 scans) or select saved files.');
    try {
      files.set(entry.name, await entry.getFile());
    } catch (error) {
      if (!(error instanceof DOMException && ['NotFoundError', 'NotReadableError'].includes(error.name))) throw error;
      files.set(entry.name, null);
    }
  }
  return files;
}

// Reuse the same File only for a stable version. Replacements lose selection and edits.
export function stableScans(initial: Snapshot, previous: Snapshot, current: Snapshot, ready: File[]) {
  const existing = new Map(ready.map(file => [scanKey(file), file]));
  const next: File[] = [];
  for (const [name, file] of current) {
    const before = initial.get(name);
    const last = previous.get(name);
    if (!file?.size || !last || scanKey(file) !== scanKey(last)) continue;
    if (initial.has(name) && (!before || scanKey(before) === scanKey(file))) continue;
    next.push(existing.get(scanKey(file)) ?? file);
  }
  return next.sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// A paused writer can look stable across polls. Check the end marker and decode
// the snapshot before sending it without human review.
async function completeScan(file: File) {
  const bytes = await file.arrayBuffer();
  const type = isPdf(file) ? 'application/pdf' : /\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg';
  const snapshot = new File([bytes], file.name, { type, lastModified: file.lastModified });
  const data = new Uint8Array(bytes);
  if (isPdf(file)) {
    const decoder = new TextDecoder();
    if (decoder.decode(data.slice(0, 5)) !== '%PDF-' || !/%%EOF\s*$/.test(decoder.decode(data.slice(-1024)))) return null;
    const { PDFDocument } = await import('pdf-lib');
    const pdf = await PDFDocument.load(bytes);
    if (!pdf.getPageCount()) return null;
  } else {
    if (type === 'image/jpeg' && !(data[0] === 255 && data[1] === 216 && data.at(-2) === 255 && data.at(-1) === 217)) return null;
    if (type === 'image/png' && !(data[0] === 137 && new TextDecoder().decode(data.slice(-8, -4)) === 'IEND')) return null;
    const bitmap = await createImageBitmap(snapshot);
    bitmap.close();
  }
  return snapshot;
}

export function autoSession(initial: Snapshot, signal: AbortSignal, started: number) {
  const blocked = new Set(Array.from(initial.keys(), name => name.toLowerCase()));
  const attempted = new Set<string>();
  const active = () => !signal.aborted && Date.now() < started + AUTO_DURATION;
  return async (files: File[], upload: AutoUpload, status: (file: File, message: string) => void) => {
    for (const file of files) {
      if (!active()) break;
      const name = file.name.toLowerCase();
      if (attempted.has(scanKey(file))) continue;
      attempted.add(scanKey(file));
      if (blocked.has(name) || file.lastModified < started) {
        status(file, 'Existing or reused name — review manually.');
        continue;
      }
      const issue = scanIssue(file);
      if (issue) { status(file, issue); continue; }
      const snapshot = await completeScan(file).catch(() => null);
      if (!active()) break;
      if (!snapshot) { status(file, 'Incomplete or unreadable — check the saved file.'); continue; }
      // Never retry an ambiguous network result or file another version under this name.
      blocked.add(name);
      status(file, 'Uploading…');
      const error = await upload(snapshot, active);
      status(file, error || 'Saved');
    }
  };
}
