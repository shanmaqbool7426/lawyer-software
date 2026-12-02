import { FIRM_NAME, FIRM_PAYMENTS_EMAIL, FIRM_PHONE } from './brand';

/**
 * Handing paper to a client happens on WhatsApp as often as by email, so the
 * wording and the link are built in one place: the office clicks once and the
 * message is already written, with only the send button left to press.
 */
export function invoiceTag(invoiceNumber: number): string {
  return `INV-${String(invoiceNumber).padStart(4, '0')}`;
}

export function money(value: number): string {
  return `$${Number(value).toFixed(2)}`;
}

export type InvoiceShareInput = {
  clientName: string;
  invoiceNumber: number;
  total: number;
  dueDate?: string | null;
  /** What is still owed after the payment that opened this invoice, when known. */
  balanceOwing?: number | null;
  /** Receipt issued alongside the invoice, when the message follows a payment. */
  receiptNumber?: string | null;
};

export function invoiceShareMessage(input: InvoiceShareInput): string {
  const lines = [`Hi ${input.clientName},`, ''];

  if (input.receiptNumber) {
    lines.push(
      `Thank you — we have recorded your payment (receipt ${input.receiptNumber}).`,
      `Invoice ${invoiceTag(input.invoiceNumber)} from ${FIRM_NAME} is attached to your file:`,
    );
  } else {
    lines.push(`Invoice ${invoiceTag(input.invoiceNumber)} from ${FIRM_NAME} is ready:`);
  }

  lines.push(`Total: ${money(input.total)} CAD`);
  if (input.dueDate) lines.push(`Due date: ${input.dueDate}`);
  if (input.balanceOwing !== undefined && input.balanceOwing !== null) {
    lines.push(
      input.balanceOwing > 0.005
        ? `Balance owing: ${money(input.balanceOwing)} CAD`
        : 'Paid in full — thank you.',
    );
  }

  lines.push(
    '',
    `Pay by e-transfer: ${FIRM_PAYMENTS_EMAIL}`,
    '',
    `${FIRM_NAME} · ${FIRM_PHONE}`,
  );
  return lines.join('\n');
}

/**
 * wa.me link. A 10-digit North American number is treated as Canadian; longer
 * numbers are used as dialled. Without a usable number WhatsApp opens its own
 * contact picker, which is still a one-click share.
 */
export function whatsappShareUrl(message: string, phone?: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const to = digits.length === 10 ? `1${digits}` : digits.length > 10 ? digits : '';
  return `https://wa.me/${to}?text=${encodeURIComponent(message)}`;
}
