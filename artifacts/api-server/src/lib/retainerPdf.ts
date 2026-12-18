import { createHash } from "node:crypto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { FIRM_BRAND } from "./firmBrand";
import { FIRM_LOGO_JPEG_BASE64 } from "./firmLogo";

/**
 * Turns a completed e-signature into the paper a court or insurer will ask for:
 * a signed retainer PDF that is filed on the case under "Retainer / authorization".
 *
 * Two shapes are handled, because a signature request can be either:
 *  - an agreement written in the app (agreementText), and
 *  - a document the office uploaded (a scanned retainer, a PDF form).
 *
 * For the second shape the source pages are carried over untouched and a
 * signature certificate page is appended, so the signed copy is the reviewed
 * document plus the proof of signing — never a re-typed summary of it.
 */

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM = 66;
// The letterhead band the firm uses on paper. Content starts below it.
const BAND_H = 124;
const CONTENT_TOP = PAGE_H - BAND_H - 30;

// Navy + gold on ivory — the palette bridgelegalservices.ca uses, so a signed
// retainer and an invoice arrive on the same-looking stationery.
const INK = rgb(11 / 255, 22 / 255, 40 / 255);
const MUTED = rgb(79 / 255, 86 / 255, 97 / 255);
const FAINT = rgb(138 / 255, 146 / 255, 158 / 255);
const LINE = rgb(225 / 255, 229 / 255, 234 / 255);
const NAVY = rgb(11 / 255, 22 / 255, 40 / 255);
const NAVY_DEEP = rgb(2 / 255, 8 / 255, 25 / 255);
const GOLD = rgb(224 / 255, 175 / 255, 59 / 255);
const GOLD_SOFT = rgb(240 / 255, 212 / 255, 155 / 255);
const GOLD_DEEP = rgb(144 / 255, 93 / 255, 0);
const IVORY = rgb(253 / 255, 250 / 255, 244 / 255);
const WHITE = rgb(1, 1, 1);
// The supplied seal sits on a pure-black square; the plate matches it exactly so
// the square disappears and the artwork reads as a round medallion.
const SEAL_PLATE = rgb(0, 0, 0);
// The band is navy, so the seal rides on a black plate with a gold ring.
const BAND = NAVY;

export type SignedRetainerInput = {
  firmName: string;
  title: string;
  agreementText?: string | null;
  clientName: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  caseNumber: number;
  ticketNumber?: string | null;
  courtLocation?: string | null;
  statuteCode?: string | null;
  offenceDescription?: string | null;
  totalFee?: number | null;
  retainerAmount?: number | null;
  signerName: string;
  signatureDataUrl?: string | null;
  consentGiven: boolean;
  signedAt: Date;
  /** Pre-formatted on the firm's clock, e.g. "Nov 25, 2026, 2:14 p.m. (America/Toronto)". */
  signedAtLabel: string;
  requestId: string;
  sentCount: number;
  signerIp?: string | null;
  signerUserAgent?: string | null;
  sourceDocument?: { name: string; type?: string | null; bytes: Uint8Array } | null;
};

const money = (value: number) => `$${Math.round(value)} CAD`;

/** Standard PDF fonts encode WinAnsi; drop anything that cannot be drawn. */
const WINANSI_EXTRAS = "‘’“”–—•·…€™©®°±§¶";
function safeText(value: string | null | undefined): string {
  return Array.from(String(value ?? ""))
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      if (code === 9) return "    ";
      if (code === 10 || code === 13) return " ";
      if (code <= 0xff || WINANSI_EXTRAS.includes(ch)) return ch;
      return "?";
    })
    .join("");
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

const isPdf = (type: string | null | undefined, name: string, bytes: Uint8Array) => {
  const header = Array.from(bytes.slice(0, 5)).map((b) => String.fromCharCode(b)).join("");
  return header === "%PDF-" || /pdf/i.test(type ?? "") || /\.pdf$/i.test(name);
};
const imageKind = (bytes: Uint8Array): "png" | "jpg" | null => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  return null;
};

class Writer {
  page: PDFPage;
  y: number;

  constructor(
    private readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
    readonly italic: PDFFont,
  ) {
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.y = CONTENT_TOP;
  }

  get bottom(): number {
    return BOTTOM;
  }

  ensure(space: number): void {
    if (this.y - space < this.bottom) {
      this.page = this.doc.addPage([PAGE_W, PAGE_H]);
      this.y = CONTENT_TOP;
    }
  }

