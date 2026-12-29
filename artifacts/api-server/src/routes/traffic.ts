import { Router, type IRouter } from "express";
import { randomUUID } from "node:crypto";
import {
  CreateCaseBody,
  CreateClientBody,
  CreateCourtDateBody,
  CreateCourtDateParams,
  CreateCourtDateResponse,
  CreateDocumentBody,
  CreateDocumentParams,
  CreateDocumentResponse,
  CreateNoteBody,
  CreatePaymentBody,
  CreatePaymentParams,
  CreateNoteParams,
  DeleteCaseParams,
  DeleteClientParams,
  DeleteCourtDateParams,
  DeleteDocumentParams,
  UpdateDocumentBody,
  UpdateDocumentParams,
  UpdateDocumentResponse,
  DeleteNoteParams,
  GetCaseParams,
  GetClientParams,
  GetClientResponse,
  GetDashboardResponse,
  GetDocumentParams,
  GetDocumentResponse,
  GetReportsSummaryResponse,
  ListCaseDocumentsParams,
  ListCaseDocumentsResponse,
  ListCasesQueryParams,
  ListCasesResponse,
  ListClientsQueryParams,
  ListClientsResponse,
  UpdateCaseBody,
  UpdateCaseParams,
  UpdateCaseResponse,
  UpdateClientBody,
  UpdateClientParams,
  UpdateClientResponse,
  UpdateNoteBody,
  UpdateNoteParams,
  UpdateNoteResponse,
  CreateCaseResponse,
  CreateClientResponse,
  CreateNoteResponse,
  CreatePaymentResponse,
  GetCaseResponse,
  PreviewImportResponse,
  CommitImportResponse,
  PreviewImportBody,
  CommitImportBody,
  ListWorkspacesResponse,
  CreateWorkspaceBody,
  CreateWorkspaceResponse,
  GetNotificationsResponse,
  GetCalendarFeedResponse,
  RegenerateCalendarFeedResponse,
  GetCalendarFeedFileParams,
  CreatePortalLinkParams,
  CreatePortalLinkResponse,
  RevokePortalLinkParams,
  SendPortalEmailParams,
  SendPortalEmailBody,
  SendPortalEmailResponse,
  ListTrustEntriesParams,
  ListTrustEntriesResponse,
  CreateTrustEntryParams,
  CreateTrustEntryBody,
  CreateTrustEntryResponse,
  DeleteTrustEntryParams,
  ListSignatureRequestsParams,
  ListSignatureRequestsResponse,
  CreateSignatureRequestParams,
  CreateSignatureRequestBody,
  CreateSignatureRequestResponse,
  DeleteSignatureRequestParams,
  GetSignatureRecordParams,
  GetSignatureRecordResponse,
  SendSignatureRequestParams,
  SendSignatureRequestBody,
  SendSignatureRequestResponse,
  GetPortalViewParams,
  GetPortalViewResponse,
  DownloadPortalDocumentParams,
  DownloadPortalDocumentResponse,
  GetSignatureRequestParams,
  GetSignatureRequestResponse,
  GetSignatureDocumentParams,
  GetSignatureDocumentResponse,
  SignSignatureRequestParams,
  SignSignatureRequestBody,
} from "@workspace/api-zod";
import {
  AppointmentModel,
  ClientModel,
  CaseModel,
  CourtDateModel,
  DocumentModel,
  InvoiceModel,
  NoteModel,
  OrganizationModel,
  PaymentModel,
  SavedSignatureModel,
  SignatureRequestModel,
  TrustEntryModel,
  UploadSessionModel,
} from "@workspace/db";
import {
  addNote,
  buildWorkspaceCalendar,
  caseTotals,
  CASE_STATUSES,
  CLOSED_STATUSES,
  createAuditNote,
  getCaseDetail,
  getCaseRows,
  getNextCaseNumber,
  getNextReceiptNumber,
  getNotificationFeed,
  normaliseTickets,
  toCase,
} from "../lib/traffic";
import { randomToken } from "../lib/tenancy";
import { firmDay, firmInstant, FIRM_TZ, utcDayStart } from "../lib/firmTime";
import { DOCUMENT_CATEGORY_LABELS, documentCategoryOf, guessDocumentCategory } from "../lib/documents";
import { FIRM_NAME, FIRM_SIGNATURE_TEXT, firmLogoUrl, isEmailConfigured, portalLinkEmailHtml, sendEmail, signatureRequestEmailHtml } from "../lib/email";
import { mirrorCourtDate, removeCourtMirror, refreshCourtMirrorForCase, removeCourtMirrorsForCase } from "../lib/courtSchedule";
import { buildSignedRetainerPdf } from "../lib/retainerPdf";
import { fillRetainerTemplate, normalizeRetainerFields, type RetainerTemplateMeta } from "../lib/retainerTemplate";
import { fillPoaReopeningForm, normalizePoaReopeningFields, type PoaReopeningMeta } from "../lib/poaReopeningForm";
import { invoiceForCasePayment, reconcileCaseInvoice } from "../lib/caseInvoice";
import { logger } from "../lib/logger";
import { removeClientFromGoogleContacts, syncClientToGoogleContacts } from "../lib/googleContacts";

const router: IRouter = Router();
// Token-authenticated routes mounted without the Clerk/userId guard.
const publicRouter: IRouter = Router();
const today = () => new Date().toISOString().slice(0, 10);
const tenantOf = (res: { locals: Record<string, unknown> }): string => String(res.locals.tenantId ?? "");

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeDate(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim();
  if (!cleaned) return null;
  // Legacy sheets are Canadian, so "04/03/2026" is 4 March, not 3 April. Handing
  // that to the Date parser reads it month-first and shifts a whole book.
  const dayFirst = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = Number(dayFirst[2]);
    const year = Number(dayFirst[3]);
    const asUtc = new Date(Date.UTC(year, month - 1, day));
    const valid =
      asUtc.getUTCFullYear() === year && asUtc.getUTCMonth() === month - 1 && asUtc.getUTCDate() === day;
    if (!valid) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

// Zod coerce.date() yields Date objects; case date columns are stored as "YYYY-MM-DD" strings
function toDayString(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function parseMoney(value: string | undefined): number | null {
  if (!value) return null;
  const cleaned = value.replace(/[$,\s]/g, "");
  const match = cleaned.match(/^-?(\d+(?:\.\d{1,2})?)$/);
  return match ? Number(match[1]) : null;
}

function parseStatusFromText(text: string): string | null {
  const lower = text.toLowerCase();
  if (/\b(w\/d|withdrawn)\b/.test(lower)) return "Withdrawn";
  if (/\b(resolved|settled|reduced|plea)\b/.test(lower)) return "Resolved";
  if (/\b(closed?)\b/.test(lower)) return "Closed";
  if (/\bconfirm(ed|ation)\b/.test(lower)) return "Confirmed";
  if (/\bfiled\b/.test(lower)) return "Filed";
  if (/\bresummon(ed)?\b/.test(lower)) return "Resummoned";
  if (/\bdisclosure\b/.test(lower)) return "Disclosure Requested";
  if (/\b(awaiting|waiting for).{0,25}(trial|court)\b/.test(lower)) return "Awaiting Trial";
  return null;
}

function parseLegacyPayments(text: string): Array<{ amount: number; note: string }> {
  const payments: Array<{ amount: number; note: string }> = [];
  if (!text) return payments;
  const regex = /\b(pd|paid|received|pmt|payment)\s*[$]?\s*(\d+(?:\.\d{1,2})?)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    payments.push({ amount: Number(match[2]), note: `Extracted from legacy note: "${match[0]}"` });
  }
  return payments;
}

function getColumn(
  row: Record<string, string>,
  mapping: Record<string, string> | undefined,
  key: string,
  defaults: string[],
): string | undefined {
  const mapped = mapping?.[key]?.trim();
  if (mapped) {
    const value = row[mapped];
    if (value !== undefined) return value.trim();
  }
  for (const def of defaults) {
    if (def in row) return row[def].trim();
  }
  return undefined;
}

function isValidStatus(status: string): status is (typeof CASE_STATUSES)[number] {
  return CASE_STATUSES.includes(status as (typeof CASE_STATUSES)[number]);
}

function plainClient(client: {
  id: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  leadSourceChannel: string;
  leadSourceDetail?: string | null;
  portalToken?: string | null;
  conflictCheckedAt?: Date | null;
  conflictCheckedBy?: string | null;
  createdAt: Date;
}) {
  return {
    id: client.id,
    fullName: client.fullName,
    phone: client.phone,
    email: client.email,
    leadSourceChannel: client.leadSourceChannel,
    leadSourceDetail: client.leadSourceDetail,
    portalToken: client.portalToken ?? null,
    conflictCheckedAt: client.conflictCheckedAt ?? null,
    conflictCheckedBy: client.conflictCheckedBy ?? null,
    createdAt: client.createdAt,
  };
}

router.get("/dashboard", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const allCases = await getCaseRows({ tenantId });
  // Only files with a signed retainer are clients; unsigned leads are not
  // counted as active or closed matters.
  const clientCases = allCases.filter((item) => Boolean(item.retainerSignedDate));
  const active = clientCases.filter((item) => !CLOSED_STATUSES.includes(item.status as (typeof CLOSED_STATUSES)[number]));
  const closed = clientCases.filter((item) => CLOSED_STATUSES.includes(item.status as (typeof CLOSED_STATUSES)[number]));
  const due = allCases.filter(
    (item) =>
      !CLOSED_STATUSES.includes(item.status as (typeof CLOSED_STATUSES)[number]) &&
      item.nextFollowUpDate &&
      item.nextFollowUpDate <= today(),
  );
  const statusCounts = Object.fromEntries(
    CASE_STATUSES.map((status) => [status, allCases.filter((item) => item.status === status).length]),
  );
  const recentPayments = await PaymentModel.find({ tenantId })
    .sort({ date: -1 })
    .limit(5)
    .lean();

  // Upcoming court dates within the next 7 days (inclusive of today)
  const weekAhead = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const upcomingCourtDates = await CourtDateModel.find({
    tenantId,
    date: { $gte: today(), $lte: weekAhead },
  })
    .sort({ date: 1 })
    .lean();
  const courtCaseIds = Array.from(new Set(upcomingCourtDates.map((cd) => cd.caseId)));
  const courtCases = courtCaseIds.length
    ? await CaseModel.find({ tenantId, id: { $in: courtCaseIds }, isDeleted: false }).lean()
    : [];
  const courtClientIds = Array.from(new Set(courtCases.map((c) => c.clientId)));
  const courtClients = courtClientIds.length
    ? await ClientModel.find({ tenantId, id: { $in: courtClientIds } }).lean()
    : [];
  const courtCaseById = new Map(courtCases.map((c) => [c.id, c]));
  const courtClientById = new Map(courtClients.map((c) => [c.id, c]));
  const courtDateFeed = upcomingCourtDates
    .flatMap((cd) => {
      const caseItem = courtCaseById.get(cd.caseId);
      if (!caseItem) return [];
      return [{
        caseId: cd.caseId,
        caseNumber: caseItem.caseNumber,
        clientName: courtClientById.get(caseItem.clientId)?.fullName ?? "Unknown",
        date: cd.date,
        outcome: cd.outcome ?? null,
      }];
    });

  const response = {
    activeCases: active.length,
    closedCases: closed.length,
    // Only files with a signed retainer are our clients: their fee, receipts
    // and outstanding balance count; unsigned leads stay out of every total.
    totalFees: allCases.reduce(
      (sum, item) => sum + (item.retainerSignedDate ? Number(item.totalFee) : 0),
      0,
    ),
    totalCollected: allCases.reduce(
      (sum, item) => sum + (item.retainerSignedDate ? Number(item.amountReceived) : 0),
      0,
    ),
    outstandingBalance: allCases.reduce(
      (sum, item) => sum + (item.retainerSignedDate ? Number(item.balanceOwing) : 0),
      0,
    ),
    dueFollowUps: due.length,
    attentionCases: due.sort((a, b) => (a.nextFollowUpDate ?? "").localeCompare(b.nextFollowUpDate ?? "")),
    recentPayments: recentPayments.map((p) => ({
      id: p.id,
      caseId: p.caseId,
      amount: Number(p.amount),
      date: p.date,
      method: p.method ?? null,
      note: p.note ?? null,
    })),
    courtDates: courtDateFeed,
    statusCounts,
  };
  res.json(GetDashboardResponse.parse(response));
});

router.get("/clients", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = ListClientsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const search = parsed.data.search;
  // $ne: true also matches documents written before the isDeleted field existed
  const query: Record<string, unknown> = { tenantId, isDeleted: { $ne: true } };
  if (search) {
    const rx = { $regex: escapeRegExp(search), $options: "i" };
    query.$or = [{ fullName: rx }, { phone: rx }, { email: rx }];
  }

  const page = Math.max(1, Math.floor(parsed.data.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(parsed.data.limit ?? 20)));
  const total = await ClientModel.countDocuments(query);
  const clients = await ClientModel.find(query)
    // Clients are listed most recently added first; the name breaks ties for
    // rows created in the same import batch.
    .sort({ createdAt: -1, fullName: 1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();

  res.json(
    ListClientsResponse.parse({
      data: clients.map(plainClient),
      total,
      page,
      pageSize: limit,
    }),
  );
});

router.post("/clients", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = CreateClientBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const data = parsed.data;
  const client = await ClientModel.create({
    id: randomUUID(),
    tenantId,
    fullName: data.fullName,
    phone: data.phone || null,
    email: data.email || null,
    leadSourceChannel: data.leadSourceChannel,
    leadSourceDetail: data.leadSourceDetail || null,
  });
  // A new client is copied into the firm's Google Contacts straight away; a
  // missing Google permission is noted on the client and never blocks the save.
  await syncClientToGoogleContacts(tenantId, client.id);
  res.status(201).json(CreateClientResponse.parse(plainClient(client.toObject() as any)));
});

router.get("/clients/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = GetClientParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOne({ id: parsed.data.id, tenantId, isDeleted: { $ne: true } }).lean();
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  res.json(GetClientResponse.parse(plainClient(client)));
});

