import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle, Camera, Check, ChevronLeft, ChevronRight, Download, Eye, FileText, Image as ImageIcon, Loader2, Paperclip, Plus, Trash2, Upload, X,
} from 'lucide-react';
import {
  getGetCaseQueryKey, getListCaseDocumentsQueryKey, getListCasesQueryKey,
  useDeleteDocument, useListCaseDocuments, useUpdateDocument,
} from '@workspace/api-client-react';
import type { DocumentCategory, DocumentSummary } from '@workspace/api-client-react';
import { CASE_FILE, CATEGORY_LABEL, neededCategories } from '@/lib/caseFile';
import { formatBytes, prepareChecked } from '@/lib/upload';
import { readDocumentDataUrl, uploadDocument } from '@/lib/docTransfer';
import { PdfPages } from '@/components/PdfPages';

type CaseFacts = Parameters<typeof neededCategories>[0];

type QueueItem = {
  key: string;
  name: string;
  category: DocumentCategory | null;
  state: 'waiting' | 'uploading' | 'done' | 'error';
  error?: string;
};

const ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.txt';
// Thumbnails are memory: anything bigger than this opens without one.
const THUMB_MAX_BYTES = 8_000_000;

const shortDate = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
};

const filesFromTransfer = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.size > 0);

const blobFromDataUrl = async (dataUrl: string) => URL.createObjectURL(await (await fetch(dataUrl)).blob());

// Thumbnails are read one at a time, and each one is fetched once per session:
// a file with twenty pages must not fire twenty parallel multi-megabyte reads.
const thumbUrls = new Map<string, string>();
let readChain: Promise<unknown> = Promise.resolve();
const serial = <T,>(task: () => Promise<T>) => {
  const run = readChain.then(task, task);
  readChain = run.catch(() => undefined);
  return run;
};

/** The page in miniature, loaded only once it scrolls into view. */
function DocThumb({ caseId, doc }: { caseId: string; doc: DocumentSummary }) {
  const cacheKey = `${caseId}:${doc.id}`;
  const isImage = !!doc.type?.startsWith('image/') && doc.size <= THUMB_MAX_BYTES;
  const [src, setSrc] = useState<string | null>(() => thumbUrls.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(!isImage);
  const holder = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isImage || src || failed) return;
    const node = holder.current;
    if (!node) return;
    let cancelled = false;
    let made: string | null = null;
    const load = async () => {
      try {
        const dataUrl = await serial(() => readDocumentDataUrl(caseId, doc));
        made = await blobFromDataUrl(dataUrl);
        if (cancelled) { URL.revokeObjectURL(made); return; }
        thumbUrls.set(cacheKey, made);
        setSrc(made);
      } catch {
        if (!cancelled) setFailed(true);
      }
    };
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); void load(); }
    }, { rootMargin: '160px' });
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
      // A thumbnail still in flight when the tile goes away is not kept.
      if (made && !thumbUrls.has(cacheKey)) URL.revokeObjectURL(made);
    };
  }, [cacheKey, caseId, doc, isImage, src, failed]);

  return (
    <div className="casefile-thumb" ref={holder}>
      {src ? <img src={src} alt="" /> : isImage && !failed
        ? <Loader2 size={15} className="animate-spin" />
        : doc.type === 'application/pdf'
          ? <span className="casefile-thumb-doc"><FileText size={18} /><small>PDF</small></span>
          : <span className="casefile-thumb-doc">{doc.type?.startsWith('image/') ? <ImageIcon size={18} /> : <FileText size={18} />}<small>{doc.type?.startsWith('image/') ? 'PHOTO' : 'FILE'}</small></span>}
    </div>
  );
}

/**
 * The case file: what paper this matter holds, what it still needs, and one
 * place to put the rest — every page of the bundle goes in together, sorts
 * itself by name, and opens side by side in the preview.
 */
