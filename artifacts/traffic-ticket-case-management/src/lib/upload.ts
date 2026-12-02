// A phone photo of an offence notice is 3-8 MB. Base64 adds a third on top and
// a single MongoDB document caps at 16 MB, so a plain camera photo either fails
// or sits at the limit. Shrink anything large to a legible 1800px JPEG (a few
// hundred KB) before it is stored; PDFs and small files pass through untouched.
const SHRINK_OVER_BYTES = 600 * 1024;
const SHRINK_MAX_EDGE = 1800;
// Big files are sent to the API in pieces, so the ceiling is now the Mongo
// document itself: 12 M encoded characters is a 9 MB file with room to spare.
// (Each piece is 2.4 M characters, well under the hosting body limit.)
export const MAX_ENCODED_CHARS = 12_000_000;
// Photos are shrunk before upload; this is only the ceiling on what we try to read.
export const RAW_MAX_BYTES = 12 * 1024 * 1024;
export const FILE_TOO_LARGE = 'That file is too large to attach. Photos are resized for you; keep a PDF or scan under about 9 MB.';
export const UNREADABLE_IMAGE = 'This photo cannot be read here (iPhone HEIC and some RAW formats are not browser-friendly). Take the photo with the camera button, or save it as JPEG.';

export type PreparedFile = { name: string; type: string; size: number; dataUrl: string };

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'));
    reader.readAsDataURL(file);
  });

export const prepareUpload = async (file: File): Promise<{ file: PreparedFile; undecodable: boolean }> => {
  const raw = await readAsDataUrl(file);
  const plain = { name: file.name, type: file.type || 'application/octet-stream', size: file.size, dataUrl: raw };
  if (!file.type.startsWith('image/') || file.size <= SHRINK_OVER_BYTES) return { file: plain, undecodable: false };
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = raw;
    });
    const scale = Math.min(1, SHRINK_MAX_EDGE / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return { file: plain, undecodable: false };
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return {
      file: {
        name: `${file.name.replace(/\.[^.]+$/, '')}.jpg`,
        type: 'image/jpeg',
        size: Math.round((dataUrl.length * 3) / 4),
        dataUrl,
      },
      undecodable: false,
    };
  } catch {
    // The browser cannot render this image, so it could not be shrunk — and a
    // client could not open it afterwards either.
    return { file: plain, undecodable: true };
  }
};

/**
 * Read, shrink and size-check one file. Returns the prepared file, or the
 * sentence to show the person when it cannot be attached.
 */
export const prepareChecked = async (file: File): Promise<{ file: PreparedFile } | { error: string }> => {
  if (file.size > RAW_MAX_BYTES) return { error: `${file.name}: over 12 MB. Photograph the page again or scan it smaller.` };
  try {
    const prepared = await prepareUpload(file);
    if (prepared.undecodable) return { error: `${file.name}: ${UNREADABLE_IMAGE}` };
    if (prepared.file.dataUrl.length > MAX_ENCODED_CHARS) return { error: `${file.name}: ${FILE_TOO_LARGE}` };
    return { file: prepared.file };
  } catch {
    return { error: `${file.name}: could not be read. Try another photo or a PDF.` };
  }
};

export const formatBytes = (b: number) => b < 1024 ? `${b}B` : b < 1048576 ? `${(b/1024).toFixed(1)}KB` : `${(b/1048576).toFixed(1)}MB`;
