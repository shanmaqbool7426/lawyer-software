import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FolderOpen, Loader2, ScanLine } from 'lucide-react';
import { AUTO_DURATION, autoSession, readFolder, scanKey, stableScans, type AutoUpload, type ScanFolder } from '@/lib/scanFolder';

const browser = window as Window & {
  showDirectoryPicker?: (options: { id: string; mode: 'read' }) => Promise<ScanFolder>;
};
type Watch = { folder: ScanFolder; auto: boolean; controller: AbortController };

export function ScanInbox({ caseNumber, clientName, onFiles, onAuto, allowAuto, onAutomaticChange, onReviewEnd }: {
  caseNumber: number;
  clientName: string;
  onFiles: (files: File[]) => void;
  onAuto: AutoUpload;
  allowAuto: boolean;
  onAutomaticChange: (automatic: boolean) => void;
  onReviewEnd: () => void;
}) {
  const [folder, setFolder] = useState<ScanFolder | null>(null);
  const [watch, setWatch] = useState<Watch | null>(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [log, setLog] = useState<Record<string, { name: string; message: string }>>({});
  const callbacks = useRef({ onFiles, onAuto, onAutomaticChange, onReviewEnd });
  useLayoutEffect(() => { callbacks.current = { onFiles, onAuto, onAutomaticChange, onReviewEnd }; });
  const canWatch = !!browser.showDirectoryPicker && window.self === window.top;
  const canAuto = allowAuto && !!navigator.locks;

  const choose = async () => {
    try {
      const handle = await browser.showDirectoryPicker!({ id: 'case-scans', mode: 'read' });
      setMessage('');
      setFolder(handle);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage('Cannot access this folder. Choose saved scans instead.');
    }
  };
  const start = (auto: boolean) => {
    if (!folder || watch || (auto && !canAuto)) return;
    setMessage('');
    setReady(false);
    onAutomaticChange(auto);
    setWatch({ folder, auto, controller: new AbortController() });
  };
  const stop = (current: Watch, reason: string) => {
    current.controller.abort();
    setWatch(null);
    setFolder(null);
    setMessage(reason);
    if (!current.auto) callbacks.current.onReviewEnd();
    callbacks.current.onAutomaticChange(false);
  };

  // The dialog is mounted only for the current case. Invalidate queued work at unmount.
  useLayoutEffect(() => () => watch?.controller.abort(), [watch]);
  useEffect(() => {
    if (!watch) return;
    const { signal } = watch.controller;
    const started = Date.now();
    let timer: number;
    const expire = watch.auto ? window.setTimeout(() => stop(watch, 'Auto-upload ended after 10 minutes.'), AUTO_DURATION) : undefined;
    const status = (file: File, message: string) => setLog(old => ({ ...old, [scanKey(file)]: { name: file.name, message } }));
    const run = async () => {
      const initial = await readFolder(watch.folder, signal);
      if (signal.aborted) return;
      const send = autoSession(initial, signal, started);
      let previous = initial;
      let scans: File[] = [];
      setReady(true);
      const poll = async () => {
        try {
          const current = await readFolder(watch.folder, signal);
          if (signal.aborted) return;
          const next = stableScans(initial, previous, current, scans);
          if (watch.auto) await send(next, callbacks.current.onAuto, status);
          else if (next.length !== scans.length || next.some((file, i) => file !== scans[i])) callbacks.current.onFiles(next);
          if (signal.aborted) return;
          scans = next;
          previous = current;
          timer = window.setTimeout(poll, 2000);
        } catch (error) { failed(error); }
      };
      timer = window.setTimeout(poll, 2000);
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    };
    const failed = (error: unknown) => {
      if (!signal.aborted) stop(watch, error instanceof RangeError ? error.message : 'Folder unavailable. Reconnect or choose saved scans.');
    };
    if (watch.auto) {
      void navigator.locks.request('case-auto-scan', { ifAvailable: true }, async lock => {
        if (signal.aborted) return;
        if (!lock) { stop(watch, 'Stop auto-upload in the other tab first.'); return; }
        await run();
      }).catch(failed);
    } else void run().catch(failed);
    return () => { window.clearTimeout(timer); window.clearTimeout(expire); };
  }, [watch]);

  const history = Object.values(log);
  return <div className="scan-source">
    <span><ScanLine size={18} /><strong>Scanner or all-in-one printer</strong></span>
    {!folder ? <>
      <p>Use the device’s Scan button or its scanning app. Save as PDF, JPG or PNG in a dedicated folder.</p>
      <details><summary>Recommended scanner settings</summary>
        <p>Start at 300 dpi. Choose color for IDs, stamps or signatures. For a stack, select the document feeder and multi-page PDF. Turn on two-sided scanning if supported and check both sides before filing.</p>
      </details>
      {canWatch ? <button type="button" className="button button-primary" onClick={choose}><FolderOpen size={15} /> Watch scan folder</button>
        : <p>Choose the saved files below. Folder watching requires desktop Chrome or Edge in its own window.</p>}
    </> : !watch ? <>
      <p>Folder: <strong>{folder.name}</strong>. Review scans before filing them for {clientName}.</p>
      {canAuto && <p>Auto-upload sends new, uniquely named scans to <strong>Other · Case #{caseNumber}</strong> for 10 minutes while this window stays open. Only use a folder dedicated to this case.</p>}
      <div className="scan-actions">
        <button type="button" className="button button-primary" onClick={() => start(false)}>Review first</button>
        {canAuto && <button type="button" className="button button-ghost" onClick={() => start(true)}>Auto-upload to #{caseNumber}</button>}
        <button type="button" className="button button-ghost" onClick={() => setFolder(null)}>Cancel</button>
      </div>
    </> : <>
      <p role="status">{ready ? <><strong>{watch.auto ? `Auto-upload on · #${caseNumber} · Other` : 'Review mode'} — {folder.name}</strong><br />Scan now. Save each scan with a unique name.</> : <span><Loader2 size={16} className="animate-spin" /> Connecting to {folder.name}…</span>}</p>
      <button type="button" className="button button-ghost" onClick={() => stop(watch, 'Watching stopped.')}>Stop watching</button>
    </>}
    {message && <p role="status">{message}</p>}
    {!!history.length && <div className="scan-history" aria-live="polite">
      {history.map(({ name, message }, i) => <p key={i}><strong>{name}</strong> · {message}</p>)}
    </div>}
  </div>;
}
