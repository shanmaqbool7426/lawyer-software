import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowDown, ArrowUp, Camera, Eye, FilePlus2, Loader2, RotateCw, ScanLine, Upload, X } from 'lucide-react';
import type { DocumentCategory } from '@workspace/api-client-react';
import { PdfPages } from '@/components/PdfPages';
import { ScanCamera } from '@/components/ScanCamera';
import { ScanInbox } from '@/components/ScanInbox';
import { CASE_FILE } from '@/lib/caseFile';
import { formatBytes } from '@/lib/upload';
import { isPdf, scanIssue, scanKey, type AutoUpload } from '@/lib/scanFolder';
import { makeScanPdf, type Paper, type ScanInput } from '@/lib/scanPdf';

type Row = ScanInput & { selected: boolean; source: 'folder' | 'camera' | 'picker' };
const row = (file: File, source: Row['source']): Row => ({
  file, source, rotation: 0, selected: source !== 'folder' && !scanIssue(file),
});

function ScanPreview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <div className="scan-preview">
    {failed ? <p role="alert">Cannot preview this image. Check the original before uploading.</p>
      : url && (isPdf(file) ? <PdfPages src={url} />
        : <img src={url} alt={file.name} onError={() => setFailed(true)} />)}
  </div>;
}

export function ScanToCase({ caseNumber, clientName, onUpload, onAuto }: {
  caseNumber: number;
  clientName: string;
  onUpload: (files: File[], category: DocumentCategory) => void;
  onAuto: AutoUpload;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [automatic, setAutomatic] = useState(false);
  const [camera, setCamera] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [preview, setPreview] = useState<File | null>(null);
  const [category, setCategory] = useState<DocumentCategory>('other');
  const [combine, setCombine] = useState(false);
  const [title, setTitle] = useState(`Case ${caseNumber} - Scan`);
  const [paper, setPaper] = useState<Paper>('Letter');
  const [grayscale, setGrayscale] = useState(false);
  const [building, setBuilding] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof makeScanPdf>> | null>(null);
  const [error, setError] = useState('');
  const chosen = rows.filter(item => item.selected && !scanIssue(item.file));
  const valid = rows.filter(item => !scanIssue(item.file));
  const hasImages = chosen.some(item => !isPdf(item.file));
  const reviewPdf = combine && !result;
  const confirmDiscard = (onlyUnselected = false) => !rows.some(item => item.source === 'camera' && (!onlyUnselected || !item.selected))
    || window.confirm('Discard camera pages that have not been submitted?');

  const add = (files: File[], source: 'picker' | 'camera') => {
    const current = new Set(rows.map(item => scanKey(item.file)));
    setError(files.some(file => current.has(scanKey(file))) ? 'Skipped a duplicate scan already in this batch.' : '');
    setRows(old => {
      const keys = new Set(old.map(item => scanKey(item.file)));
      const next = [...old];
      for (const file of files) {
        const key = scanKey(file);
        if (keys.has(key)) continue;
        next.push(row(file, source));
        keys.add(key);
      }
      return next;
    });
  };
  const syncFolder = (files: File[]) => {
    setRows(old => {
      const keep = old.filter(item => item.source !== 'folder' || files.includes(item.file));
      const keys = new Set(keep.map(item => scanKey(item.file)));
      return [...keep, ...files.filter(file => !keys.has(scanKey(file))).map(file => row(file, 'folder'))];
    });
  };
  const move = (index: number, by: number) => setRows(old => {
    const next = [...old];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    return next;
  });
  const submit = async () => {
    if (building || camera || automatic) return;
    if (reviewPdf) {
      setError('');
      setBuilding(true);
      try { setResult(await makeScanPdf(chosen, title, paper, grayscale)); }
      catch (err) { setError(err instanceof Error ? err.message : 'Cannot create PDF. Check each scan.'); }
      finally { setBuilding(false); }
      return;
    }
    const files = result ? [result.pdf] : chosen.map(item => item.file);
    if (files.length && confirmDiscard(true)) onUpload(files, category);
  };

  return <Dialog.Portal>
    <Dialog.Overlay className="reopening-backdrop" />
    <Dialog.Content className="scan-dialog" data-testid="dialog-scan-to-case" onInteractOutside={event => event.preventDefault()}
      onEscapeKeyDown={event => { if (!confirmDiscard()) event.preventDefault(); }}>
      <header className="reopening-header">
        <span className="case-symbol" data-section="documents"><ScanLine size={21} aria-hidden="true" /></span>
        <div>
          <Dialog.Title>Scan to case</Dialog.Title>
          <Dialog.Description>Case #{caseNumber} · {clientName}</Dialog.Description>
        </div>
        <Dialog.Close className="button button-ghost" aria-label="Close scan window" onClick={event => { if (!confirmDiscard()) event.preventDefault(); }}><X size={16} /></Dialog.Close>
      </header>
      <div className="scan-body">
        <div hidden={!!result || camera}>
          <ScanInbox caseNumber={caseNumber} clientName={clientName} onFiles={syncFolder} onAuto={onAuto}
            allowAuto={!rows.length && !building} onAutomaticChange={setAutomatic}
            onReviewEnd={() => setRows(old => old.map(item => item.source === 'folder' ? { ...item, source: 'picker' } : item))} />
        </div>
        {camera && <ScanCamera add={file => add([file], 'camera')} close={() => setCamera(false)} />}
        {!automatic && !result && !camera && <div className="scan-actions">
          <input type="file" multiple hidden ref={picker} accept=".pdf,.jpg,.jpeg,.png" onChange={event => {
            const picked = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            add(picked, 'picker');
          }} />
          <button type="button" className="button button-ghost" disabled={building} onClick={() => picker.current?.click()}>
            <FilePlus2 size={16} /> {rows.length ? 'Add scans' : 'Choose saved scans'}
          </button>
          <button type="button" className="button button-ghost" disabled={building} onClick={() => setCamera(true)}><Camera size={16} /> Camera</button>
        </div>}
        {automatic && <p className="muted">Stopping or closing ends automatic filing. An upload already in progress may finish.</p>}
        {result ? <>
          <strong>{result.pdf.name}</strong>
          <p className="muted">{result.count} {result.count === 1 ? 'page' : 'pages'} · {formatBytes(result.pdf.size)} · Check the page order and readability.</p>
          <ScanPreview file={result.pdf} />
          <button type="button" className="button button-ghost" onClick={() => setResult(null)}>Back to editing</button>
        </> : !camera && !!rows.length && <fieldset disabled={building} className="scan-batch">
          <div className="scan-actions">
            <strong role="status">{chosen.length} of {rows.length} selected</strong>
            <button type="button" className="button button-ghost" disabled={!valid.length} onClick={() => {
              setRows(rows.map(item => ({ ...item, selected: chosen.length !== valid.length && !scanIssue(item.file) })));
            }}>{chosen.length === valid.length ? 'Deselect all' : 'Select all'}</button>
          </div>
          <div className="scan-modes" role="group" aria-label="Upload format">
            <button type="button" aria-pressed={!combine} onClick={() => { setCombine(false); setError(''); }}>Separate files</button>
            <button type="button" aria-pressed={combine} onClick={() => setCombine(true)}>One PDF</button>
          </div>
          {combine && <p className="muted">Arrange files in reading order. Rotation applies to every page of a file. Keep signed PDFs separate to preserve digital signatures.</p>}
          {rows.map((item, index) => {
            const { file, selected, rotation } = item;
            const issue = scanIssue(file);
            return <div className="scan-row" key={scanKey(file)}>
              <label>
                <input type="checkbox" disabled={!!issue} checked={selected} onChange={() => setRows(rows.map(r => r === item ? { ...item, selected: !selected } : r))} />
                <span>{file.name}<small className={issue ? 'scan-error' : 'muted'}>{issue || formatBytes(file.size)}{combine && !!rotation && ` · ${rotation}°`}</small></span>
              </label>
              <div className="scan-tools">
                {combine && !issue && <>
                  <button type="button" className="button button-ghost" disabled={!index} aria-label={`Move ${file.name} up`} onClick={() => move(index, -1)}><ArrowUp size={15} /></button>
                  <button type="button" className="button button-ghost" disabled={index === rows.length - 1} aria-label={`Move ${file.name} down`} onClick={() => move(index, 1)}><ArrowDown size={15} /></button>
                  <button type="button" className="button button-ghost" aria-label={`Rotate ${file.name} clockwise`} onClick={() => setRows(rows.map(r => r === item ? { ...item, rotation: (rotation + 90) % 360 } : r))}><RotateCw size={15} /></button>
                </>}
                {!issue && <button type="button" className="button button-ghost" aria-expanded={preview === file} onClick={() => setPreview(preview === file ? null : file)}>
                  <Eye size={14} /> {preview === file ? 'Hide' : 'Original'}
                </button>}
                {item.source !== 'folder' && <button type="button" className="button button-ghost" aria-label={`Remove ${file.name}`} onClick={() => setRows(rows.filter(r => r !== item))}><X size={15} /></button>}
              </div>
              {preview === file && <ScanPreview file={file} />}
            </div>;
          })}
          {combine && <div className="scan-settings">
            <label>PDF name<input value={title} maxLength={190} onChange={event => setTitle(event.target.value)} /></label>
            {hasImages && <>
              <label>Photo page size<select value={paper} onChange={event => setPaper(event.target.value as Paper)}>
                <option>Letter</option><option>Legal</option><option>A4</option>
              </select></label>
              <label>Photo color<select value={grayscale ? 'gray' : 'color'} onChange={event => setGrayscale(event.target.value === 'gray')}>
                <option value="color">Color</option><option value="gray">Grayscale</option>
              </select></label>
            </>}
          </div>}
        </fieldset>}
        {!camera && !automatic && (!!rows.length || result) && <div className="scan-settings">
          <label>Document category<select value={category} onChange={event => setCategory(event.target.value as DocumentCategory)}>
            {CASE_FILE.map(entry => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
          </select></label>
          {category === 'confirmation' && <p role="status">Uploading will set the case status to Confirmed.</p>}
          {category.startsWith('disclosure') && <p role="status">Uploading fills in the corresponding disclosure date if it is blank.</p>}
        </div>}
      </div>
      <footer className="reopening-footer">
        {error && <p role="alert">{error}</p>}
        <Dialog.Close type="button" className="button button-ghost" onClick={event => { if (!confirmDiscard()) event.preventDefault(); }}>Close</Dialog.Close>
        {!automatic && !camera && <button type="button" className="button button-primary" data-testid="button-upload-scans" disabled={building || (!chosen.length && !result)} onClick={submit}>
          {building ? <><Loader2 size={15} className="animate-spin" /> Preparing…</> : reviewPdf ? <><Eye size={15} /> Preview PDF</> : <><Upload size={15} /> Upload to case #{caseNumber}</>}
        </button>}
      </footer>
    </Dialog.Content>
  </Dialog.Portal>;
}