  draw(text: string, x: number, y: number, size: number, font: PDFFont, color = INK): void {
    this.page.drawText(safeText(text), { x, y, size, font, color });
  }

  wrap(text: string, size: number, font: PDFFont, maxWidth: number): string[] {
    const lines: string[] = [];
    // Split on the source newlines first, so an agreement keeps its paragraphs.
    for (const raw of String(text ?? "").split(/\r?\n/)) {
      const words = safeText(raw).trim().split(/\s+/).filter(Boolean);
      if (!words.length) {
        lines.push("");
        continue;
      }
      let line = "";
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        // A single word wider than the column (a URL, a hash) is hard-split.
        let rest = word;
        while (font.widthOfTextAtSize(rest, size) > maxWidth && rest.length > 1) {
          let cut = rest.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut -= 1;
          lines.push(rest.slice(0, cut));
          rest = rest.slice(cut);
        }
        line = rest;
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  paragraph(
    text: string,
    opts: { size?: number; lineHeight?: number; font?: PDFFont; color?: typeof INK; indent?: number } = {},
  ): void {
    const size = opts.size ?? 10.5;
    const lineHeight = opts.lineHeight ?? 15;
    const font = opts.font ?? this.regular;
    const color = opts.color ?? INK;
    const indent = opts.indent ?? 0;
    const lines = this.wrap(text, size, font, CONTENT_W - indent);
    lines.forEach((line, index) => {
      // Keep a short run of lines together, so a section title never strands at a
      // page foot with its paragraph on the next page.
      this.ensure(index < lines.length - 1 ? lineHeight * 3 : lineHeight * 2);
      if (line) this.draw(line, MARGIN + indent, this.y - size, size, font, color);
      this.y -= lineHeight;
    });
  }

  heading(text: string, _size = 9, spaceBefore = 12, spaceAfter = 6): void {
    this.ensure(spaceBefore + spaceAfter + 22);
    this.y -= spaceBefore;
    this.draw(text.toUpperCase(), MARGIN, this.y - 7, 7.4, this.bold, GOLD_DEEP);
    this.y -= 11;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + 28, y: this.y },
      thickness: 1.4,
      color: GOLD,
    });
    this.y -= spaceAfter;
  }

  kv(label: string, value: string, opts: { size?: number; valueFont?: PDFFont; rule?: boolean } = {}): void {
    const size = opts.size ?? 9.2;
    const valueFont = opts.valueFont ?? this.regular;
    const labelW = 100;
    const lines = this.wrap(value, size, valueFont, CONTENT_W - labelW);
    const rows = Math.max(1, lines.length);
    this.ensure(rows * 13 + 2);
    this.draw(label.toUpperCase(), MARGIN, this.y - size + 0.6, 6.6, this.bold, GOLD_DEEP);
    lines.forEach((line, index) => {
      this.draw(line, MARGIN + labelW, this.y - size - index * 13, size, valueFont, INK);
    });
    this.y -= rows * 13 + 2;
    if (opts.rule) {
      this.page.drawLine({
        start: { x: MARGIN, y: this.y - 1 },
        end: { x: PAGE_W - MARGIN, y: this.y - 1 },
        thickness: 0.4,
        color: LINE,
      });
      this.y -= 7;
    }
  }

  divider(spaceBefore = 10, spaceAfter = 10): void {
    this.ensure(spaceBefore + spaceAfter + 1);
    this.y -= spaceBefore;
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: PAGE_W - MARGIN, y: this.y },
      thickness: 0.7,
      color: LINE,
    });
    this.y -= spaceAfter;
  }
}

