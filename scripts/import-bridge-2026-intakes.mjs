/**
 * Import intakes from "Bridge_Legal_2026_Intakes.xlsx" into one workspace.
 *
 * The sheet is the firm's own intake register: one row per office file, with the
 * client's contact details, the tickets handed out, the court code and the money
 * notes. This script turns those rows into the same records the app writes when
 * a clerk opens a case by hand — client, case (+ ticket rows), notes, payment
 * receipts and an invoice — then points the tenant counters at the last number
 * used so the next file opened in the UI continues the firm's series.
 *
 * Two batches are supported:
 *   (default)    the first 30 files, 1317–1347 — wipes the workspace, then writes
 *   --last30     the last 30 files, 1650–1680 — add them with --append
 *   --prev30     the 30 files before those, 1612–1649 — add them with --append
 *
 *   node scripts/import-bridge-2026-intakes.mjs --dry-run
 *   node scripts/import-bridge-2026-intakes.mjs                    # back up, wipe, import
 *   node scripts/import-bridge-2026-intakes.mjs --last30 --dry-run
 *   node scripts/import-bridge-2026-intakes.mjs --last30 --append  # back up, keep, add
 *   node scripts/import-bridge-2026-intakes.mjs --prev30 --append
 *
 * The rows are read from scripts/data/bridge-2026-intakes-{first30,last30,prev30}.json
 * (git-ignored: they hold client names, phones and emails). Re-create them from
 * the workbook with:
 *
 *   python -c "import openpyxl,json; wb=openpyxl.load_workbook(r'Bridge_Legal_2026_Intakes.xlsx',data_only=True); \
 *     ws=wb['2026 Intakes']; hdr=list(next(ws.iter_rows(max_row=1,values_only=True))); \
 *     rows=[{h:(v.isoformat()[:10] if hasattr(v,'isoformat') else v) for h,v in zip(hdr,r)} for r in ws.iter_rows(min_row=2,max_row=31,values_only=True)]; \
 *     open('scripts/data/bridge-2026-intakes-first30.json','w',encoding='utf-8').write(json.dumps(rows,indent=1,ensure_ascii=False))"
 *
 * Direct Mongo writes are used because the import runs against the local dev
 * database (mongodb://127.0.0.1:27017/docketline) without a signed-in cookie.
 * Everything is scoped by tenantId, so the account, workspace and login rows are
 * never touched.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { MongoClient } from "../node_modules/.pnpm/mongodb@6.20.0/node_modules/mongodb/lib/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATASET = process.argv.includes("--last30") ? "last30" : process.argv.includes("--prev30") ? "prev30" : "first30";
const SOURCE_FILE = path.join(here, "data", `bridge-2026-intakes-${DATASET}.json`);
const BACKUP_DIR = path.join(here, "..", "artifacts", "api-server", ".tmp");

const DB_URL = process.env.DATABASE_URL || "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.DATABASE_NAME || "docketline";
const WORKSPACE = process.env.WORKSPACE_NAME || "Bridge Legal Services";
const AUTHOR = "2026 intake sheet";
const DRY_RUN = process.argv.includes("--dry-run");
const APPEND = process.argv.includes("--append");

// ─── What each office file says, in the sheet's own terms ────────────────────
// billed  = the fee the firm charged for the file
// paid    = money actually received, with the day it arrived when the sheet says
// status  = the furthest stage the "filing / court updates" + "notes" columns reach
const LEDGER_FIRST30 = {
  1317: { status: "Resolved", billed: 300, paid: [{ amount: 300 }] },
  1318: { status: "Filed", billed: 600, paid: [{ amount: 600 }] },
  1344: { status: "Resolved", billed: 300, paid: [{ amount: 300 }] },
  1319: { status: "Filed", billed: 300, paid: [{ amount: 300 }] },
  1320: { status: "Filed", billed: 226, paid: [{ amount: 226 }] },
  1321: { status: "Filed", billed: 300, paid: [{ amount: 300 }] },
  1322: { status: "Closed", billed: 250, paid: [{ amount: 250 }] },
  // "$2034 R/A-300=1734 r/a": billed 2034, 300 in, 1734 still to collect.
  1323: { status: "Resolved", billed: 2034, paid: [{ amount: 300 }] },
  1324: { status: "Filed", billed: 400, paid: [{ amount: 400 }] },
  1325: { status: "Resolved", billed: 300, paid: [{ amount: 300 }] },
  1326: { status: "Confirmed", billed: 300, paid: [{ amount: 300 }] },
  1327: { status: "Filed", billed: 350, paid: [{ amount: 350 }] },
  1328: { status: "Resolved", billed: 150, paid: [{ amount: 150 }] },
  1329: { status: "Filed", billed: 395, paid: [{ amount: 395 }] },
  1330: { status: "Filed", billed: 200, paid: [{ amount: 200 }] },
  1331: { status: "Filed", billed: 250, paid: [{ amount: 250 }] },
  // "pd400+400": two collections of 400 on one file.
  1332: { status: "Withdrawn", billed: 800, paid: [{ amount: 400 }, { amount: 400 }] },
  // "450+58=508-200=308r/a": 508 billed, 200 on account, 308 receivable.
  1333: { status: "Filed", billed: 508, paid: [{ amount: 200 }] },
  1334: { status: "Confirmed", billed: 0, paid: [] }, // pro bono
  // "400-200=200 pd. 0bal": 400 quoted, 200 charged and paid in full.
  1335: { status: "Filed", billed: 200, paid: [{ amount: 200 }] },
  1336: { status: "Open", billed: 400, paid: [{ amount: 400 }] },
  1338: { status: "Withdrawn", billed: 226, paid: [{ amount: 226 }] },
  1339: { status: "Open", billed: 0, paid: [] },
  1340: { status: "Filed", billed: 350, paid: [{ amount: 350 }] },
  1341: { status: "Open", billed: 800, paid: [{ amount: 800 }] },
  1342: { status: "Disclosure Requested", billed: 565, paid: [{ amount: 565 }] },
  // "750 R/A": nothing received yet.
  1343: { status: "Closed", billed: 750, paid: [] },
  1345: { status: "Confirmed", billed: 300, paid: [{ amount: 300 }] },
  // 300 + "client etransfer on 12/05/2026 - 250 now balance 375" = 925 billed.
  1346: { status: "Resolved", billed: 925, paid: [{ amount: 300 }, { amount: 250, date: "2026-05-12" }] },
  1347: { status: "Filed", billed: 0, paid: [] },
};

// The last 30 files in the register, 1650–1680 (intakes 27 Nov – 8 Dec 2026).
// Same reading as above: billed is the fee the file carries, paid is what the
// sheet says came in, status comes from the furthest stage the updates reach.
const LEDGER_LAST30 = {
  // "PD 229 ra ??": 229 received, the receivable was never written down.
  // Read as a 458 fee with 229 still owed; the "??" is flagged in the report.
  1650: { status: "Filed", billed: 458, paid: [{ amount: 229 }] },
  1651: { status: "Open", billed: 0, paid: [] }, // notary only, no ticket, no fee
  1652: { status: "Open", billed: 734, paid: [{ amount: 734, date: "2026-12-01" }] },
  1653: { status: "Closed", billed: 0, paid: [] }, // "not retained / Closed."
  // "pd395" + "395 ra": retainer in, a further 395 outstanding.
  1654: { status: "Open", billed: 790, paid: [{ amount: 395, date: "2026-12-01" }] },
  1655: { status: "Closed", billed: 452, paid: [] }, // "452 ra retainer sent", "Not Retained"
  1656: { status: "Open", billed: 350, paid: [{ amount: 350, date: "2026-12-07" }] },
  1657: { status: "Filed", billed: 395, paid: [{ amount: 395, date: "2026-12-01" }] },
  1658: { status: "Open", billed: 340, paid: [{ amount: 340, date: "2026-12-01" }] },
  1659: { status: "Filed", billed: 508, paid: [{ amount: 508, date: "2026-12-01" }] },
  // "200 PD total 395 = 195 RA".
  1660: { status: "Filed", billed: 395, paid: [{ amount: 200, date: "2026-12-01" }] },
  1661: { status: "Open", billed: 395, paid: [{ amount: 395, date: "2026-12-02" }] },
  1662: { status: "Closed", billed: 0, paid: [] }, // "Closed client has paid the fine."
  // "Client has requested discl. Not received yet."
  1663: { status: "Disclosure Requested", billed: 900, paid: [{ amount: 900 }] },
  // "ra 1130+G12178 / 500pd": 1130 receivable + 500 in ("G12178" kept in notes).
  1664: { status: "Open", billed: 1630, paid: [{ amount: 500 }] },
  // "ra 847 / 250 pd".
  1665: { status: "Open", billed: 1097, paid: [{ amount: 250 }] },
  1667: { status: "Open", billed: 350, paid: [] }, // "350ra"
  1668: { status: "Open", billed: 339, paid: [] }, // "339ra"
  // "395-120=275ra".
  1669: { status: "Open", billed: 395, paid: [{ amount: 120 }] },
  1670: { status: "Open", billed: 169.5, paid: [{ amount: 169.5, date: "2026-12-03" }] },
  // "139pd" + "339ra".
  1671: { status: "Open", billed: 478, paid: [{ amount: 139 }] },
  1672: { status: "Open", billed: 395, paid: [{ amount: 395 }] },
  // "508-pd 252=252ra".
  1673: { status: "Open", billed: 508, paid: [{ amount: 252 }] },
  1674: { status: "Filed", billed: 452, paid: [{ amount: 452, date: "2026-12-08" }] },
  1675: { status: "Open", billed: 350, paid: [{ amount: 350 }] },
  // "will pay be christmas. 400 total 834" — nothing in yet.
  1676: { status: "Open", billed: 834, paid: [] },
  // "total 834 will pay in March 2027".
  1677: { status: "Open", billed: 834, paid: [] },
  1678: { status: "Open", billed: 197, paid: [{ amount: 197 }] },
  1679: { status: "Open", billed: 834, paid: [] }, // "834RA"
  1680: { status: "Open", billed: 0, paid: [] }, // new lead, nothing recorded
};

// The 30 files just before those, 1612–1649 (intakes 10–27 Nov 2026). Third
// importer batch, so the live workspace carries 1612–1680 once it is in.
const LEDGER_PREV30 = {
  // "total: 900 - 300pd = 600ra".
  1612: { status: "Filed", billed: 900, paid: [{ amount: 300 }] },
  // "PD 282 13 NOV" + "RA 282 11 Nov / RA 282 10 Jan": 282 in, 564 still to
  // collect (two owed instalments); the sheet does not state one total.
  1613: { status: "Open", billed: 846, paid: [{ amount: 282, date: "2026-11-13" }] },
  1614: { status: "Open", billed: 113, paid: [{ amount: 113 }] }, // notary
  1615: { status: "Open", billed: 50, paid: [{ amount: 50 }] }, // notary for witness
  1616: { status: "Filed", billed: 226, paid: [{ amount: 226, date: "2026-11-12" }] },
  1617: { status: "Filed", billed: 450, paid: [{ amount: 450 }] },
  // "395r/a pd 395 = 0".
  1618: { status: "Filed", billed: 395, paid: [{ amount: 395, date: "2026-11-15" }] },
  1619: { status: "Disclosure Requested", billed: 300, paid: [{ amount: 300, date: "2026-11-13" }] },
  // "pd565 etr.13/11/2026" + "ra500+65".
  1620: { status: "Filed", billed: 565, paid: [{ amount: 565, date: "2026-11-13" }] },
  1621: { status: "Filed", billed: 400, paid: [{ amount: 400, date: "2026-11-15" }] }, // reopening
  1622: { status: "Filed", billed: 395, paid: [{ amount: 395, date: "2026-11-15" }] },
  1623: { status: "Filed", billed: 395, paid: [] }, // "ra 395"
  1627: { status: "Disclosure Requested", billed: 452, paid: [{ amount: 452, date: "2026-11-17" }] },
  1628: { status: "Disclosure Requested", billed: 678, paid: [{ amount: 678, date: "2026-11-17" }] },
  1629: { status: "Closed", billed: 508, paid: [] }, // "RA 508 … not retained. Closed."
  1630: { status: "Closed", billed: 734, paid: [] }, // "ra 650+tax=734 … not retained"
  1631: { status: "Closed", billed: 1356, paid: [] }, // "ra 1200+tax =1356 … not retained"
  1632: { status: "Open", billed: 0, paid: [] }, // notary, nothing recorded
  1633: { status: "Closed", billed: 0, paid: [] }, // "ra 300 total" then "not retained / pro bono"
  1634: { status: "Open", billed: 0, paid: [] }, // family sponsorship enquiry
  1635: { status: "Open", billed: 700, paid: [{ amount: 700, date: "2026-11-20" }] },
  1637: { status: "Disclosure Requested", billed: 425, paid: [] }, // "Retainer sent for 425"
  1638: { status: "Open", billed: 847, paid: [{ amount: 847 }] },
  1641: { status: "Filed", billed: 0, paid: [] }, // "pro-bono"
  1642: { status: "Open", billed: 0, paid: [] }, // summons, no fee recorded
  1644: { status: "Open", billed: 35, paid: [{ amount: 35 }] }, // notary
  1646: { status: "Filed", billed: 339, paid: [{ amount: 339, date: "2026-11-27" }] },
  1647: { status: "Open", billed: 395, paid: [] }, // "395 ra"
  1648: { status: "Open", billed: 235, paid: [{ amount: 235, date: "2026-11-28" }] },
  1649: { status: "Filed", billed: 300, paid: [{ amount: 300 }] },
};

const LEDGER = DATASET === "last30" ? LEDGER_LAST30 : DATASET === "prev30" ? LEDGER_PREV30 : LEDGER_FIRST30;

// ─── Small parsers ──────────────────────────────────────────────────────────

const clean = (value) => (typeof value === "string" ? value.replace(/\r/g, "").trim() : "");

/** The sheet's "Client / source label" is "Name/ how they found us". */
function readClientLabel(raw) {
  let label = clean(raw);
  const asides = [];
  const paren = label.match(/\(([^)]*)\)/);
  if (paren) {
    if (clean(paren[1])) asides.push(clean(paren[1]));
    label = label.replace(paren[0], " ");
  }
  const segments = label.split("/").map((part) => clean(part)).filter(Boolean);
  let name = segments.shift() ?? "";
  const sources = segments.map((part) =>
    part
      .replace(/\bwhatsap+\b/gi, "WhatsApp")
      .replace(/\bFB\b/g, "Facebook"),
  );
  // "Jaswinder Singh FB" writes the channel after the name, not after a slash.
  const trailing = name.match(/\s+(FB|Facebook|Instagram|WhatsApp)$/i);
  if (trailing) {
    sources.push(trailing[1].replace(/^FB$/i, "Facebook"));
    name = name.slice(0, trailing.index);
  }
  return {
    name: name.replace(/\s+/g, " ").trim(),
    sourceDetail: [...sources, ...asides].join(" · ") || null,
  };
}