export function CaseDocuments({ caseId, facts }: { caseId: string; facts: CaseFacts }) {
  const queryClient = useQueryClient();
  const docsQuery = useListCaseDocuments(caseId, { query: { queryKey: getListCaseDocumentsQueryKey(caseId), staleTime: 10000 } });
  const docs = useMemo(() => docsQuery.data?.data ?? [], [docsQuery.data?.data]);
  const refile = useUpdateDocument();
  const remove = useDeleteDocument();

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [dragOver, setDragOver] = useState<DocumentCategory | 'any' | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [viewerData, setViewerData] = useState<{ name: string; type: string; url: string } | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerBroken, setViewerBroken] = useState(false);
  const [actionError, setActionError] = useState('');
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickTarget = useRef<DocumentCategory | null>(null);
  const busy = useRef(false);
  const pending = useRef<{ key: string; file: File; category: DocumentCategory | null }[]>([]);
  // Guards against an older page finishing its read after a newer one opened.
  const openToken = useRef(0);
  const viewerUrl = useRef<string | null>(null);

  const byCategory = useMemo(() => {
    const map = new Map<DocumentCategory, DocumentSummary[]>();
    for (const doc of docs) {
      const list = map.get(doc.category) ?? [];
      list.push(doc);
      map.set(doc.category, list);
    }
    return map;
  }, [docs]);

  // Reading order: the order the matter collects the papers in.
  const ordered = useMemo(() => CASE_FILE.flatMap((entry) => byCategory.get(entry.key) ?? []), [byCategory]);

  const needed = neededCategories(facts);
  const missing = needed.filter((key) => !byCategory.has(key));
  // Slots on screen: what the matter needs, plus whatever already holds paper.
  const shown = CASE_FILE.filter((entry) => showAll || needed.includes(entry.key) || byCategory.has(entry.key));
  const hidden = CASE_FILE.filter((entry) => !shown.includes(entry));

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(caseId) });
    // Disclosure uploads date the case and write a note, so the case reloads too.
    queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(caseId) });
    queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
  };

  const patchQueue = (key: string, patch: Partial<QueueItem>) =>
    setQueue((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  // One file at a time: each request already carries up to ~4 MB, and a phone
  // on a court-house connection does better sending them in turn.
  const drain = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (pending.current.length) {
        const next = pending.current.shift()!;
        patchQueue(next.key, { state: 'uploading' });
        const prepared = await prepareChecked(next.file);
        if ('error' in prepared) {
          patchQueue(next.key, { state: 'error', error: prepared.error });
          continue;
        }
        try {
          const saved = await uploadDocument(caseId, prepared.file, next.category);
          patchQueue(next.key, { state: 'done', category: saved.category });
        } catch (err) {
          const reason = err instanceof Error && err.message ? err.message : 'upload failed. Check the connection and try again.';
          patchQueue(next.key, { state: 'error', error: `${next.file.name}: ${reason}` });
        }
        refresh();
      }
    } finally {
      busy.current = false;
    }
  };

  const enqueue = (files: File[], category: DocumentCategory | null) => {
    if (!files.length) return;
    const items = files.map((file, index) => ({ key: `${Date.now()}-${index}-${file.name}`, file, category }));
    pending.current.push(...items);
    setQueue((current) => [
      ...current.filter((item) => item.state !== 'done'),
      ...items.map((item) => ({ key: item.key, name: item.file.name, category, state: 'waiting' as const })),
    ]);
    void drain();
  };

  // Screenshots of an emailed notice go straight onto the file with Ctrl+V,
  // unless the person is typing somewhere.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const files = filesFromTransfer(event.clipboardData?.files);
      if (!files.length) return;
      event.preventDefault();
      enqueue(files.map((file, i) => (file.name && file.name !== 'image.png' ? file : new File([file], `Pasted ${new Date().toISOString().slice(0, 10)} ${i + 1}.png`, { type: file.type }))), null);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
    // enqueue only touches refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId]);

  const openPicker = (category: DocumentCategory | null, camera = false) => {
    pickTarget.current = category;
    (camera ? cameraRef : pickRef).current?.click();
  };
  const onPicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    enqueue(filesFromTransfer(event.target.files), pickTarget.current);
    event.target.value = '';
  };

  const dropProps = (target: DocumentCategory | 'any') => ({
    onDragOver: (event: React.DragEvent) => { event.preventDefault(); event.stopPropagation(); setDragOver(target); },
    onDragLeave: (event: React.DragEvent) => { event.stopPropagation(); setDragOver((current) => (current === target ? null : current)); },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setDragOver(null);
      enqueue(filesFromTransfer(event.dataTransfer.files), target === 'any' ? null : target);
    },
  });

  const swapViewer = (data: { name: string; type: string; url: string } | null) => {
    if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
    viewerUrl.current = data?.url ?? null;
    setViewerData(data);
  };

  const openAt = async (index: number) => {
    const doc = ordered[index];
    if (!doc) return;
    const token = ++openToken.current;
    setActionError('');
    setViewerBroken(false);
    setViewerLoading(true);
    setViewing(index);
    swapViewer(null);
    try {
      const dataUrl = await readDocumentDataUrl(caseId, doc);
      const url = await blobFromDataUrl(dataUrl);
      if (token !== openToken.current) { URL.revokeObjectURL(url); return; }
      swapViewer({ name: doc.name, type: doc.type || 'application/octet-stream', url });
    } catch {
      if (token === openToken.current) setActionError(`Could not open ${doc.name}.`);
    } finally {
      if (token === openToken.current) setViewerLoading(false);
    }
  };
  const stepViewer = (delta: number) => {
    if (viewing == null || !ordered.length) return;
    void openAt((viewing + delta + ordered.length) % ordered.length);
  };
  const closeViewer = () => {
    openToken.current += 1;
    setViewing(null);
    setViewerLoading(false);
    swapViewer(null);
  };
  const download = async (doc: DocumentSummary) => {
    setActionError('');
    try {
      const dataUrl = await readDocumentDataUrl(caseId, doc);
      const anchor = document.createElement('a');
      anchor.href = dataUrl;
      anchor.download = doc.name;
      anchor.click();
    } catch {
      setActionError(`Could not download ${doc.name}.`);
    }
  };
  const changeCategory = (doc: DocumentSummary, category: DocumentCategory) => {
    setActionError('');
    refile.mutate({ id: caseId, documentId: doc.id, data: { category } }, {
      onSuccess: () => {
        // Re-filing reorders the strip, so the preview steps back to the list.
        closeViewer();
        refresh();
      },
      onError: () => setActionError(`Could not move ${doc.name}.`),
    });
  };
  const discard = (doc: DocumentSummary) => {
    if (!window.confirm(`Remove "${doc.name}" from this file? This cannot be undone.`)) return;
    setActionError('');
    remove.mutate({ id: caseId, documentId: doc.id }, {
      onSuccess: () => { closeViewer(); refresh(); },
      onError: () => setActionError(`Could not remove ${doc.name}.`),
    });
  };

  useEffect(() => {
    if (viewing == null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeViewer();
      if (event.key === 'ArrowRight') stepViewer(1);
      if (event.key === 'ArrowLeft') stepViewer(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onFileCount = needed.length - missing.length;
  const uploading = queue.some((item) => item.state === 'waiting' || item.state === 'uploading');
  const current = viewing != null ? ordered[viewing] : null;

  return (
    <section className={`card detail-card casefile${dragOver === 'any' ? ' casefile-drag' : ''}`} data-testid="section-documents" {...dropProps('any')}>
      <input ref={pickRef} type="file" multiple accept={ACCEPT} hidden data-testid="input-file-upload" onChange={onPicked} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden data-testid="input-camera-upload" onChange={onPicked} />

      <div className="section-head">
        <div>
          <div className="section-title">
            Case file {docs.length > 0 && <span className="muted" data-testid="text-doc-count">· {docs.length}</span>}
          </div>
          <div className="section-kicker">
            {missing.length === 0
              ? 'Every paper this matter needs right now is on file.'
              : <>Still needed: <strong data-testid="text-docs-missing">{missing.map((key) => CATEGORY_LABEL[key]).join(' · ')}</strong></>}
          </div>
        </div>
        <span className={`casefile-score${missing.length === 0 ? ' casefile-score-done' : ''}`} data-testid="text-docs-score">
          {onFileCount}/{needed.length} needed
        </span>
      </div>

      {/* One door for everything: the whole bundle goes in together. */}
      <div
        className={`casefile-intake${dragOver === 'any' ? ' casefile-drag' : ''}`}
        data-testid="button-drop-any"
        onClick={() => openPicker(null)}
      >
        <span className="casefile-intake-icon"><Paperclip size={18} /></span>
        <span className="casefile-intake-copy">
          <strong>{uploading ? 'Uploading…' : 'Upload the whole bundle at once'}</strong>
          <span>Choose or drop every page together — ticket, licence, ID, letters. Each file sorts itself by name, and any tile opens in the preview. Ctrl+V pastes a screenshot.</span>
        </span>
        <span className="casefile-intake-actions" onClick={(event) => event.stopPropagation()}>
          <button type="button" className="button button-primary" data-testid="button-choose-files" onClick={() => openPicker(null)}>
            <Upload size={14} /> Choose files
          </button>
          <button type="button" className="button button-ghost" data-testid="button-camera-any" aria-label="Take a photo" title="Take a photo" onClick={() => openPicker(null, true)}>
            <Camera size={15} />
          </button>
        </span>
      </div>

      <div className="casefile-grid">
        {shown.map((entry) => {
          const files = byCategory.get(entry.key) ?? [];
          const isNeeded = needed.includes(entry.key);
          const state = files.length ? 'have' : isNeeded ? 'need' : 'optional';
          return (
            <button
              key={entry.key}
              type="button"
              className={`casefile-slot casefile-slot-btn casefile-slot-${state}${dragOver === entry.key ? ' casefile-drag' : ''}`}
              data-testid={`slot-doc-${entry.key}`}
              title={`Upload ${entry.label}`}
              onClick={() => openPicker(entry.key)}
              {...dropProps(entry.key)}
            >
              <span className="casefile-slot-head">
                <span className="casefile-slot-label">{entry.label}</span>
                {state === 'have'
                  ? <span className="casefile-badge casefile-badge-have"><Check size={11} /> {files.length}</span>
                  : state === 'need'
                    ? <span className="casefile-badge casefile-badge-need">Needed</span>
                    : null}
              </span>
              <span className="casefile-slot-hint">{entry.hint}</span>
              <span className="casefile-slot-cta">{files.length ? 'Add another' : 'Add'}</span>
            </button>
          );
        })}
      </div>

      {hidden.length > 0 && (
        <div className="casefile-more">
          <span className="muted">Other papers:</span>
          {hidden.map((entry) => (
            <button key={entry.key} type="button" className="casefile-chip" data-testid={`button-add-${entry.key}`} title={entry.hint} onClick={() => openPicker(entry.key)}>
              <Plus size={11} /> {entry.label}
            </button>
          ))}
          <button type="button" className="casefile-chip casefile-chip-plain" data-testid="button-show-all-slots" onClick={() => setShowAll(true)}>Show all</button>
        </div>
      )}

      {queue.length > 0 && (
        <div className="casefile-queue" data-testid="list-upload-queue">
          {queue.map((item) => (
            <div key={item.key} className={`casefile-queue-row casefile-queue-${item.state}`}>
              {item.state === 'uploading' || item.state === 'waiting'
                ? <Loader2 size={13} className={item.state === 'uploading' ? 'animate-spin' : ''} />
                : item.state === 'done' ? <Check size={13} /> : <AlertCircle size={13} />}
              <span className="casefile-queue-name">{item.error ?? item.name}</span>
              <span className="muted">
                {item.state === 'waiting' ? 'Waiting' : item.state === 'uploading' ? 'Uploading' : item.state === 'done' ? (item.category ? CATEGORY_LABEL[item.category] : 'Saved') : ''}
              </span>
              {item.state === 'error' && (
                <button type="button" className="attach-clear" aria-label="Dismiss" onClick={() => setQueue((current) => current.filter((row) => row.key !== item.key))}><X size={12} /></button>
              )}
            </div>
          ))}
        </div>
      )}

      {actionError && <div className="intake-warn">{actionError}</div>}

      {ordered.length > 0 && (
        <div className="casefile-gallery" data-testid="list-documents">
          {ordered.map((doc, index) => (
            <figure className="casefile-tile" key={doc.id} data-testid={`tile-doc-${doc.id}`}>
              <button type="button" className="casefile-tile-open" onClick={() => void openAt(index)} aria-label={`Preview ${doc.name}`} title="Preview">
                <DocThumb caseId={caseId} doc={doc} />
                <span className="casefile-tile-tag">{CATEGORY_LABEL[doc.category]}</span>
              </button>
              <figcaption className="casefile-tile-meta">
                <span className="casefile-tile-name" title={doc.name}>{doc.name}</span>
                <span className="casefile-tile-sub">{formatBytes(doc.size)} · {shortDate(doc.uploadedAt)}</span>
              </figcaption>
              <div className="casefile-tile-actions">
                <button className="button button-ghost" data-testid={`button-view-doc-${doc.id}`} aria-label={`Open ${doc.name}`} onClick={() => void openAt(index)}><Eye size={13} /></button>
                <button className="button button-ghost" data-testid={`button-download-doc-${doc.id}`} aria-label={`Download ${doc.name}`} onClick={() => void download(doc)}><Download size={13} /></button>
                <button className="button button-danger" data-testid={`button-delete-doc-${doc.id}`} aria-label={`Remove ${doc.name}`} onClick={() => discard(doc)}><Trash2 size={13} /></button>
              </div>
            </figure>
          ))}
        </div>
      )}

      {/* Portalled: an animated card is a containing block for position:fixed,
          which would pin the viewer inside the card instead of the screen. */}
      {current && createPortal(
        <div className="casefile-viewer" role="dialog" aria-modal="true" aria-label={current.name} onClick={closeViewer} data-testid="dialog-doc-viewer">
          <div className="casefile-viewer-bar" onClick={(event) => event.stopPropagation()}>
            <button type="button" className="casefile-viewer-step" aria-label="Previous document" title="Previous (←)" onClick={() => stepViewer(-1)}><ChevronLeft size={15} /></button>
            <span>{current.name} · {(viewing ?? 0) + 1} / {ordered.length}</span>
            <select
              className="select casefile-viewer-refile"
              aria-label={`Type of ${current.name}`}
              data-testid={`select-doc-category-${current.id}`}
              value={current.category}
              onChange={(event) => changeCategory(current, event.target.value as DocumentCategory)}
            >
              {CASE_FILE.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
            {viewerData && (
              <a className="button casefile-viewer-link" href={viewerData.url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
            )}
            <button type="button" className="button casefile-viewer-link" data-testid="button-viewer-download" onClick={() => void download(current)}><Download size={13} /> Download</button>
            <button type="button" className="button casefile-viewer-link casefile-viewer-remove" aria-label={`Remove ${current.name}`} onClick={() => discard(current)}><Trash2 size={13} /></button>
            <button type="button" className="casefile-viewer-step" aria-label="Next document" title="Next (→)" onClick={() => stepViewer(1)}><ChevronRight size={15} /></button>
            <button type="button" className="casefile-viewer-step" aria-label="Close" onClick={closeViewer}><X size={15} /></button>
          </div>
          <div className="casefile-viewer-body" onClick={(event) => event.stopPropagation()}>
            {viewerLoading
              ? <Loader2 size={22} className="animate-spin" />
              : !viewerData
                ? <div className="casefile-viewer-none">This file cannot be opened right now. <button type="button" className="casefile-viewer-retry" onClick={() => void openAt(viewing ?? 0)}>Try again</button>.</div>
                : viewerData.type.startsWith('image/') && !viewerBroken
                  ? <img src={viewerData.url} alt={viewerData.name} onError={() => setViewerBroken(true)} />
                  : viewerData.type === 'application/pdf' && !viewerBroken
                    ? <PdfPages src={viewerData.url} />
                    : <div className="casefile-viewer-none">No preview for this file type. <a href={viewerData.url} download={viewerData.name}>Download it</a>.</div>}
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}