import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { retainerFieldText } from "./retainerTemplate";

/**
 * Ontario Form 102.1 — Reopening Application/Affidavit (Early Resolution)
 * under subsection 11(1) of the Provincial Offences Act.
 *
 * The office fills the form from the case file and sends it to the client for
 * signature. The same renderer builds the office copy (blank signature line)
 * and the finished copy (client's drawn signature stamped on the defendant
 * line) that is filed on the case when the signing link is completed.
 */

export type PoaGround = "a" | "b";
export type PoaAttempt = "" | "trial" | "early_resolution";
export type PoaBNotice = "" | "offence_notice" | "early_resolution_notice" | "notice_of_trial";
export type PoaBOption = "" | "early_resolution" | "trial";

export type PoaReopeningFields = {
  clientName: string;
  streetNumber: string;
  street: string;
  apartment: string;
  municipality: string;
  postalCode: string;
  phone: string;
  email: string;
  offenceDescription: string;
  fileNumber: string;
  offenceDate: string;
  convictionDate: string;
  ground: PoaGround;
  aAttempt: PoaAttempt;
  aExplain: string;
  bNotice: PoaBNotice;
  bOption: PoaBOption;
  bExplain: string;
  attentionDay: string;
  attentionMonth: string;
  attentionYear: string;
  previousApplication: boolean;
  swornAt: string;
  swornDay: string;
  swornMonth: string;
  swornYear: string;
};

export type PoaReopeningMeta = {
  kind: "poa-reopening";
  fields: PoaReopeningFields;
  createdAt: string;
};

export type FillPoaReopeningInput = {
  fields: PoaReopeningFields;
  /** Drawn signature of the defendant, stamped when they sign the link. */
  clientSignatureDataUrl?: string | null;
};

const GROUNDS: PoaGround[] = ["a", "b"];
const ATTEMPTS: PoaAttempt[] = ["", "trial", "early_resolution"];
const B_NOTICES: PoaBNotice[] = ["", "offence_notice", "early_resolution_notice", "notice_of_trial"];
const B_OPTIONS: PoaBOption[] = ["", "early_resolution", "trial"];

const clean = (value: unknown, max: number) => retainerFieldText(value, max);

export function normalizePoaReopeningFields(
  input: Partial<Record<keyof PoaReopeningFields, unknown>> | null | undefined,
): PoaReopeningFields {
  const raw = input ?? {};
  const pick = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback;
  return {
    clientName: clean(raw.clientName, 120),
    streetNumber: clean(raw.streetNumber, 20),
    street: clean(raw.street, 80),
    apartment: clean(raw.apartment, 20),
    municipality: clean(raw.municipality, 60),
    postalCode: clean(raw.postalCode, 12),
    phone: clean(raw.phone, 40),
    email: clean(raw.email, 100),
    offenceDescription: clean(raw.offenceDescription, 220),
    fileNumber: clean(raw.fileNumber, 40),
    offenceDate: clean(raw.offenceDate, 30),
    convictionDate: clean(raw.convictionDate, 30),
    ground: pick(raw.ground, GROUNDS, "a"),
    aAttempt: pick(raw.aAttempt, ATTEMPTS, ""),
    aExplain: clean(raw.aExplain, 600),
    bNotice: pick(raw.bNotice, B_NOTICES, ""),
    bOption: pick(raw.bOption, B_OPTIONS, ""),
    bExplain: clean(raw.bExplain, 600),
    attentionDay: clean(raw.attentionDay, 12),
    attentionMonth: clean(raw.attentionMonth, 20),
    attentionYear: clean(raw.attentionYear, 6),
    previousApplication: raw.previousApplication === true || raw.previousApplication === "true",
    swornAt: clean(raw.swornAt, 60),
    swornDay: clean(raw.swornDay, 12),
    swornMonth: clean(raw.swornMonth, 20),
    swornYear: clean(raw.swornYear, 6),
  };
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 48;
const RIGHT = PAGE_W - MARGIN;
const INK = rgb(11 / 255, 22 / 255, 40 / 255);
const MUTED = rgb(82 / 255, 92 / 255, 104 / 255);
const RULE = rgb(58 / 255, 68 / 255, 82 / 255);
const WHITE = rgb(1, 1, 1);

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Date inputs arrive as YYYY-MM-DD; the court form prints a readable date. */
export function poaFormDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return retainerFieldText(value, 30);
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return retainerFieldText(value, 30);
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

const yAt = (top: number) => PAGE_H - top;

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
  return lines.length ? lines : [""];
}