const clientKey = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * "136.1.a" / "182." / "9.2" / "73.1a" / "78.1handheld" → statute + the words
 * the officer used. A trailing letter belongs to the statute only when it stands
 * alone ("73.1a windshield" is statute 73.1a; "78.1handheld" is statute 78.1
 * and the word "handheld").
 */
function splitStatute(text) {
  // "HTA 16.2" writes the act first; the code is what follows it.
  const raw = clean(text).replace(/^HTA\s+/i, "");
  if (!raw) return { statute: null, description: null };
  // "81/50km" is two speeds, not statute 81.
  if (/^\d{2,3}\s*\/\s*\d{2,3}\s*km/i.test(raw)) return { statute: null, description: raw };
  const token = raw.match(/^[^\s/]+/)?.[0] ?? "";
  const bare = token.replace(/[.,;:]+$/, "");
  const glued = bare.match(/^(\d+(?:\.\d+)+)([A-Za-z]+)$/);
  // "73.2.Drive with window coated": the word after the last dot is the offence.
  const wordTail = bare.match(/^(\d+(?:\.\d+)+)\.([A-Za-z]{2,})$/);

  let statute = null;
  let description = raw;
  const numbered =
    /^\d+(?:\.(?:\d+|[A-Za-z]+))+(?:\([A-Za-z0-9]+\))*$/.test(bare) || // 136.1.a, 78.1(1)
    /^\d+(?:\([A-Za-z0-9]+\))+$/.test(bare) || // 62(1), 7(1)(a)
    /^\d+[A-Za-z]?$/.test(bare); // 128
  if (wordTail) {
    statute = wordTail[1];
  } else if (numbered) {
    statute = bare;
  } else if (glued && glued[2].length === 1) {
    statute = bare;
  } else if (glued) {
    statute = glued[1];
  }
  if (!statute) return { statute: null, description: raw };

  const after = raw.slice(token.length).replace(/^[\s/.,;:]+/, "").trim();
  const tail =
    glued && statute === glued[1] ? glued[2] : wordTail && statute === wordTail[1] ? wordTail[2] : "";
  return { statute, description: [tail, after].filter(Boolean).join(" ") || null };
}

