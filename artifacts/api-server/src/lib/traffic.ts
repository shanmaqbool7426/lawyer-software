import { randomUUID } from "node:crypto";
import {
  AppointmentModel,
  CaseModel,
  ClientModel,
  CourtDateModel,
  CounterModel,
  NoteModel,
  OrganizationModel,
  PaymentModel,
  SignatureRequestModel,
  type Note,
} from "@workspace/db";

export const CASE_STATUSES = [
  // The client signed the retainer: the file is a retained client from here on.
  "Signed",
  "Open",
  "Disclosure Requested",
  "Disclosure Accepted",
  "Filed",
  // The court has the matter and has confirmed the filing — the confirmation
  // document sits on the file from here on.
  "Confirmed",
  "Resummoned",
  "Awaiting Trial",
  "Withdrawn",
  "Resolved",
  "Closed",
] as const;

export const CLOSED_STATUSES = ["Withdrawn", "Resolved", "Closed"] as const;

// A case is one client's bundle of notices. Each notice — its own number,
// statute and description — is a ticket row inside that one case.
export type CaseTicket = {
  id: string;
  ticketNumber: string | null;
  statuteCode: string | null;
  offenceDescription: string | null;
};

export const MAX_CASE_TICKETS = 20;

type TicketSource = {
  tickets?: Array<Partial<CaseTicket> | null> | null;
  ticketNumber?: string | null;
  statuteCode?: string | null;
  offenceDescription?: string | null;
};

export type CaseListFilters = {
  tenantId: string;
  search?: string;
  status?: string;
  source?: string;
  clientId?: string;
  outstanding?: boolean;
  dateFrom?: string;
  dateTo?: string;
  // The register hides files that have not been retained yet; explicit filters
  // (or a search) ask for them back.
  hideNotRetained?: boolean;
  // "updatedAt" lists the most recently touched matters first; anything else
  // keeps the register's newest-case-number order.
  sort?: string;
};

type CaseRow = {
  id: string;
  caseNumber: number;
  clientId: string;
  intakeDate: string;
  offenceDate: string;
  responseDeadline?: string | null;
  filedDate?: string | null;
  retainerSignedDate?: string | null;
  tickets?: Array<Partial<CaseTicket> | null> | null;
  ticketNumber?: string | null;
  citationIssuingAgency?: string | null;
  officerName?: string | null;
  officerBadgeNumber?: string | null;
  statuteCode?: string | null;
  offenceDescription?: string | null;
  offenceLocation?: string | null;
  speedAlleged?: number | null;
  speedLimit?: number | null;
  speedUnit?: string | null;
  licencePlate?: string | null;
  licencePlateRegion?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleYear?: number | null;
  vehicleColour?: string | null;
  vehicleVIN?: string | null;
  driversLicenceNumber?: string | null;
  driversLicenceRegion?: string | null;
  driversLicenceExpiry?: string | null;
  courtFileNumber?: string | null;
  courtLocation?: string | null;
  courtRoomNumber?: string | null;
  courtJurisdiction?: string | null;
  officeCode?: string | null;
  hearingType?: string | null;
  partType?: string | null;
  totalFee: number | string;
  retainerAmount?: number | null;
  retainerPaidDate?: string | null;
  setFine?: number | null;
  victimSurcharge?: number | null;
  disbursements?: number | null;
  status: string;
  statusPinned?: boolean | null;
  outcome?: string | null;
  reducedCharge?: string | null;
  courtFineAmount?: number | null;
  demeritPoints?: number | null;
  licenceSuspended?: boolean | null;
  suspensionDays?: number | null;
  closedDate?: string | null;
  nextFollowUpDate?: string | null;
  disclosureRequestedDate?: string | null;
  disclosureReceivedDate?: string | null;
  priority?: string | null;
  tags?: string[];
  assignedTo?: string | null;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
  clientName: string;
  phone?: string | null;
  email?: string | null;
  leadSourceChannel: string;
  leadSourceDetail?: string | null;
};

type PaymentRow = {
  id: string;
  caseId: string;
  amount: number | string;
  date: string;
  receiptNumber?: string | null;
  method?: string | null;
  reference?: string | null;
  allocationType?: string | null;
  receivedBy?: string | null;
  note?: string | null;
  isVoided?: boolean;
  voidedAt?: Date | null;
  voidReason?: string | null;
  isRefund?: boolean;
  refundForId?: string | null;
  createdAt?: Date;
};

