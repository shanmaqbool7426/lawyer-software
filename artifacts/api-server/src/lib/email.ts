import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { logger } from "./logger";

/**
 * Transactional email for portal links, retainers, invoices and client updates.
 *
 * Two providers are supported; the first one configured wins:
 *
 * 1. Gmail SMTP (nodemailer) — sends through Google's own servers, so mail
 *    genuinely comes from the Gmail address and lands in customer inboxes.
 *    Requires an App Password (regular passwords are rejected by Google):
 *
 *      GMAIL_USER           e.g. bridgelegal2@gmail.com
 *      GMAIL_APP_PASSWORD   16-char app password from myaccount.google.com/apppasswords
 *      EMAIL_FROM           optional display override, defaults to "Bridge Legal Services" <GMAIL_USER>
 *
 *    Free limit: ~500 emails/day (Google's own sending cap).
 *
 * 2. Resend REST API (https://resend.com) — free tier 100 emails/day. Note the
 *    sandbox sender can only reach the Resend account owner until a custom
 *    domain is verified:
 *
 *      RESEND_API_KEY       API key from resend.com
 *      EMAIL_FROM           optional, defaults to the sandbox sender
 *
 * When no provider is configured every send fails soft with reason
 * "not_configured" so the app keeps working and callers can surface a
 * "copy the link instead" fallback.
 */

export type EmailSendResult = { ok: true; id: string } | { ok: false; reason: string };

/** The office that owns every outgoing email; the software's name never appears. */
export const FIRM_NAME = "Bridge Legal Services";
export const FIRM_TAGLINE = "Licensed Paralegal Representation · Ontario";
const FIRM_LOGO_PATH = "/bridge-legal-seal.png";
/** Used only when a caller cannot supply the request origin. */
const DEFAULT_APP_ORIGIN = "https://lawyer-software-nine.vercel.app";

/** Absolute URL of the round firm seal, shown at the top of every email. */
export function firmLogoUrl(appBase?: string | null): string {
  const base = (appBase || process.env.APP_BASE_URL || DEFAULT_APP_ORIGIN).replace(/\/+$/, "");
  return `${base}${FIRM_LOGO_PATH}`;
}

/** Plain-text signature, appended to the text part of every transactional email. */
export const FIRM_SIGNATURE_TEXT = [
  "Mukhtar Ahmad (CEO)",
  "Member Law Society of Ontario Canada. (LSO)",
  "Member Canadian Association of Professional Immigration Consultant. (CAPIC)",
  "Notary Public Ontario Canada",
  "Commissioner of Oaths. Ontario Canada",
  "",
  FIRM_NAME,
  "207-2428 Islington Ave Toronto ON. M9W 3X8",
  "416-876-4305",
].join("\n");

let gmailTransport: Transporter | null = null;

function getGmailTransport(): Transporter | null {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  if (!gmailTransport) {
    gmailTransport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass },
    });
  }
  return gmailTransport;
}

export function isEmailConfigured(): boolean {
  return !!getGmailTransport() || !!process.env.RESEND_API_KEY;
}

export async function sendEmail(payload: {
  to: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<EmailSendResult> {
  const transporter = getGmailTransport();
  if (transporter) {
    const user = process.env.GMAIL_USER as string;
    const from = process.env.EMAIL_FROM || `"${FIRM_NAME}" <${user}>`;
    try {
      const info = await transporter.sendMail({
        from,
        to: payload.to,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });
      logger.info({ to: payload.to, id: info.messageId, provider: "gmail" }, "email sent");
      return { ok: true, id: info.messageId ?? "sent" };
    } catch (err) {
      logger.warn({ err, to: payload.to }, "gmail send failed");
      return { ok: false, reason: err instanceof Error ? err.message : "gmail_error" };
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    logger.warn({ to: payload.to }, "email skipped: no email provider is configured");
    return { ok: false, reason: "not_configured" };
  }
  const from = process.env.EMAIL_FROM || `${FIRM_NAME} <onboarding@resend.dev>`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: payload.to,
        subject: payload.subject,
        html: payload.html,
        ...(payload.text ? { text: payload.text } : {}),
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      logger.warn({ status: response.status, to: payload.to }, "resend request failed");
      return { ok: false, reason: `resend_${response.status}${detail ? `: ${detail.slice(0, 160)}` : ""}` };
    }
    const data = (await response.json().catch(() => ({}))) as { id?: string };
    logger.info({ to: payload.to, id: data.id, provider: "resend" }, "email sent");
    return { ok: true, id: data.id ?? "sent" };
  } catch (err) {
    logger.warn({ err, to: payload.to }, "email send threw");
    return { ok: false, reason: err instanceof Error ? err.message : "network_error" };
  }
}

const escapeHtml = (v: string) =>
  v.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] as string));