/** "92/60km speeding" is the officer's 92 in a 60; keep both numbers. */
function readSpeeds(text) {
  const source = clean(text);
  const match =
    source.match(/(\d{2,3})\s*\/\s*(\d{2,3})\s*km/i) ??
    source.match(/(\d{2,3})\s*km\/h.*?(\d{2,3})\s*km\/h/i) ??
    source.match(/(\d{2,3})\s*kmh?\s*\/\s*(\d{2,3})\s*kmh?/i) ??
    source.match(/(\d{2,3})\s*km\s*in\s*(?:a\s+)?(\d{2,3})\s*km/i);
  return match ? { speedAlleged: Number(match[1]), speedLimit: Number(match[2]) } : {};
}

/**
 * The detail column repeats each ticket number on its own line, followed by the
 * statute and description; the next number closes the previous ticket. When the
 * sheet names no ticket numbers, the first line of the detail block is the
 * number (a court file no. in one case).
 */
function readTickets(numbersText, detailText) {
  const numbers = clean(numbersText).split("\n").map(clean).filter(Boolean);
  const lines = clean(detailText).split("\n").map(clean).filter(Boolean);
  const norm = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

  const tickets = numbers.map((number) => ({ number, detail: [] }));
  // With no ticket column, only a line that looks like a ticket may invent one:
  // "TE 456153" is a ticket, "court .Dec. 3. .130pm S1" is a diary entry.
  if (!tickets.length && lines.length && /^[A-Za-z]{0,4}\s?\d[\w-]*$/.test(lines[0])) {
    tickets.push({ number: lines.shift(), detail: [] });
  }

  let current = tickets[0] ?? null;
  for (const line of lines) {
    const match = tickets.find((ticket) => norm(ticket.number) === norm(line));
    if (match) {
      current = match;
      continue;
    }
    if (current) current.detail.push(line);
  }

  return tickets.map((ticket) => {
    const [first, ...rest] = ticket.detail;
    const { statute, description } = splitStatute(first);
    const extra = rest.join(" ").trim();
    const full = [first, ...rest].join(" ");
    return {
      id: randomUUID(),
      ticketNumber: ticket.number,
      statuteCode: statute,
      offenceDescription: [description, extra].filter(Boolean).join(" ") || null,
      ...readSpeeds(full),
    };
  });
}