function ellipsize(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

function fitLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
  slots: number,
): { lines: string[]; size: number } {
  let current = size;
  let lines = wrapWords(text, font, current, maxWidth);
  while (lines.length > slots && current > 6.5) {
    current -= 0.25;
    lines = wrapWords(text, font, current, maxWidth);
  }
  if (lines.length > slots) {
    const kept = lines.slice(0, slots);
    kept[slots - 1] = ellipsize(lines.slice(slots - 1).join(" "), font, current, maxWidth);
    lines = kept;
  }
  return { lines, size: current };
}

function checkbox(page: PDFPage, x: number, top: number, checked: boolean, size = 9): void {
  page.drawRectangle({
    x,
    y: yAt(top + size),
    width: size,
    height: size,
    color: WHITE,
    borderColor: RULE,
    borderWidth: 0.9,
  });
  if (!checked) return;
  page.drawLine({
    start: { x: x + 1.8, y: yAt(top + size - 4.2) },
    end: { x: x + 3.9, y: yAt(top + size - 1.5) },
    thickness: 1.5,
    color: INK,
  });
  page.drawLine({
    start: { x: x + 3.9, y: yAt(top + size - 1.5) },
    end: { x: x + size - 0.8, y: yAt(top + 1.2) },
    thickness: 1.5,
    color: INK,
  });
}

const imageKind = (bytes: Uint8Array): "png" | "jpg" | null => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  return null;
};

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
    page.drawImage(image, { x, y: yAt(area.bottom), width: w, height: h });
    return true;
  } catch {
    return false;
  }
}