export function asNumber(value: string | number | null | undefined): number {
  return Number(value ?? 0);
}

export function toPayment(payment: PaymentRow) {
  return {
    id:             payment.id,
    caseId:         payment.caseId,
    amount:         asNumber(payment.amount),
    date:           payment.date,
    receiptNumber:  payment.receiptNumber ?? null,
    method:         payment.method        ?? null,
    reference:      payment.reference     ?? null,
    allocationType: payment.allocationType ?? "General",
    receivedBy:     payment.receivedBy    ?? null,
    note:           payment.note          ?? null,
    isVoided:       Boolean(payment.isVoided),
    voidedAt:       payment.voidedAt      ?? null,
    voidReason:     payment.voidReason    ?? null,
    isRefund:       Boolean(payment.isRefund),
    refundForId:    payment.refundForId   ?? null,
    createdAt:      payment.createdAt     ?? null,
  };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The only place cash is netted. Every screen that quotes "received" or "owing"
 * — the case page, the case list, the dashboard, the client portal and the
 * reports — goes through here, so the books can never disagree.
 *
 * Rules: voided rows are ignored (they never happened), refunds reduce the
 * total, and the fee is fee + disbursements. Money beyond the fee is a client
 * credit, not a rounding error to be swallowed.
 *
 * A file is only retained once the client has signed the retainer: a payment on
 * its own does not make someone a client. Once the signed date is recorded the
 * full fee becomes owed, the balance is the fee less what came in, and the
 * file counts as a client in receivables and revenue.
 */
export function caseTotals(
  row: {
    totalFee?: number | string | null;
    disbursements?: number | string | null;
    retainerSignedDate?: string | null;
  },
  payments: PaymentRow[] = [],
) {
  const live = payments.filter((payment) => !payment.isVoided);
  const grossReceived = live
    .filter((payment) => !payment.isRefund)
    .reduce((sum, payment) => sum + asNumber(payment.amount), 0);
  const refunded = live
    .filter((payment) => payment.isRefund)
    .reduce((sum, payment) => sum + asNumber(payment.amount), 0);
  const amountReceived = round2(grossReceived - refunded);
  const retained = Boolean(row.retainerSignedDate);
  const totalOwed = round2(asNumber(row.totalFee) + asNumber(row.disbursements ?? 0));
  return {
    totalOwed,
    grossReceived: round2(grossReceived),
    refunded: round2(refunded),
    amountReceived,
    retained,
    balanceOwing: retained ? Math.max(round2(totalOwed - amountReceived), 0) : 0,
    creditBalance: retained ? Math.max(round2(amountReceived - totalOwed), 0) : 0,
    isFullyPaid: retained && amountReceived >= totalOwed,
  };
}

/**
 * Every screen reads a case's tickets through here. Cases opened before the
 * array existed only have the legacy single-ticket columns, so those are
 * promoted into a one-row array instead of being lost.
 */
export function caseTickets(row: TicketSource): CaseTicket[] {
  const stored = (row.tickets ?? [])
    .filter((ticket): ticket is Partial<CaseTicket> => Boolean(ticket))
    .map((ticket) => ({
      id: ticket.id || randomUUID(),
      ticketNumber: ticket.ticketNumber ?? null,
      statuteCode: ticket.statuteCode ?? null,
      offenceDescription: ticket.offenceDescription ?? null,
    }))
    .filter((ticket) => ticket.ticketNumber || ticket.statuteCode || ticket.offenceDescription);
  if (stored.length) return stored;
  if (row.ticketNumber || row.statuteCode || row.offenceDescription) {
    return [{
      id: "legacy",
      ticketNumber: row.ticketNumber ?? null,
      statuteCode: row.statuteCode ?? null,
      offenceDescription: row.offenceDescription ?? null,
    }];
  }
  return [];
}

const ticketText = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/**
 * Writes go through here: blank rows are dropped (an empty ticket is not a
 * ticket) and the list is capped so one case cannot grow unbounded.
 */
export function normaliseTickets(input: unknown): CaseTicket[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    .map((row) => ({
      id: typeof row.id === "string" && row.id ? row.id : randomUUID(),
      ticketNumber: ticketText(row.ticketNumber),
      statuteCode: ticketText(row.statuteCode),
      offenceDescription: ticketText(row.offenceDescription),
    }))
    .filter((ticket) => ticket.ticketNumber || ticket.statuteCode || ticket.offenceDescription)
    .slice(0, MAX_CASE_TICKETS);
}

export function toCase(row: CaseRow, payments: PaymentRow[] = []) {
  const money = caseTotals(row, payments);
  const totalFee = asNumber(row.totalFee);
  const disbursements = asNumber(row.disbursements ?? 0);
  const tickets = caseTickets(row);
  const firstTicket = tickets[0];
  // Without a signed retainer the file reads "Not Retained" until the desk
  // records the signed date; once signed, the stored workflow status wins.
  const status = money.retained || row.statusPinned ? row.status : "Not Retained";
  return {
    id:           row.id,
    caseNumber:   row.caseNumber,
    clientId:     row.clientId,
    clientName:   row.clientName,
    phone:        row.phone,
    email:        row.email ?? null,
    // Citation / Ticket — the list, plus the first one mirrored into the
    // single-ticket fields every older screen and report still reads.
    tickets,
    ticketNumber:          firstTicket?.ticketNumber ?? row.ticketNumber ?? null,
    citationIssuingAgency: row.citationIssuingAgency ?? null,
    officerName:           row.officerName           ?? null,
    officerBadgeNumber:    row.officerBadgeNumber    ?? null,
    // Offence
    statuteCode:        firstTicket?.statuteCode        ?? row.statuteCode ?? null,
    offenceDescription: firstTicket?.offenceDescription ?? row.offenceDescription ?? null,
    offenceLocation:    row.offenceLocation     ?? null,
    speedAlleged:       row.speedAlleged        ?? null,
    speedLimit:         row.speedLimit          ?? null,
    speedUnit:          row.speedUnit           ?? "km/h",
    // Vehicle
    licencePlate:       row.licencePlate        ?? null,
    licencePlateRegion: row.licencePlateRegion  ?? null,
    vehicleMake:        row.vehicleMake         ?? null,
    vehicleModel:       row.vehicleModel        ?? null,
    vehicleYear:        row.vehicleYear         ?? null,
    vehicleColour:      row.vehicleColour       ?? null,
    vehicleVIN:         row.vehicleVIN          ?? null,
    // Driver
    driversLicenceNumber: row.driversLicenceNumber ?? null,
    driversLicenceRegion: row.driversLicenceRegion ?? null,
    driversLicenceExpiry: row.driversLicenceExpiry ?? null,
    // Court
    courtFileNumber:   row.courtFileNumber   ?? null,
    courtLocation:     row.courtLocation,
    courtRoomNumber:   row.courtRoomNumber   ?? null,
    courtJurisdiction: row.courtJurisdiction ?? null,
    officeCode:        row.officeCode,
    hearingType:       row.hearingType       ?? null,
    partType:          row.partType          ?? null,
    // Dates
    intakeDate:               row.intakeDate,
    offenceDate:              row.offenceDate,
    responseDeadline:         row.responseDeadline         ?? null,
    filedDate:                row.filedDate                ?? null,
    retainerSignedDate:       row.retainerSignedDate       ?? null,
    disclosureRequestedDate:  row.disclosureRequestedDate  ?? null,
    disclosureReceivedDate:   row.disclosureReceivedDate   ?? null,
    closedDate:               row.closedDate               ?? null,
    nextFollowUpDate:         row.nextFollowUpDate,
    // Financials
    totalFee,
    retainerAmount:  row.retainerAmount  ?? null,
    retainerPaidDate:row.retainerPaidDate ?? null,
    setFine:         row.setFine         ?? null,
    victimSurcharge: row.victimSurcharge ?? null,
    disbursements,
    totalOwed:       money.totalOwed,
    amountReceived:  money.amountReceived,
    balanceOwing:    money.balanceOwing,
    creditBalance:   money.creditBalance,
    isFullyPaid:     money.isFullyPaid,
    // Outcome
    status,
    outcome:          row.outcome          ?? null,
    reducedCharge:    row.reducedCharge    ?? null,
    courtFineAmount:  row.courtFineAmount  ?? null,
    demeritPoints:    row.demeritPoints    ?? null,
    licenceSuspended: row.licenceSuspended ?? null,
    suspensionDays:   row.suspensionDays   ?? null,
    // Workflow
    priority:   row.priority   ?? "Normal",
    tags:       row.tags       ?? [],
    assignedTo: row.assignedTo ?? null,
    createdAt:  row.createdAt,
    updatedAt:  row.updatedAt,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getPaymentMap(tenantId: string) {
  const payments = await PaymentModel.find({ tenantId }).lean();
  const map = new Map<string, PaymentRow[]>();
  for (const payment of payments) {
    const existing = map.get(payment.caseId) ?? [];
    existing.push(payment);
    map.set(payment.caseId, existing);
  }
  return map;
}

export async function getCaseRows(filters: CaseListFilters) {
  const { search, tenantId } = filters;

  const sourceClientIds = filters.source
    ? (
        await ClientModel.find({ tenantId, leadSourceChannel: filters.source })
          .select("id")
          .lean()
      ).map((client) => client.id)
    : null;

  const nameMatchIds = search
    ? (
        await ClientModel.find({
          tenantId,
          $or: [
            { fullName: { $regex: escapeRegExp(search), $options: "i" } },
            { phone: { $regex: escapeRegExp(search), $options: "i" } },
            { email: { $regex: escapeRegExp(search), $options: "i" } },
          ],
        })
          .select("id")
          .lean()
      ).map((client) => client.id)
    : null;

  const caseQ: Record<string, unknown> = { tenantId, isDeleted: false };
  // "Not Retained" is a ledger status (no signed retainer yet), not a stored
  // workflow status, so it is applied after the money is netted below.
  const wantsNotRetained = filters.status === "Not Retained";
  if (filters.status && !wantsNotRetained) caseQ.status = filters.status;
  if (filters.dateFrom || filters.dateTo) {
    const range: Record<string, unknown> = {};
    if (filters.dateFrom) range.$gte = filters.dateFrom;
    if (filters.dateTo) range.$lte = filters.dateTo;
    caseQ.intakeDate = range;
  }
  if (sourceClientIds) caseQ.clientId = { $in: sourceClientIds };
  if (filters.clientId) caseQ.clientId = filters.clientId;
  if (search) {
    const caseRegex = new RegExp(escapeRegExp(search), "i");
    const ors: Record<string, unknown>[] = [];
    if (nameMatchIds?.length) {
      ors.push({ clientId: { $in: nameMatchIds } });
    }
    ors.push({
      $or: [
        { ticketNumber: caseRegex },
        { "tickets.ticketNumber": caseRegex },
        { "tickets.statuteCode": caseRegex },
        { "tickets.offenceDescription": caseRegex },
        { statuteCode: caseRegex },
        { offenceDescription: caseRegex },
        { licencePlate: caseRegex },
        { courtFileNumber: caseRegex },
        { driversLicenceNumber: caseRegex },
        {
          $expr: {
            $regexMatch: {
              input: { $toString: "$caseNumber" },
              regex: search,
              options: "i",
            },
          },
        },
      ],
    });
    caseQ.$and = [{ $or: ors }];
  }

  const order: Record<string, 1 | -1> =
    filters.sort === "updatedAt" ? { updatedAt: -1, caseNumber: -1 } : { caseNumber: -1 };
  const rows = await CaseModel.find(caseQ).sort(order).lean();
  const clientIds = Array.from(new Set(rows.map((row) => row.clientId)));
  const [clients, courtDates] = await Promise.all([
    ClientModel.find({ tenantId, id: { $in: clientIds } }).lean(),
    CourtDateModel.find({ tenantId }).sort({ date: 1 }).lean(),
  ]);
  const clientById = new Map(clients.map((client) => [client.id, client]));

  // The register is worked by what is coming up in court, so every row carries
  // its next upcoming appearance (if any).
  const todayIso = new Date().toISOString().slice(0, 10);
  const nextAppearanceByCase = new Map<string, { date: string; time: string | null }>();
  for (const cd of courtDates) {
    if (!cd.date || cd.date < todayIso) continue;
    if (!nextAppearanceByCase.has(cd.caseId)) {
      nextAppearanceByCase.set(cd.caseId, { date: cd.date, time: cd.time ?? null });
    }
  }

  const paymentMap = await getPaymentMap(tenantId);
  const result = rows.map((row) => {
    const client = clientById.get(row.clientId);
    const nextAppearance = nextAppearanceByCase.get(row.id);
    return {
      ...toCase(
        {
          ...row,
          clientName: client?.fullName ?? "Unknown",
          phone: client?.phone ?? null,
          email: client?.email ?? null,
          leadSourceChannel: client?.leadSourceChannel ?? "Other",
          leadSourceDetail: client?.leadSourceDetail ?? null,
        },
        paymentMap.get(row.id),
      ),
      nextAppearanceDate: nextAppearance?.date ?? null,
      nextAppearanceTime: nextAppearance?.time ?? null,
    };
  });
  let filtered = result;
  // "Not Retained" is not a stored status: filter on the effective status so a
  // file reads it only while no retainer is signed and no status was pinned.
  if (filters.status === "Not Retained") {
    filtered = filtered.filter((item) => item.status === "Not Retained");
  } else if (filters.status) {
    filtered = filtered.filter((item) => item.status === filters.status);
  } else if (filters.hideNotRetained) {
    filtered = filtered.filter((item) => item.status !== "Not Retained");
  }
  if (filters.outstanding) filtered = filtered.filter((item) => item.balanceOwing > 0);
  // "appearance" brings the matter with court closest at hand to the top; files
  // with no date scheduled fall below them, newest case number first.
  if (filters.sort === "appearance") {
    filtered = [...filtered].sort((a, b) => {
      const ad = a.nextAppearanceDate ?? "";
      const bd = b.nextAppearanceDate ?? "";
      if (ad && bd) return ad.localeCompare(bd) || b.caseNumber - a.caseNumber;
      if (ad) return -1;
      if (bd) return 1;
      return b.caseNumber - a.caseNumber;
    });
  }
  return filtered;
}

export async function getCaseDetail(tenantId: string, id: string) {
  const rows = await getCaseRows({ tenantId });
  const caseItem = rows.find((item) => item.id === id);
  if (!caseItem) return null;

  const [notes, courtDates, payments] = await Promise.all([
    NoteModel.find({ tenantId, caseId: id }).sort({ createdAt: -1 }).lean(),
    CourtDateModel.find({ tenantId, caseId: id }).sort({ date: -1 }).lean(),
    PaymentModel.find({ tenantId, caseId: id }).sort({ date: -1 }).lean(),
  ]);
  return {
    ...caseItem,
    notes: notes.map(toNote),
    courtDates: courtDates.map((courtDate) => ({
      id: courtDate.id,
      date: courtDate.date,
      time: courtDate.time ?? null,
      court: courtDate.court ?? null,
      roomNumber: courtDate.roomNumber ?? null,
      outcome: courtDate.outcome,
      notes: courtDate.notes ?? null,
    })),
    payments: payments.map(toPayment),
  };
}

// Wording of the notes the software writes itself, used only to recognise rows
// saved before notes carried the `system` flag.
const LEGACY_SYSTEM_NOTES = [
  /^Status changed from .+ to .+$/,
  /^Status set to Not Retained$/,
  /^(Payment|Refund)( R-\d{4}-\d+)? updated( — .+)?\.$/,
  /^(Payment|Refund) of \$-?[\d.]+( \(R-\d{4}-\d+\))? (deleted|voided|force-deleted|issued for payment)/,
  /^Disclosure (received|requested) — ".*" added to the file\.$/,
  /^Court confirmation filed — "/,
  /^Document removed — .+: "/,
  /^Retainer agreement prepared from template/,
  /^Reopening application \(Form 102\.1\) prepared for /,
  /^Signature request sent — "/,
  /^Signature link emailed to \S+ — "/,
  /^Signature received — "/,
];

/** API shape of a note, with `system` telling case activity from staff notes. */
export function toNote(note: Pick<Note, "id" | "text" | "author" | "clientVisible" | "system" | "createdAt">) {
  return {
    id: note.id,
    text: note.text,
    author: note.author,
    clientVisible: note.clientVisible ?? false,
    system: note.system ?? (!note.clientVisible && LEGACY_SYSTEM_NOTES.some((pattern) => pattern.test(note.text))),
    createdAt: note.createdAt,
  };
}

export async function addNote(
  tenantId: string,
  caseId: string,
  text: string,
  author = "Admin",
  clientVisible = false,
  system = false,
) {
  const note = await NoteModel.create({
    id: randomUUID(),
    tenantId,
    caseId,
    text,
    author,
    clientVisible,
    system,
  });
  return toNote(note);
}

export async function getNextCaseNumber(tenantId: string) {
  const counter = await CounterModel.findOneAndUpdate(
    { key: `caseNumber:${tenantId}` },
    { $inc: { value: 1 } },
    { upsert: true, new: true },
  ).lean();
  return counter!.value;
}

/**
 * Client receipt number for a payment: "R-2026-0001", one series per firm per
 * calendar year, keyed off the date the money arrived (not today, so a
 * back-dated payment still lands in the right year). Counters are atomic, so
 * two clerks recording at the same moment cannot be handed the same number.
 */
export async function getNextReceiptNumber(tenantId: string, dateStr: string) {
  const year = /^\d{4}/.test(dateStr ?? "")
    ? dateStr.slice(0, 4)
    : String(new Date().getFullYear());
  const counter = await CounterModel.findOneAndUpdate(
    { key: `receipt:${tenantId}:${year}` },
    { $inc: { value: 1 } },
    { upsert: true, new: true },
  ).lean();
  return `R-${year}-${String(counter!.value).padStart(4, "0")}`;
}

/** Record something the software did; shown under Activity, not with staff notes. */
export async function createAuditNote(tenantId: string, caseId: string, text: string, author?: string) {
  await addNote(tenantId, caseId, text, author, false, true);
}

// A bare YYYY-MM-DD is a calendar day, not a UTC instant — parsing it with
// new Date() shifts it a day back in western timezones and made every countdown
// one day short. Build it from local parts instead.
const localMidnight = (value: string | Date): number => {
  const date = value instanceof Date
    ? new Date(value)
    : /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)))
      : new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
};

