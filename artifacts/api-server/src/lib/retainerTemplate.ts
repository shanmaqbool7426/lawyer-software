import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { RETAINER_TEMPLATE_PDF_BASE64 } from "./retainerTemplatePdf";

/**
 * Fills the firm's printed retainer agreement (retainer-source-updated.pdf).
 *
 * The template has no AcroForm fields — its blanks are white boxes drawn on the
 * page — so values are stamped at the measured positions of those boxes. The
 * same routine is used twice in a retainer's life:
 *  - when the office prepares it from a case file (with the paralegal's
 *    signature already on the "SIGNATURE OF THE AUTHORIZED PARALEGAL" line), and
 *  - when the client signs the link (the client's signature goes onto the
 *    "SIGNATURE OF THE CLIENT" line of the same page).
 */

export type RetainerMatterType = "traffic" | "immigration" | "other";

export const RETAINER_MATTER_TYPES: RetainerMatterType[] = ["traffic", "immigration", "other"];

export type RetainerTemplateFields = {
  clientName: string;
  matterType: RetainerMatterType;
  details: string;
  legalFee: string;
  hst: string;
  total: string;
  datedAt: string;
  day: string;
  month: string;
  year: string;
  /** Name printed under the authorized paralegal's signature line. */
  paralegalName: string;
};

export type RetainerTemplateMeta = {
  kind: "retainer-template";
  fields: RetainerTemplateFields;
  lawyerSignatureDataUrl: string | null;
  createdAt: string;
};

export type FillRetainerTemplateInput = {
  fields: RetainerTemplateFields;
  /** Drawn signature of the authorized paralegal (data URL). */
  lawyerSignatureDataUrl?: string | null;
  /** Drawn signature of the client, stamped when they sign. */
  clientSignatureDataUrl?: string | null;
};

const PAGE_H = 792;
const INK = rgb(11 / 255, 22 / 255, 40 / 255);

// Top-based rectangles (PDF y measured from the top of the page), read from
// the template's vector artwork.
type Box = { x0: number; x1: number; top: number; bottom: number };

const BOXES: Record<
  "clientName" | "legalFee" | "hst" | "total" | "datedAt" | "day" | "month" | "year",
  Box
> = {
  clientName: { x0: 60, x1: 347, top: 227, bottom: 245 },
  legalFee: { x0: 256.2, x1: 330.2, top: 570.9, bottom: 586.1 },
  hst: { x0: 388.7, x1: 463.7, top: 570.9, bottom: 586.1 },
  total: { x0: 119.2, x1: 234.2, top: 587.6, bottom: 602.5 },
  datedAt: { x0: 100, x1: 232, top: 623.6, bottom: 641.6 },
  day: { x0: 265, x1: 307, top: 623.6, bottom: 641.6 },
  month: { x0: 356, x1: 477, top: 623.6, bottom: 641.6 },
  year: { x0: 490, x1: 569, top: 623.6, bottom: 641.6 },
};

const DETAILS_BOX: Box = { x0: 100, x1: 569, top: 320.8, bottom: 354.8 };

const CHECKBOXES: Record<RetainerMatterType, Box> = {
  traffic: { x0: 137.4, x1: 147.6, top: 302.2, bottom: 312.4 },
  immigration: { x0: 322.4, x1: 332.6, top: 302.2, bottom: 312.4 },
  other: { x0: 461.4, x1: 471.6, top: 302.2, bottom: 312.4 },
};

// Space above the two signature rules (rules sit at y = 682.6 from the top).
const SIGN_AREAS = {
  client: { x0: 46, x1: 287, top: 643.5, bottom: 681.4 },
  paralegal: { x0: 325, x1: 566, top: 643.5, bottom: 681.4 },
} as const;

const WINANSI_EXTRAS = "‘’“”–—•·…€™©®°±§¶";

