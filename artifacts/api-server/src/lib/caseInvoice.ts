import { randomUUID } from "node:crypto";
import { CaseModel, CounterModel, InvoiceModel, PaymentModel } from "@workspace/db";
import { caseTickets, caseTotals } from "./traffic";

/** Date-only string (YYYY-MM-DD) in local time — invoice dates are calendar days. */
function todayStr(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function addDays(day: string, days: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const money = (value: number) => `$${value.toFixed(2)}`;

/** Workspace-wide invoice numbering. Shared so every path draws the same series. */
export async function getNextInvoiceNumber(tenantId: string): Promise<number> {
  const counter = await CounterModel.findOneAndUpdate(
    { key: `invoiceNumber:${tenantId}` },
    { $inc: { value: 1 } },
    { upsert: true, new: true },
  ).lean();
  return counter!.value;
}

export type CaseInvoiceResult = {
  invoiceId: string;
  invoiceNumber: number;
  status: string;
  created: boolean;
};

/**
 * A payment makes paper. When money lands on a case, the client is owed an
 * invoice for the whole file — not a receipt for the slice that arrived — so the
 * invoice is opened from the case fee (plus disbursements) the first time a
 * payment is recorded, and settled once the balance clears. A case that already
 * has an open invoice keeps it: settling it is enough, a second invoice would
 * double-count the same fee in the register.
 */
export async function invoiceForCasePayment(
  tenantId: string,
  caseId: string,
  paymentId?: string | null,
): Promise<CaseInvoiceResult | null> {
  const caseDoc = await CaseModel.findOne({ id: caseId, tenantId, isDeleted: { $ne: true } }).lean();
  if (!caseDoc) return null;

  const payments = await PaymentModel.find({ tenantId, caseId })
    .select("id amount date isVoided isRefund receiptNumber")
    .lean();
  const totals = caseTotals(caseDoc, payments);
  const settled = totals.balanceOwing <= 0.005;

  const existing = await InvoiceModel.findOne({
    tenantId,
    caseId,
    isDeleted: { $ne: true },
    status: { $ne: "void" },
  })
    .sort({ invoiceNumber: -1 })
    .lean();

  if (existing) {
    if (settled && existing.status !== "paid") {
      const $set: Record<string, unknown> = {
        status: "paid",
        paidAt: todayStr(),
        sentAt: existing.sentAt ?? todayStr(),
        updatedAt: new Date(),
      };
      if (paymentId) $set.paymentId = paymentId;
      await InvoiceModel.updateOne({ id: existing.id, tenantId }, { $set });
      return { invoiceId: existing.id, invoiceNumber: existing.invoiceNumber, status: "paid", created: false };
    }
    return {
      invoiceId: existing.id,
      invoiceNumber: existing.invoiceNumber,
      status: existing.status,
      created: false,
    };
  }

  const fee = Number(caseDoc.totalFee ?? 0);
  const disbursements = Number(caseDoc.disbursements ?? 0);
  if (fee + disbursements <= 0) return null;

  // One case can hold several tickets. The invoice is for the matter, so name
  // the count when there is more than one and the single ticket otherwise.
  const caseTicketRows = caseTickets(caseDoc);
  const label = caseTicketRows.length > 1
    ? `case #${caseDoc.caseNumber} (${caseTicketRows.length} tickets)`
    : caseTicketRows[0]?.ticketNumber
      ? `case #${caseDoc.caseNumber} (ticket ${caseTicketRows[0].ticketNumber})`
      : `case #${caseDoc.caseNumber}`;
  const lines = [
    {
      id: randomUUID(),
      description: `Legal fees — ${label}`,
      quantity: 1,
      unitPrice: fee,
      amount: Math.round(fee * 100) / 100,
    },
  ];
  if (disbursements > 0) {
    lines.push({
      id: randomUUID(),
      description: `Disbursements — ${label}`,
      quantity: 1,
      unitPrice: disbursements,
      amount: Math.round(disbursements * 100) / 100,
    });
  }
  const subtotal = Math.round(lines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100;

  const receipts = payments
    .filter((payment) => !payment.isVoided && !payment.isRefund)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map((payment) => `${payment.receiptNumber ?? "receipt"} ${money(Number(payment.amount))}`);
  const notes = [
    receipts.length ? `Received on account: ${receipts.join(", ")}.` : null,
    totals.balanceOwing > 0.005 ? `Balance owing: ${money(totals.balanceOwing)}.` : `Paid in full — thank you.`,
  ]
    .filter(Boolean)
    .join(" ");

  const issueDate = todayStr();
  const invoiceNumber = await getNextInvoiceNumber(tenantId);
  const invoice = await InvoiceModel.create({
    id: randomUUID(),
    tenantId,
    invoiceNumber,
    clientId: caseDoc.clientId,
    caseId,
    // The client is holding paper the office actually issued, so it is never a draft.
    status: settled ? "paid" : "sent",
    issueDate,
    dueDate: addDays(issueDate, 30),
    items: lines,
    subtotal,
    taxRate: 0,
    taxAmount: 0,
    total: subtotal,
    notes,
    sentAt: issueDate,
    paidAt: settled ? issueDate : null,
    paymentId: settled ? paymentId ?? null : null,
  });

  return {
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    created: true,
  };
}

/**
 * Money taken back (void or refund) un-settles the invoice it settled, so the
 * register never claims an invoice is paid after its receipt is gone.
 */
export async function reconcileCaseInvoice(tenantId: string, caseId: string): Promise<void> {
  const caseDoc = await CaseModel.findOne({ id: caseId, tenantId }).lean();
  if (!caseDoc) return;
  const payments = await PaymentModel.find({ tenantId, caseId }).select("amount isVoided isRefund").lean();
  const totals = caseTotals(caseDoc, payments);
  if (totals.balanceOwing <= 0.005) return;

  await InvoiceModel.updateMany(
    { tenantId, caseId, status: "paid" },
    { $set: { status: "sent", paidAt: null, paymentId: null, updatedAt: new Date() } },
  );
}

