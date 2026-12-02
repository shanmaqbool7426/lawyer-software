import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle, Camera, Check, Download, Eye, FileText, Image as ImageIcon, Loader2, Paperclip, Plus, Trash2, Upload, X,
} from 'lucide-react';
import {
  getGetCaseQueryKey, getListCaseDocumentsQueryKey, getListCasesQueryKey,
  useDeleteDocument, useListCaseDocuments, useUpdateDocument,
} from '@workspace/api-client-react';
import type { DocumentCategory, DocumentSummary } from '@workspace/api-client-react';
import { CASE_FILE, CATEGORY_LABEL, neededCategories } from '@/lib/caseFile';
import { formatBytes, prepareChecked } from '@/lib/upload';
import { readDocumentDataUrl, uploadDocument } from '@/lib/docTransfer';

type CaseFacts = Parameters<typeof neededCategories>[0];

type QueueItem = {
  key: string;
  name: string;
  category: DocumentCategory | null;
  state: 'waiting' | 'uploading' | 'done' | 'error';
  error?: string;
};

const ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.txt';

const shortDate = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
};

const filesFromTransfer = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.size > 0);

/**
 * The case file: what paper this matter holds, what it still needs, and the
 * fastest way to get the rest on file — tap a slot and photograph the page,
 * drop a stack of PDFs, or paste a screenshot.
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
  const [viewer, setViewer] = useState<{ name: string; type: string; url: string } | null>(null);
  // Some formats (HEIC, exotic PDFs) reach us but the browser cannot paint them.
  const [viewerBroken, setViewerBroken] = useState(false);
  const [actionError, setActionError] = useState('');
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pickTarget = useRef<DocumentCategory | null>(null);
  const busy = useRef(false);
  const pending = useRef<{ key: string; file: File; category: DocumentCategory | null }[]>([]);

  const byCategory = useMemo(() => {
    const map = new Map<DocumentCategory, DocumentSummary[]>();
    for (const doc of docs) {
      const list = map.get(doc.category) ?? [];
      list.push(doc);
      map.set(doc.category, list);
    }
    return map;
  }, [docs]);

  const needed = neededCategories(facts);
  const missing = needed.filter((key) => !byCategory.has(key));
  // Slots on screen: what the matter needs, plus whatever already holds paper.
  // The rest stay one tap away so the panel does not read like a form.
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

  const view = async (doc: DocumentSummary) => {
    setActionError('');
    try {
      const dataUrl = await readDocumentDataUrl(caseId, doc);
      const blob = await (await fetch(dataUrl)).blob();
      setViewerBroken(false);
      setViewer({ name: doc.name, type: doc.type || blob.type, url: URL.createObjectURL(blob) });
    } catch {
      setActionError(`Could not open ${doc.name}.`);
    }
  };
  const closeViewer = () => {
    if (viewer) URL.revokeObjectURL(viewer.url);
    setViewer(null);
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
      onSuccess: refresh,
      onError: () => setActionError(`Could not move ${doc.name}.`),
    });
  };
  const discard = (doc: DocumentSummary) => {
    if (!window.confirm(`Remove "${doc.name}" from this file? This cannot be undone.`)) return;
    setActionError('');
    remove.mutate({ id: caseId, documentId: doc.id }, {
      onSuccess: refresh,
      onError: () => setActionError(`Could not remove ${doc.name}.`),
    });
  };

  useEffect(() => {
    if (!viewer) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeViewer(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onFileCount = needed.length - missing.length;
  const uploading = queue.some((item) => item.state === 'waiting' || item.state === 'uploading');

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

      <div className="casefile-grid">
        {shown.map((entry) => {
          const files = byCategory.get(entry.key) ?? [];
          const isNeeded = needed.includes(entry.key);
          const state = files.length ? 'have' : isNeeded ? 'need' : 'optional';
          return (
            <div
              key={entry.key}
              className={`casefile-slot casefile-slot-${state}${dragOver === entry.key ? ' casefile-drag' : ''}`}
              data-testid={`slot-doc-${entry.key}`}
              {...dropProps(entry.key)}
            >
              <div className="casefile-slot-head">
                <span className="casefile-slot-label">{entry.label}</span>
                {state === 'have'
                  ? <span className="casefile-badge casefile-badge-have"><Check size={11} /> {files.length}</span>
                  : state === 'need'
                    ? <span className="casefile-badge casefile-badge-need">Needed</span>
                    : null}
              </div>
              <div className="casefile-slot-hint">{entry.hint}</div>
              <div className="casefile-slot-actions">
                <button type="button" className="casefile-add" data-testid={`button-upload-${entry.key}`} onClick={() => openPicker(entry.key)}>
                  <Upload size={13} /> {files.length ? 'Add more' : 'Upload'}
                </button>
                <button type="button" className="casefile-add casefile-add-icon" data-testid={`button-camera-${entry.key}`} aria-label={`Photograph ${entry.label}`} title="Take a photo" onClick={() => openPicker(entry.key, true)}>
                  <Camera size={14} />
                </button>
              </div>
            </div>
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

      <button type="button" className={`dropzone casefile-drop${dragOver === 'any' ? ' casefile-drag' : ''}`} data-testid="button-drop-any" onClick={() => openPicker(null)}>
        <Paperclip size={20} />
        <p>{uploading ? 'Uploading…' : 'Drop a stack of files here, or click to choose'}</p>
        <small>Sorted by file name (ticket, disclosure, licence…) — change the type below if a guess is wrong. Ctrl+V pastes a screenshot.</small>
      </button>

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

      {docs.length > 0 && (
        <div className="doc-list casefile-list">
          {CASE_FILE.filter((entry) => byCategory.has(entry.key)).map((entry) => (
            <div key={entry.key} className="casefile-group">
              <div className="casefile-group-title">{entry.label}</div>
              {byCategory.get(entry.key)!.map((doc) => (
                <div className="doc-row" key={doc.id} data-testid={`row-doc-${doc.id}`}>
                  <div className="doc-icon">{doc.type?.startsWith('image/') ? <ImageIcon size={15} /> : <FileText size={15} />}</div>
                  <div className="doc-meta">
                    <button type="button" className="doc-name casefile-doc-name" onClick={() => view(doc)} title="Open">{doc.name}</button>
                    <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>{formatBytes(doc.size)} · {shortDate(doc.uploadedAt)}</div>
                  </div>
                  <select
                    className="select casefile-refile"
                    aria-label={`Type of ${doc.name}`}
                    data-testid={`select-doc-category-${doc.id}`}
                    value={doc.category}
                    onChange={(event) => changeCategory(doc, event.target.value as DocumentCategory)}
                  >
                    {CASE_FILE.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
                  </select>
                  <div className="casefile-row-actions">
                    <button className="button button-ghost" data-testid={`button-view-doc-${doc.id}`} aria-label={`Open ${doc.name}`} onClick={() => view(doc)}><Eye size={13} /></button>
                    <button className="button button-ghost" data-testid={`button-download-doc-${doc.id}`} aria-label={`Download ${doc.name}`} onClick={() => download(doc)}><Download size={13} /></button>
                    <button className="button button-danger" data-testid={`button-delete-doc-${doc.id}`} aria-label={`Remove ${doc.name}`} onClick={() => discard(doc)}><Trash2 size={13} /></button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Portalled: an animated card is a containing block for position:fixed,
          which would pin the viewer inside the card instead of the screen. */}
      {viewer && createPortal(
        <div className="casefile-viewer" role="dialog" aria-modal="true" aria-label={viewer.name} onClick={closeViewer} data-testid="dialog-doc-viewer">
          <div className="casefile-viewer-bar" onClick={(event) => event.stopPropagation()}>
            <span>{viewer.name}</span>
            <a className="button button-ghost" href={viewer.url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
            <a className="button button-ghost" href={viewer.url} download={viewer.name} data-testid="button-viewer-download">Download</a>
            <button type="button" className="button button-ghost" aria-label="Close" onClick={closeViewer}><X size={14} /></button>
          </div>
          <div className="casefile-viewer-body" onClick={(event) => event.stopPropagation()}>
            {viewer.type.startsWith('image/') && !viewerBroken
              ? <img src={viewer.url} alt={viewer.name} onError={() => setViewerBroken(true)} />
              : viewer.type === 'application/pdf' && !viewerBroken
                ? <iframe src={viewer.url} title={viewer.name} onError={() => setViewerBroken(true)} />
                : <div className="casefile-viewer-none">No preview for this file type. <a href={viewer.url} download={viewer.name}>Download it</a>.</div>}
          </div>
        </div>,
        document.body,
      )}
    </section>
  );
}
