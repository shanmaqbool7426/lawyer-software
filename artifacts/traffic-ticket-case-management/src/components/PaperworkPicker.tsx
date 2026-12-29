import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ChevronLeft, ChevronRight, CloudUpload, FileText, Loader2, Trash2, Upload, X } from 'lucide-react';
import type { DocumentCategory } from '@workspace/api-client-react';
import { CASE_FILE } from '@/lib/caseFile';
import { formatBytes, prepareChecked, type PreparedFile } from '@/lib/upload';
import { PdfPages } from '@/components/PdfPages';

/**
 * One page of paperwork waiting on the new case, with the type the office
 * picked for it. "Auto" leaves the choice to the API, which reads the type
 * from the file name the same way the case page does.
 */
export type PaperDraft = { key: string; file: PreparedFile; category: DocumentCategory | null };

const ACCEPT = 'image/*,application/pdf,.pdf,.doc,.docx,.txt';
const draftKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `p-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const filesFromTransfer = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.size > 0);

const blobUrl = async (dataUrl: string) => URL.createObjectURL(await (await fetch(dataUrl)).blob());

// The enclosing card handles drops so files can also land on the gallery.
export function FileDropZone({ intake = false, dragging, busy, choose, camera }: {
  intake?: boolean;
  dragging: boolean;
  busy: boolean;
  choose: () => void;
  camera: () => void;
}) {
  return (
    <div className={`file-drop${dragging ? ' is-dragging' : ''}`} data-testid={intake ? undefined : 'button-drop-any'}>
      <button type="button" className="file-drop-choose" data-testid={intake ? 'button-pick-paperwork' : 'button-choose-files'}
        disabled={intake && busy} onClick={choose}>
        <span className="file-drop-icon" aria-hidden="true">{busy ? <Loader2 className="animate-spin" size={21} /> : <CloudUpload size={23} />}</span>
        <span aria-live="polite">{dragging ? 'Drop files here' : busy ? intake ? 'Saving…' : 'Uploading…' : (
          <>Drop files or <span className="file-drop-browse">browse</span></>
        )}</span>
      </button>
      <button type="button" className="button button-ghost file-drop-camera" data-testid={intake ? 'button-camera-paperwork' : 'button-camera-any'}
        disabled={intake && busy} aria-label="Take a photo" title="Take a photo" onClick={camera}>
        <Camera size={17} />
      </button>
    </div>
  );
}

/**
 * The paperwork step of the intake: every page goes in at once — drag a whole
 * folder, pick a dozen photos, or snap the notice with the camera. Each page
 * gets a thumbnail and a type, and any page opens in a preview before the case
 * is even saved.
 */
export function PaperworkPicker({ files, busy, setFiles }: {
  files: PaperDraft[];
  busy: boolean;
  setFiles: React.Dispatch<React.SetStateAction<PaperDraft[]>>;
}) {
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [viewing, setViewing] = useState<{ index: number; url: string } | null>(null);
  const [viewerBroken, setViewerBroken] = useState(false);
  const viewerUrl = useRef<string | null>(null);
  // Read loops bank on the latest state, so they go through refs rather than
  // the closure that started them.
  const setFilesRef = useRef(setFiles);
  setFilesRef.current = setFiles;
  const filesRef = useRef(files);
  useEffect(() => { filesRef.current = files; });

  const add = async (picked: File[]) => {
    const problems: string[] = [];
    for (const file of picked) {
      const prepared = await prepareChecked(file);
      if ('error' in prepared) { problems.push(prepared.error); continue; }
      setFilesRef.current((current) => [...current, { key: draftKey(), file: prepared.file, category: null }]);
    }
    if (problems.length) setErrors(problems);
  };

  const take = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = filesFromTransfer(event.target.files);
    if (picked.length) void add(picked);
    event.target.value = '';
  };

  const open = async (index: number) => {
    const file = filesRef.current[index]?.file;
    if (!file) return;
    try {
      setViewerBroken(false);
      const url = await blobUrl(file.dataUrl);
      // Flipping through pages reuses one slot: the previous blob is released.
      if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
      viewerUrl.current = url;
      setViewing({ index, url });
    } catch {
      setErrors([`${file.name}: this page cannot be previewed here.`]);
    }
  };
  const close = () => {
    if (viewerUrl.current) URL.revokeObjectURL(viewerUrl.current);
    viewerUrl.current = null;
    setViewing(null);
  };

  useEffect(() => {
    if (!viewing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const step = event.key === 'ArrowRight' ? 1 : -1;
        void open((viewing.index + step + filesRef.current.length) % filesRef.current.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const preview = viewing ? files[viewing.index] : null;
  const totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);

  return (
    <div
      className="paper-picker"
      data-testid="paperwork-picker"
      onDragOver={(event) => { event.preventDefault(); setDragOver(!busy); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        if (busy) return;
        const dropped = filesFromTransfer(event.dataTransfer.files);
        if (dropped.length) void add(dropped);
      }}
    >
      <input ref={pickRef} type="file" multiple accept={ACCEPT} hidden data-testid="input-paperwork" onChange={take} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden data-testid="input-paperwork-camera" onChange={take} />

      <FileDropZone intake dragging={dragOver} busy={busy} choose={() => pickRef.current?.click()} camera={() => cameraRef.current?.click()} />

      {files.length > 0 && (
        <>
          <div className="paper-grid" data-testid="list-paperwork">
            {files.map((item, index) => (
              <div className="paper-item" key={item.key} data-testid={`paper-item-${index}`}>
                <button type="button" className="paper-thumb" onClick={() => void open(index)} aria-label={`Preview ${item.file.name}`} title="Preview">
                  {item.file.type.startsWith('image/')
                    ? <img src={item.file.dataUrl} alt="" />
                    : <span className="paper-thumb-doc"><FileText size={20} /><small>{item.file.type === 'application/pdf' ? 'PDF' : 'FILE'}</small></span>}
                </button>
                <div className="paper-item-meta">
                  <span className="paper-item-name" title={item.file.name}>{item.file.name}</span>
                  <span className="paper-item-size">{formatBytes(item.file.size)}</span>
                  <select
                    className="select paper-item-type"
                    aria-label={`Type of ${item.file.name}`}
                    data-testid={`select-paperwork-type-${index}`}
                    value={item.category ?? ''}
                    onChange={(event) => {
                      const category = (event.target.value || null) as DocumentCategory | null;
                      setFiles((current) => current.map((row) => (row.key === item.key ? { ...row, category } : row)));
                    }}
                  >
                    <option value="">Auto — sort by name</option>
                    {CASE_FILE.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
                  </select>
                </div>
                <button
                  type="button"
                  className="attach-clear paper-item-remove"
                  aria-label={`Remove ${item.file.name}`}
                  data-testid={`button-remove-paperwork-${index}`}
                  onClick={() => setFiles((current) => current.filter((row) => row.key !== item.key))}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <div className="paper-summary">
            <span>{files.length} page{files.length === 1 ? '' : 's'} · {formatBytes(totalBytes)}</span>
            <button type="button" className="paper-summary-add" onClick={() => pickRef.current?.click()} disabled={busy}>
              <Upload size={12} /> Add more
            </button>
          </div>
        </>
      )}

      {errors.length > 0 && (
        <div className="intake-warn" data-testid="paperwork-errors">
          {errors.map((problem) => <div key={problem}>{problem}</div>)}
        </div>
      )}

      {/* Portalled so the preview covers the screen, not the intake card. */}
      {viewing && preview && createPortal(
        <div className="casefile-viewer" role="dialog" aria-modal="true" aria-label={preview.file.name} onClick={close} data-testid="dialog-paperwork-preview">
          <div className="casefile-viewer-bar" onClick={(event) => event.stopPropagation()}>
            <span>{preview.file.name} · {viewing.index + 1} / {files.length}</span>
            <button type="button" className="button button-ghost" aria-label="Previous page" onClick={() => void open((viewing.index - 1 + files.length) % files.length)}><ChevronLeft size={14} /></button>
            <button type="button" className="button button-ghost" aria-label="Next page" onClick={() => void open((viewing.index + 1) % files.length)}><ChevronRight size={14} /></button>
            <button type="button" className="button button-ghost" aria-label="Close" onClick={close}><X size={14} /></button>
          </div>
          <div className="casefile-viewer-body" onClick={(event) => event.stopPropagation()}>
            {preview.file.type.startsWith('image/') && !viewerBroken
              ? <img src={viewing.url} alt={preview.file.name} onError={() => setViewerBroken(true)} />
              : preview.file.type === 'application/pdf' && !viewerBroken
                ? <PdfPages src={viewing.url} />
                : <div className="casefile-viewer-none">No preview for this file type.</div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}