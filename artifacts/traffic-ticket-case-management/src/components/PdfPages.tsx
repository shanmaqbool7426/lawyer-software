import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

// pdf.js rather than an <iframe>: Chrome, Edge and phone browsers all refuse to
// draw a blob PDF inside a frame in some setups, leaving a bare "Open" card.
// Rendering the pages ourselves draws the paper on every browser.
const MAX_PAGES = 30;

let engine: Promise<typeof import('pdfjs-dist')> | null = null;
const pdfEngine = () => {
  engine ??= import('pdfjs-dist').then((module) => {
    module.GlobalWorkerOptions.workerSrc = workerUrl;
    return module;
  });
  return engine;
};

export function PdfPages({ src }: { src: string }) {
  const [count, setCount] = useState(0);
  const [rest, setRest] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const doc = useRef<PDFDocumentProxy | null>(null);
  const painted = useRef(new Set<number>());

  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      try {
        const pdfjs = await pdfEngine();
        const loaded = await pdfjs.getDocument({ url: src, isEvalSupported: false }).promise;
        if (cancelled) { void loaded.destroy(); return; }
        doc.current = loaded;
        setCount(Math.min(loaded.numPages, MAX_PAGES));
        setRest(Math.max(0, loaded.numPages - MAX_PAGES));
      } catch {
        if (!cancelled) { setError('This PDF could not be read.'); setLoading(false); }
      }
    };
    void open();
    return () => {
      cancelled = true;
      painted.current.clear();
      const open = doc.current;
      doc.current = null;
      if (open) void open.destroy();
    };
  }, [src]);

  // Pages paint as they mount, one after another, so a long file shows its
  // first page immediately instead of waiting for every page.
  const paint = async (index: number, canvas: HTMLCanvasElement | null) => {
    const current = doc.current;
    if (!canvas || !current || painted.current.has(index)) return;
    painted.current.add(index);
    try {
      const page = await current.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 1240 / base.width) });
      const ratio = Math.min(2, window.devicePixelRatio || 1.5);
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const context = canvas.getContext('2d');
      if (!context) return;
      await page.render({
        canvasContext: context,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      }).promise;
      setLoading(false);
    } catch {
      painted.current.delete(index);
    }
  };

  if (error) {
    return (
      <div className="casefile-viewer-none">
        {error} <a href={src} target="_blank" rel="noopener noreferrer">Open it in a new tab</a>.
      </div>
    );
  }

  return (
    <div className="pdf-pages">
      {loading && <div className="pdf-loading"><Loader2 size={22} className="animate-spin" /></div>}
      {Array.from({ length: count }, (_, index) => (
        <canvas
          key={index}
          className="pdf-page"
          ref={(node) => { void paint(index, node); }}
        />
      ))}
      {rest > 0 && (
        <p className="pdf-rest">…and {rest} more pages. Download the file to read the rest.</p>
      )}
    </div>
  );
}