const daysBetween = (value: string | Date): number =>
  Math.round((localMidnight(value) - localMidnight(new Date())) / 86400000);

/** YYYY-MM-DD for the user's calendar, not the UTC instant. */
const localDateStr = (value: Date): string => {
  const date = new Date(value);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

export type NotificationFeedItem = {
  kind: "court-date" | "follow-up" | "outstanding" | "signature" | "appointment";
  caseId: string;
  caseNumber: number;
  clientName: string;
  title: string;
  detail?: string | null;
  date?: string | null;
  days: number;
};

/**
 * In-app reminder feed (no email/SMS): court dates in the next two weeks or
 * recently missed, due follow-ups, balances outstanding on stale files,
 * signature requests still waiting and appointments in the next 48 hours.
 */
export async function getNotificationFeed(tenantId: string) {
  const todayStr = localDateStr(new Date());
  const weekBack = localDateStr(new Date(Date.now() - 7 * 86400000));
  const fortnightAhead = localDateStr(new Date(Date.now() + 14 * 86400000));
  const staleBefore = new Date(Date.now() - 30 * 86400000);

  const items: NotificationFeedItem[] = [];
  const rows = await getCaseRows({ tenantId });
  const caseById = new Map(rows.map((row) => [row.id, row]));

  // Court dates: missed in the last 7 days through the next 14 days.
  const courtDates = await CourtDateModel.find({
    tenantId,
    date: { $gte: weekBack, $lte: fortnightAhead },
  })
    .sort({ date: 1 })
    .lean();
  for (const courtDate of courtDates) {
    const row = caseById.get(courtDate.caseId);
    if (!row) continue;
    items.push({
      kind: "court-date",
      caseId: row.id,
      caseNumber: row.caseNumber,
      clientName: row.clientName,
      title: "Court appearance",
      detail: courtDate.outcome || courtDate.notes || null,
      date: courtDate.date,
      days: daysBetween(courtDate.date),
    });
  }

  // Follow-ups due or overdue on open files.
  for (const row of rows) {
    if (CLOSED_STATUSES.includes(row.status as (typeof CLOSED_STATUSES)[number])) continue;
    if (!row.nextFollowUpDate || row.nextFollowUpDate > todayStr) continue;
    items.push({
      kind: "follow-up",
      caseId: row.id,
      caseNumber: row.caseNumber,
      clientName: row.clientName,
      title: "Follow-up due",
      detail: row.nextFollowUpDate < todayStr ? "Overdue follow-up" : "Due today",
      date: row.nextFollowUpDate,
      days: daysBetween(row.nextFollowUpDate),
    });
  }

  // Balances still owing on files untouched for 30+ days.
  for (const row of rows) {
    if (row.balanceOwing <= 0) continue;
    if (new Date(row.updatedAt) > staleBefore) continue;
    items.push({
      kind: "outstanding",
      caseId: row.id,
      caseNumber: row.caseNumber,
      clientName: row.clientName,
      title: "Outstanding balance",
      detail: `Unchanged for ${Math.abs(daysBetween(row.updatedAt.toISOString().slice(0, 10)))} days`,
      date: null,
      days: daysBetween(row.updatedAt.toISOString().slice(0, 10)),
    });
  }

  // Signature requests still pending.
  const pending = await SignatureRequestModel.find({ tenantId, status: "pending" })
    .sort({ createdAt: 1 })
    .lean();
  for (const request of pending) {
    const row = caseById.get(request.caseId);
    if (!row) continue;
    items.push({
      kind: "signature",
      caseId: row.id,
      caseNumber: row.caseNumber,
      clientName: row.clientName,
      title: "Awaiting signature",
      detail: request.title,
      date: null,
      days: daysBetween(request.createdAt.toISOString().slice(0, 10)),
    });
  }

  // Appointments on a file in the next 48 hours that nobody has confirmed yet.
  const apptHorizon = new Date(Date.now() + 2 * 86400000);
  const soon = await AppointmentModel.find({
    tenantId,
    isDeleted: { $ne: true },
    caseId: { $ne: null },
    status: { $in: ["scheduled", "confirmed"] },
    startAt: { $gte: new Date(), $lte: apptHorizon },
  })
    .sort({ startAt: 1 })
    .lean();
  for (const appt of soon) {
    const row = appt.caseId ? caseById.get(appt.caseId) : undefined;
    if (!row) continue;
    const when = new Date(appt.startAt);
    const time = when.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
    items.push({
      kind: "appointment",
      caseId: row.id,
      caseNumber: row.caseNumber,
      clientName: row.clientName,
      title: appt.title,
      detail: `${appt.status === "confirmed" ? "Confirmed" : "Awaiting confirmation"} · ${time}`,
      date: localDateStr(when),
      days: daysBetween(when),
    });
  }

  items.sort((a, b) => a.days - b.days);
  return { items, total: items.length };
}

function icsEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

const icsDate = (dateStr: string): string => dateStr.replaceAll("-", "");

/**
 * Subscribable ICS feed of court dates and follow-ups for a workspace —
 * works with Google Calendar, Outlook and Apple Calendar without OAuth.
 */
export async function buildWorkspaceCalendar(tenantId: string): Promise<string> {
  const [org, courtDates, cases, clients] = await Promise.all([
    OrganizationModel.findOne({ id: tenantId }).lean(),
    CourtDateModel.find({ tenantId }).lean(),
    CaseModel.find({ tenantId, isDeleted: false }).lean(),
    ClientModel.find({ tenantId }).lean(),
  ]);
  const caseById = new Map(cases.map((row) => [row.id, row]));
  const clientNameById = new Map(clients.map((client) => [client.id, client.fullName]));
  const clientNameOf = (clientId: string) => clientNameById.get(clientId) ?? "Unknown";

  type Event = { uid: string; date: string; summary: string; description: string };
  const events: Event[] = [];
  for (const courtDate of courtDates) {
    const row = caseById.get(courtDate.caseId);
    if (!row) continue;
    events.push({
      uid: `court-${courtDate.id}`,
      date: courtDate.date,
      summary: `Court date — case #${row.caseNumber}`,
      description: `Client: ${clientNameOf(row.clientId)}${courtDate.outcome ? `; outcome: ${courtDate.outcome}` : ""}`,
    });
  }
  for (const row of cases) {
    if (!row.nextFollowUpDate) continue;
    events.push({
      uid: `followup-${row.id}-${row.nextFollowUpDate}`,
      date: row.nextFollowUpDate,
      summary: `Follow-up — case #${row.caseNumber}`,
      description: `Client: ${clientNameOf(row.clientId)}`,
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));

  const stamp = new Date().toISOString().replaceAll(/[-:]/g, "").replaceAll(/\.\d{3}/g, "");
  const endOf = (dateStr: string) => {
    const d = new Date(`${dateStr}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10).replaceAll("-", "");
  };

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Docketline//Traffic Case Desk//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${icsEscape(`Docketline — ${org?.name ?? "Workspace"}`)}`,
  ];
  for (const event of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.uid}@docketline`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(event.date)}`,
      `DTEND;VALUE=DATE:${endOf(event.date)}`,
      `SUMMARY:${icsEscape(event.summary)}`,
      `DESCRIPTION:${icsEscape(event.description)}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}