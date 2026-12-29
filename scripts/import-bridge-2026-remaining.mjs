/**
 * Import the 2026 intake files the workspace does not have yet.
 *
 * Source: scripts/data/bridge-2026-remaining.json, written by
 * scripts/data/build-2026-import.py from Bridge_Legal_2026_Intakes.xlsx.
 * Every record already carries: intake/offence dates, tickets, the court dates
 * read from the sheet, the fee (= money in + balance still owed), each payment
 * and the sheet's own note text. This script only turns them into the records
 * the app writes by hand — client, case, notes, payments, court dates, invoice.
 *
 * Runs in batches of ten and verifies each batch before the next one starts:
 *
 *   node scripts/import-bridge-2026-remaining.mjs --start=1 --limit=10 --dry-run
 *   node scripts/import-bridge-2026-remaining.mjs --start=1 --limit=10
 *   node scripts/import-bridge-2026-remaining.mjs --all
 *
 * Existing case numbers are never touched, so a re-run only adds what is new.
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { MongoClient } from "../node_modules/.pnpm/mongodb@6.20.0/node_modules/mongodb/lib/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(here, "data", "bridge-2026-remaining.json");
const BACKUP_DIR = path.join(here, "..", "artifacts", "api-server", ".tmp");

const DB_URL = process.env.DATABASE_URL || "mongodb+srv://auto-wheel-apps:AutoWheels123@auto-wheels.m4wrf.mongodb.net/lawyer-app";
const DRY_RUN = process.argv.includes("--dry-run");
const ALL = process.argv.includes("--all");
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : fallback;
};
const START = arg("start", 1);
const LIMIT = arg("limit", 10);
const AUTHOR = "2026 intake sheet";
const BACKUP_COLLECTIONS = ["cases", "clients", "payments", "notes", "courtdates", "invoices"];

const money = (n) => `$${Number(n).toFixed(2)}`;
const dateAt = (day) => new Date(`${day}T12:00:00.000Z`);
const clientKey = (name) =>
  name.toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean).slice(0, 3).join(" ");

function buildOne(rec, ctx) {
  const key = clientKey(rec.name);
  let client = ctx.clients.get(key);
  if (!client) {
    client = {
      id: randomUUID(),
      tenantId: ctx.tenantId,
      fullName: rec.name,
      phone: rec.phone || null,
      email: rec.email || null,
      leadSourceChannel: "Other",
      leadSourceDetail: "2026 intake sheet",
      createdAt: dateAt(rec.intakeDate),
    };
    ctx.clients.set(key, client);
    ctx.newClients.push(client);
  }

  const caseId = randomUUID();
  const tickets = rec.tickets.map((t) => ({
    id: randomUUID(),
    ticketNumber: t.ticketNumber,
    statuteCode: t.statuteCode ?? null,
    offenceDescription: t.offenceDescription ?? null,
    speedAlleged: null,
    speedLimit: null,
    setFine: null,
    demeritPoints: null,
    outcome: null,
  }));
  const [first] = tickets;
  const numericCode = /^[\d.]+$/.test(rec.courtCode) ? rec.courtCode : null;

  const kase = {
    id: caseId,
    tenantId: ctx.tenantId,
    caseNumber: rec.caseNumber,
    clientId: client.id,
    intakeDate: rec.intakeDate,
    offenceDate: rec.offenceDate,
    responseDeadline: null,
    tickets,
    ticketNumber: first?.ticketNumber ?? null,
    citationIssuingAgency: null,
    officerName: null,
    officerBadgeNumber: null,
    statuteCode: first?.statuteCode ?? null,
    offenceDescription: first?.offenceDescription ?? null,
    offenceLocation: null,
    speedAlleged: null,
    speedLimit: null,
    speedUnit: "km/h",
    officeCode: numericCode,
    courtFileNumber: numericCode ? null : rec.courtCode || null,
    courtJurisdiction: "Ontario",
    totalFee: rec.fee,
    retainerAmount: null,
    retainerPaidDate: null,
    setFine: null,
    victimSurcharge: null,
    disbursements: 0,
    status: rec.status,
    outcome: null,
    reducedCharge: null,
    courtFineAmount: null,
    demeritPoints: null,
    licenceSuspended: null,
    suspensionDays: null,
    closedDate: rec.status === "Closed" ? rec.intakeDate : null,
    nextFollowUpDate: null,
    disclosureRequestedDate: null,
    disclosureReceivedDate: null,
    priority: "Normal",
    tags: [],
    assignedTo: null,
    isDeleted: false,
    createdAt: dateAt(rec.intakeDate),
    updatedAt: dateAt(rec.intakeDate),
  };

  const notes = [];
  const addNote = (text) => {
    if (!text) return;
    notes.push({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      caseId,
      text,
      author: AUTHOR,
      clientVisible: false,
      createdAt: dateAt(rec.intakeDate),
    });
  };
  if (rec.filing) addNote(`Filing / court updates — ${rec.filing}`);
  if (rec.nia) addNote(`NIA — ${rec.nia}`);
  if (rec.other) addNote(`Notes — ${rec.other}`);
  if (rec.clientNotes) addNote(`Client details — ${rec.clientNotes}`);
  addNote(
    `Sheet money — billed ${money(rec.fee)}; paid: "${rec.paidText || "—"}"; receivable: "${rec.recvText || "—"}"; balance ${money(rec.balance)}.`,
  );
  for (const flag of rec.flags ?? []) addNote(`Sheet note — ${flag}`);

  const payments = [];
  for (const [amount, when] of rec.payments) {
    const paidOn = when ?? rec.intakeDate;
    const year = paidOn.slice(0, 4);
    const next = (ctx.receipts.get(year) ?? 0) + 1;
    ctx.receipts.set(year, next);
    payments.push({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      caseId,
      amount,
      date: paidOn,
      receiptNumber: `R-${year}-${String(next).padStart(4, "0")}`,
      method: "Sheet import",
      reference: null,
      allocationType: "General",
      receivedBy: null,
      note: `Recorded from the 2026 intake sheet ("${rec.paidText || rec.recvText || "paid"}").`,
      isVoided: false,
      voidedAt: null,
      voidReason: null,
      isRefund: false,
      refundForId: null,
      createdAt: dateAt(paidOn),
      updatedAt: dateAt(paidOn),
    });
  }

  const courtDates = rec.courtDates.map((c) => ({
    id: randomUUID(),
    tenantId: ctx.tenantId,
    caseId,
    date: c.date,
    time: c.time ?? null,
    court: c.court ?? null,
    roomNumber: c.roomNumber ?? null,
    outcome: null,
    notes: c.notes ? `Sheet: ${c.notes}` : null,
  }));

  const invoices = [];
  if (rec.fee > 0) {
    ctx.invoiceNumber += 1;
    const received = rec.payments.reduce((s, [a]) => s + a, 0);
    const settled = received >= rec.fee - 0.005;
    invoices.push({
      id: randomUUID(),
      tenantId: ctx.tenantId,
      invoiceNumber: ctx.invoiceNumber,
      clientId: client.id,
      caseId,
      status: settled ? "paid" : "sent",
      issueDate: rec.intakeDate,
      dueDate: rec.intakeDate,
      items: [
        {
          id: randomUUID(),
          description: tickets.length > 1 ? `Legal fees — case #${rec.caseNumber} (${tickets.length} tickets)` : `Legal fees — case #${rec.caseNumber}`,
          quantity: 1,
          unitPrice: rec.fee,
          amount: rec.fee,
        },
      ],
      subtotal: rec.fee,
      taxRate: 0,
      taxAmount: 0,
      total: rec.fee,
      notes: settled ? "Paid in full — thank you." : `Balance owing: ${money(rec.fee - received)}.`,
      sentAt: rec.intakeDate,
      paidAt: settled ? rec.payments.at(-1)?.[1] ?? rec.intakeDate : null,
      paymentId: null,
      isDeleted: false,
      createdAt: dateAt(rec.intakeDate),
      updatedAt: dateAt(rec.intakeDate),
    });
  }

  return { client, kase, notes, payments, courtDates, invoices };
}

async function main() {
  const records = JSON.parse(fs.readFileSync(SOURCE, "utf8"));
  const client = new MongoClient(DB_URL, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  const db = client.db();
  const org = await db.collection("organizations").findOne({ name: /bridge legal/i });
  if (!org) throw new Error("Bridge Legal workspace not found");
  const tenantId = org.id;

  const existingNumbers = new Set(
    (await db.collection("cases").find({ tenantId }).project({ caseNumber: 1 }).toArray()).map((c) => c.caseNumber),
  );
  const existingClients = new Map();
  for (const c of await db.collection("clients").find({ tenantId }).toArray()) {
    existingClients.set(clientKey(c.fullName ?? ""), c);
  }
  const lastInvoice = await db
    .collection("invoices")
    .find({ tenantId })
    .sort({ invoiceNumber: -1 })
    .limit(1)
    .toArray();

  const ctx = {
    tenantId,
    clients: existingClients,
    newClients: [],
    receipts: new Map(),
    invoiceNumber: lastInvoice[0]?.invoiceNumber ?? 0,
    invoiceStart: lastInvoice[0]?.invoiceNumber ?? 0,
  };

  // continue receipt numbering from what the workspace already issued
  for (const p of await db.collection("payments").find({ tenantId }).project({ receiptNumber: 1 }).toArray()) {
    const m = /^R-(\d{4})-(\d+)$/.exec(p.receiptNumber ?? "");
    if (!m) continue;
    const year = m[1];
    const n = Number(m[2]);
    ctx.receipts.set(year, Math.max(ctx.receipts.get(year) ?? 0, n));
  }

  const todo = records.filter((r) => !existingNumbers.has(r.caseNumber));
  console.log(`sheet rows ${records.length} | already in app ${records.length - todo.length} | to add ${todo.length}`);

  if (!DRY_RUN) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = {};
    for (const name of BACKUP_COLLECTIONS) {
      backup[name] = await db.collection(name).find({ tenantId }).toArray();
    }
    const file = path.join(BACKUP_DIR, `bridge-backup-before-remaining-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(backup));
    console.log(`backup written: ${file} (${Object.values(backup).reduce((s, v) => s + v.length, 0)} docs)`);
  }

  const batches = [];
  if (ALL) {
    for (let i = 0; i < todo.length; i += LIMIT) batches.push(todo.slice(i, i + LIMIT));
  } else {
    batches.push(todo.slice(START - 1, START - 1 + LIMIT));
  }

  let done = 0;
  for (const [bi, batch] of batches.entries()) {
    const plan = batch.map((rec) => buildOne(rec, ctx));
    if (DRY_RUN) {
      console.log(`\nbatch ${bi + 1}: ${batch[0].caseNumber}–${batch.at(-1).caseNumber} (${batch.length} files)`);
      for (const p of plan) {
        console.log(
          `  #${p.kase.caseNumber} ${p.client.fullName.slice(0, 30).padEnd(30)} ${p.kase.intakeDate} ` +
            `fee ${money(p.kase.totalFee).padStart(8)} paid ${String(p.payments.length).padStart(2)} bal ` +
            `${money(p.kase.totalFee - p.payments.reduce((s, x) => s + x.amount, 0)).padStart(8)} ` +
            `${String(p.notes.length)} notes ${String(p.courtDates.length)} court ${p.kase.status}`,
        );
      }
      continue;
    }

    const uniqueNew = [...new Map(ctx.newClients.map((c) => [c.id, c])).values()];
    if (uniqueNew.length) await db.collection("clients").insertMany(uniqueNew);
    ctx.newClients.length = 0;
    await db.collection("cases").insertMany(plan.map((p) => p.kase));
    const allNotes = plan.flatMap((p) => p.notes);
    if (allNotes.length) await db.collection("notes").insertMany(allNotes);
    const allPayments = plan.flatMap((p) => p.payments);
    if (allPayments.length) await db.collection("payments").insertMany(allPayments);
    const allCourts = plan.flatMap((p) => p.courtDates);
    if (allCourts.length) await db.collection("courtdates").insertMany(allCourts);
    const allInvoices = plan.flatMap((p) => p.invoices);
    if (allInvoices.length) await db.collection("invoices").insertMany(allInvoices);

    // verify: every case of the batch is there, with payments/notes/court dates
    const ids = plan.map((p) => p.kase.id);
    const check = await db
      .collection("cases")
      .find({ tenantId, id: { $in: ids } })
      .project({ caseNumber: 1, totalFee: 1 })
      .toArray();
    const payCount = await db.collection("payments").countDocuments({ tenantId, caseId: { $in: ids } });
    const courtCount = await db.collection("courtdates").countDocuments({ tenantId, caseId: { $in: ids } });
    const noteCount = await db.collection("notes").countDocuments({ tenantId, caseId: { $in: ids } });
    done += check.length;
    console.log(
      `batch ${bi + 1}: ${batch[0].caseNumber}–${batch.at(-1).caseNumber} | cases ${check.length}/${plan.length} ` +
        `| payments ${payCount}/${allPayments.length} | court dates ${courtCount}/${allCourts.length} ` +
        `| notes ${noteCount}/${allNotes.length} | invoices ${allInvoices.length}`,
    );
    if (check.length !== plan.length) throw new Error(`batch ${bi + 1}: case count mismatch, stopping`);
  }

  console.log(`\n${DRY_RUN ? "DRY RUN — nothing written" : `added ${done} cases`}`);
  await client.close();
}

await main();