export async function fillPoaReopeningForm(input: FillPoaReopeningInput): Promise<Uint8Array> {
  const fields = normalizePoaReopeningFields(input.fields);
  const doc = await PDFDocument.create();
  doc.setTitle("Reopening Application/Affidavit (Early Resolution) — Form 102.1");
  doc.setAuthor("Bridge Legal Services");
  doc.setSubject(
    `Form 102.1 — Reopening application${fields.clientName ? ` for ${fields.clientName}` : ""}`,
  );
  doc.setCreator("Bridge Legal Services");
  doc.setProducer("Bridge Legal Services");

  const regular = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const italic = await doc.embedFont(StandardFonts.TimesRomanItalic);

  const page = doc.addPage([PAGE_W, PAGE_H]);

  const draw = (text: string, x: number, top: number, font: PDFFont, size: number, color = INK) => {
    if (!text) return;
    page.drawText(text, { x, y: yAt(top), size, font, color });
  };
  const drawRight = (text: string, xRight: number, top: number, font: PDFFont, size: number, color = INK) => {
    if (!text) return;
    draw(text, xRight - font.widthOfTextAtSize(text, size), top, font, size, color);
  };
  const drawCenter = (text: string, top: number, font: PDFFont, size: number, color = INK) => {
    if (!text) return;
    draw(text, (PAGE_W - font.widthOfTextAtSize(text, size)) / 2, top, font, size, color);
  };
  const rule = (x1: number, x2: number, top: number, thickness = 0.6, color = RULE) => {
    page.drawLine({ start: { x: x1, y: yAt(top) }, end: { x: x2, y: yAt(top) }, thickness, color });
  };
  const label = (text: string, x: number, top: number) => draw(text, x, top, italic, 7.2, MUTED);
  // A blank line with its caption beneath, as printed on the court form.
  const fieldLine = (
    value: string,
    x1: number,
    x2: number,
    lineTop: number,
    caption: string,
    opts: { captionCenter?: boolean; size?: number; captionX?: number } = {},
  ) => {
    rule(x1, x2, lineTop, 0.7);
    const size = opts.size ?? 10;
    const shown = value ? ellipsize(value, regular, size, x2 - x1 - 4) : "";
    if (shown) draw(shown, x1 + 2, lineTop - 3, regular, size);
    const captionSize = 7.2;
    if (opts.captionCenter ?? true) {
      const cx = (x1 + x2) / 2 - italic.widthOfTextAtSize(caption, captionSize) / 2;
      label(caption, Math.max(x1, cx), lineTop + 9);
    } else {
      label(caption, opts.captionX ?? x1, lineTop + 9);
    }
  };
  // Text written on ruled lines; long explanations shrink to fit the space.
  const explanation = (value: string, x: number, firstRuleTop: number, rules: number, maxWidth: number) => {
    for (let index = 0; index < rules; index += 1) {
      rule(x, x + maxWidth, firstRuleTop + index * 15, 0.5, rgb(120 / 255, 128 / 255, 138 / 255));
    }
    if (!value) return;
    const { lines, size } = fitLines(value, regular, 9.2, maxWidth - 4, rules);
    lines.forEach((line, index) => {
      draw(line, x + 2, firstRuleTop + index * 15 - 2.2, regular, size);
    });
  };

  // ── Heading ────────────────────────────────────────────────────────────────
  drawRight("Form 102.1", RIGHT, 47, bold, 10);
  drawRight("PROVINCE OF ONTARIO", RIGHT, 57, bold, 8);
  drawRight("Courts of Justice Act", RIGHT, 67, regular, 8);
  drawRight("R.R.O. 1990, Reg. 200", RIGHT, 77, regular, 8);
  drawCenter("REOPENING APPLICATION/AFFIDAVIT (EARLY RESOLUTION)", 98, bold, 12.2);
  drawCenter("ONTARIO COURT OF JUSTICE", 113, bold, 11);
  drawCenter("Under subsection 11(1) of the Provincial Offences Act", 127, italic, 9.2);
  rule(MARGIN, RIGHT, 135, 0.9);

  // ── Applicant identity ─────────────────────────────────────────────────────
  draw("I,", MARGIN, 153, regular, 10);
  fieldLine(fields.clientName, 66, RIGHT, 153, "(name)");
  draw("of", MARGIN, 176, regular, 10);
  fieldLine(fields.streetNumber, 68, 150, 176, "(street number)");
  fieldLine(fields.street, 160, 420, 176, "(street)");
  fieldLine(fields.apartment, 430, RIGHT, 176, "(apt. number)");
  fieldLine(fields.municipality, MARGIN, 420, 199, "(municipality)");
  fieldLine(fields.postalCode, 430, RIGHT, 199, "(postal code)");
  fieldLine(fields.phone, MARGIN, 268, 222, "(phone)");
  fieldLine(fields.email, 280, RIGHT, 222, "(email)");

  const intro =
    "make an application to strike out the conviction entered against me. In support I confirm and assert as follows:";
  draw(intro, MARGIN, 242, regular, 9.8);

  // ── 1. Conviction details ──────────────────────────────────────────────────
  draw("1.", MARGIN, 268, bold, 10);
  draw("I was convicted without a hearing of", 64, 268, regular, 10);

  const tableTop = 276;
  const tableH = 48;
  const cols = [
    { x: 64, w: 260, label: "Offence Description", value: fields.offenceDescription },
    { x: 324, w: 100, label: "File No.", value: fields.fileNumber },
    { x: 424, w: 70, label: "Offence Date", value: poaFormDate(fields.offenceDate) },
    { x: 494, w: 70, label: "Conviction Date", value: poaFormDate(fields.convictionDate) },
  ];
  page.drawRectangle({
    x: 64,
    y: yAt(tableTop + tableH),
    width: 500,
    height: tableH,
    color: WHITE,
    borderColor: RULE,
    borderWidth: 0.8,
  });
  for (const col of cols) {
    if (col.x > 64) {
      page.drawLine({
        start: { x: col.x, y: yAt(tableTop) },
        end: { x: col.x, y: yAt(tableTop + tableH) },
        thickness: 0.8,
        color: RULE,
      });
    }
    const labelSize = 6.8;
    const labelWidth = italic.widthOfTextAtSize(col.label, labelSize);
    const labelX = col.x + Math.max(3, (col.w - labelWidth) / 2);
    draw(col.label, labelX, tableTop + tableH - 7, italic, labelSize, MUTED);
    if (col.value) {
      const slots = col.w > 150 ? 2 : 1;
      const { lines, size } = fitLines(col.value, regular, col.w > 150 ? 9.2 : 8.8, col.w - 8, slots);
      lines.forEach((line, index) => {
        draw(line, col.x + 4, tableTop + 15 + index * 11, regular, size);
      });
    }
  }

  // ── 2. Through no fault of my own ──────────────────────────────────────────
  let y = 342;
  draw("2.", MARGIN, y, bold, 10);
  draw("Through no fault of my own,", 64, y, regular, 10);

  y += 17;
  draw("(a) I did not have the opportunity to (check the appropriate box):", 68, y, regular, 9.8);
  y += 15;
  checkbox(page, 82, y - 8, fields.ground === "a" && fields.aAttempt === "trial");
  draw("dispute the charge at trial, or", 98, y, regular, 9.8);
  y += 16;
  checkbox(page, 82, y - 8, fields.ground === "a" && fields.aAttempt === "early_resolution");
  draw("attend an early resolution meeting", 98, y, regular, 9.8);

  y += 14;
  draw(
    "(explain or attach other evidence or information to be relied upon in support of your application)",
    82,
    y,
    italic,
    7.4,
    MUTED,
  );
  explanation(fields.ground === "a" ? fields.aExplain : "", 82, y + 12, 2, 482);

  y += 44;
  drawCenter("OR", y, bold, 9.6);
  y += 16;

  const bIntro =
    "(b) I did not receive delivery of a notice or document relating to the offence, namely (check the appropriate box):";
  const bLines = wrapWords(bIntro, regular, 9.8, 496);
  bLines.forEach((line) => {
    draw(line, 68, y, regular, 9.8);
    y += 12;
  });
  y += 4;
  const noticeBoxes: { label: string; key: PoaBNotice; x: number }[] = [
    { label: "Offence Notice", key: "offence_notice", x: 82 },
    { label: "Early Resolution Meeting Notice", key: "early_resolution_notice", x: 214 },
    { label: "Notice of Trial", key: "notice_of_trial", x: 440 },
  ];
  for (const box of noticeBoxes) {
    checkbox(page, box.x, y - 8, fields.ground === "b" && fields.bNotice === box.key);
    draw(box.label, box.x + 15, y, regular, 9.6);
  }

  y += 18;
  draw("And I wish to exercise one of the following options:", 68, y, regular, 9.8);
  y += 16;
  checkbox(page, 82, y - 8, fields.ground === "b" && fields.bOption === "early_resolution");
  const earlyText =
    "Early Resolution – Meet with Prosecutor (by choosing this option you do not forego the right to trial)";
  const earlyLines = wrapWords(earlyText, regular, 9.4, 462);
  earlyLines.forEach((line, index) => {
    draw(line, 98, y + index * 11, regular, 9.4);
  });
  y += (earlyLines.length - 1) * 11;
  y += 12;
  draw(
    "NOTE: You may be convicted in your absence if you do not attend the scheduled meeting.",
    98,
    y,
    italic,
    7.8,
    MUTED,
  );

  y += 15;
  checkbox(page, 82, y - 8, fields.ground === "b" && fields.bOption === "trial");
  const trialText =
    "Trial Option: I intend to appear in court to enter a plea of not guilty at the time and place set for the trial.";
  const trialLines = wrapWords(trialText, regular, 9.4, 462);
  trialLines.forEach((line, index) => {
    draw(line, 98, y + index * 11, regular, 9.4);
  });
  y += (trialLines.length - 1) * 11;
  y += 12;
  draw(
    "NOTE: You may be convicted in your absence if you do not attend the trial.",
    98,
    y,
    italic,
    7.8,
    MUTED,
  );

  y += 13;
  draw(
    "(explain or attach other evidence or information to be relied upon in support of your application)",
    82,
    y,
    italic,
    7.4,
    MUTED,
  );
  explanation(fields.ground === "b" ? fields.bExplain : "", 82, y + 12, 2, 482);

  y += 44;
  // ── 3. When the conviction came to attention ───────────────────────────────
  const attentionDay = fields.attentionDay || "______";
  const attentionMonth = fields.attentionMonth || "________________";
  const attentionYear = fields.attentionYear || "______";
  draw("3.", MARGIN, y, bold, 10);
  draw(
    `The conviction first came to my attention on the ${attentionDay} day of ${attentionMonth}, ${attentionYear}.`,
    64,
    y,
    regular,
    9.8,
  );

  y += 19;
  // ── 4. Previous application ────────────────────────────────────────────────
  draw("4.", MARGIN, y, bold, 10);
  checkbox(page, 82, y - 8, fields.previousApplication);
  draw("I have made a previous application for reopening in relation to this matter.", 98, y, regular, 9.8);

  // ── Sworn/Affirmed and signature block ─────────────────────────────────────
  const swornYear = fields.swornYear ? `20${fields.swornYear.slice(-2)}` : "20____";
  const swornText = `Sworn/Affirmed before me at ${
    fields.swornAt || "____________________"
  } this ${fields.swornDay || "____"} day of ${fields.swornMonth || "____________"}, ${swornYear}.`;
  const swornLines = wrapWords(swornText, regular, 9.2, 236);
  let swornTop = y + 20;
  swornLines.slice(0, 3).forEach((line, index) => {
    draw(line, MARGIN, swornTop + index * 11.5, regular, 9.2);
  });
  if (swornLines.length > 3) swornTop += 0;
  const blockLine = 735;

  rule(MARGIN, 286, blockLine, 0.8);
  label("A Commissioner, etc.", MARGIN, blockLine + 10);

  rule(330, RIGHT, blockLine, 0.8);
  label("Signature of defendant", 330, blockLine + 10);
  await drawSignature(doc, page, input.clientSignatureDataUrl, {
    x0: 336,
    x1: RIGHT - 4,
    top: 696,
    bottom: blockLine - 5,
  });

  // Footer
  rule(MARGIN, RIGHT, 758, 0.4, rgb(170 / 255, 176 / 255, 184 / 255));
  draw("Form 102.1 — Reopening Application/Affidavit (Early Resolution)", MARGIN, 769, regular, 7.2, MUTED);
  drawRight("Page 1 of 2", RIGHT, 769, regular, 7.2, MUTED);

  // ── Page 2 — Notes and court use only ──────────────────────────────────────
  const p2 = doc.addPage([PAGE_W, PAGE_H]);
  const d2 = (text: string, x: number, top: number, font: PDFFont, size: number, color = INK) => {
    if (!text) return;
    p2.drawText(text, { x, y: yAt(top), size, font, color });
  };
  const rule2 = (x1: number, x2: number, top: number, thickness = 0.6, color = RULE) => {
    p2.drawLine({ start: { x: x1, y: yAt(top) }, end: { x: x2, y: yAt(top) }, thickness, color });
  };
  const label2 = (text: string, x: number, top: number) => d2(text, x, top, italic, 7.2, MUTED);
  const para2 = (text: string, top: number, font: PDFFont, size: number, lineHeight = 11.5, color = INK) => {
    let cursor = top;
    for (const line of wrapWords(text, font, size, RIGHT - MARGIN)) {
      d2(line, MARGIN, cursor, font, size, color);
      cursor += lineHeight;
    }
    return cursor;
  };

  let y2 = 58;
  d2("NOTE: Section 86 of the Provincial Offences Act provides:", MARGIN, y2, bold, 9.8);
  y2 += 14;
  y2 = para2(
    "Every person who makes an assertion of fact in a statement or entry in a document or form for use under this Act knowing that the assertion is false is guilty of an offence and on conviction is liable to a fine of not more than $2,000.",
    y2,
    regular,
    9.4,
  );
  y2 += 6;
  y2 = para2(
    "Subsections 11 (2) and (3) authorize the clerk of the court or justice to strike out a conviction on affidavit of the defendant or on other evidence or information that through no fault of the defendant, the defendant was unable to participate in the proceeding.",
    y2,
    regular,
    9.4,
  );
  y2 += 6;
  y2 = para2(
    "The court may contact you regarding this application using the phone number or e-mail address provided.",
    y2,
    regular,
    9.4,
  );

  // Court use box
  const boxTop = Math.max(y2 + 18, 210);
  const boxBottom = 720;
  p2.drawRectangle({
    x: MARGIN,
    y: yAt(boxBottom),
    width: RIGHT - MARGIN,
    height: boxBottom - boxTop,
    color: WHITE,
    borderColor: RULE,
    borderWidth: 1,
  });
  p2.drawRectangle({
    x: MARGIN,
    y: yAt(boxTop + 20),
    width: RIGHT - MARGIN,
    height: 20,
    color: rgb(236 / 255, 239 / 255, 243 / 255),
  });
  d2("FOR COURT USE ONLY", (PAGE_W - bold.widthOfTextAtSize("FOR COURT USE ONLY", 9.5)) / 2, boxTop + 14, bold, 9.5);

  const innerX = MARGIN + 18;
  const innerW = RIGHT - MARGIN - 36;
  let cy = boxTop + 42;
  d2("ORDER OF THE CLERK", innerX, cy, bold, 9.4);
  cy += 18;
  const clerkItems = [
    "Application forwarded to justice.",
    "Conviction struck, re-opening granted. Certificate of striking out conviction and early resolution meeting notice to be given to defendant and prosecutor.",
    "Conviction struck, reopening granted. Certificate of striking out conviction and notice of trial to be given to defendant and prosecutor.",
  ];
  for (const item of clerkItems) {
    checkbox(p2, innerX, cy - 8, false);
    const lines = wrapWords(item, regular, 8.8, innerW - 16);
    lines.forEach((line, index) => d2(line, innerX + 16, cy + index * 11, regular, 8.8));
    cy += lines.length * 11 + 6;
  }
  cy += 12;
  rule2(innerX, innerX + 210, cy, 0.7);
  rule2(RIGHT - 18 - 200, RIGHT - 18, cy, 0.7);
  label2("Date", innerX, cy + 9);
  label2("Signature of Clerk of the Court", RIGHT - 18 - 200, cy + 9);
  cy += 26;
  rule2(MARGIN, RIGHT, cy - 2, 0.5, rgb(150 / 255, 158 / 255, 168 / 255));
  cy += 16;

  d2("ORDER OF THE JUSTICE", innerX, cy, bold, 9.4);
  cy += 18;
  checkbox(p2, innerX, cy - 8, false);
  d2("Conviction upheld, reopening denied.", innerX + 16, cy, regular, 8.8);
  cy += 17;
  d2("Reason:", innerX, cy, regular, 8.8);
  rule2(innerX + 46, RIGHT - 18, cy + 2, 0.5, rgb(150 / 255, 158 / 255, 168 / 255));
  rule2(innerX, RIGHT - 18, cy + 16, 0.5, rgb(150 / 255, 158 / 255, 168 / 255));
  cy += 30;
  const justiceItems = [
    "Conviction struck, re-opening granted. Certificate of striking out conviction and early resolution meeting notice to be given to defendant and prosecutor.",
    "Conviction struck, reopening granted. Certificate of striking out conviction and notice of trial to be given to defendant and prosecutor.",
  ];
  for (const item of justiceItems) {
    checkbox(p2, innerX, cy - 8, false);
    const lines = wrapWords(item, regular, 8.8, innerW - 16);
    lines.forEach((line, index) => d2(line, innerX + 16, cy + index * 11, regular, 8.8));
    cy += lines.length * 11 + 6;
  }
  cy = Math.min(Math.max(cy + 18, boxBottom - 54), boxBottom - 40);
  rule2(innerX, innerX + 210, cy, 0.7);
  rule2(RIGHT - 18 - 240, RIGHT - 18, cy, 0.7);
  label2("Date", innerX, cy + 9);
  label2("Signature of Justice of the Peace", RIGHT - 18 - 240, cy + 9);

  rule2(MARGIN, RIGHT, 758, 0.4, rgb(170 / 255, 176 / 255, 184 / 255));
  d2("Form 102.1 — Reopening Application/Affidavit (Early Resolution)", MARGIN, 769, regular, 7.2, MUTED);
  d2(
    "Page 2 of 2",
    RIGHT - regular.widthOfTextAtSize("Page 2 of 2", 7.2),
    769,
    regular,
    7.2,
    MUTED,
  );

  return doc.save();
}