router.patch("/clients/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = UpdateClientParams.safeParse(req.params);
  const parsed = UpdateClientBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const existing = await ClientModel.findOne({ id: params.data.id, tenantId, isDeleted: { $ne: true } }).lean();
  if (!existing) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const data = parsed.data;
  const updated = await ClientModel.findOneAndUpdate(
    { id: params.data.id, tenantId },
    {
      $set: {
        fullName: data.fullName === undefined ? existing.fullName : data.fullName,
        phone: data.phone === undefined ? existing.phone : data.phone || null,
        email: data.email === undefined ? existing.email : data.email || null,
        leadSourceChannel: data.leadSourceChannel === undefined ? existing.leadSourceChannel : data.leadSourceChannel,
        leadSourceDetail: data.leadSourceDetail === undefined ? existing.leadSourceDetail : data.leadSourceDetail || null,
      },
    },
    { new: true },
  ).lean();
  if (!updated) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  await syncClientToGoogleContacts(tenantId, updated.id);
  res.json(UpdateClientResponse.parse(plainClient(updated)));
});

router.delete("/clients/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteClientParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const existing = await ClientModel.findOne({ id: parsed.data.id, tenantId, isDeleted: { $ne: true } }).lean();
  if (!existing) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  const activeCases = await CaseModel.countDocuments({ tenantId, clientId: parsed.data.id, isDeleted: false });
  if (activeCases > 0) {
    res.status(409).json({ error: "Client still has active cases. Delete or close their cases first." });
    return;
  }
  await ClientModel.updateOne({ id: parsed.data.id, tenantId }, { $set: { isDeleted: true } });
  await removeClientFromGoogleContacts(tenantId, parsed.data.id);
  res.sendStatus(204);
});

router.get("/cases", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = ListCasesQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { page: rawPage, limit: rawLimit, dateFrom, dateTo, includeNotRetained, ...caseFilters } = parsed.data;
  const page = Math.max(1, Math.floor(rawPage ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(rawLimit ?? 20)));
  // Every live file shows in the register by default, including unsigned
  // ("Not Retained") ones, so the desk can see its clients and sign them up;
  // the "Not Retained" filter still narrows the list to the unsigned files.
  void includeNotRetained;

  const allCases = await getCaseRows({
    ...caseFilters,
    tenantId,
    hideNotRetained: false,
    dateFrom: dateFrom?.toISOString().slice(0, 10),
    dateTo: dateTo?.toISOString().slice(0, 10),
    sort: typeof req.query.sort === "string" ? req.query.sort : undefined,
  });
  const total = allCases.length;
  const start = (page - 1) * limit;
  const pagedCases = allCases.slice(start, start + limit);
  // What paperwork each listed file holds, so the register can flag a case
  // with no ticket on file. Only the visible page is looked up.
  const docRows = pagedCases.length
    ? await DocumentModel.find({ tenantId, caseId: { $in: pagedCases.map((item) => item.id) } })
        .select("caseId name category")
        .lean()
    : [];
  const categoriesByCase = new Map<string, Set<string>>();
  for (const doc of docRows) {
    const set = categoriesByCase.get(doc.caseId) ?? new Set<string>();
    set.add(documentCategoryOf(doc));
    categoriesByCase.set(doc.caseId, set);
  }

  res.json(
    ListCasesResponse.parse({
      data: pagedCases.map((item) => ({ ...item, documentCategories: Array.from(categoriesByCase.get(item.id) ?? []) })),
      total,
      page,
      pageSize: limit,
    }),
  );
});

router.post("/cases", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = CreateCaseBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const data = parsed.data;
  const caseNumber = await getNextCaseNumber(tenantId);
  const client = await ClientModel.findOne({ id: data.clientId, tenantId }).lean();
  if (!client) {
    res.status(400).json({ error: "Client not found" });
    return;
  }
  const d = data as any;
  // One case carries every ticket the client was handed. Older callers only
  // send the single ticket fields, so those become the first row.
  const tickets = d.tickets !== undefined
    ? normaliseTickets(d.tickets)
    : normaliseTickets([{ ticketNumber: d.ticketNumber, statuteCode: d.statuteCode, offenceDescription: d.offenceDescription }]);
  const firstTicket = tickets[0];
  const newCase = await CaseModel.create({
    id:          randomUUID(),
    tenantId,
    caseNumber,
    clientId:    data.clientId,
    intakeDate:  data.intakeDate.toISOString().slice(0, 10),
    offenceDate: data.offenceDate.toISOString().slice(0, 10),
    responseDeadline: toDayString(d.responseDeadline),
    filedDate: toDayString(d.filedDate) ?? (data.status === "Filed" ? today() : null),
    retainerSignedDate: toDayString(d.retainerSignedDate) ?? (data.status === "Signed" ? today() : null),
    // Citation
    tickets,
    ticketNumber:          firstTicket?.ticketNumber       ?? d.ticketNumber       ?? null,
    citationIssuingAgency: d.citationIssuingAgency || null,
    officerName:           d.officerName           || null,
    officerBadgeNumber:    d.officerBadgeNumber    || null,
    // Offence
    statuteCode:         firstTicket?.statuteCode         ?? d.statuteCode         ?? null,
    offenceDescription:  firstTicket?.offenceDescription  ?? d.offenceDescription  ?? null,
    offenceLocation:     d.offenceLocation     || null,
    speedAlleged:        d.speedAlleged        ?? null,
    speedLimit:          d.speedLimit          ?? null,
    speedUnit:           d.speedUnit           || "km/h",
    // Vehicle
    licencePlate:        d.licencePlate        || null,
    licencePlateRegion:  d.licencePlateRegion  || null,
    vehicleMake:         d.vehicleMake         || null,
    vehicleModel:        d.vehicleModel        || null,
    vehicleYear:         d.vehicleYear         ?? null,
    vehicleColour:       d.vehicleColour       || null,
    vehicleVIN:          d.vehicleVIN          || null,
    // Driver
    driversLicenceNumber: d.driversLicenceNumber || null,
    driversLicenceRegion: d.driversLicenceRegion || null,
    driversLicenceExpiry: toDayString(d.driversLicenceExpiry),
    // Court
    courtFileNumber:   d.courtFileNumber   || null,
    courtLocation:     d.courtLocation     || null,
    courtRoomNumber:   d.courtRoomNumber   || null,
    courtJurisdiction: d.courtJurisdiction || null,
    officeCode:        d.officeCode        || null,
    hearingType:       d.hearingType       || null,
    partType:          d.partType          || null,
    // Financials
    totalFee:         data.totalFee,
    retainerAmount:   d.retainerAmount    ?? null,
    retainerPaidDate: toDayString(d.retainerPaidDate),
    setFine:          d.setFine           ?? null,
    victimSurcharge:  d.victimSurcharge   ?? null,
    disbursements:    d.disbursements     ?? 0,
    // Outcome
    outcome:          d.outcome           || null,
    reducedCharge:    d.reducedCharge     || null,
    courtFineAmount:  d.courtFineAmount   ?? null,
    demeritPoints:    d.demeritPoints     ?? null,
    licenceSuspended: d.licenceSuspended  ?? null,
    suspensionDays:   d.suspensionDays    ?? null,
    closedDate:       toDayString(d.closedDate),
    // Status & workflow
    status:           data.status || "Open",
    priority:         d.priority  || "Normal",
    tags:             d.tags      || [],
    assignedTo:       d.assignedTo || null,
    nextFollowUpDate: toDayString(data.nextFollowUpDate),
    disclosureRequestedDate: toDayString(d.disclosureRequestedDate),
    disclosureReceivedDate:  toDayString(d.disclosureReceivedDate),
  });
  if (data.firstNote) await addNote(tenantId, newCase.id, data.firstNote);
  // The contact now carries the file number of the matter just opened.
  await syncClientToGoogleContacts(tenantId, newCase.clientId);
  const response = toCase({ ...newCase.toObject(), clientName: client.fullName, phone: client.phone, email: client.email, leadSourceChannel: client.leadSourceChannel, leadSourceDetail: client.leadSourceDetail } as any);
  res.status(201).json(CreateCaseResponse.parse(response));
});

router.get("/cases/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = GetCaseParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseDetail = await getCaseDetail(tenantId, parsed.data.id);
  if (!caseDetail) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  res.json(GetCaseResponse.parse(caseDetail));
});

router.patch("/cases/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = UpdateCaseParams.safeParse(req.params);
  const parsed = UpdateCaseBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const existing = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!existing) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data as any;
  const ex   = existing as any;

  // Helper: undefined = keep existing, null/value = set new
  const keep = <T>(newVal: T | undefined, existing: T) => newVal === undefined ? existing : newVal;
  const keepDate = (newVal: any, existing: string | null) =>
    newVal === undefined ? existing : (newVal === null ? null : (newVal instanceof Date ? newVal.toISOString().slice(0, 10) : newVal));

  // When the desk edits the ticket list, the list wins and the first row is
  // mirrored into the single-ticket columns. Untouched lists stay untouched.
  const tickets = data.tickets !== undefined ? normaliseTickets(data.tickets) : undefined;
  const firstTicket = tickets?.[0];

  // Picking a workflow status on a file with nothing received pins that status
  // so it leaves "Not Retained"; picking "Not Retained" releases it again.
  const nextStatus = data.status === "Not Retained" ? ex.status : data.status;
  const nextPinned = data.status === undefined ? ex.statusPinned ?? false : data.status !== "Not Retained";
  // Marking a matter Filed stamps today's date unless the desk typed its own.
  const nextFiledDate = data.filedDate !== undefined
    ? keepDate(data.filedDate, ex.filedDate)
    : ex.filedDate ?? (data.status === "Filed" ? today() : null);
  // Choosing "Signed" in the status dropdown marks the retainer signed today
  // unless a date is already stored or was entered in the same save.
  const nextRetainerSignedDate =
    keepDate(data.retainerSignedDate, ex.retainerSignedDate ?? null) ??
    (data.status === "Signed" ? today() : null);

  const updated = await CaseModel.findOneAndUpdate(
    { id: params.data.id, tenantId },
    {
      $set: {
        // Core dates
        intakeDate:  data.intakeDate  ? new Date(data.intakeDate).toISOString().slice(0, 10)  : ex.intakeDate,
        offenceDate: data.offenceDate ? new Date(data.offenceDate).toISOString().slice(0, 10) : ex.offenceDate,
        responseDeadline: keepDate(data.responseDeadline, ex.responseDeadline),
        filedDate: nextFiledDate,
        retainerSignedDate: nextRetainerSignedDate,
        // Citation
        ...(tickets ? { tickets } : {}),
        ticketNumber: tickets
          ? (firstTicket?.ticketNumber ?? null)
          : keep(data.ticketNumber, ex.ticketNumber),
        citationIssuingAgency: keep(data.citationIssuingAgency, ex.citationIssuingAgency),
        officerName:           keep(data.officerName,           ex.officerName),
        officerBadgeNumber:    keep(data.officerBadgeNumber,    ex.officerBadgeNumber),
        // Offence
        statuteCode: tickets
          ? (firstTicket?.statuteCode ?? null)
          : keep(data.statuteCode, ex.statuteCode),
        offenceDescription: tickets
          ? (firstTicket?.offenceDescription ?? null)
          : keep(data.offenceDescription, ex.offenceDescription),
        offenceLocation:     keep(data.offenceLocation,     ex.offenceLocation),
        speedAlleged:        keep(data.speedAlleged,        ex.speedAlleged),
        speedLimit:          keep(data.speedLimit,          ex.speedLimit),
        speedUnit:           keep(data.speedUnit,           ex.speedUnit),
        // Vehicle
        licencePlate:        keep(data.licencePlate,        ex.licencePlate),
        licencePlateRegion:  keep(data.licencePlateRegion,  ex.licencePlateRegion),
        vehicleMake:         keep(data.vehicleMake,         ex.vehicleMake),
        vehicleModel:        keep(data.vehicleModel,        ex.vehicleModel),
        vehicleYear:         keep(data.vehicleYear,         ex.vehicleYear),
        vehicleColour:       keep(data.vehicleColour,       ex.vehicleColour),
        vehicleVIN:          keep(data.vehicleVIN,          ex.vehicleVIN),
        // Driver
        driversLicenceNumber: keep(data.driversLicenceNumber, ex.driversLicenceNumber),
        driversLicenceRegion: keep(data.driversLicenceRegion, ex.driversLicenceRegion),
        driversLicenceExpiry: keepDate(data.driversLicenceExpiry, ex.driversLicenceExpiry),
        // Court
        courtFileNumber:   keep(data.courtFileNumber,   ex.courtFileNumber),
        courtLocation:     keep(data.courtLocation,     ex.courtLocation),
        courtRoomNumber:   keep(data.courtRoomNumber,   ex.courtRoomNumber),
        courtJurisdiction: keep(data.courtJurisdiction, ex.courtJurisdiction),
        officeCode:        keep(data.officeCode,        ex.officeCode),
        hearingType:       keep(data.hearingType,       ex.hearingType),
        partType:          keep(data.partType,          ex.partType),
        // Financials
        totalFee:         keep(data.totalFee,         ex.totalFee),
        retainerAmount:   keep(data.retainerAmount,   ex.retainerAmount),
        retainerPaidDate: keepDate(data.retainerPaidDate, ex.retainerPaidDate),
        setFine:          keep(data.setFine,          ex.setFine),
        victimSurcharge:  keep(data.victimSurcharge,  ex.victimSurcharge),
        disbursements:    keep(data.disbursements,    ex.disbursements),
        // Outcome
        status:           keep(nextStatus,           ex.status),
        statusPinned:     nextPinned,
        outcome:          keep(data.outcome,          ex.outcome),
        reducedCharge:    keep(data.reducedCharge,    ex.reducedCharge),
        courtFineAmount:  keep(data.courtFineAmount,  ex.courtFineAmount),
        demeritPoints:    keep(data.demeritPoints,    ex.demeritPoints),
        licenceSuspended: keep(data.licenceSuspended, ex.licenceSuspended),
        suspensionDays:   keep(data.suspensionDays,   ex.suspensionDays),
        closedDate:       keepDate(data.closedDate,   ex.closedDate),
        // Workflow
        nextFollowUpDate:         keepDate(data.nextFollowUpDate, ex.nextFollowUpDate),
        disclosureRequestedDate:  keepDate(data.disclosureRequestedDate, ex.disclosureRequestedDate),
        disclosureReceivedDate:   keepDate(data.disclosureReceivedDate, ex.disclosureReceivedDate),
        priority:  keep(data.priority,  ex.priority),
        tags:      data.tags !== undefined ? data.tags : ex.tags,
        assignedTo:keep(data.assignedTo, ex.assignedTo),
        updatedAt: new Date(),
      },
    },
    { new: true },
  ).lean();
  if (!updated) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  if (data.status !== undefined) {
    if (data.status === "Not Retained") {
      if (ex.statusPinned) {
        await createAuditNote(tenantId, existing.id, "Status set to Not Retained");
      }
    } else if (data.status !== existing.status) {
      await createAuditNote(tenantId, existing.id, `Status changed from ${existing.status} to ${data.status}`);
    } else if (!ex.statusPinned) {
      // Same stored status, but the file was reading "Not Retained" until now.
      const priorPayments = await PaymentModel.find({ tenantId, caseId: existing.id }).lean();
      const priorMoney = caseTotals(existing as any, priorPayments as any);
      if (!priorMoney.retained) {
        await createAuditNote(tenantId, existing.id, `Status changed from Not Retained to ${data.status}`);
      }
    }
  }
  // The mirror's title and location are read from the case, so a changed court
  // or room has to flow back into the calendar row.
  if (data.courtLocation !== undefined || data.courtRoomNumber !== undefined) {
    await refreshCourtMirrorForCase(tenantId, updated.id);
  }
  const detail = await getCaseDetail(tenantId, updated.id);
  res.json(UpdateCaseResponse.parse(detail));
});

