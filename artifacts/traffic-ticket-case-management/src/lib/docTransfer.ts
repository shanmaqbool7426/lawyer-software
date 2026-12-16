import { downloadPortalDocument, getDocument } from '@workspace/api-client-react';
import type { DocumentCategory, DocumentSummary } from '@workspace/api-client-react';
import type { PreparedFile } from './upload';

// The hosting function drops bodies and responses over ~4.5 MB, and a base64
// data URL is a third larger than the file it carries. Anything past these
// sizes travels in pieces instead of one request.
const SINGLE_REQUEST_CHARS = 2_600_000;
const PIECE_CHARS = 2_400_000;
// A document this large cannot come back in one response without clipping.
const FULL_READ_BYTES = 2_200_000;

type Piece = { offset: number; nextOffset: number | null; total: number; data: string };

const requestJson = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  let body: { error?: string } | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!response.ok) {
    // A 413 body is often HTML from the edge, not JSON from us.
    throw new Error(body?.error || (response.status === 413
      ? 'The server refused the file for its size. Try again in smaller pieces.'
      : `The file transfer failed (${response.status}).`));
  }
  return body as T;
};

/**
 * Put one prepared file on a case. Small files go up in a single request;
 * anything bigger is sliced and stitched together by the API.
 */
export const uploadDocument = async (
  caseId: string,
  file: PreparedFile,
  category?: DocumentCategory | null,
): Promise<DocumentSummary> => {
  if (file.dataUrl.length <= SINGLE_REQUEST_CHARS) {
    return requestJson<DocumentSummary>(`/api/cases/${caseId}/documents`, {
      method: 'POST',
      body: JSON.stringify({ name: file.name, type: file.type, size: file.size, dataUrl: file.dataUrl, ...(category ? { category } : {}) }),
    });
  }
  const total = Math.ceil(file.dataUrl.length / PIECE_CHARS);
  const started = await requestJson<{ uploadId: string }>(`/api/cases/${caseId}/documents/uploads`, {
    method: 'POST',
    body: JSON.stringify({ name: file.name, type: file.type, size: file.size, category: category ?? null }),
  });
  for (let index = 0; index < total; index += 1) {
    const data = file.dataUrl.slice(index * PIECE_CHARS, (index + 1) * PIECE_CHARS);
    await requestJson(`/api/cases/${caseId}/documents/uploads/${started.uploadId}`, {
      method: 'PUT',
      body: JSON.stringify({ index, data, total }),
    });
  }
  return requestJson<DocumentSummary>(`/api/cases/${caseId}/documents/uploads/${started.uploadId}/complete`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
};

const readPieces = async (base: string): Promise<string> => {
  let offset = 0;
  let dataUrl = '';
  for (let guard = 0; guard < 10; guard += 1) {
    const piece = await requestJson<Piece>(`${base}?offset=${offset}`);
    dataUrl += piece.data;
    if (piece.nextOffset == null) return dataUrl;
    offset = piece.nextOffset;
  }
  throw new Error('The file is too large to open in one go.');
};

/** The full data URL for one document, however big it is. */
export const readDocumentDataUrl = async (caseId: string, doc: { id: string; size?: number | null }): Promise<string> => {
  if ((doc.size ?? 0) <= FULL_READ_BYTES) {
    try {
      const full = await getDocument(caseId, doc.id);
      if (full.dataUrl) return full.dataUrl;
    } catch {
      // Clipped or refused for size — fall through to reading it in slices.
    }
  }
  return readPieces(`/api/cases/${caseId}/documents/${doc.id}/data`);
};

/** Turn a data: URL into a Blob so phones and in-app browsers can show or save it. */
export const dataUrlToBlob = (dataUrl: string): Blob => {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw new Error("The file data could not be read. Please try again.");
  const meta = dataUrl.slice(5, comma);
  const mime = meta.split(";")[0] || "application/octet-stream";
  const payload = dataUrl.slice(comma + 1);
  if (!/;base64/i.test(meta)) {
    return new Blob([decodeURIComponent(payload)], { type: mime });
  }
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
};

/**
 * Save a data URL under its real file name. Browsers block top-level data:
 * navigations and ignore the download attribute on them, so the bytes go
 * through a blob URL and a real anchor in the document.
 */
export const downloadDataUrl = (dataUrl: string, filename: string): void => {
  const blob = dataUrlToBlob(dataUrl);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename || "document";
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(url);
  }, 4000);
};

/** The same, through a client's portal token. */
export const readPortalDocumentDataUrl = async (token: string, doc: { id: string; size?: number | null }): Promise<string> => {
  if ((doc.size ?? 0) <= FULL_READ_BYTES) {
    try {
      const full = await downloadPortalDocument(token, doc.id);
      if (full.dataUrl) return full.dataUrl;
    } catch {
      // Same fallback as the office side.
    }
  }
  return readPieces(`/api/portal/${token}/documents/${doc.id}/data`);
};
