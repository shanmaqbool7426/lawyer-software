import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, degrees } from 'pdf-lib';
import { AUTO_DURATION, autoSession, readFolder, scanIssue, stableScans, type ScanFolder } from './scanFolder.ts';
import { makeScanPdf } from './scanPdf.ts';

async function sample(name: string, widths = [400], lastModified = Date.now()) {
  const doc = await PDFDocument.create();
  for (const width of widths) doc.addPage([width, 650]).setRotation(degrees(90));
  return new File([new Uint8Array(await doc.save())], name, { type: 'application/pdf', lastModified });
}
const snapshot = (...files: File[]) => new Map(files.map(file => [file.name, file]));

test('only stable scans appear; a replacement cannot inherit a review selection', async () => {
  const old = await sample('old.pdf');
  const scan = await sample('scan.pdf');
  const partial = new File(['%PDF-'], scan.name);
  const initial = snapshot(old);
  const current = snapshot(old, scan);
  assert.deepEqual(stableScans(initial, snapshot(partial), current, []), []);
  assert.deepEqual(stableScans(initial, current, current, []), [scan]);
  const same = new File([scan], scan.name, { lastModified: scan.lastModified });
  assert.equal(stableScans(initial, current, snapshot(same), [scan])[0], scan);
  const changed = await sample('scan.pdf', [420], scan.lastModified + 20);
  assert.deepEqual(stableScans(initial, current, snapshot(changed), [scan]), []);
  assert.equal(stableScans(initial, snapshot(changed), snapshot(changed), [scan])[0], changed);
});

test('locked baseline names, stale files, incomplete writes and previous attempts are not auto-filed', async () => {
  const folder = { async *values() {
    yield { kind: 'file', name: 'locked.pdf', getFile: async () => { throw new DOMException('busy', 'NotReadableError'); } };
  } } as unknown as ScanFolder;
  const controller = new AbortController();
  const initial = await readFolder(folder, controller.signal);
  const start = Date.now();
  const send = autoSession(initial, controller.signal, start);
  const fresh = await sample('new.pdf');
  const files = [await sample('LOCKED.pdf'), await sample('stale.pdf', [400], start - 1), new File(['%PDF-'], 'broken.pdf'), fresh];
  const saved: string[] = [];
  const upload = async (file: File) => { saved.push(file.name); return 'Connection interrupted'; };
  await send(files, upload, () => {});
  await send([...files, await sample('new.pdf', [420], start + 1000)], upload, () => {});
  assert.deepEqual(saved, ['new.pdf']);
  assert.ok(scanIssue(new File(['text'], 'scan.txt')));
  assert.ok(scanIssue(new File([new Uint8Array(9_000_000)], 'large.pdf')));
});

test('closing a scan session invalidates waiting work and stops the batch; expired sessions stay inactive', async () => {
  const controller = new AbortController();
  const send = autoSession(new Map(), controller.signal, Date.now());
  const files = [await sample('one.pdf'), await sample('two.pdf')];
  let attempts = 0;
  await send(files, async (_, active) => {
    attempts++;
    assert.ok(active());
    controller.abort();
    assert.equal(active(), false);
    return '';
  }, () => {});
  const expired = autoSession(new Map(), new AbortController().signal, Date.now() - AUTO_DURATION - 10);
  await expired(files, async () => { attempts++; return ''; }, () => {});
  assert.equal(attempts, 1);
});

test('combined PDF keeps file order, page dimensions and relative rotations without changing the originals', async () => {
  const first = await sample('first.pdf', [410, 420]);
  const second = await sample('second.pdf', [430]);
  const { pdf, count } = await makeScanPdf([{ file: second, rotation: 270 }, { file: first, rotation: 90 }], 'Bundle.pdf', 'Letter', false);
  assert.equal(pdf.name, 'Bundle.pdf');
  assert.equal(count, 3);
  const result = await PDFDocument.load(await pdf.arrayBuffer());
  assert.deepEqual(result.getPages().map(page => [page.getWidth(), page.getRotation().angle]), [[430, 0], [410, 180], [420, 180]]);
  assert.equal((await PDFDocument.load(await first.arrayBuffer())).getPage(0).getRotation().angle, 90);
});

test('an unreadable PDF or an oversized batch fails instead of silently losing pages', async () => {
  const build = (file: File) => makeScanPdf([{ file, rotation: 0 }], 'Document', 'Legal', false);
  await assert.rejects(build(new File(['bad'], 'broken.pdf')), /cannot combine/);
  await assert.rejects(build(await sample('long.pdf', Array(31).fill(400))), /30 pages/);
});