router.delete("/cases/:id", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteCaseParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const updated = await CaseModel.findOneAndUpdate(
    { id: parsed.data.id, tenantId },
    { $set: { isDeleted: true, updatedAt: new Date() } },
    { new: true },
  ).lean();
  if (!updated) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  // A deleted matter must not leave court rows behind on the schedule.
  await removeCourtMirrorsForCase(tenantId, updated.id);
  // Refresh the Google Contact so a closed file number drops off its card.
  await syncClientToGoogleContacts(tenantId, updated.clientId);
  res.sendStatus(204);
});

router.post("/cases/:id/payments", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreatePaymentParams.safeParse(req.params);
  const parsed = CreatePaymentBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data as any;
  // The money has to be traceable to how it arrived; "received by" is kept
  // when the desk enters it but is not required to record the payment.
  const method = String(data.method ?? "").trim();
  const receivedBy = String(data.receivedBy ?? "").trim();
  if (!method) {
    res.status(422).json({ error: "Record how the money arrived — cash, cheque, e-transfer, card." });
    return;
  }
  const paymentDate = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : data.date;
  const receiptNumber = await getNextReceiptNumber(tenantId, paymentDate);
  const payment = await PaymentModel.create({
    id:             randomUUID(),
    tenantId,
    caseId:         params.data.id,
    amount:         data.amount,
    date:           paymentDate,
    receiptNumber,
    method,
    reference:      data.reference      || null,
    allocationType: data.allocationType || "General",
    receivedBy:    receivedBy || null,
    note:           data.note           || null,
    isVoided:       false,
    isRefund:       false,
  });
  // Any real payment means the client has retained us: stamp the signed date
  // if the desk has not already recorded one (a paper retainer, e-sign, etc.).
  if (Number(data.amount) > 0 && !(caseItem as any).retainerSignedDate) {
    await CaseModel.updateOne(
      { id: caseItem.id, tenantId },
      { $set: { retainerSignedDate: paymentDate || today(), updatedAt: new Date() } },
    );
  }
  const obj = payment.toObject();
  // Taking money opens the paper: the client is owed an invoice for the file,
  // so it is issued (or settled) with the receipt, not as a separate errand.
  const invoice = await invoiceForCasePayment(tenantId, params.data.id, obj.id);
  res.status(201).json({
    id:             obj.id,
    caseId:         obj.caseId,
    amount:         Number(obj.amount),
    date:           obj.date,
    receiptNumber:  obj.receiptNumber ?? null,
    method:         obj.method         ?? null,
    reference:      obj.reference      ?? null,
    allocationType: obj.allocationType ?? "General",
    receivedBy:     obj.receivedBy     ?? null,
    note:           obj.note           ?? null,
    isVoided:       false,
    voidedAt:       null,
    voidReason:     null,
    isRefund:       false,
    refundForId:    null,
    createdAt:      obj.createdAt      ?? null,
    invoiceId:        invoice?.invoiceId        ?? null,
    invoiceNumber:    invoice?.invoiceNumber    ?? null,
    invoiceStatus:    invoice?.status           ?? null,
    invoiceCreated:   invoice?.created          ?? false,
  });
});

// ── PATCH /cases/:id/payments/:paymentId ──────────────────────────────────────
// The desk sometimes records the wrong amount, date, method or payee. Editing
// keeps the receipt number and the audit trail, and re-checks the invoice.
router.patch("/cases/:id/payments/:paymentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const { id: caseId, paymentId } = req.params;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const payment = await PaymentModel.findOne({ id: paymentId, caseId, tenantId }).lean();
  if (!payment) { res.status(404).json({ error: "Payment not found" }); return; }
  const existing = payment as any;

  const nextAmount = body.amount !== undefined ? Number(body.amount) : Number(existing.amount);
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    res.status(422).json({ error: "Payment amount must be greater than zero." });
    return;
  }
  if (existing.isRefund) {
    const original = existing.refundForId
      ? await PaymentModel.findOne({ id: existing.refundForId, tenantId }).lean()
      : null;
    const cap = original ? Number((original as any).amount) : Number(existing.amount);
    const siblings = await PaymentModel.find({
      tenantId,
      caseId,
      refundForId: existing.refundForId ?? "__none__",
      isVoided: false,
      id: { $ne: paymentId },
    }).lean();
    const already = siblings.reduce((sum, row) => sum + Number((row as any).amount), 0);
    if (already + nextAmount > cap + 0.005) {
      res.status(422).json({ error: "Total refunds cannot exceed the payment they reverse." });
      return;
    }
  }
  const nextDate = body.date !== undefined
    ? (body.date instanceof Date ? body.date.toISOString().slice(0, 10) : String(body.date).slice(0, 10))
    : existing.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
    res.status(422).json({ error: "Payment date is not valid." });
    return;
  }
  const method = body.method !== undefined ? String(body.method ?? "").trim() : String(existing.method ?? "");
  const receivedBy = body.receivedBy !== undefined ? String(body.receivedBy ?? "").trim() : String(existing.receivedBy ?? "");
  if (!method) { res.status(422).json({ error: "Record how the money arrived — cash, cheque, e-transfer, card." }); return; }
  const allocationType = body.allocationType !== undefined && !existing.isRefund
    ? String(body.allocationType ?? "").trim() || "General"
    : (existing.allocationType ?? "General");
  const reference = body.reference !== undefined ? (String(body.reference ?? "").trim() || null) : (existing.reference ?? null);
  const note = body.note !== undefined ? (String(body.note ?? "").trim() || null) : (existing.note ?? null);

  await PaymentModel.findOneAndUpdate(
    { id: paymentId, tenantId },
    { $set: { amount: nextAmount, date: nextDate, method, allocationType, receivedBy: receivedBy || null, reference, note, updatedAt: new Date() } },
  ).lean();

  const changes: string[] = [];
  if (nextAmount !== Number(existing.amount)) changes.push(`$${Number(existing.amount).toFixed(2)} → $${nextAmount.toFixed(2)}`);
  if (nextDate !== existing.date) changes.push(`date ${existing.date} → ${nextDate}`);
  if (method !== (existing.method ?? "")) changes.push(`method ${existing.method ?? "—"} → ${method}`);
  if (receivedBy !== (existing.receivedBy ?? "")) changes.push(`received by ${existing.receivedBy ?? "—"} → ${receivedBy || "—"}`);
  const label = existing.isRefund ? "Refund" : "Payment";
  await createAuditNote(tenantId, caseId,
    `${label}${existing.receiptNumber ? ` ${existing.receiptNumber}` : ""} updated${changes.length ? ` — ${changes.join(", ")}` : ""}.`);
  await reconcileCaseInvoice(tenantId, caseId);

  const detail = await getCaseDetail(tenantId, caseId);
  if (!detail) { res.status(404).json({ error: "Case not found" }); return; }
  res.json(detail);
});

// ── DELETE /cases/:id/payments/:paymentId ─────────────────────────────────────
// Removes an entry recorded by mistake, together with any refunds attached to it.
router.delete("/cases/:id/payments/:paymentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const { id: caseId, paymentId } = req.params;
  const payment = await PaymentModel.findOne({ id: paymentId, caseId, tenantId }).lean();
  if (!payment) { res.status(404).json({ error: "Payment not found" }); return; }
  const existing = payment as any;

  // A refund row can be deleted on its own; deleting the original payment also
  // removes refunds that pointed at it so no orphaned negative rows remain.
  let removedRefunds = 0;
  if (!existing.isRefund) {
    const refunds = await PaymentModel.deleteMany({ tenantId, caseId, refundForId: paymentId });
    removedRefunds = refunds.deletedCount ?? 0;
  }
  await PaymentModel.deleteOne({ id: paymentId, tenantId });

  const label = existing.isRefund ? "Refund" : "Payment";
  await createAuditNote(tenantId, caseId,
    `${label} of $${Number(existing.amount).toFixed(2)}${existing.receiptNumber ? ` (${existing.receiptNumber})` : ""} deleted${removedRefunds ? ` with ${removedRefunds} linked refund${removedRefunds === 1 ? "" : "s"}` : ""}.`);
  await reconcileCaseInvoice(tenantId, caseId);

  const detail = await getCaseDetail(tenantId, caseId);
  if (!detail) { res.status(404).json({ error: "Case not found" }); return; }
  res.json(detail);
});

// ── PATCH /cases/:id/payments/:paymentId/void ─────────────────────────────────
router.patch("/cases/:id/payments/:paymentId/void", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const { id: caseId, paymentId } = req.params;
  const { reason } = (req.body ?? {}) as { reason?: string };

  const payment = await PaymentModel.findOne({ id: paymentId, caseId, tenantId }).lean();
  if (!payment) { res.status(404).json({ error: "Payment not found" }); return; }
  if ((payment as any).isVoided) { res.status(422).json({ error: "Payment is already voided" }); return; }
  if ((payment as any).isRefund) { res.status(422).json({ error: "Cannot void a refund — delete it instead" }); return; }

  await PaymentModel.findOneAndUpdate(
    { id: paymentId, tenantId },
    { $set: { isVoided: true, voidedAt: new Date(), voidReason: reason?.trim() || "Voided", updatedAt: new Date() } },
  ).lean();

  await createAuditNote(tenantId, caseId,
    `Payment of $${Number((payment as any).amount).toFixed(2)} voided${reason ? ` — ${reason}` : ""}`);
  await reconcileCaseInvoice(tenantId, caseId);

  const detail = await getCaseDetail(tenantId, caseId);
  if (!detail) { res.status(404).json({ error: "Case not found" }); return; }
  res.json(detail);
});

// ── POST /cases/:id/payments/:paymentId/refund ────────────────────────────────
router.post("/cases/:id/payments/:paymentId/refund", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const { id: caseId, paymentId } = req.params;
  const { amount: rawAmount, date: rawDate, reason } = (req.body ?? {}) as { amount?: number; date?: string; reason?: string };

  const originalPayment = await PaymentModel.findOne({ id: paymentId, caseId, tenantId }).lean();
  if (!originalPayment) { res.status(404).json({ error: "Original payment not found" }); return; }
  if ((originalPayment as any).isVoided) { res.status(422).json({ error: "Cannot refund a voided payment" }); return; }
  if ((originalPayment as any).isRefund) { res.status(422).json({ error: "Cannot refund a refund" }); return; }

  const origAmount = Number((originalPayment as any).amount);
  const refundAmt  = rawAmount ? Number(rawAmount) : origAmount;

  if (refundAmt <= 0) { res.status(400).json({ error: "Refund amount must be positive" }); return; }
  if (refundAmt > origAmount) {
    res.status(422).json({ error: `Refund amount ($${refundAmt}) exceeds original payment ($${origAmount})` });
    return;
  }

  // Check total refunds already issued for this payment
  const existingRefunds = await PaymentModel.find({ refundForId: paymentId, tenantId, isVoided: false }).lean();
  const alreadyRefunded = existingRefunds.reduce((s, r) => s + Number((r as any).amount), 0);
  if (alreadyRefunded + refundAmt > origAmount) {
    res.status(422).json({
      error: `Total refunds ($${(alreadyRefunded + refundAmt).toFixed(2)}) would exceed original payment ($${origAmount.toFixed(2)})`,
    });
    return;
  }

  const refundDate = rawDate || new Date().toISOString().slice(0, 10);
  await PaymentModel.create({
    id:             randomUUID(),
    tenantId,
    caseId,
    amount:         refundAmt,
    date:           refundDate,
    method:         (originalPayment as any).method ?? null,
    allocationType: "Refund",
    note:           reason?.trim() || "Refund issued",
    isVoided:       false,
    isRefund:       true,
    refundForId:    paymentId,
  });

  await createAuditNote(tenantId, caseId,
    `Refund of $${refundAmt.toFixed(2)} issued for payment $${paymentId.slice(0, 8)}${reason ? ` — ${reason}` : ""}`);
  await reconcileCaseInvoice(tenantId, caseId);

  const detail = await getCaseDetail(tenantId, caseId);
  if (!detail) { res.status(404).json({ error: "Case not found" }); return; }
  res.json(detail);
});

// ── DELETE /cases/:id/payments/:paymentId ─────────────────────────────────────
router.delete("/cases/:id/payments/:paymentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const { id: caseId, paymentId } = req.params;

  const payment = await PaymentModel.findOne({ id: paymentId, caseId, tenantId }).lean();
  if (!payment) { res.status(404).json({ error: "Payment not found" }); return; }

  // Edge: only allow delete if voided OR it's a refund OR case balance won't go negative after
  // Soft-safety: if payment is not voided and not a refund, require explicit override or void first
  if (!(payment as any).isVoided && !(payment as any).isRefund) {
    const { force } = req.query as { force?: string };
    if (force !== "true") {
      res.status(422).json({
        error: "Payment must be voided before deletion. Pass ?force=true to force delete, or use the void endpoint.",
        hint: `PATCH /cases/${caseId}/payments/${paymentId}/void`,
      });
      return;
    }
    await createAuditNote(tenantId, caseId,
      `Payment of $${Number((payment as any).amount).toFixed(2)} force-deleted`);
  }

  await PaymentModel.deleteOne({ id: paymentId, tenantId });
  await reconcileCaseInvoice(tenantId, caseId);
  const detail = await getCaseDetail(tenantId, caseId);
  res.json(detail);
});

