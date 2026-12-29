import { isPdf, scanIssue } from './scanFolder.ts';

export type ScanInput = { file: File; rotation: number };
export type Paper = 'Letter' | 'A4' | 'Legal';

export function canvasJpeg(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Cannot capture this image. Try a smaller page.'));
  }, 'image/jpeg', 0.9));
}

// Decode one photo at a time, honoring phone orientation and flattening transparent backgrounds.
async function photoPage(file: File, grayscale: boolean) {
  const url = URL.createObjectURL(file);
  const canvas = document.createElement('canvas');
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 3000 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (grayscale) {
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = pixels.data;
      for (let i = 0; i < data.length; i += 4) {
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        data[i] = data[i + 1] = data[i + 2] = gray;
      }
      ctx.putImageData(pixels, 0, 0);
    }
    return await (await canvasJpeg(canvas)).arrayBuffer();
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

export async function makeScanPdf(inputs: ScanInput[], name: string, paper: Paper, grayscale: boolean) {
  const title = name.trim().replace(/\.pdf$/i, '').trim();
  if (!title || /[\\/:*?"<>|]/.test(title)) throw new Error('Enter a PDF name without special path characters.');
  if (!inputs.length || inputs.length > 30 || inputs.reduce((sum, item) => sum + item.file.size, 0) > 80 * 1024 * 1024) {
    throw new Error('Select up to 30 scans totaling at most 80 MB.');
  }
  const { PDFDocument, PageSizes, degrees } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  for (const { file, rotation } of inputs) {
    const issue = scanIssue(file);
    if (issue) throw new Error(`${file.name}: ${issue}`);
    if (isPdf(file)) {
      const src = await PDFDocument.load(await file.arrayBuffer()).catch(() => null);
      if (!src?.getPageCount()) throw new Error(`${file.name}: cannot combine this PDF. Check for damage or password protection.`);
      if (src.getPageCount() + doc.getPageCount() > 30) throw new Error('Split the batch into PDFs of up to 30 pages.');
      const pages = await doc.copyPages(src, src.getPageIndices());
      for (const page of pages) {
        page.setRotation(degrees((page.getRotation().angle + rotation) % 360));
        doc.addPage(page);
      }
    } else {
      if (doc.getPageCount() >= 30) throw new Error('Split the batch into PDFs of up to 30 pages.');
      const bytes = await photoPage(file, grayscale).catch(() => null);
      if (!bytes) throw new Error(`${file.name}: cannot read this photo. Try a JPEG or PNG.`);
      const image = await doc.embedJpg(bytes);
      const [short, long] = PageSizes[paper];
      const [width, height] = image.width > image.height ? [long, short] : [short, long];
      const fit = image.scaleToFit(width - 24, height - 24);
      const page = doc.addPage([width, height]);
      page.drawImage(image, { x: (width - fit.width) / 2, y: (height - fit.height) / 2, ...fit });
      page.setRotation(degrees(rotation));
    }
  }
  const bytes = await doc.save();
  const pdf = new File([new Uint8Array(bytes)], `${title}.pdf`, { type: 'application/pdf' });
  if (scanIssue(pdf)) throw new Error('Combined PDF exceeds the upload limit. Select fewer pages or scan at a lower resolution.');
  return { pdf, count: doc.getPageCount() };
}