/** Signature block shared by every client-facing email. */
function signatureBlockHtml(): string {
  return `<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;margin:26px 0 0;border-top:1px solid #e6dcc4;">
        <tr>
          <td style="padding:14px 0 0;font-size:14px;font-weight:700;color:#0B1628;font-family:Georgia,'Times New Roman',serif;">Mukhtar Ahmad <span style="font-weight:400;color:#905D00;font-size:13px;">(CEO)</span></td>
        </tr>
        <tr>
          <td style="padding:6px 0 0;font-size:11px;color:#5b6b7c;line-height:1.7;">
            Member Law Society of Ontario Canada. (LSO)<br>
            Member Canadian Association of Professional Immigration Consultant. (CAPIC)<br>
            Notary Public Ontario Canada<br>
            Commissioner of Oaths. Ontario Canada
          </td>
        </tr>
        <tr>
          <td style="padding:12px 0 0;font-size:12px;font-weight:700;letter-spacing:.03em;color:#0B1628;">${FIRM_NAME}</td>
        </tr>
        <tr>
          <td style="padding:2px 0 0;font-size:11px;color:#5b6b7c;line-height:1.7;">
            207-2428 Islington Ave Toronto ON. M9W 3X8<br>
            <a href="tel:+14168764305" style="color:#0B1628;text-decoration:none;font-weight:700;">416-876-4305</a>
          </td>
        </tr>
      </table>`;
}

/**
 * Shared shell: navy letterhead with the gold seal, white body, signature
 * block and a quiet footer. Inline styles only — email clients ignore <style>.
 */
function brandedEmailHtml(payload: {
  preheader?: string;
  firmName?: string;
  logoUrl?: string | null;
  body: string;
  footerNote?: string;
}): string {
  const firmName = payload.firmName || FIRM_NAME;
  const logoUrl = payload.logoUrl || null;
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(firmName)} seal" width="46" height="46" style="display:block;width:46px;height:46px;border-radius:50%;border:2px solid #E0AF3B;background:#000000;" />`
    : "";
  const preheader = payload.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(payload.preheader)}</div>`
    : "";
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f1f3f6;">
  ${preheader}
  <div style="max-width:600px;margin:0 auto;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#0B1628;">
    <div style="background:#0B1628;color:#ffffff;padding:20px 24px;border-radius:12px 12px 0 0;border-bottom:3px solid #E0AF3B;">
      <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;">
        <tr>
          ${logo ? `<td style="width:46px;vertical-align:middle;padding-right:14px;">${logo}</td>` : ""}
          <td style="vertical-align:middle;">
            <div style="font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#F3D27A;line-height:1.2;">${escapeHtml(firmName)}</div>
            <div style="font-size:10px;color:#E0AF3B;letter-spacing:.16em;text-transform:uppercase;margin-top:4px;">${FIRM_TAGLINE}</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="background:#ffffff;padding:28px 24px;border:1px solid #e2e7ee;border-top:none;border-radius:0 0 12px 12px;">
      ${payload.body}
      ${signatureBlockHtml()}
    </div>
    <p style="margin:16px 4px 0;font-size:11px;color:#8593a3;line-height:1.6;">${payload.footerNote ? `${payload.footerNote} ` : ""}${escapeHtml(FIRM_NAME)} · 207-2428 Islington Ave, Toronto, ON M9W 3X8 · 416-876-4305. This message is confidential and intended only for the named recipient; if it reached you by mistake, please delete it.</p>
  </div>
</body>
</html>`;
}