/** Standard PDF fonts encode WinAnsi; strip what cannot be drawn, and keep values on one line. */
export function retainerFieldText(value: unknown, max = 200): string {
  return Array.from(String(value ?? ""))
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      if (code === 9 || code === 10 || code === 13) return " ";
      if (code <= 0xff || WINANSI_EXTRAS.includes(ch)) return ch;
      return "?";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Prices are whole dollars on the retainer — no cents or decimal points. */
function wholeMoneyText(value: unknown): string {
  const text = retainerFieldText(value, 24);
  if (/^\$?\s*\d+(,\d{3})*(\.\d+)?$/.test(text)) {
    return String(Math.round(Number(text.replace(/[^0-9.]/g, ""))));
  }
  return text;
}

export function normalizeRetainerFields(
  input: Partial<Record<keyof RetainerTemplateFields, unknown>> | null | undefined,
): RetainerTemplateFields {
  const raw = input ?? {};
  const matterType = RETAINER_MATTER_TYPES.includes(raw.matterType as RetainerMatterType)
    ? (raw.matterType as RetainerMatterType)
    : "traffic";
  return {
    clientName: retainerFieldText(raw.clientName, 120),
    matterType,
    details: retainerFieldText(raw.details, 260),
    legalFee: wholeMoneyText(raw.legalFee),
    hst: wholeMoneyText(raw.hst),
    total: wholeMoneyText(raw.total),
    datedAt: retainerFieldText(raw.datedAt, 60),
    day: retainerFieldText(raw.day, 10),
    month: retainerFieldText(raw.month, 20),
    year: retainerFieldText(raw.year, 10),
    paralegalName: retainerFieldText(raw.paralegalName, 80) || "Mukhtar Ahmad",
  };
}

const imageKind = (bytes: Uint8Array): "png" | "jpg" | null => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  return null;
};

const yPdf = (top: number) => PAGE_H - top;

function fitSize(text: string, font: PDFFont, maxWidth: number, start: number, min: number): number {
  let size = start;
  while (size > min && font.widthOfTextAtSize(text, size) > maxWidth) size -= 0.25;
  return size;
}

function ellipsize(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) cut = cut.slice(0, -1);
  return cut.trimEnd() === text.trimEnd() ? text : `${cut.trimEnd()}…`;
}

function drawInBox(
  page: PDFPage,
  font: PDFFont,
  value: string,
  box: Box,
  opts: { startSize: number; minSize: number; padX?: number; maxWidth?: number },
): void {
  const text = retainerFieldText(value);
  if (!text) return;
  const padX = opts.padX ?? 4;
  const maxWidth = opts.maxWidth ?? box.x1 - box.x0 - padX * 2;
  const size = fitSize(text, font, maxWidth, opts.startSize, opts.minSize);
  const shown = ellipsize(text, font, size, maxWidth);
  if (!shown) return;
  const x = box.x0 + padX;
  const centerY = yPdf((box.top + box.bottom) / 2);
  page.drawText(shown, { x, y: centerY - size * 0.35, size, font, color: INK });
}