router.post("/cases/:id/notes", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreateNoteParams.safeParse(req.params);
  const parsed = CreateNoteBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const note = await addNote(
    tenantId,
    params.data.id,
    parsed.data.text,
    parsed.data.author ?? "Admin",
    parsed.data.clientVisible ?? false,
  );
  res.status(201).json(CreateNoteResponse.parse(note));
});

router.patch("/cases/:id/notes/:noteId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = UpdateNoteParams.safeParse(req.params);
  const parsed = UpdateNoteBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const note = await NoteModel.findOne({ id: params.data.noteId, tenantId, caseId: params.data.id });
  if (!note) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  const data = parsed.data;
  if (data.text !== undefined) note.text = data.text;
  if (data.author !== undefined) note.author = data.author ?? null;
  if (data.clientVisible !== undefined) note.clientVisible = data.clientVisible;
  await note.save();
  res.json(
    UpdateNoteResponse.parse({
      id: note.id,
      text: note.text,
      author: note.author,
      clientVisible: note.clientVisible ?? false,
      createdAt: note.createdAt,
    }),
  );
});

router.delete("/cases/:id/notes/:noteId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = DeleteNoteParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const result = await NoteModel.deleteOne({ id: params.data.noteId, tenantId, caseId: params.data.id });
  if (result.deletedCount === 0) {
    res.status(404).json({ error: "Note not found" });
    return;
  }
  res.sendStatus(204);
});

router.post("/cases/:id/court-dates", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreateCourtDateParams.safeParse(req.params);
  const parsed = CreateCourtDateBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data;
  const courtDate = await CourtDateModel.create({
    id: randomUUID(),
    tenantId,
    caseId: params.data.id,
    date: data.date.toISOString().slice(0, 10),
    time: data.time || null,
    court: data.court || null,
    roomNumber: data.roomNumber || null,
    outcome: data.outcome || null,
    notes: data.notes || null,
  });
  await CaseModel.updateOne({ id: params.data.id, tenantId }, { $set: { updatedAt: new Date() } });
  // Court dates are scheduled from the same calendar as everything else: keep
  // an all-day appointment in step with the case file.
  await mirrorCourtDate(tenantId, courtDate.id);
  res.status(201).json(
    CreateCourtDateResponse.parse({
      id: courtDate.id,
      date: courtDate.date,
      time: courtDate.time,
      court: courtDate.court,
      roomNumber: courtDate.roomNumber,
      outcome: courtDate.outcome,
      notes: courtDate.notes,
    }),
  );
});

router.patch("/cases/:id/court-dates/:courtDateId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = DeleteCourtDateParams.safeParse(req.params);
  const parsed = CreateCourtDateBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data;
  const updated = await CourtDateModel.findOneAndUpdate(
    { id: params.data.courtDateId, caseId: params.data.id, tenantId },
    {
      $set: {
        date: data.date.toISOString().slice(0, 10),
        time: data.time || null,
        court: data.court || null,
        roomNumber: data.roomNumber || null,
        outcome: data.outcome || null,
        notes: data.notes || null,
      },
    },
    { new: true },
  ).lean();
  if (!updated) {
    res.status(404).json({ error: "Court date not found" });
    return;
  }
  await CaseModel.updateOne({ id: params.data.id, tenantId }, { $set: { updatedAt: new Date() } });
  // Re-project the edited date into the schedule so the calendar row (and its
  // Google event, when connected) moves with it.
  await mirrorCourtDate(tenantId, updated.id);
  res.json(
    CreateCourtDateResponse.parse({
      id: updated.id,
      date: updated.date,
      time: updated.time,
      court: updated.court,
      roomNumber: updated.roomNumber,
      outcome: updated.outcome,
      notes: updated.notes,
    }),
  );
});

router.delete("/cases/:id/court-dates/:courtDateId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteCourtDateParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const removed = await CourtDateModel.findOneAndDelete({
    id: parsed.data.courtDateId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!removed) {
    res.status(404).json({ error: "Court date not found" });
    return;
  }
  await CaseModel.updateOne({ id: parsed.data.id, tenantId }, { $set: { updatedAt: new Date() } });
  await removeCourtMirror(tenantId, removed.id);
  res.sendStatus(204);
});

function plainDocument(doc: {
  id: string;
  caseId: string;
  name: string;
  type?: string | null;
  size: number;
  uploadedAt: Date;
  category?: string | null;
}) {
  return {
    id: doc.id,
    caseId: doc.caseId,
    name: doc.name,
    type: doc.type ?? null,
    size: doc.size,
    uploadedAt: doc.uploadedAt,
    category: documentCategoryOf(doc),
  };
}

const memberName = (res: { locals: Record<string, unknown> }) =>
  (res.locals as { member?: { name?: string } }).member?.name || "Admin";

// Requests and responses that pass through the Vercel function cap out around
// 4.5 MB, so a bigger document travels in base64 pieces instead of one body.
// Sizes below are counted in encoded characters, not bytes.
const UPLOAD_PIECE_CHARS = 2_400_000;
const UPLOAD_MAX_CHARS = 12_000_000;
const UPLOAD_MAX_PIECES = 12;
// Divisible by 4 so a slice of base64 never lands mid-character.
const READ_PIECE_CHARS = 3_000_000;
const DATA_URL_RE = /^data:[\w.+-]+\/[\w.+-]+;base64,/;
const BASE64_BODY_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const UPLOAD_ID_RE = /^[0-9a-f-]{36}$/i;

const intParam = (value: unknown, fallback = 0): number => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};

// The paper is the evidence of the date. When the disclosure package (or the
// request for it) lands on the file and nobody has dated it yet, date it now
// so the docket and the disclosure chase stop asking.
async function afterDocumentSaved(
  tenantId: string,
  caseItem: { id: string; status?: string | null; disclosureRequestedDate?: string | null; disclosureReceivedDate?: string | null },
  docName: string,
  category: string,
  author: string,
) {
  const caseSet: Record<string, unknown> = { updatedAt: new Date() };
  const todayString = firmDay(new Date());
  if (category === "disclosure" && !caseItem.disclosureReceivedDate) {
    caseSet.disclosureReceivedDate = todayString;
  }
  if (category === "disclosure_request" && !caseItem.disclosureRequestedDate) {
    caseSet.disclosureRequestedDate = todayString;
  }
  // The court's confirmation is what "Confirmed" means, so filing the paper
  // also moves the matter to that status when it has not got there already.
  const confirmedNow = category === "confirmation" && caseItem.status !== "Confirmed";
  if (confirmedNow) {
    caseSet.status = "Confirmed";
  }
  await CaseModel.updateOne({ id: caseItem.id, tenantId }, { $set: caseSet });
  if (caseSet.disclosureReceivedDate) {
    await addNote(tenantId, caseItem.id, `Disclosure received — "${docName}" added to the file.`, author);
  } else if (caseSet.disclosureRequestedDate) {
    await addNote(tenantId, caseItem.id, `Disclosure requested — "${docName}" added to the file.`, author);
  }
  if (category === "confirmation") {
    await createAuditNote(
      tenantId,
      caseItem.id,
      confirmedNow
        ? `Court confirmation filed — "${docName}" added; status set to Confirmed.`
        : `Court confirmation filed — "${docName}" added to the file.`,
    );
  }
}

router.get("/cases/:id/documents", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = ListCaseDocumentsParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const docs = await DocumentModel.find({ tenantId, caseId: parsed.data.id })
    .sort({ uploadedAt: -1 })
    .select("-dataUrl")
    .lean();
  res.json(ListCaseDocumentsResponse.parse({ data: docs.map(plainDocument) }));
});

router.post("/cases/:id/documents", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreateDocumentParams.safeParse(req.params);
  const parsed = CreateDocumentBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  // A deleted matter is off the docket; paper hung on it would be invisible.
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data;
  if (!DATA_URL_RE.test(data.dataUrl)) {
    res.status(400).json({ error: "The file did not arrive intact. Pick it again." });
    return;
  }
  const category = data.category ?? guessDocumentCategory(data.name);
  const author = memberName(res);
  const doc = await DocumentModel.create({
    id: randomUUID(),
    tenantId,
    caseId: params.data.id,
    name: data.name.trim().slice(0, 200),
    type: data.type || null,
    size: data.size ?? 0,
    dataUrl: data.dataUrl,
    category,
    uploadedBy: author,
  });

  await afterDocumentSaved(tenantId, caseItem, doc.name, category, author);
  res.status(201).json(CreateDocumentResponse.parse(plainDocument(doc.toObject() as any)));
});

// ─── Large documents: piece upload ──────────────────────────────────────────
// The browser slices the data URL; each piece arrives in its own small request
// and the completed session becomes one ordinary document.

router.post("/cases/:id/documents/uploads", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseId = String(req.params.id ?? "");
  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!caseId || !name) {
    res.status(400).json({ error: "The file name is missing. Pick the file again." });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: caseId, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const category = typeof body.category === "string" ? body.category : null;
  const session = await UploadSessionModel.create({
    id: randomUUID(),
    tenantId,
    caseId,
    name: name.slice(0, 200),
    type: typeof body.type === "string" ? body.type : null,
    size: Math.max(0, intParam(body.size)),
    category,
    uploadedBy: memberName(res),
  });
  res.status(201).json({ uploadId: session.id, pieceChars: UPLOAD_PIECE_CHARS });
});

router.put("/cases/:id/documents/uploads/:uploadId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseId = String(req.params.id ?? "");
  const uploadId = String(req.params.uploadId ?? "");
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!UPLOAD_ID_RE.test(uploadId)) {
    res.status(400).json({ error: "That upload is not valid. Start the file again." });
    return;
  }
  const index = intParam(body.index, -1);
  const data = typeof body.data === "string" ? body.data : "";
  if (index < 0 || index >= UPLOAD_MAX_PIECES) {
    res.status(400).json({ error: "That file is too large. Keep a document under about 9 MB." });
    return;
  }
  const looksRight = index === 0 ? DATA_URL_RE.test(data) : BASE64_BODY_RE.test(data);
  if (!looksRight || data.length > UPLOAD_PIECE_CHARS + 64) {
    res.status(400).json({ error: "A piece of the file did not arrive intact. Try again." });
    return;
  }
  const session = await UploadSessionModel.findOne({ id: uploadId, tenantId, caseId });
  if (!session) {
    res.status(404).json({ error: "That upload expired. Pick the file again." });
    return;
  }
  const chunks = (session.chunks ?? []).filter((chunk) => Number(chunk.index) !== index);
  chunks.push({ index, data } as any);
  const totalChars = chunks.reduce((sum, chunk) => sum + String(chunk.data ?? "").length, 0);
  if (totalChars > UPLOAD_MAX_CHARS) {
    await UploadSessionModel.deleteOne({ id: uploadId });
    res.status(413).json({ error: "That file is too large. Keep a document under about 9 MB." });
    return;
  }
  session.set("chunks", chunks);
  await session.save();
  res.json({ uploadId, received: chunks.length, expected: Number(body.total ?? 0) || undefined });
});

router.post("/cases/:id/documents/uploads/:uploadId/complete", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseId = String(req.params.id ?? "");
  const uploadId = String(req.params.uploadId ?? "");
  if (!UPLOAD_ID_RE.test(uploadId)) {
    res.status(400).json({ error: "That upload is not valid. Start the file again." });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: caseId, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const session = await UploadSessionModel.findOne({ id: uploadId, tenantId, caseId });
  if (!session) {
    res.status(404).json({ error: "That upload expired. Pick the file again." });
    return;
  }
  const pieces = [...(session.chunks ?? [])].sort((a, b) => Number(a.index) - Number(b.index));
  const contiguous = pieces.every((piece, i) => Number(piece.index) === i);
  if (!pieces.length || !contiguous) {
    res.status(400).json({ error: "Some pieces of the file are missing. Upload it again." });
    return;
  }
  const dataUrl = pieces.map((piece) => String(piece.data ?? "")).join("");
  if (!DATA_URL_RE.test(dataUrl) || dataUrl.length > UPLOAD_MAX_CHARS) {
    await UploadSessionModel.deleteOne({ id: uploadId });
    res.status(400).json({ error: "The file did not arrive intact. Pick it again." });
    return;
  }
  const category = session.category ?? guessDocumentCategory(session.name);
  const author = session.uploadedBy || memberName(res);
  const doc = await DocumentModel.create({
    id: randomUUID(),
    tenantId,
    caseId,
    name: session.name.trim().slice(0, 200),
    type: session.type || null,
    size: session.size ?? 0,
    dataUrl,
    category,
    uploadedBy: author,
  });
  await UploadSessionModel.deleteOne({ id: uploadId });
  await afterDocumentSaved(tenantId, caseItem, doc.name, category, author);
  res.status(201).json(CreateDocumentResponse.parse(plainDocument(doc.toObject() as any)));
});

// A document too big for one response is read back the same way it arrived.
router.get("/cases/:id/documents/:documentId/data", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseItem = await CaseModel.findOne({ id: String(req.params.id ?? ""), tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const doc = await DocumentModel.findOne({
    id: String(req.params.documentId ?? ""),
    caseId: String(req.params.id ?? ""),
    tenantId,
  })
    .select("dataUrl")
    .lean();
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  const total = doc.dataUrl.length;
  const offset = Math.min(Math.max(0, intParam(req.query.offset) - (intParam(req.query.offset) % 4)), Math.max(0, total - 1));
  const data = doc.dataUrl.slice(offset, offset + READ_PIECE_CHARS);
  const nextOffset = offset + data.length < total ? offset + data.length : null;
  res.json({ offset, nextOffset, total, data });
});


router.patch("/cases/:id/documents/:documentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = UpdateDocumentParams.safeParse(req.params);
  const parsed = UpdateDocumentBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const $set: Record<string, unknown> = {};
  if (parsed.data.category) $set.category = parsed.data.category;
  if (parsed.data.name?.trim()) $set.name = parsed.data.name.trim();
  if (!Object.keys($set).length) {
    res.status(400).json({ error: "Nothing to change" });
    return;
  }
  const updated = await DocumentModel.findOneAndUpdate(
    { id: params.data.documentId, caseId: params.data.id, tenantId },
    { $set },
    { new: true, projection: { dataUrl: 0 } },
  ).lean();
  if (!updated) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  await CaseModel.updateOne({ id: params.data.id, tenantId }, { $set: { updatedAt: new Date() } });
  res.json(UpdateDocumentResponse.parse(plainDocument(updated as any)));
});