/** Page-level footer, added once the page count is final. */
function stampFooters(doc: PDFDocument, pages: PDFPage[], regular: PDFFont, bold: PDFFont): void {
  const all = doc.getPages();
  for (const page of pages) {
    page.drawRectangle({ x: 0, y: 61, width: PAGE_W, height: 0.9, color: GOLD });

    page.drawText(safeText(FIRM_BRAND.name.toUpperCase()), {
      x: MARGIN,
      y: 49,
      size: 6.6,
      font: bold,
      color: NAVY,
    });
    page.drawText(safeText(FIRM_BRAND.address), { x: MARGIN, y: 40, size: 6.2, font: regular, color: MUTED });
    const line3 = `${FIRM_BRAND.website}  ·  ${FIRM_BRAND.phone}  ·  ${FIRM_BRAND.regulator}`;
    page.drawText(safeText(line3), { x: MARGIN, y: 31, size: 6.2, font: regular, color: MUTED });

    const pageLabel = `Page ${all.indexOf(page) + 1} of ${all.length}`;
    page.drawText(safeText(pageLabel), {
      x: PAGE_W - MARGIN - regular.widthOfTextAtSize(pageLabel, 6.4),
      y: 49,
      size: 6.4,
      font: regular,
      color: MUTED,
    });
    page.drawText(safeText(FIRM_BRAND.payments), {
      x: PAGE_W - MARGIN - regular.widthOfTextAtSize(FIRM_BRAND.payments, 6.2),
      y: 40,
      size: 6.2,
      font: regular,
      color: FAINT,
    });
  }
}

/**
 * The firm's printed letterhead: the supplied seal on its black band, with the
 * identity block the office already puts on its retainer. Drawn only on pages
 * this module creates, never over the client's own document.
 */
function drawLetterhead(
  page: PDFPage,
  logo: PDFImage,
  fonts: { regular: PDFFont; bold: PDFFont; serifBold: PDFFont },
): void {
  const { regular, bold, serifBold } = fonts;
  page.drawRectangle({ x: 0, y: PAGE_H - BAND_H, width: PAGE_W, height: BAND_H, color: BAND });
  page.drawRectangle({ x: 0, y: PAGE_H - BAND_H - 2.5, width: PAGE_W, height: 2.5, color: GOLD });

  // A black plate behind the square artwork turns the supplied seal into a
  // round medallion instead of a pasted photograph.
  const disc = 100;
  const cx = MARGIN + disc / 2;
  const cy = PAGE_H - 12 - disc / 2;
  page.drawCircle({
    x: cx,
    y: cy,
    size: disc / 2,
    color: SEAL_PLATE,
    borderColor: GOLD,
    borderWidth: 0.8,
  });
  const seal = 68;
  page.drawImage(logo, { x: cx - seal / 2, y: cy - seal / 2, width: seal, height: seal });

  const x = MARGIN + disc + 16;
  const right = PAGE_W - MARGIN;
  page.drawText(safeText(FIRM_BRAND.name), { x, y: PAGE_H - 47, size: 21, font: serifBold, color: WHITE });
  page.drawText(safeText(FIRM_BRAND.tagline.toUpperCase()), {
    x,
    y: PAGE_H - 61,
    size: 6.8,
    font: bold,
    color: GOLD,
  });
  page.drawLine({ start: { x, y: PAGE_H - 71 }, end: { x: right, y: PAGE_H - 71 }, thickness: 0.6, color: GOLD });

  page.drawText(safeText(FIRM_BRAND.licensee.toUpperCase()), {
    x,
    y: PAGE_H - 85,
    size: 7.4,
    font: bold,
    color: GOLD,
  });
  const contact = `${FIRM_BRAND.phone}  ·  ${FIRM_BRAND.website}`;
  page.drawText(safeText(contact), {
    x: right - bold.widthOfTextAtSize(contact, 7.4),
    y: PAGE_H - 85,
    size: 7.4,
    font: bold,
    color: GOLD,
  });
  page.drawText(safeText(FIRM_BRAND.address), {
    x,
    y: PAGE_H - 100,
    size: 7.6,
    font: regular,
    color: GOLD_SOFT,
  });
}