/** Brand the invoice email. */
export function invoiceEmailHtml(payload: {
  clientName: string;
  invoiceNumber: string;
  total: number;
  issueDate: string;
  dueDate: string;
  items: Array<{ description: string; quantity: number; amount: number }>;
  portalUrl?: string | null;
  /** Letterhead identity — the firm's own name, not the software's. */
  firmName?: string;
  /** Absolute URL of the firm's seal, shown at the top of the invoice. */
  logoUrl?: string | null;
}): string {
  const escape = escapeHtml;
  const money = (v: number) => `$${v.toFixed(2)} CAD`;
  const rows = payload.items
    .map(
      (item) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eef1f5;font-size:13px;">${escape(item.description)}${item.quantity !== 1 ? ` <span style="color:#8593a3;">× ${item.quantity}</span>` : ""}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eef1f5;font-size:13px;text-align:right;white-space:nowrap;">${money(item.amount)}</td>
      </tr>`,
    )
    .join("");
  const portalBlock = payload.portalUrl
    ? `<div style="text-align:center;margin:24px 0 4px;">
        <a href="${escape(payload.portalUrl)}" style="background:#E0AF3B;color:#0B1628;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:6px;display:inline-block;">View my case portal</a>
      </div>`
    : "";
  const body = `
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#905D00;font-weight:700;">Invoice ${escape(payload.invoiceNumber)}</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Hello ${escape(payload.clientName)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Please find your invoice below. The amount due is <strong>${money(payload.total)}</strong>${payload.dueDate ? `, payable by ${escape(payload.dueDate)}` : ""}.</p>
      <table style="width:100%;border-collapse:collapse;margin:0 0 6px;">
        ${rows}
        <tr>
          <td style="padding:14px 0 0;font-size:14px;font-weight:700;border-top:2px solid #E0AF3B;">Total due</td>
          <td style="padding:14px 0 0;font-size:14px;font-weight:700;text-align:right;border-top:2px solid #E0AF3B;color:#0B1628;">${money(payload.total)}</td>
        </tr>
      </table>
      <p style="margin:12px 0 0;font-size:11px;color:#5b6b7c;">Issued ${escape(payload.issueDate)} · Due ${escape(payload.dueDate)}</p>
      <p style="margin:14px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">Pay by Interac e-Transfer to <strong style="color:#0B1628;">bridgelegal2@gmail.com</strong> and quote <strong style="color:#0B1628;">${escape(payload.invoiceNumber)}</strong> in the message field.</p>
      ${portalBlock}
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">Questions about this invoice? Simply reply to this email.</p>`;
  return brandedEmailHtml({
    preheader: `Invoice ${payload.invoiceNumber} from ${payload.firmName || FIRM_NAME} — ${money(payload.total)} due ${payload.dueDate}`,
    firmName: payload.firmName,
    logoUrl: payload.logoUrl,
    body,
  });
}

/** Brand the portal-link email. */
export function portalLinkEmailHtml(
  clientName: string,
  url: string,
  options: { logoUrl?: string | null; firmName?: string } = {},
): string {
  const safeName = clientName.replace(/[<>&]/g, "");
  const safeUrl = url.replace(/"/g, "%22");
  const body = `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.55;">Hello ${safeName},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Your paralegal has opened a private portal for your case files. Use the button below to check your case status, upcoming court dates, payments and documents at any time — no login or password needed.</p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${safeUrl}" style="background:#E0AF3B;color:#0B1628;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Open my case portal</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">This link is personal to you — please don't forward it. The portal is read-only and updates automatically as your file progresses.</p>`;
  return brandedEmailHtml({
    preheader: `Your private ${options.firmName || FIRM_NAME} case portal link`,
    firmName: options.firmName,
    logoUrl: options.logoUrl,
    body,
    footerNote: "You are receiving this because a portal link was requested for your case.",
  });
}

/** Brand the "here is how to get back into your account" email. */
export function passwordResetEmailHtml(payload: {
  name: string;
  url: string;
  expiresMinutes: number;
  logoUrl?: string | null;
}): string {
  const escape = escapeHtml;
  const safeUrl = payload.url.replace(/"/g, "%22");
  const body = `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.55;">Hello ${escape(payload.name)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Someone asked to reset the password for this ${FIRM_NAME} account. If it was you, choose a new password with the button below. The link works once and expires in ${payload.expiresMinutes} minutes.</p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${safeUrl}" style="background:#E0AF3B;color:#0B1628;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Choose a new password</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">If you did not ask for this, you can ignore this email — your password stays as it is. Choosing a new password signs out every other device.</p>`;
  return brandedEmailHtml({
    preheader: `Reset your ${FIRM_NAME} password`,
    logoUrl: payload.logoUrl,
    body,
    footerNote: "You are receiving this because a password reset was requested for your address.",
  });
}

/** Brand the "a retainer is waiting for your signature" email. */
export function signatureRequestEmailHtml(payload: {
  clientName: string;
  firmName?: string;
  title: string;
  caseNumber: number;
  ticketNumber?: string | null;
  documentName?: string | null;
  url: string;
  logoUrl?: string | null;
}): string {
  const escape = escapeHtml;
  const firmName = payload.firmName || FIRM_NAME;
  const safeUrl = payload.url.replace(/"/g, "%22");
  const row = (label: string, value: string) => `<tr>
        <td style="padding:6px 0;font-size:12px;color:#8593a3;white-space:nowrap;vertical-align:top;">${label}</td>
        <td style="padding:6px 0;font-size:13px;text-align:right;">${escape(value)}</td>
      </tr>`;
  const rows = [
    payload.documentName ? row("Document", payload.documentName) : "",
    row("Matter", `Case #${payload.caseNumber}`),
    payload.ticketNumber ? row("Ticket", payload.ticketNumber) : "",
  ].join("");
  const body = `
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#905D00;font-weight:700;">Signature requested</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Hello ${escape(payload.clientName)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;"><strong>${escape(payload.title)}</strong> is ready for your review. Please read it and sign online — it takes a minute and needs no printing, scanning or login.</p>
      <table style="width:100%;border-collapse:collapse;margin:0 0 6px;border-top:1px solid #eef1f5;">
        ${rows}
        <tr><td colspan="2" style="border-bottom:1px solid #eef1f5;padding:0;height:6px;"></td></tr>
      </table>
      <div style="text-align:center;margin:24px 0 18px;">
        <a href="${safeUrl}" style="background:#E0AF3B;color:#0B1628;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Review and sign</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">This link is personal to you — please don't forward it. Your typed name and drawn signature are recorded with the date and time, and are the legal equivalent of signing on paper.</p>`;
  return brandedEmailHtml({
    preheader: `${payload.title} from ${firmName} — please review and sign`,
    firmName,
    logoUrl: payload.logoUrl,
    body,
    footerNote: `Questions about this agreement? Simply reply to this email or contact ${firmName} directly.`,
  });
}