function wrapWords(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

/** The DETAILS box is two ruled lines tall; long text shrinks, then runs onto the second line. */
function drawDetails(page: PDFPage, font: PDFFont, value: string): void {
  const text = retainerFieldText(value);
  if (!text) return;
  const padX = 4;
  const maxWidth = DETAILS_BOX.x1 - DETAILS_BOX.x0 - padX * 2;
  let size = 9;
  let lines = wrapWords(text, font, size, maxWidth);
  while (lines.length > 2 && size > 6) {
    size -= 0.25;
    lines = wrapWords(text, font, size, maxWidth);
  }
  if (lines.length > 2) {
    const second = ellipsize(lines.slice(1).join(" "), font, size, maxWidth);
    lines = [lines[0], second];
  }
  const slots = lines.length > 1 ? 2 : 1;
  const slotH = (DETAILS_BOX.bottom - DETAILS_BOX.top) / slots;
  lines.forEach((line, index) => {
    const slotTop = DETAILS_BOX.top + index * (slots > 1 ? slotH : 0);
    const slotBottom = slots > 1 ? slotTop + slotH : DETAILS_BOX.bottom;
    const shown = ellipsize(line, font, size, maxWidth);
    if (!shown) return;
    const centerY = yPdf((slotTop + slotBottom) / 2);
    page.drawText(shown, { x: DETAILS_BOX.x0 + padX, y: centerY - size * 0.35, size, font, color: INK });
  });
}

function drawCheck(page: PDFPage, box: Box): void {
  // A hand-drawn tick inside the 10pt checkbox, slightly overshooting the top-right corner.
  const mid = (box.top + box.bottom) / 2;
  page.drawLine({
    start: { x: box.x0 + 1.8, y: yPdf(mid + 0.6) },
    end: { x: box.x0 + 4.2, y: yPdf(box.bottom - 2.2) },
    thickness: 1.6,
    color: INK,
  });
  page.drawLine({
    start: { x: box.x0 + 4.2, y: yPdf(box.bottom - 2.2) },
    end: { x: box.x0 + 10.4, y: yPdf(box.top + 0.6) },
    thickness: 1.6,
    color: INK,
  });
}

async function drawSignature(
  doc: PDFDocument,
  page: PDFPage,
  dataUrl: string | null | undefined,
  area: { x0: number; x1: number; top: number; bottom: number },
): Promise<boolean> {
  if (!dataUrl?.startsWith("data:image/")) return false;
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return false;
  try {
    const bytes = Buffer.from(dataUrl.slice(comma + 1), "base64");
    const kind = imageKind(bytes);
    if (!kind) return false;
    const image = kind === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const areaW = area.x1 - area.x0;
    const areaH = area.bottom - area.top;
    const scale = Math.min(areaW / image.width, areaH / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    const x = area.x0 + (areaW - w) / 2;
    page.drawImage(image, { x, y: yPdf(area.bottom), width: w, height: h });
    return true;
  } catch {
    return false;
  }
}

export async function fillRetainerTemplate(input: FillRetainerTemplateInput): Promise<Uint8Array> {
  const fields = normalizeRetainerFields(input.fields);
  const doc = await PDFDocument.load(Buffer.from(RETAINER_TEMPLATE_PDF_BASE64, "base64"), {
    ignoreEncryption: true,
  });
  doc.setTitle("Retainer Agreement");
  doc.setAuthor("Bridge Legal Services");
  doc.setSubject(`Retainer agreement${fields.clientName ? ` — ${fields.clientName}` : ""}`);
  doc.setCreator("Bridge Legal Services");
  doc.setProducer("Bridge Legal Services");

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.getPage(0);

  drawInBox(page, font, fields.clientName, BOXES.clientName, { startSize: 11.5, minSize: 7.5 });
  drawCheck(page, CHECKBOXES[fields.matterType]);
  drawDetails(page, font, fields.details);
  drawInBox(page, font, fields.legalFee, BOXES.legalFee, { startSize: 10.5, minSize: 7, padX: 3 });
  drawInBox(page, font, fields.hst, BOXES.hst, { startSize: 10.5, minSize: 7, padX: 3 });
  drawInBox(page, font, fields.total, BOXES.total, { startSize: 10.5, minSize: 7, padX: 3 });
  drawInBox(page, font, fields.datedAt, BOXES.datedAt, { startSize: 10.5, minSize: 7 });
  drawInBox(page, font, fields.day, BOXES.day, { startSize: 10.5, minSize: 7, padX: 3 });
  drawInBox(page, font, fields.month, BOXES.month, { startSize: 10.5, minSize: 7 });
  drawInBox(page, font, fields.year, BOXES.year, { startSize: 10.5, minSize: 7 });

  await drawSignature(doc, page, input.lawyerSignatureDataUrl, SIGN_AREAS.paralegal);
  await drawSignature(doc, page, input.clientSignatureDataUrl, SIGN_AREAS.client);

  // The paralegal's printed name sits under their signature line, as on the
  // paper form (the rule is at 682.6; the label below it starts at 691.1).
  if (fields.paralegalName) {
    const size = 8;
    const shown = ellipsize(retainerFieldText(fields.paralegalName), font, size, SIGN_AREAS.paralegal.x1 - SIGN_AREAS.paralegal.x0);
    page.drawText(shown, {
      x: SIGN_AREAS.paralegal.x0,
      y: yPdf(709.5),
      size,
      font,
      color: INK,
    });
  }

  return doc.save();
}