export async function buildSignedRetainerPdf(input: SignedRetainerInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${input.title} — signed`);
  doc.setAuthor(FIRM_BRAND.name);
  doc.setSubject(`Signed ${input.title} for case #${input.caseNumber}`);
  doc.setCreator(FIRM_BRAND.name);
  doc.setProducer(FIRM_BRAND.name);

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);

  // 1. The reviewed document, untouched, first.
  const source = input.sourceDocument;
  const sourceIsPdf = Boolean(source?.bytes?.length) && isPdf(source?.type, source?.name ?? "", source?.bytes ?? new Uint8Array());
  let carriedSource = false;
  if (sourceIsPdf && source) {
    try {
      const src = await PDFDocument.load(source.bytes, { ignoreEncryption: true });
      const pages = await doc.copyPages(src, src.getPageIndices());
      for (const page of pages) doc.addPage(page);
      carriedSource = true;
    } catch {
      // A PDF we cannot parse still gets a certificate page; the original
      // stays on the case file, so nothing is lost.
    }
  }

  // Pages from here on are drawn by this module, so they carry the letterhead.
  const ownFrom = doc.getPageCount();

  if (source?.bytes?.length && !sourceIsPdf) {
    const kind = imageKind(source.bytes);
    if (kind) {
      try {
        const image = kind === "png" ? await doc.embedPng(source.bytes) : await doc.embedJpg(source.bytes);
        const page = doc.addPage([PAGE_W, PAGE_H]);
        const maxW = CONTENT_W;
        const maxH = CONTENT_TOP - BOTTOM - 30;
        const scale = Math.min(maxW / image.width, maxH / image.height, 1);
        const w = image.width * scale;
        const h = image.height * scale;
        page.drawImage(image, { x: (PAGE_W - w) / 2, y: CONTENT_TOP - h, width: w, height: h });
        page.drawText(safeText(`Document reviewed: ${source.name}`), {
          x: MARGIN,
          y: CONTENT_TOP - h - 14,
          size: 7.5,
          font: regular,
          color: MUTED,
        });
        carriedSource = true;
      } catch {
        // fall through to the certificate only
      }
    }
  }

  // 2. The signature certificate.
  const writer = new Writer(doc, regular, bold, italic);
  const badgeW = 132;
  const badgeH = 16;
  const badgeX = PAGE_W - MARGIN - badgeW;
  const badgeY = CONTENT_TOP - 14;
  writer.page.drawRectangle({ x: badgeX, y: badgeY, width: badgeW, height: badgeH, color: NAVY_DEEP });
  writer.page.drawRectangle({
    x: badgeX,
    y: badgeY,
    width: badgeW,
    height: badgeH,
    borderColor: GOLD,
    borderWidth: 0.7,
  });
  writer.page.drawText("ELECTRONICALLY SIGNED", {
    x: badgeX + 9,
    y: badgeY + 5,
    size: 6.6,
    font: bold,
    color: GOLD,
  });
  writer.draw("SIGNATURE CERTIFICATE", MARGIN, CONTENT_TOP - 10, 7.6, bold, GOLD_DEEP);
  writer.y = CONTENT_TOP - 36;

  for (const line of writer.wrap(input.title, 19, serifBold, CONTENT_W)) {
    writer.ensure(25);
    writer.draw(line, MARGIN, writer.y - 19, 19, serifBold, NAVY);
    writer.y -= 25;
  }
  // A short gold rule under the title, as on the invoice.
  writer.page.drawLine({
    start: { x: MARGIN, y: writer.y + 6 },
    end: { x: MARGIN + 36, y: writer.y + 6 },
    thickness: 1.6,
    color: GOLD,
  });
  writer.y -= 8;

  writer.kv(
    "Client",
    `${input.clientName}${input.clientEmail ? ` · ${input.clientEmail}` : ""}${input.clientPhone ? ` · ${input.clientPhone}` : ""}`,
    { rule: true },
  );
  writer.kv(
    "Matter",
    `Case #${input.caseNumber}${input.ticketNumber ? ` · Ticket ${input.ticketNumber}` : ""}${
      input.courtLocation ? ` · ${input.courtLocation}` : ""
    }`,
    { rule: true },
  );
  const charge = [input.statuteCode, input.offenceDescription].filter(Boolean).join(" — ");
  if (charge) writer.kv("Charge", charge, { rule: true });
  const fees = [
    input.totalFee != null ? `Fee ${money(input.totalFee)}` : "",
    input.retainerAmount != null ? `Retainer ${money(input.retainerAmount)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (fees) writer.kv("Fees", fees, { rule: true, valueFont: bold });
  // "Link sent 0 times" only advertises that the office skipped a step, so the
  // row appears once the link has actually gone out.
  if (input.sentCount > 0) {
    writer.kv("Link sent", `${input.sentCount} time${input.sentCount === 1 ? "" : "s"}`);
  }

  writer.divider();
  writer.heading("Signature", 9, 0, 6);

  // Drawn signature, if the pad produced one.
  let signatureDrawn = false;
  if (input.signatureDataUrl?.startsWith("data:image/")) {
    const comma = input.signatureDataUrl.indexOf(",");
    if (comma > 0) {
      try {
        const bytes = Buffer.from(input.signatureDataUrl.slice(comma + 1), "base64");
        const kind = imageKind(bytes);
        if (kind) {
          const image = kind === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
          const maxW = 240;
          const maxH = 88;
          const scale = Math.min(maxW / image.width, maxH / image.height, 1);
          const w = image.width * scale;
          const h = image.height * scale;
          writer.ensure(h + 26);
          writer.page.drawImage(image, { x: MARGIN, y: writer.y - h, width: w, height: h });
          writer.y -= h + 6;
          writer.page.drawLine({
            start: { x: MARGIN, y: writer.y },
            end: { x: MARGIN + maxW, y: writer.y },
            thickness: 0.8,
            color: NAVY,
          });
          writer.y -= 14;
          signatureDrawn = true;
        }
      } catch {
        // typed name below is still the legal signature record
      }
    }
  }
  if (!signatureDrawn) {
    // Typed-only signature: give the name a line to sit on, as on paper.
    writer.ensure(40);
    writer.page.drawLine({
      start: { x: MARGIN, y: writer.y },
      end: { x: MARGIN + 240, y: writer.y },
      thickness: 0.8,
      color: NAVY,
    });
    writer.y -= 14;
  }
  writer.draw(input.signerName, MARGIN, writer.y - 13, 13, serifBold, NAVY);
  writer.y -= 20;
  writer.draw(
    `Signed electronically · ${input.signedAtLabel}`,
    MARGIN,
    writer.y - 8,
    8.5,
    regular,
    MUTED,
  );
  writer.y -= 30;

  // An ivory strip marks the consent statement — the part a court reads first.
  const consentLines = writer.wrap(
    `${input.consentGiven ? "[x]" : "[ ]"} The client confirmed they had read and understood this agreement before signing.`,
    8.4,
    regular,
    CONTENT_W - 30,
  );
  const stripTop = writer.y + 4;
  const stripH = consentLines.length * 11 + 11;
  writer.page.drawRectangle({ x: MARGIN, y: stripTop - stripH, width: CONTENT_W, height: stripH, color: IVORY });
  writer.page.drawRectangle({ x: MARGIN, y: stripTop - stripH, width: 2.2, height: stripH, color: GOLD });
  consentLines.forEach((line, index) => {
    writer.draw(line, MARGIN + 12, stripTop - 12 - index * 11, 8.4, regular, input.consentGiven ? INK : MUTED);
  });
  writer.y = stripTop - stripH - 10;

  // 3. Attachment context: the agreement text (if any) or the carried document.
  if (carriedSource && source) {
    writer.divider();
    writer.paragraph(
      `The pages before this certificate are the document the client was asked to sign ("${source.name}"), reproduced unchanged.`,
      { size: 8.8, lineHeight: 12.5, font: italic, color: MUTED },
    );
  } else if (input.agreementText?.trim()) {
    writer.divider();
    writer.heading("Agreement", 9, 0, 6);
    writer.paragraph(input.agreementText, { size: 9.8, lineHeight: 14.5, color: INK });
  }

  // 4. Audit trail — what makes this defensible rather than decorative.
  writer.divider();
  writer.heading("Audit details", 9, 0, 6);
  writer.kv("Request", input.requestId);
  writer.kv("Consent recorded", input.consentGiven ? "Yes" : "No");
  if (input.agreementText?.trim()) writer.kv("Agreement SHA-256", sha256(input.agreementText.trim()));
  if (source?.bytes?.length) writer.kv("Document SHA-256", sha256(source.bytes));
  if (source?.name) writer.kv("Document", source.name);
  if (input.signerIp) writer.kv("IP address", input.signerIp);
  if (input.signerUserAgent) writer.kv("Device", input.signerUserAgent.slice(0, 180));
  writer.kv("Certificate", `Generated by ${FIRM_BRAND.name} on ${new Date().toISOString()}`);

  // 5. Letterhead and footer on the pages this module created. The client's
  //    own pages are left exactly as they arrived.
  const ownPages = doc.getPages().slice(ownFrom);
  try {
    const logo = await doc.embedJpg(Buffer.from(FIRM_LOGO_JPEG_BASE64, "base64"));
    for (const page of ownPages) drawLetterhead(page, logo, { regular, bold, serifBold });
  } catch {
    // Missing artwork must not cost the client their signed copy.
  }
  stampFooters(doc, ownPages, regular, bold);

  return doc.save();
}