router.get("/cases/:id/documents/:documentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = GetDocumentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const doc = await DocumentModel.findOne({
    id: parsed.data.documentId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.json(GetDocumentResponse.parse({ ...plainDocument(doc), dataUrl: doc.dataUrl }));
});

router.delete("/cases/:id/documents/:documentId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteDocumentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const removed = await DocumentModel.findOneAndDelete({
    id: parsed.data.documentId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!removed) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  await CaseModel.updateOne({ id: parsed.data.id, tenantId }, { $set: { updatedAt: new Date() } });
  // A paper leaving the file is part of the file's history.
  const label = DOCUMENT_CATEGORY_LABELS[documentCategoryOf(removed)];
  await addNote(tenantId, caseItem.id, `Document removed — ${label}: "${removed.name}".`, memberName(res));
  res.sendStatus(204);
});

router.get("/reports/summary", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const cases = await getCaseRows({ tenantId });
  const clients = await ClientModel.find({ tenantId, isDeleted: { $ne: true } }).lean();
  const countBy = (values: string[]) => Array.from(new Set(values)).map((label) => ({ label, count: values.filter((value) => value === label).length }));
  const reports = {
    leadSources: countBy(clients.map((client) => client.leadSourceChannel)),
    referralBreakdown: countBy(clients.filter((client) => client.leadSourceChannel === "Referral").map((client) => client.leadSourceDetail || "Unspecified")),
    statusCounts: countBy(cases.map((item) => item.status)),
    outstandingCases: cases.filter((item) => item.balanceOwing > 0),
  };
  res.json(GetReportsSummaryResponse.parse(reports));
});

router.get("/reports/outstanding.csv", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const cases = await getCaseRows({ tenantId, outstanding: true });
  const lines = [
    "Case Number,Client,Ticket Number,Status,Total Fee,Amount Received,Balance Owing",
    ...cases.map((item) => [item.caseNumber, item.clientName, item.ticketNumber ?? "", item.status, item.totalFee.toFixed(2), item.amountReceived.toFixed(2), item.balanceOwing.toFixed(2)]
      .map((value) => `"${String(value).replaceAll("\"", "\"\"")}"`).join(",")),
  ];
  res.type("text/csv").send(lines.join("\n"));
});

router.post("/imports/preview", async (req, res): Promise<void> => {
  const parsed = PreviewImportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  res.json(PreviewImportResponse.parse({
    rowCount: parsed.data.rows.length,
    sample: parsed.data.rows.slice(0, 5),
  }));
});

router.post("/imports/commit", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = CommitImportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const mapping = parsed.data.mapping;
  let imported = 0;
  for (const row of parsed.data.rows) {
    const name = getColumn(row, mapping, "clientName", [
      "clientName",
      "client_name",
      "Client Name",
      "client name",
    ]);
    if (!name) continue;

    // A legacy sheet often names people the firm deleted years ago. Matching one of
    // those would hang a live case on an invisible client, so only live clients count.
    const existing = await ClientModel.findOne({ tenantId, fullName: name, isDeleted: { $ne: true } }).lean();
    const client =
      existing ??
      (await ClientModel.create({
        id: randomUUID(),
        tenantId,
        fullName: name,
        leadSourceChannel: "Other",
        leadSourceDetail: "Legacy import",
      }));

    const rawNote = getColumn(row, mapping, "rawNote", [
      "notes",
      "note",
      "statusNotes",
      "status_notes",
      "Notes",
    ]);
    const mappedStatus = getColumn(row, mapping, "status", ["status", "Status"]);
    const inferredStatus = rawNote ? parseStatusFromText(rawNote) : null;
    let status = "Open";
    if (mappedStatus && isValidStatus(mappedStatus)) {
      status = mappedStatus;
    } else if (inferredStatus) {
      status = inferredStatus;
    }

    const offenceDate =
      normalizeDate(
        getColumn(row, mapping, "offenceDate", [
          "offenceDate",
          "offence_date",
          "Offence Date",
          "offence date",
        ]),
      ) ?? today();
    // A legacy row often has no intake date. The offence date is a far better
    // anchor than today, which would make an old file look newly opened and
    // drop it into the wrong reporting period.
    const intakeDate =
      normalizeDate(
        getColumn(row, mapping, "intakeDate", [
          "intakeDate",
          "intake_date",
          "Intake Date",
          "intake date",
        ]),
      ) ?? offenceDate;

    const totalFee =
      parseMoney(
        getColumn(row, mapping, "totalFee", [
          "totalFee",
          "total_fee",
          "Total Fee",
          "total fee",
          "fee",
          "Fee",
        ]),
      ) ?? 0;

    const newCase = await CaseModel.create({
      id: randomUUID(),
      tenantId,
      caseNumber: await getNextCaseNumber(tenantId),
      clientId: client.id,
      intakeDate,
      offenceDate,
      ticketNumber:
        getColumn(row, mapping, "ticketNumber", [
          "ticketNumber",
          "ticket_number",
          "Ticket Number",
          "ticket number",
          "ticket",
          "Ticket",
        ]) || null,
      statuteCode:
        getColumn(row, mapping, "statuteCode", [
          "statuteCode",
          "statute_code",
          "Statute Code",
          "statute code",
        ]) || null,
      offenceDescription:
        getColumn(row, mapping, "offenceDescription", [
          "offenceDescription",
          "offence_description",
          "Offence Description",
          "offence description",
        ]) || null,
      officeCode:
        getColumn(row, mapping, "officeCode", [
          "officeCode",
          "office_code",
          "Office Code",
          "office code",
        ]) || null,
      status,
      totalFee,
    });

    if (rawNote) await addNote(tenantId, newCase.id, rawNote);

    const extractedPayments = rawNote ? parseLegacyPayments(rawNote) : [];
    for (const payment of extractedPayments) {
      await PaymentModel.create({
        id: randomUUID(),
        tenantId,
        caseId: newCase.id,
        amount: payment.amount,
        date: intakeDate,
        // The sheet rarely says how the money came in, so the method names the
        // truth (an import) instead of inventing one.
        receiptNumber: await getNextReceiptNumber(tenantId, intakeDate),
        method: "Legacy import",
        note: payment.note,
      });
    }
    // Legacy rows that came in with money on them count as retained clients.
    if (extractedPayments.length > 0) {
      await CaseModel.updateOne(
        { id: newCase.id, tenantId },
        { $set: { retainerSignedDate: intakeDate } },
      );
    }
    imported++;
  }
  res.json(
    CommitImportResponse.parse({
      imported,
      skipped: parsed.data.rows.length - imported,
    }),
  );
});

// --- Workspaces -----------------------------------------------------------

function plainWorkspace(org: {
  id: string;
  name: string;
  calendarToken?: string | null;
  createdAt: Date;
}) {
  return {
    id: org.id,
    name: org.name,
    calendarToken: org.calendarToken ?? null,
    createdAt: org.createdAt,
  };
}

router.get("/workspaces", async (_req, res): Promise<void> => {
  // Only the workspace this account is in. With several firms on one
  // deployment, listing them all would name every other firm.
  const tenantId = tenantOf(res);
  const org = await OrganizationModel.findOne({ id: tenantId }).lean();
  res.json(
    ListWorkspacesResponse.parse({
      data: org ? [plainWorkspace(org)] : [],
      defaultWorkspaceId: tenantId,
    }),
  );
});

router.post("/workspaces", async (req, res): Promise<void> => {
  const parsed = CreateWorkspaceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (parsed.data.externalId) {
    const clash = await OrganizationModel.findOne({ externalId: parsed.data.externalId }).lean();
    if (clash) {
      res.status(409).json({ error: "A workspace already exists for this organization" });
      return;
    }
  }
  const org = await OrganizationModel.create({
    id: randomUUID(),
    name: parsed.data.name,
    externalId: parsed.data.externalId || null,
    calendarToken: randomToken(),
  });
  res.status(201).json(CreateWorkspaceResponse.parse(plainWorkspace(org.toObject() as any)));
});

// --- Notifications + calendar feed ----------------------------------------

router.get("/notifications", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const feed = await getNotificationFeed(tenantId);
  res.json(GetNotificationsResponse.parse(feed));
});

const calendarFeedUrl = (token: string) => `/api/calendar/${token}/feed.ics`;

router.get("/calendar-feed", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  let org = await OrganizationModel.findOne({ id: tenantId }).lean();
  if (!org) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }
  if (!org.calendarToken) {
    org = await OrganizationModel.findOneAndUpdate(
      { id: tenantId },
      { $set: { calendarToken: randomToken() } },
      { new: true },
    ).lean();
  }
  res.json(
    GetCalendarFeedResponse.parse({
      token: org!.calendarToken!,
      url: calendarFeedUrl(org!.calendarToken!),
    }),
  );
});

router.post("/calendar-feed", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const org = await OrganizationModel.findOneAndUpdate(
    { id: tenantId },
    { $set: { calendarToken: randomToken() } },
    { new: true },
  ).lean();
  if (!org) {
    res.status(404).json({ error: "Workspace not found" });
    return;
  }
  res.json(
    RegenerateCalendarFeedResponse.parse({
      token: org.calendarToken!,
      url: calendarFeedUrl(org.calendarToken!),
    }),
  );
});

// --- Client portal links ---------------------------------------------------

router.post("/clients/:id/portal", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = CreatePortalLinkParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOneAndUpdate(
    { id: parsed.data.id, tenantId, isDeleted: { $ne: true } },
    { $set: { portalToken: randomToken() } },
    { new: true },
  ).lean();
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  res.status(201).json(CreatePortalLinkResponse.parse({ token: client.portalToken! }));
});

router.delete("/clients/:id/portal", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = RevokePortalLinkParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOneAndUpdate(
    { id: parsed.data.id, tenantId },
    { $set: { portalToken: null } },
  ).lean();
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  res.sendStatus(204);
});

router.post("/clients/:id/portal/email", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = SendPortalEmailParams.safeParse(req.params);
  const body = SendPortalEmailBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error.message });
    return;
  }
  const client = await ClientModel.findOne({ id: parsed.data.id, tenantId, isDeleted: { $ne: true } }).lean();
  if (!client) {
    res.status(404).json({ error: "Client not found" });
    return;
  }
  // Reuse the existing token — emailing must never silently rotate a link the
  // client already has. Only issue one when none exists yet.
  let token = client.portalToken ?? null;
  if (!token) {
    token = randomToken();
    await ClientModel.updateOne({ id: client.id, tenantId }, { $set: { portalToken: token } });
  }
  const host = req.get("host") ?? "localhost";
  const proto = (req.get("x-forwarded-proto") ?? req.protocol ?? "http").split(",")[0].trim();
  const url = `${proto}://${host}/portal/${token}`;
  const to = body.data.email?.trim() || client.email || null;
  let emailed = false;
  if (to && isEmailConfigured()) {
    const result = await sendEmail({
      to,
      subject: `Your case portal link — ${FIRM_NAME}`,
      text: `Hello ${client.fullName},\n\nUse your private link to check case status, court dates, payments and documents:\n${url}\n\nThis link is personal to you — please don't forward it.\n\n${FIRM_SIGNATURE_TEXT}`,
      html: portalLinkEmailHtml(client.fullName, url, {
        firmName: FIRM_NAME,
        logoUrl: firmLogoUrl(`${proto}://${host}`),
      }),
    });
    emailed = result.ok;
  }
  res.json(SendPortalEmailResponse.parse({ token, url, emailed, to }));
});

// --- Trust ledger -----------------------------------------------------------

function plainTrustEntry(entry: {
  id: string;
  caseId: string;
  type: string;
  amount: number | string;
  date: string;
  note?: string | null;
  createdAt: Date;
}) {
  return {
    id: entry.id,
    caseId: entry.caseId,
    type: entry.type,
    amount: Number(entry.amount),
    date: entry.date,
    note: entry.note ?? null,
    createdAt: entry.createdAt,
  };
}

// Withdrawals and transfers both take money out of trust; only deposits add.
const trustBalanceOf = (entries: Array<{ type: string; amount: number | string }>) =>
  entries.reduce(
    (sum, entry) => (entry.type === "deposit" ? sum + Number(entry.amount) : sum - Number(entry.amount)),
    0,
  );

router.get("/cases/:id/trust-entries", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = ListTrustEntriesParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const entries = await TrustEntryModel.find({ tenantId, caseId: parsed.data.id })
    .sort({ date: 1, createdAt: 1 })
    .lean();
  res.json(
    ListTrustEntriesResponse.parse({
      data: entries.map(plainTrustEntry),
      trustBalance: trustBalanceOf(entries),
    }),
  );
});

router.post("/cases/:id/trust-entries", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreateTrustEntryParams.safeParse(req.params);
  const parsed = CreateTrustEntryBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data;
  const existingEntries = await TrustEntryModel.find({ tenantId, caseId: caseItem.id }).lean();
  if (data.type !== "deposit" && data.amount > trustBalanceOf(existingEntries)) {
    res.status(422).json({ error: "Insufficient trust balance for this entry" });
    return;
  }
  const entry = await TrustEntryModel.create({
    id: randomUUID(),
    tenantId,
    caseId: caseItem.id,
    clientId: caseItem.clientId,
    type: data.type,
    amount: data.amount,
    date: data.date.toISOString().slice(0, 10),
    note: data.note || null,
  });
  res.status(201).json(CreateTrustEntryResponse.parse(plainTrustEntry(entry.toObject() as any)));
});

router.delete("/cases/:id/trust-entries/:entryId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteTrustEntryParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const removed = await TrustEntryModel.findOneAndDelete({
    id: parsed.data.entryId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!removed) {
    res.status(404).json({ error: "Trust entry not found" });
    return;
  }
  res.sendStatus(204);
});

// --- Signature requests ------------------------------------------------------

