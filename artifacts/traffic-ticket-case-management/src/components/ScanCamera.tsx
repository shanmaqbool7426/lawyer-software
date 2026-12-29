import { useEffect, useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { canvasJpeg } from '@/lib/scanPdf';

export function ScanCamera({ add, close }: { add: (file: File) => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const device = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [count, setCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    const start = async () => {
      const camera = await navigator.mediaDevices.getUserMedia({ video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 },
      }, audio: false });
      if (cancelled || !video.current) { camera.getTracks().forEach(track => track.stop()); return; }
      stream = camera;
      video.current.srcObject = camera;
      camera.getVideoTracks()[0].onended = () => { setReady(false); setError('Camera disconnected.'); };
      await video.current.play();
    };
    void start().catch(() => {
      if (!cancelled) setError('Live camera unavailable. Check permissions or take a photo with your device.');
    });
    return () => { cancelled = true; stream?.getTracks().forEach(track => track.stop()); };
  }, []);

  const capture = async () => {
    const frame = video.current;
    if (!frame?.videoWidth || busy) return;
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = frame.videoWidth;
      canvas.height = frame.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(frame, 0, 0);
      const blob = await canvasJpeg(canvas);
      add(new File([blob], `Scan-${Date.now()}.jpg`, { type: blob.type }));
      setCount(n => n + 1);
    } catch { setError('Could not capture this page. Try the device camera.'); }
    finally { setBusy(false); }
  };

  return <div className="scan-source">
    <video ref={video} muted playsInline autoPlay hidden={!!error} onPlaying={() => setReady(true)} aria-label="Live document camera" />
    {error ? <p role="alert">{error}</p> : <p role="status">{ready ? `Keep all four corners in view. Pages captured: ${count}` : 'Allow camera access to scan pages.'}</p>}
    <div className="scan-actions">
      <input hidden ref={device} type="file" accept="image/*" capture="environment" onChange={event => {
        const file = event.target.files?.[0];
        if (file) { add(file); close(); }
      }} />
      {error ? <button type="button" className="button button-ghost" onClick={() => device.current?.click()}>Take a photo</button>
        : <button type="button" className="button button-primary" disabled={!ready || busy} onClick={capture}>
        {busy ? <Loader2 className="animate-spin" size={15} /> : <Camera size={15} />} Capture page
      </button>}
      <button type="button" className="button button-ghost" disabled={busy} onClick={close}>Close camera</button>
    </div>
  </div>;
}