const day = (value) => (clean(value).slice(0, 10) || null);
const dateAt = (value) => new Date(`${value}T12:00:00`);
function addDays(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

// ─── Sheet row → records ────────────────────────────────────────────────────

// Notary jobs and files the client did not retain are office-diary rows, not
// matters: no case, no client, no fee. Matched on the whole row text.
const SKIP_ROW = /notary|not retained|not retainer/i;

function buildImport(rows, seed = {}) {
  const clients = new Map();
  const existingClients = seed.existingClients ?? new Map();
  const cases = [];
  const payments = [];
  const invoices = [];
  const notes = [];
  const skipped = [];

  const ordered = [...rows].sort((a, b) =>
    `${day(a["Intake date"])}-${a["Office file no."]}`.localeCompare(`${day(b["Intake date"])}-${b["Office file no."]}`),
  );

  // In append mode, continue the numbering the workspace is already using.
  let invoiceNumber = seed.invoiceNumber ?? 0;
  const receiptCounters = new Map(Object.entries(seed.receiptCounters ?? {}));

  for (const row of ordered) {
    const fileNo = Number(row["Office file no."]);
    const ledger = LEDGER[fileNo];
    if (!ledger) throw new Error(`No ledger entry for office file ${fileNo}`);

    if (SKIP_ROW.test(Object.values(row).filter(Boolean).join(" | "))) {
      skipped.push(fileNo);
      continue;
    }

    const intakeDate = day(row["Intake date"]);
    const offenceDate = day(row["Offence date(s)"]) ?? intakeDate;
    const { name, sourceDetail } = readClientLabel(row["Client / source label"]);
    const key = clientKey(name);
    // A client already in the workspace (append mode) is reused, not copied.
    let client = clients.get(key) ?? existingClients.get(key);
    if (!client) {
      const phones = clean(row["Client phone"]).split("\n").map(clean).filter(Boolean);
      client = {
        id: randomUUID(),
        fullName: name,
        phone: phones.join(" / ") || null,
        email: clean(row["Client email"]) || null,
        leadSourceChannel: "Other",
        leadSourceDetail: sourceDetail ?? "2026 intake sheet",
        createdAt: dateAt(intakeDate),
      };
      clients.set(key, client);
    }

    const courtEntry = clean(row["Court code / source entry"]);
    const officeCode = /^[\d.]+$/.test(courtEntry) ? courtEntry : null;
    const courtFileNumber = courtEntry && !officeCode ? courtEntry : null;

    const tickets = readTickets(row["Ticket number(s)"], row["Ticket and offence details · source order"]);
    const [firstTicket] = tickets;

    const caseId = randomUUID();
    cases.push({
      id: caseId,
      caseNumber: fileNo,
      clientId: client.id,
      intakeDate,
      offenceDate,
      responseDeadline: null,
      tickets,
      ticketNumber: firstTicket?.ticketNumber ?? null,
      citationIssuingAgency: null,
      officerName: null,
      officerBadgeNumber: null,
      statuteCode: firstTicket?.statuteCode ?? null,
      offenceDescription: firstTicket?.offenceDescription ?? null,
      offenceLocation: null,
      speedAlleged: firstTicket?.speedAlleged ?? null,
      speedLimit: firstTicket?.speedLimit ?? null,
      speedUnit: "km/h",
      officeCode,
      courtFileNumber,
      courtJurisdiction: "Ontario",
      totalFee: ledger.billed,
      retainerAmount: null,
      retainerPaidDate: null,
      setFine: null,
      victimSurcharge: null,
      disbursements: 0,
      status: ledger.status,
      outcome: null,
      reducedCharge: null,
      courtFineAmount: null,
      demeritPoints: null,
      licenceSuspended: null,
      suspensionDays: null,
      closedDate: null,
      nextFollowUpDate: null,
      disclosureRequestedDate: null,
      disclosureReceivedDate: null,
      priority: "Normal",
      tags: [],
      assignedTo: null,
      isDeleted: false,
      createdAt: dateAt(intakeDate),
      updatedAt: dateAt(intakeDate),
    });

    const addNote = (text) => {
      if (!clean(text)) return;
      notes.push({
        id: randomUUID(),
        caseId,
        text: clean(text),
        author: AUTHOR,
        clientVisible: false,
        createdAt: dateAt(intakeDate),
      });
    };
    if (clean(row["Filing / court updates"])) addNote(`Filing / court updates — ${clean(row["Filing / court updates"])}`);
    if (clean(row["NIA · date or note"])) addNote(`NIA — ${clean(row["NIA · date or note"])}`);
    if (clean(row["Other case notes"])) addNote(`Notes — ${clean(row["Other case notes"])}`);
    if (clean(row["Client details / notes"])) addNote(`Client details — ${clean(row["Client details / notes"])}`);
    // A file with no ticket keeps what the detail column said (a notary, a court date).
    if (!tickets.length && clean(row["Ticket and offence details · source order"])) {
      addNote(`Sheet detail — ${clean(row["Ticket and offence details · source order"])}`);
    }
    addNote(
      `Sheet money — billed $${ledger.billed.toFixed(2)}; paid: "${clean(row["Paid · source note"]) || "—"}"; receivable: "${clean(row["Receivable · source note"]) || "—"}".`,
    );

    for (const payment of ledger.paid) {
      const paymentDate = payment.date ?? intakeDate;
      const year = paymentDate.slice(0, 4);
      const next = (receiptCounters.get(year) ?? 0) + 1;
      receiptCounters.set(year, next);
      payments.push({
        id: randomUUID(),
        caseId,
        amount: payment.amount,
        date: paymentDate,
        receiptNumber: `R-${year}-${String(next).padStart(4, "0")}`,
        // The sheet says money came in, never how; the method names the truth
        // (an import) instead of inventing Cash or Card.
        method: "Sheet import",
        reference: null,
        allocationType: "General",
        receivedBy: null,
        note: `Recorded from the 2026 intake sheet (${clean(row["Paid · source note"]) || "paid"}).`,
        isVoided: false,
        voidedAt: null,
        voidReason: null,
        isRefund: false,
        refundForId: null,
        createdAt: dateAt(paymentDate),
        updatedAt: dateAt(paymentDate),
      });
    }

    if (ledger.billed > 0) {
      invoiceNumber += 1;
      const received = ledger.paid.reduce((sum, payment) => sum + payment.amount, 0);
      const settled = received >= ledger.billed;
      const label = tickets.length > 1 ? `case #${fileNo} (${tickets.length} tickets)` : `case #${fileNo}`;
      invoices.push({
        id: randomUUID(),
        invoiceNumber,
        clientId: client.id,
        caseId,
        status: settled ? "paid" : "sent",
        issueDate: intakeDate,
        dueDate: addDays(intakeDate, 30),
        items: [
          {
            id: randomUUID(),
            description: `Legal fees — ${label}`,
            quantity: 1,
            unitPrice: ledger.billed,
            amount: ledger.billed,
          },
        ],
        subtotal: ledger.billed,
        taxRate: 0,
        taxAmount: 0,
        total: ledger.billed,
        notes: settled
          ? "Paid in full — thank you."
          : `Balance owing: $${(ledger.billed - received).toFixed(2)}.`,
        sentAt: intakeDate,
        paidAt: settled ? (ledger.paid.at(-1)?.date ?? intakeDate) : null,
        paymentId: null,
        isDeleted: false,
        createdAt: dateAt(intakeDate),
        updatedAt: dateAt(intakeDate),
      });
    }
  }

  return {
    clients: [...clients.values()],
    cases,
    payments,
    invoices,
    notes,
    skipped,
    counters: {
      caseNumber: Math.max(...cases.map((row) => row.caseNumber)),
      invoiceNumber,
      receipts: Object.fromEntries(receiptCounters),
    },
  };
}

// ─── Database ───────────────────────────────────────────────────────────────

const TENANT_COLLECTIONS = [
  "cases",
  "clients",
  "payments",
  "notes",
  "courtdates",
  "casedocuments",
  "invoices",
  "appointments",
  "expenses",
  "trustentries",
  "signaturerequests",
  "uploadsessions",
];

async function main() {
  const rows = JSON.parse(fs.readFileSync(SOURCE_FILE, "utf8"));

  const client = new MongoClient(DB_URL, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  const db = client.db(DB_NAME);

  const org = await db.collection("organizations").findOne({ name: WORKSPACE });
  if (!org) throw new Error(`Workspace "${WORKSPACE}" not found in ${DB_NAME}`);
  const tenantId = org.id;

  // In append mode the batch has to slot into what the workspace already holds:
  // same clients reused, invoice and receipt numbers carried on, not restarted.
  const seed = {};
  if (APPEND) {
    const existingClients = new Map();
    for (const doc of await db.collection("clients").find({ tenantId }).toArray()) {
      existingClients.set(clientKey(doc.fullName), doc);
    }
    seed.existingClients = existingClients;

    const read = async (key) => (await db.collection("counters").findOne({ key }))?.value ?? 0;
    seed.invoiceNumber = await read(`invoiceNumber:${tenantId}`);
    seed.receiptCounters = { 2026: await read(`receipt:${tenantId}:2026`) };
  }

  const plan = buildImport(rows, seed);

  console.log(`batch:     ${DATASET}${APPEND ? " (append)" : ""}`);
  console.log(`rows:      ${rows.length}`);
  console.log(`clients:   ${plan.clients.length} new`);
  console.log(`cases:     ${plan.cases.length} (#${plan.cases[0].caseNumber} … #${plan.cases.at(-1).caseNumber})`);
  console.log(`payments:  ${plan.payments.length} (${plan.payments.reduce((sum, row) => sum + row.amount, 0)} collected)`);
  console.log(`invoices:  ${plan.invoices.length} (${plan.invoices.reduce((sum, row) => sum + row.total, 0)} billed)`);
  console.log(`notes:     ${plan.notes.length}`);
  if (plan.skipped.length) {
    console.log(`skipped:   ${plan.skipped.length} (notary / not retained: ${plan.skipped.join(", ")})`);
  }
  console.log(`workspace: ${org.name} (${tenantId})`);

  if (DRY_RUN) {
    for (const row of plan.cases) {
      const tickets = row.tickets.map((ticket) => `${ticket.ticketNumber}[${ticket.statuteCode ?? "-"}]`).join(", ") || "no ticket";
      console.log(`  #${row.caseNumber} ${row.intakeDate} ${row.status.padEnd(20)} fee ${String(row.totalFee).padStart(7)} ${tickets}`);
    }
    console.log("\ndry run — nothing written.");
    await client.close();
    return;
  }

  // 1. Back up everything this import touches (a full workspace snapshot).
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupFile = path.join(BACKUP_DIR, `bridge-workspace-backup-${stamp}.json`);
  const backup = {};
  for (const name of TENANT_COLLECTIONS) {
    backup[name] = await db.collection(name).find({ tenantId }).toArray();
  }
  fs.writeFileSync(backupFile, JSON.stringify(backup, null, 1));
  console.log(`backup:    ${backupFile}`);

  // 2. A fresh import clears the workspace first; an append leaves it alone.
  if (!APPEND) {
    for (const name of TENANT_COLLECTIONS) {
      const result = await db.collection(name).deleteMany({ tenantId });
      if (result.deletedCount) console.log(`cleared:   ${name} — ${result.deletedCount}`);
    }
    await db.collection("counters").deleteMany({ key: { $regex: `:(.*:)?${tenantId}(:|$)` } });
  }

  // 3. Write the sheet.
  const withTenant = (rows) => rows.map((row) => ({ ...row, tenantId }));
  if (plan.clients.length) await db.collection("clients").insertMany(withTenant(plan.clients));
  await db.collection("cases").insertMany(withTenant(plan.cases));
  await db.collection("notes").insertMany(withTenant(plan.notes));
  if (plan.payments.length) await db.collection("payments").insertMany(withTenant(plan.payments));
  if (plan.invoices.length) await db.collection("invoices").insertMany(withTenant(plan.invoices));

  // 4. Continue the firm's own numbering from here (never move it backwards).
  const counters = [
    { key: `caseNumber:${tenantId}`, value: plan.counters.caseNumber },
    { key: `invoiceNumber:${tenantId}`, value: plan.counters.invoiceNumber },
    ...Object.entries(plan.counters.receipts).map(([year, value]) => ({
      key: `receipt:${tenantId}:${year}`,
      value,
    })),
  ];
  for (const counter of counters) {
    if (APPEND) {
      const current = (await db.collection("counters").findOne({ key: counter.key }))?.value ?? 0;
      if (current > counter.value) continue;
    }
    await db.collection("counters").replaceOne({ key: counter.key }, counter, { upsert: true });
  }
  console.log(`counters:  ${counters.map((counter) => `${counter.key.split(":")[0]}=${counter.value}`).join(" ")}`);

  const summary = {
    cases: await db.collection("cases").countDocuments({ tenantId }),
    clients: await db.collection("clients").countDocuments({ tenantId }),
    payments: await db.collection("payments").countDocuments({ tenantId }),
    invoices: await db.collection("invoices").countDocuments({ tenantId }),
    notes: await db.collection("notes").countDocuments({ tenantId }),
  };
  console.log("written:  ", JSON.stringify(summary));
  await client.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