function plainSignatureRequest(
  request: {
    id: string;
    caseId: string;
    title: string;
    documentId?: string | null;
    status: string;
    token: string;
    signerName?: string | null;
    signedAt?: Date | null;
    sentAt?: Date | null;
    sendCount?: number | null;
    createdAt: Date;
  },
  documentName: string | null,
) {
  return {
    id: request.id,
    caseId: request.caseId,
    title: request.title,
    documentId: request.documentId ?? null,
    documentName,
    status: request.status,
    token: request.token,
    signerName: request.signerName ?? null,
    signedAt: request.signedAt ?? null,
    sentAt: request.sentAt ?? null,
    sendCount: request.sendCount ?? 0,
    createdAt: request.createdAt,
  };
}

// A retainer is the paper, not the paragraph: when a request carries only the
// typed terms, the retainer uploaded to the case is still what the client is
// there to read. Every read path resolves it the same way, so the signing page,
// the office record and the signed PDF agree on the file.
const DOC_SUMMARY_FIELDS = "id caseId name type size category uploadedAt";
type SignatureDocSummary = {
  id: string;
  caseId: string;
  name: string;
  type?: string | null;
  size: number;
  category?: string | null;
  uploadedAt: Date;
  dataUrl?: string;
  meta?: RetainerTemplateMeta | PoaReopeningMeta | null;
};

const DOC_SIGN_FIELDS = `${DOC_SUMMARY_FIELDS} dataUrl meta`;

async function retainerDocumentFor(tenantId: string, caseId: string, withData = false) {
  const docs = await DocumentModel.find({ tenantId, caseId })
    .select(withData ? DOC_SIGN_FIELDS : DOC_SUMMARY_FIELDS)
    .sort({ uploadedAt: -1 })
    .lean<SignatureDocSummary[]>();
  // The firm retainer (the generated template or the uploaded retainer) is the
  // default document. A signed copy is proof of a finished signing, so it is
  // never handed out again as the paper to send.
  return (
    docs.find((doc) => documentCategoryOf(doc) === "retainer" && !/ — signed /i.test(doc.name)) ?? null
  );
}

async function documentForSignatureRequest(
  request: { tenantId: string; caseId: string; documentId?: string | null },
  withData = false,
) {
  if (request.documentId) {
    const doc = await DocumentModel.findOne({ id: request.documentId, tenantId: request.tenantId })
      .select(withData ? DOC_SIGN_FIELDS : DOC_SUMMARY_FIELDS)
      .lean<SignatureDocSummary>();
    if (doc) return doc;
  }
  return retainerDocumentFor(request.tenantId, request.caseId, withData);
}

// A retainer is signed by the authorized paralegal by default: when the office
// does not draw or pick a signature, the saved signature in their name is
// stamped instead of leaving the line blank.
const normalizeSignatureName = (name: string | null | undefined) => (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const signatureFirstName = (name: string | null | undefined) => normalizeSignatureName(name).split(" ")[0] ?? "";
const savedSignatureFor = async (tenantId: string, name: string | null | undefined): Promise<string | null> => {
  const wanted = normalizeSignatureName(name);
  if (!wanted) return null;
  const signatures = await SavedSignatureModel.find({ tenantId }).sort({ createdAt: -1 }).lean();
  const first = signatureFirstName(name);
  // Saved names can differ by a letter (Mukhtar Ahmad vs Ahamad); fall back to
  // the same first name so the authorized paralegal's signature still applies.
  const match =
    signatures.find((sig) => normalizeSignatureName(sig.name) === wanted) ??
    (first.length > 1 ? signatures.find((sig) => signatureFirstName(sig.name) === first) : undefined) ??
    null;
  return match && SIGNATURE_DATA_RE.test(match.dataUrl) ? match.dataUrl : null;
};

// Preparing the firm's retainer agreement from a case: the office checks the
// fields (pre-filled from the file, editable for anything the file lacks),
// signs as the authorized paralegal, and the filled page is filed under
// Retainer ready to be sent for the client's signature.
router.post("/cases/:id/retainer", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseId = String(req.params.id ?? "");
  const caseItem = await CaseModel.findOne({ id: caseId, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const client = await ClientModel.findOne({ id: caseItem.clientId, tenantId }).lean();
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawFields = (body.fields && typeof body.fields === "object" ? body.fields : body) as Partial<Record<string, unknown>>;
  const fields = normalizeRetainerFields({
    ...rawFields,
    clientName: typeof rawFields.clientName === "string" && rawFields.clientName.trim() ? rawFields.clientName : client?.fullName || "",
    paralegalName:
      typeof rawFields.paralegalName === "string" && rawFields.paralegalName.trim()
        ? rawFields.paralegalName
        : "Mukhtar Ahmad",
  });
  if (!fields.clientName) {
    res.status(400).json({ error: "The client's name is required for the retainer." });
    return;
  }
  let lawyerSignatureDataUrl: string | null = null;
  if (body.lawyerSignatureDataUrl != null && body.lawyerSignatureDataUrl !== "") {
    if (typeof body.lawyerSignatureDataUrl !== "string" || !DATA_URL_RE.test(body.lawyerSignatureDataUrl)) {
      res.status(400).json({ error: "The paralegal signature did not arrive intact. Sign again." });
      return;
    }
    if (body.lawyerSignatureDataUrl.length > 2_000_000) {
      res.status(413).json({ error: "Signature image is too large" });
      return;
    }
    lawyerSignatureDataUrl = body.lawyerSignatureDataUrl;
  }
  if (!lawyerSignatureDataUrl) {
    lawyerSignatureDataUrl = await savedSignatureFor(tenantId, fields.paralegalName);
  }
  let pdf: Uint8Array;
  try {
    pdf = await fillRetainerTemplate({ fields, lawyerSignatureDataUrl });
  } catch (error) {
    logger.error({ err: error, caseId }, "could not build the retainer from the template");
    res.status(500).json({ error: "The retainer PDF could not be generated. Try again." });
    return;
  }
  const author = memberName(res);
  const name = `Retainer agreement — ${fields.clientName}.pdf`.slice(0, 200);
  const meta: RetainerTemplateMeta = {
    kind: "retainer-template",
    fields,
    lawyerSignatureDataUrl,
    createdAt: new Date().toISOString(),
  };
  const doc = await DocumentModel.create({
    id: randomUUID(),
    tenantId,
    caseId: caseItem.id,
    name,
    type: "application/pdf",
    size: pdf.byteLength,
    dataUrl: `data:application/pdf;base64,${Buffer.from(pdf).toString("base64")}`,
    category: "retainer",
    uploadedBy: author,
    meta,
  });
  await addNote(
    tenantId,
    caseItem.id,
    `Retainer agreement prepared from template${fields.paralegalName ? ` — signed by ${fields.paralegalName}` : ""}. Client signature requested next.`,
    author,
  );
  res.status(201).json(plainDocument(doc.toObject() as any));
});

// Preparing a reopening application (Form 102.1, Early Resolution) from a case:
// the office fills the court form, files the PDF on the case, and can send it
// straight out for the client's signature on the defendant line.
router.post("/cases/:id/reopening-form", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const caseId = String(req.params.id ?? "");
  const caseItem = await CaseModel.findOne({ id: caseId, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const client = await ClientModel.findOne({ id: caseItem.clientId, tenantId }).lean();
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawFields = (body.fields && typeof body.fields === "object" ? body.fields : body) as Partial<
    Record<string, unknown>
  >;
  const todayKey = firmDay(new Date());
  const [todayYear, todayMonthKey, todayDay] = todayKey.split("-").map((part) => Number(part));
  const todayMonth = new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(todayYear, (todayMonthKey || 1) - 1, 1)),
  );
  const pickText = (value: unknown, fallback: string) =>
    typeof value === "string" && value.trim() ? value : fallback;
  const fields = normalizePoaReopeningFields({
    ...rawFields,
    clientName: pickText(rawFields.clientName, client?.fullName || ""),
    phone: pickText(rawFields.phone, client?.phone || ""),
    email: pickText(rawFields.email, client?.email || ""),
    offenceDescription: pickText(rawFields.offenceDescription, caseItem.offenceDescription || ""),
    fileNumber: pickText(rawFields.fileNumber, caseItem.courtFileNumber || caseItem.ticketNumber || ""),
    offenceDate: pickText(rawFields.offenceDate, caseItem.offenceDate ? String(caseItem.offenceDate).slice(0, 10) : ""),
    swornAt: pickText(rawFields.swornAt, "Etobicoke"),
    swornDay: pickText(rawFields.swornDay, String(todayDay)),
    swornMonth: pickText(rawFields.swornMonth, todayMonth),
    swornYear: pickText(rawFields.swornYear, String(todayYear)),
  });
  const missing = !fields.clientName
    ? "The client's name is required."
    : !fields.offenceDescription
      ? "The offence description is required (item 1)."
      : !fields.fileNumber
        ? "The file number is required (item 1)."
        : !fields.convictionDate
          ? "The conviction date is required (item 1)."
          : fields.ground === "a" && !fields.aAttempt
            ? "Choose whether the client will dispute the charge at trial or attend an early resolution meeting (item 2(a))."
            : fields.ground === "b" && !fields.bNotice
              ? "Choose which notice or document the client did not receive (item 2(b))."
              : fields.ground === "b" && !fields.bOption
                ? "Choose early resolution or trial (item 2(b))."
                : !fields.attentionDay || !fields.attentionMonth || !fields.attentionYear
                  ? "Enter the date the conviction first came to the client's attention (item 3)."
                  : !fields.swornAt || !fields.swornDay || !fields.swornMonth || !fields.swornYear
                    ? "Enter where and when the application was sworn or affirmed."
                    : "";
  if (missing) {
    res.status(400).json({ error: missing });
    return;
  }
  let pdf: Uint8Array;
  try {
    pdf = await fillPoaReopeningForm({ fields });
  } catch (error) {
    logger.error({ err: error, caseId }, "could not build the reopening form");
    res.status(500).json({ error: "The reopening form PDF could not be generated. Try again." });
    return;
  }
  const author = memberName(res);
  const name = `Reopening application (Form 102.1) — ${fields.clientName}.pdf`.slice(0, 200);
  const meta: PoaReopeningMeta = {
    kind: "poa-reopening",
    fields,
    createdAt: new Date().toISOString(),
  };
  const dataUrl = `data:application/pdf;base64,${Buffer.from(pdf).toString("base64")}`;
  // Re-saving the form replaces the earlier draft in place, so a signing link
  // already pointing at it keeps working.
  const existing = await DocumentModel.findOne({ tenantId, caseId: caseItem.id, "meta.kind": "poa-reopening" });
  if (existing) {
    existing.name = name;
    existing.type = "application/pdf";
    existing.size = pdf.byteLength;
    existing.dataUrl = dataUrl;
    existing.category = "filing";
    existing.uploadedBy = author;
    existing.meta = meta;
    await existing.save();
    res.json(plainDocument(existing.toObject() as any));
    return;
  }
  const doc = await DocumentModel.create({
    id: randomUUID(),
    tenantId,
    caseId: caseItem.id,
    name,
    type: "application/pdf",
    size: pdf.byteLength,
    dataUrl,
    category: "filing",
    uploadedBy: author,
    meta,
  });
  await addNote(
    tenantId,
    caseItem.id,
    `Reopening application (Form 102.1) prepared for ${fields.clientName}. Client signature requested next.`,
    author,
  );
  res.status(201).json(plainDocument(doc.toObject() as any));
});

router.get("/cases/:id/signature-requests", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = ListSignatureRequestsParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const requests = await SignatureRequestModel.find({ tenantId, caseId: parsed.data.id })
    .sort({ createdAt: -1 })
    .lean();
  const docIds = Array.from(new Set(requests.map((request) => request.documentId).filter((id): id is string => !!id)));
  const docs = docIds.length
    ? await DocumentModel.find({ tenantId, id: { $in: docIds } }).select("id name").lean()
    : [];
  const docNameById = new Map(docs.map((doc) => [doc.id, doc.name]));
  // Rows written before the retainer was attached by default still name the
  // file the client actually reads.
  const fallbackDoc = requests.some((request) => !request.documentId)
    ? await retainerDocumentFor(tenantId, parsed.data.id)
    : null;
  res.json(
    ListSignatureRequestsResponse.parse({
      data: requests.map((request) =>
        plainSignatureRequest(
          request,
          request.documentId ? docNameById.get(request.documentId) ?? null : fallbackDoc?.name ?? null,
        ),
      ),
    }),
  );
});

// ── Saved staff signatures ──────────────────────────────────────────────────
// A paralegal draws their signature once, saves it on the workspace, and then
// stamps it on a retainer by picking it instead of drawing it again.
const SIGNATURE_DATA_RE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const SIGNATURE_MAX_CHARS = 600_000;

router.get("/signatures", async (_req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const signatures = await SavedSignatureModel.find({ tenantId }).sort({ createdAt: -1 }).lean();
  res.json({
    data: signatures.map((sig) => ({
      id: sig.id,
      name: sig.name,
      dataUrl: sig.dataUrl,
      createdBy: sig.createdBy ?? null,
      createdAt: sig.createdAt,
    })),
  });
});

router.post("/signatures", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const body = (req.body ?? {}) as { name?: unknown; dataUrl?: unknown };
  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : "";
  const name = (typeof body.name === "string" ? body.name.trim() : "").slice(0, 80) || memberName(res);
  if (!SIGNATURE_DATA_RE.test(dataUrl)) {
    res.status(400).json({ error: "Signature must be a PNG or JPEG image" });
    return;
  }
  if (dataUrl.length > SIGNATURE_MAX_CHARS) {
    res.status(400).json({ error: "Signature image is too large" });
    return;
  }
  const createdBy = (res.locals.member as { id?: string } | undefined)?.id ?? null;
  const created = await SavedSignatureModel.create({ tenantId, name, dataUrl, createdBy });
  res.status(201).json({
    id: created.id,
    name: created.name,
    dataUrl: created.dataUrl,
    createdBy: created.createdBy,
    createdAt: created.createdAt,
  });
});

router.delete("/signatures/:signatureId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const result = await SavedSignatureModel.deleteOne({ tenantId, id: String(req.params.signatureId ?? "") });
  if (!result.deletedCount) {
    res.status(404).json({ error: "Signature not found" });
    return;
  }
  res.sendStatus(204);
});

router.post("/cases/:id/signature-requests", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = CreateSignatureRequestParams.safeParse(req.params);
  const parsed = CreateSignatureRequestBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const data = parsed.data;
  if (!data.documentId && !data.agreementText) {
    res.status(400).json({ error: "Provide a documentId or agreementText to sign" });
    return;
  }
  let documentName: string | null = null;
  let documentId: string | null = data.documentId || null;
  if (documentId) {
    const doc = await DocumentModel.findOne({ id: documentId, tenantId, caseId: caseItem.id }).lean();
    if (!doc) {
      res.status(404).json({ error: "Document not found" });
      return;
    }
    documentName = doc.name;
  } else {
    // A retainer typed from the template still refers to the retainer on file,
    // so the client is shown the paper rather than an empty panel.
    const retainer = await retainerDocumentFor(tenantId, caseItem.id);
    documentId = retainer?.id ?? null;
    documentName = retainer?.name ?? null;
  }
  const request = await SignatureRequestModel.create({
    id: randomUUID(),
    tenantId,
    caseId: caseItem.id,
    clientId: caseItem.clientId,
    title: data.title,
    documentId,
    agreementText: data.agreementText || null,
    status: "pending",
    token: randomToken(),
  });
  await createAuditNote(tenantId, caseItem.id, `Signature request sent — "${data.title}".`);
  res.status(201).json(CreateSignatureRequestResponse.parse(plainSignatureRequest(request.toObject() as any, documentName)));
});

router.delete("/cases/:id/signature-requests/:requestId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = DeleteSignatureRequestParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const removed = await SignatureRequestModel.findOneAndDelete({
    id: parsed.data.requestId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!removed) {
    res.status(404).json({ error: "Signature request not found" });
    return;
  }
  res.sendStatus(204);
});

// The office's own copy of what the client agreed to: the terms, the drawn
// signature and when it arrived. Kept off the list endpoint so a signed file
// does not drag a base64 image through every page load.
router.get("/cases/:id/signature-requests/:requestId", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const parsed = GetSignatureRecordParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: parsed.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const request = await SignatureRequestModel.findOne({
    id: parsed.data.requestId,
    caseId: parsed.data.id,
    tenantId,
  }).lean();
  if (!request) {
    res.status(404).json({ error: "Signature request not found" });
    return;
  }
  const [client, doc] = await Promise.all([
    ClientModel.findOne({ id: request.clientId, tenantId }).select("fullName").lean(),
    documentForSignatureRequest(request),
  ]);
  res.json(
    GetSignatureRecordResponse.parse({
      id: request.id,
      caseId: request.caseId,
      title: request.title,
      status: request.status,
      agreementText: request.agreementText ?? null,
      documentId: doc?.id ?? null,
      documentName: doc?.name ?? null,
      signerName: request.signerName ?? null,
      signatureData: request.signatureData ?? null,
      consentGiven: request.consentGiven ?? false,
      signedAt: request.signedAt ?? null,
      sentAt: request.sentAt ?? null,
      createdAt: request.createdAt,
      clientName: client?.fullName ?? "Unknown",
      caseNumber: caseItem.caseNumber,
    }),
  );
});

// "Send the retainer" is the step the office actually performs, so it lives
// here rather than being a copy-link chore. When mail is not set up the answer
// still carries the link, and the screen falls back to copying it.
router.post("/cases/:id/signature-requests/:requestId/send", async (req, res): Promise<void> => {
  const tenantId = tenantOf(res);
  const params = SendSignatureRequestParams.safeParse(req.params);
  const parsed = SendSignatureRequestBody.safeParse(req.body ?? {});
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const caseItem = await CaseModel.findOne({ id: params.data.id, tenantId }).lean();
  if (!caseItem) {
    res.status(404).json({ error: "Case not found" });
    return;
  }
  const request = await SignatureRequestModel.findOne({
    id: params.data.requestId,
    caseId: params.data.id,
    tenantId,
  }).lean();
  if (!request) {
    res.status(404).json({ error: "Signature request not found" });
    return;
  }
  if (request.status === "signed") {
    res.status(409).json({ error: "This request is already signed" });
    return;
  }
  const host = req.get("host") ?? "localhost";
  const proto = (req.get("x-forwarded-proto") ?? req.protocol ?? "http").split(",")[0].trim();
  const link = `${proto}://${host}/sign/${request.token}`;
  const client = await ClientModel.findOne({ id: request.clientId, tenantId }).select("fullName email").lean();
  const to = parsed.data.email?.trim() || client?.email || "";
  if (!to) {
    res.json(SendSignatureRequestResponse.parse({ sent: false, to: null, reason: "no_client_email", link }));
    return;
  }
  if (!isEmailConfigured()) {
    res.json(SendSignatureRequestResponse.parse({ sent: false, to, reason: "not_configured", link }));
    return;
  }
  const [org, doc] = await Promise.all([
    OrganizationModel.findOne({ id: tenantId }).select("name").lean(),
    request.documentId ? DocumentModel.findOne({ id: request.documentId, tenantId }).select("name").lean() : null,
  ]);
  const firmName = org?.name && !/^docketline/i.test(org.name) ? org.name : FIRM_NAME;
  const result = await sendEmail({
    to,
    subject: `${request.title} — signature requested`,
    text: `Hello ${client?.fullName ?? "there"},\n\n${firmName} has prepared "${request.title}" for case #${caseItem.caseNumber} and needs your signature.\n\nOpen your private signing page:\n${link}\n\nThis link is personal to you — please don't forward it.\n\n${FIRM_SIGNATURE_TEXT}`,
    html: signatureRequestEmailHtml({
      clientName: client?.fullName ?? "there",
      firmName,
      title: request.title,
      caseNumber: caseItem.caseNumber,
      ticketNumber: caseItem.ticketNumber ?? null,
      documentName: doc?.name ?? null,
      url: link,
      logoUrl: firmLogoUrl(`${proto}://${host}`),
    }),
  });
  if (!result.ok) {
    res.json(SendSignatureRequestResponse.parse({ sent: false, to, reason: "send_failed", link }));
    return;
  }
  await SignatureRequestModel.updateOne({ id: request.id }, { $set: { sentAt: new Date() }, $inc: { sendCount: 1 } });
  await createAuditNote(tenantId, caseItem.id, `Signature link emailed to ${to} — "${request.title}".`);
  res.json(SendSignatureRequestResponse.parse({ sent: true, to, reason: null, link }));
});

// --- Public routes (token-authenticated) --------------------------------------

publicRouter.get("/calendar/:token/feed.ics", async (req, res): Promise<void> => {
  const parsed = GetCalendarFeedFileParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const org = await OrganizationModel.findOne({ calendarToken: parsed.data.token }).lean();
  if (!org) {
    res.status(404).json({ error: "Calendar not found" });
    return;
  }
  const ics = await buildWorkspaceCalendar(org.id);
  res
    .type("text/calendar")
    .set("Content-Disposition", 'inline; filename="docketline.ics"')
    .send(ics);
});

publicRouter.get("/portal/:token", async (req, res): Promise<void> => {
  const parsed = GetPortalViewParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOne({
    portalToken: parsed.data.token,
    isDeleted: { $ne: true },
  }).lean();
  if (!client) {
    res.status(404).json({ error: "Portal link not found" });
    return;
  }
  const tenantId = client.tenantId;
  // The office day, not the server's — "next appearance" must not slip a day
  // when the API happens to run in UTC.
  const firmsToday = firmDay(new Date());
  const cases = await CaseModel.find({ tenantId, clientId: client.id, isDeleted: false })
    .sort({ caseNumber: 1 })
    .lean();
  const caseIds = cases.map((caseItem) => caseItem.id);
  const caseById = new Map(cases.map((caseItem) => [caseItem.id, caseItem]));
  // An empty $in matches nothing, so no branching is needed for new clients.
  const [courtDates, payments, documents, clientNotes, invoices, appointments, organization] = await Promise.all([
    CourtDateModel.find({ tenantId, caseId: { $in: caseIds } }).sort({ date: -1 }).lean(),
    PaymentModel.find({ tenantId, caseId: { $in: caseIds } }).sort({ date: -1 }).lean(),
    DocumentModel.find({ tenantId, caseId: { $in: caseIds } })
      .select("-dataUrl")
      .sort({ uploadedAt: -1 })
      .lean(),
    NoteModel.find({ tenantId, caseId: { $in: caseIds }, clientVisible: true })
      .sort({ createdAt: -1 })
      .lean(),
    // Drafts and voids are the firm's working paper. A client sees the invoices
    // that were actually issued to them, and whether they have been paid.
    InvoiceModel.find({ tenantId, clientId: client.id, isDeleted: false, status: { $in: ["sent", "paid"] } })
      .sort({ issueDate: -1, invoiceNumber: -1 })
      .lean(),
    // Only what is still ahead: a client needs the next call or appearance, not
    // last month's diary. Court dates are mirrored here, carrying their venue.
    AppointmentModel.find({
      tenantId,
      isDeleted: { $ne: true },
      status: { $ne: "cancelled" },
      startAt: { $gte: utcDayStart(firmsToday) },
      $or: [{ clientId: client.id }, { caseId: { $in: caseIds } }],
    })
      .sort({ startAt: 1 })
      .limit(40)
      .lean(),
    OrganizationModel.findOne({ id: tenantId }).select("name").lean(),
  ]);

  // One diary for the whole portal: court dates and booked appointments in the
  // order they will actually happen, so "what is next" is never a guess.
  const agenda = [
    ...courtDates
      .filter((courtDate) => courtDate.date >= firmsToday && caseById.has(courtDate.caseId))
      .map((courtDate) => {
        const caseItem = caseById.get(courtDate.caseId)!;
        // A date with a time is called for that time on the office clock, so the
        // client's diary can put it beside their other appointments.
        const startAt = courtDate.time ? firmInstant(courtDate.date, courtDate.time) : null;
        return {
          id: `court-${courtDate.id}`,
          kind: "court" as const,
          date: courtDate.date,
          startAt,
          title: caseItem.hearingType ?? "Court appearance",
          type: "Court Appearance",
          location: [courtDate.court ?? caseItem.courtLocation, courtDate.roomNumber ?? caseItem.courtRoomNumber].filter(Boolean).map((part, index) => (index === 1 ? `Room ${part}` : part)).join(" · ") || null,
          caseId: courtDate.caseId,
          caseNumber: caseItem.caseNumber,
        };
      }),
    ...appointments
      .filter((appointment) => !appointment.courtDateId)
      .map((appointment) => ({
        id: appointment.id,
        kind: "appointment" as const,
        date: firmDay(new Date(appointment.startAt)),
        startAt: appointment.startAt as Date | null,
        title: appointment.title,
        type: appointment.type,
        location: appointment.location ?? null,
        caseId: appointment.caseId ?? null,
        caseNumber: appointment.caseId ? caseById.get(appointment.caseId)?.caseNumber ?? null : null,
      })),
  ]
    .filter((item) => item.date >= firmsToday)
    .sort((a, b) =>
      a.date === b.date
        ? (a.startAt?.getTime() ?? 0) - (b.startAt?.getTime() ?? 0)
        : a.date.localeCompare(b.date),
    )
    .slice(0, 12);

  // Every figure here comes from the same netting the firm's own screens use.
  const summary = cases.reduce(
    (acc, caseItem) => {
      const totals = caseTotals(caseItem, payments.filter((payment) => payment.caseId === caseItem.id) as any);
      // Only files with a signed retainer are our clients: their fee and
      // receipts count here; payments on unsigned leads are not revenue yet.
      if (totals.retained) {
        acc.totalOwed += totals.totalOwed;
        acc.amountReceived += totals.amountReceived;
      }
      acc.balanceOwing += totals.balanceOwing;
      acc.creditBalance += totals.creditBalance;
      return acc;
    },
    { files: cases.length, totalOwed: 0, amountReceived: 0, balanceOwing: 0, creditBalance: 0 },
  );

  res.json(
    GetPortalViewResponse.parse({
      clientName: client.fullName,
      // The details the office holds, so the client can spot an old phone
      // number before a court date is missed over it.
      clientEmail: client.email ?? null,
      clientPhone: client.phone ?? null,
      firmName: organization?.name ?? null,
      generatedAt: new Date(),
      today: firmsToday,
      summary,
      agenda,
      invoices: invoices
        .filter((invoice) => !invoice.caseId || caseById.has(invoice.caseId))
        .map((invoice) => ({
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          caseId: invoice.caseId ?? null,
          caseNumber: invoice.caseId ? caseById.get(invoice.caseId)?.caseNumber ?? null : null,
          status: invoice.status,
          issueDate: invoice.issueDate,
          dueDate: invoice.dueDate,
          total: Number(invoice.total),
          paidAt: invoice.paidAt ?? null,
          items: (invoice.items ?? []).map((item) => ({
            description: item.description,
            quantity: Number(item.quantity),
            unitPrice: Number(item.unitPrice),
            amount: Number(item.amount),
          })),
        })),
      cases: cases.map((caseItem) => {
        const casePayments = payments.filter((payment) => payment.caseId === caseItem.id);
        // Same netting as the firm's screens (fee + disbursements, voids dropped,
        // refunds subtracted). A client must never see a different number from
        // the one on their file.
        const totals = caseTotals(caseItem, casePayments as any);
        return {
          id: caseItem.id,
          caseNumber: caseItem.caseNumber,
          status: caseItem.status,
          ticketNumber: caseItem.ticketNumber ?? null,
          offenceDescription: caseItem.offenceDescription ?? null,
          offenceDate: caseItem.offenceDate,
          // Where and by whom the charge was laid: what a client is asked about
          // at the counter, and what they need to find their own paperwork.
          offenceLocation: caseItem.offenceLocation ?? null,
          citationIssuingAgency: caseItem.citationIssuingAgency ?? null,
          officerName: caseItem.officerName ?? null,
          totalFee: Number(caseItem.totalFee),
          totalOwed: totals.totalOwed,
          amountReceived: totals.amountReceived,
          balanceOwing: totals.balanceOwing,
          creditBalance: totals.creditBalance,
          // The facts a client is asked about (venue, court file, who is
          // handling the matter) plus the outcome once the file is decided.
          intakeDate: caseItem.intakeDate ?? null,
          responseDeadline: caseItem.responseDeadline ?? null,
          courtLocation: caseItem.courtLocation ?? null,
          courtRoomNumber: caseItem.courtRoomNumber ?? null,
          courtFileNumber: caseItem.courtFileNumber ?? null,
          hearingType: caseItem.hearingType ?? null,
          assignedTo: caseItem.assignedTo ?? null,
          closedDate: caseItem.closedDate ?? null,
          outcome: caseItem.outcome ?? null,
          reducedCharge: caseItem.reducedCharge ?? null,
          courtFineAmount: caseItem.courtFineAmount ?? null,
          demeritPoints: caseItem.demeritPoints ?? null,
          licenceSuspended: caseItem.licenceSuspended ?? null,
          suspensionDays: caseItem.suspensionDays ?? null,
          courtDates: courtDates
            .filter((courtDate) => courtDate.caseId === caseItem.id)
            .map((courtDate) => ({
              date: courtDate.date,
              time: courtDate.time ?? null,
              court: courtDate.court ?? null,
              roomNumber: courtDate.roomNumber ?? null,
              outcome: courtDate.outcome ?? null,
            })),
          updates: clientNotes
            .filter((note) => note.caseId === caseItem.id)
            .map((note) => ({ text: note.text, author: note.author ?? null, createdAt: note.createdAt })),
          // Voided rows are internal: the client sees the receipt that stands,
          // and a refund appears as the credit it is rather than as income.
          payments: casePayments
            .filter((payment) => !payment.isVoided)
            .map((payment) => ({
              receiptNumber: payment.receiptNumber ?? null,
              amount: Number(payment.amount),
              date: payment.date,
              method: payment.method ?? null,
              note: payment.note ?? null,
              isRefund: Boolean(payment.isRefund),
            })),
          documents: documents
            .filter((doc) => doc.caseId === caseItem.id)
            .map((doc) => ({
              id: doc.id,
              caseId: doc.caseId,
              name: doc.name,
              type: doc.type ?? null,
              size: doc.size,
              uploadedAt: doc.uploadedAt,
              category: documentCategoryOf(doc),
            })),
        };
      }),
    }),
  );
});

publicRouter.get("/portal/:token/documents/:documentId", async (req, res): Promise<void> => {
  const parsed = DownloadPortalDocumentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOne({
    portalToken: parsed.data.token,
    isDeleted: { $ne: true },
  }).lean();
  if (!client) {
    res.status(404).json({ error: "Portal link not found" });
    return;
  }
  const clientCases = await CaseModel.find({ tenantId: client.tenantId, clientId: client.id })
    .select("id")
    .lean();
  const caseIds = new Set(clientCases.map((caseItem) => caseItem.id));
  const doc = await DocumentModel.findOne({ id: parsed.data.documentId, tenantId: client.tenantId }).lean();
  if (!doc || !caseIds.has(doc.caseId)) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  res.json(
    DownloadPortalDocumentResponse.parse({
      id: doc.id,
      caseId: doc.caseId,
      name: doc.name,
      type: doc.type ?? null,
      size: doc.size,
      uploadedAt: doc.uploadedAt,
      dataUrl: doc.dataUrl,
    }),
  );
});

publicRouter.get("/portal/:token/documents/:documentId/data", async (req, res): Promise<void> => {
  const parsed = DownloadPortalDocumentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const client = await ClientModel.findOne({ portalToken: parsed.data.token, isDeleted: { $ne: true } }).lean();
  if (!client) {
    res.status(404).json({ error: "Portal link not found" });
    return;
  }
  const clientCases = await CaseModel.find({ tenantId: client.tenantId, clientId: client.id })
    .select("id")
    .lean();
  const doc = await DocumentModel.findOne({ id: parsed.data.documentId, tenantId: client.tenantId })
    .select("caseId dataUrl")
    .lean();
  if (!doc || !clientCases.some((caseItem) => caseItem.id === doc.caseId)) {
    res.status(404).json({ error: "Document not found" });
    return;
  }
  const total = doc.dataUrl.length;
  const offset = Math.min(Math.max(0, intParam(req.query.offset) - (intParam(req.query.offset) % 4)), Math.max(0, total - 1));
  const data = doc.dataUrl.slice(offset, offset + READ_PIECE_CHARS);
  const nextOffset = offset + data.length < total ? offset + data.length : null;
  res.json({ offset, nextOffset, total, data });
});

publicRouter.get("/sign/:token", async (req, res): Promise<void> => {
  const parsed = GetSignatureRequestParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const request = await SignatureRequestModel.findOne({ token: parsed.data.token }).lean();
  if (!request) {
    res.status(404).json({ error: "Signature request not found" });
    return;
  }
  const [caseItem, client] = await Promise.all([
    CaseModel.findOne({ id: request.caseId }).lean(),
    ClientModel.findOne({ id: request.clientId }).lean(),
  ]);
  const doc = await documentForSignatureRequest(request);
  res.json(
    GetSignatureRequestResponse.parse({
      title: request.title,
      agreementText: request.agreementText ?? null,
      documentId: doc?.id ?? null,
      documentName: doc?.name ?? null,
      documentType: doc?.type ?? null,
      documentSize: doc?.size ?? null,
      status: request.status,
      caseNumber: caseItem?.caseNumber ?? 0,
      clientName: client?.fullName ?? "Unknown",
      signerName: request.signerName ?? null,
      signedAt: request.signedAt ?? null,
      createdAt: request.createdAt,
    }),
  );
});

// Serving the retainer under the signing token is what makes the page honest:
// the client can read the document they are about to sign, not just its name.
publicRouter.get("/sign/:token/document", async (req, res): Promise<void> => {
  const parsed = GetSignatureDocumentParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const request = await SignatureRequestModel.findOne({ token: parsed.data.token }).lean();
  if (!request) {
    res.status(404).json({ error: "No document attached to this request" });
    return;
  }
  const doc = await documentForSignatureRequest(request, true);
  if (!doc?.dataUrl) {
    res.status(404).json({ error: "No document attached to this request" });
    return;
  }
  // Retainers filed before the paralegal signature became automatic still carry
  // the blank line; stamp the saved signature on the way out so the client
  // always reads the signed page.
  let dataUrl = doc.dataUrl;
  let size = doc.size;
  const meta = doc.meta;
  if (meta?.kind === "retainer-template" && meta.fields && !meta.lawyerSignatureDataUrl) {
    const saved = await savedSignatureFor(request.tenantId, meta.fields.paralegalName);
    if (saved) {
      try {
        const pdf = await fillRetainerTemplate({
          fields: meta.fields,
          lawyerSignatureDataUrl: saved,
        });
        dataUrl = `data:application/pdf;base64,${Buffer.from(pdf).toString("base64")}`;
        size = pdf.byteLength;
      } catch (error) {
        logger.error({ err: error, documentId: doc.id }, "could not stamp the saved paralegal signature on a retainer");
      }
    }
  }
  res.json(
    GetSignatureDocumentResponse.parse({
      id: doc.id,
      caseId: doc.caseId,
      name: doc.name,
      type: doc.type ?? null,
      size,
      uploadedAt: doc.uploadedAt,
      dataUrl,
    }),
  );
});

publicRouter.post("/sign/:token", async (req, res): Promise<void> => {
  const params = SignSignatureRequestParams.safeParse(req.params);
  const parsed = SignSignatureRequestBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const request = await SignatureRequestModel.findOne({ token: params.data.token }).lean();
  if (!request) {
    res.status(404).json({ error: "Signature request not found" });
    return;
  }
  if (request.status === "signed") {
    res.status(409).json({ error: "This document has already been signed" });
    return;
  }
  // The pad sends a PNG data URL; anything much larger is not a signature.
  if (parsed.data.signatureData.length > 3_000_000) {
    res.status(413).json({ error: "Signature image is too large" });
    return;
  }
  const signedAt = new Date();
  const signerIp = req.ip ?? null;
  const signerUserAgent = req.header("user-agent") ?? null;
  await SignatureRequestModel.updateOne(
    { id: request.id },
    {
      $set: {
        status: "signed",
        signerName: parsed.data.signerName,
        signatureData: parsed.data.signatureData,
        consentGiven: parsed.data.consentGiven ?? false,
        signedAt,
        signerIp,
        signerUserAgent,
      },
    },
  );

  // Signing the retainer makes the file a client: stamp the signing day in the
  // firm's calendar unless a date is already recorded. A reopening application
  // (Form 102.1) is a court filing, not a retainer.
  const signingDoc = request.documentId
    ? await DocumentModel.findOne({ id: request.documentId, tenantId: request.tenantId })
        .select("meta")
        .lean()
    : null;
  if ((signingDoc as any)?.meta?.kind !== "poa-reopening") {
    await CaseModel.updateOne(
      {
        id: request.caseId,
        tenantId: request.tenantId,
        $or: [{ retainerSignedDate: null }, { retainerSignedDate: { $exists: false } }],
      },
      { $set: { retainerSignedDate: firmDay(signedAt) } },
    );
  }

  // File the signed copy before answering: a client should never be told the
  // retainer is signed while the office has no paper to show for it.
  try {
    const [caseItem, client, organization, sourceDoc] = await Promise.all([
      CaseModel.findOne({ id: request.caseId, tenantId: request.tenantId }).lean(),
      ClientModel.findOne({ id: request.clientId, tenantId: request.tenantId }).lean(),
      OrganizationModel.findOne({ id: request.tenantId }).lean(),
      documentForSignatureRequest(request, true),
    ]);
    let sourceBytes: Uint8Array | null = null;
    if (sourceDoc?.dataUrl?.includes(",")) {
      sourceBytes = Buffer.from(sourceDoc.dataUrl.slice(sourceDoc.dataUrl.indexOf(",") + 1), "base64");
    }
    // A retainer prepared from the firm's template carries its filled fields
    // and the paralegal's signature. Rebuild that same page with the client's
    // signature on the "SIGNATURE OF THE CLIENT" line before certifying it.
    if (sourceDoc?.meta?.kind === "retainer-template" && sourceDoc.meta.fields) {
      try {
        const lawyerSignatureDataUrl =
          sourceDoc.meta.lawyerSignatureDataUrl ??
          (await savedSignatureFor(request.tenantId, sourceDoc.meta.fields.paralegalName));
        sourceBytes = await fillRetainerTemplate({
          fields: sourceDoc.meta.fields,
          lawyerSignatureDataUrl,
          clientSignatureDataUrl: parsed.data.signatureData,
        });
      } catch (error) {
        logger.error({ err: error, requestId: request.id }, "could not stamp the client signature on the retainer template");
      }
    }
    // A reopening application (Form 102.1) is rebuilt with the defendant's
    // drawn signature on the signature line, and that page is the signed copy.
    let reopeningSigned: Uint8Array | null = null;
    if (sourceDoc?.meta?.kind === "poa-reopening" && sourceDoc.meta.fields) {
      try {
        reopeningSigned = await fillPoaReopeningForm({
          fields: sourceDoc.meta.fields,
          clientSignatureDataUrl: parsed.data.signatureData,
        });
      } catch (error) {
        logger.error({ err: error, requestId: request.id }, "could not stamp the client signature on the reopening form");
      }
    }
    const signedAtLabel = `${new Intl.DateTimeFormat("en-CA", {
      timeZone: FIRM_TZ,
      dateStyle: "long",
      timeStyle: "short",
    }).format(signedAt)} (${FIRM_TZ})`;
    let pdf: Uint8Array;
    let fileCategory = "retainer";
    if (reopeningSigned) {
      pdf = reopeningSigned;
      fileCategory = "filing";
    } else {
      pdf = await buildSignedRetainerPdf({
      firmName: organization?.name ?? "Docketline",
      title: request.title,
      agreementText: request.agreementText ?? null,
      clientName: client?.fullName ?? "Client",
      clientEmail: client?.email ?? null,
      clientPhone: client?.phone ?? null,
      caseNumber: caseItem?.caseNumber ?? 0,
      ticketNumber: caseItem?.ticketNumber ?? null,
      courtLocation: caseItem?.courtLocation ?? null,
      statuteCode: caseItem?.statuteCode ?? null,
      offenceDescription: caseItem?.offenceDescription ?? null,
      totalFee: caseItem?.totalFee ?? null,
      retainerAmount: caseItem?.retainerAmount ?? null,
      signerName: parsed.data.signerName,
      signatureDataUrl: parsed.data.signatureData,
      consentGiven: parsed.data.consentGiven ?? false,
      signedAt,
      signedAtLabel,
      requestId: request.id,
      sentCount: request.sendCount ?? 0,
      signerIp,
      signerUserAgent,
      sourceDocument:
        sourceDoc && sourceBytes
          ? { name: sourceDoc.name, type: sourceDoc.type ?? null, bytes: sourceBytes }
          : null,
      });
    }
    // A readable, dated name means the register shows the paper without opening it.
    const fileName = `${request.title} — signed ${firmDay(signedAt)}.pdf`;
    const filed = await DocumentModel.findOneAndUpdate(
      { tenantId: request.tenantId, caseId: request.caseId, name: fileName },
      {
        $set: {
          name: fileName,
          type: "application/pdf",
          size: pdf.byteLength,
          dataUrl: `data:application/pdf;base64,${Buffer.from(pdf).toString("base64")}`,
          category: fileCategory,
          uploadedBy: "Client e-signature",
          uploadedAt: signedAt,
          meta: null,
        },
        $setOnInsert: { id: randomUUID(), tenantId: request.tenantId, caseId: request.caseId },
      },
      { new: true, upsert: true, lean: true },
    );
    await SignatureRequestModel.updateOne(
      { id: request.id },
      { $set: { signedDocumentId: filed?.id ?? null } },
    );
    await addNote(
      request.tenantId,
      request.caseId,
      `Signature received — "${request.title}" signed by ${parsed.data.signerName}. Signed copy filed on the case under ${fileCategory === "filing" ? "Filing / NOI" : "Retainer"}.`,
      "Portal",
    );
  } catch (error) {
    logger.error({ err: error, requestId: request.id }, "could not file the signed retainer");
    await addNote(
      request.tenantId,
      request.caseId,
      `Signature received — "${request.title}" signed by ${parsed.data.signerName}. The signed PDF could not be generated; attach the signed copy manually.`,
      "Portal",
    );
  }
  res.sendStatus(204);
});

export default router;
export { publicRouter };