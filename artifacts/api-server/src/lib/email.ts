import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { logger } from "./logger";

/**
 * Transactional email for portal links and client updates.
 *
 * Two providers are supported; the first one configured wins:
 *
 * 1. Gmail SMTP (nodemailer) — sends through Google's own servers, so mail
 *    genuinely comes from the Gmail address and lands in customer inboxes.
 *    Requires an App Password (regular passwords are rejected by Google):
 *
 *      GMAIL_USER           e.g. bridgelegal2@gmail.com
 *      GMAIL_APP_PASSWORD   16-char app password from myaccount.google.com/apppasswords
 *      EMAIL_FROM           optional display override, defaults to "Docketline" <GMAIL_USER>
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
    const from = process.env.EMAIL_FROM || `"Docketline" <${user}>`;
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
  const from = process.env.EMAIL_FROM || "Docketline <onboarding@resend.dev>";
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

/** Brand the invoice email. Inline styles only — email clients ignore <style> blocks. */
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
  const escape = (v: string) => v.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] as string));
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
    ? `<div style="text-align:center;margin:24px 0;">
        <a href="${escape(payload.portalUrl)}" style="background:#E0AF3B;color:#0B1628;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:6px;display:inline-block;">View my case portal</a>
      </div>`
    : "";
  // The seal is a square JPEG; a circular frame makes it a medallion on paper
  // and in the inbox.
  const logoBlock = payload.logoUrl
    ? `<img src="${escape(payload.logoUrl)}" alt="${escape(payload.firmName ?? "Firm seal")}" width="80" height="80" style="display:block;width:80px;height:80px;border-radius:50%;margin:0 0 18px;" />`
    : "";
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f1f3f6;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#0B1628;">
    <div style="background:#0B1628;color:#ffffff;padding:18px 22px;border-radius:10px 10px 0 0;border-bottom:3px solid #E0AF3B;">
      <span style="font-family:Georgia,'Times New Roman',serif;font-size:18px;font-weight:700;letter-spacing:.01em;">${escape(payload.firmName ?? "Docketline")}</span>
      <span style="font-size:10px;color:#E0AF3B;letter-spacing:.14em;text-transform:uppercase;margin-left:12px;">Ontario traffic law</span>
    </div>
    <div style="background:#ffffff;padding:26px 22px;border:1px solid #e2e7ee;border-top:none;border-radius:0 0 10px 10px;">
      ${logoBlock}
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
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">Questions about this invoice? Simply reply to this email.</p>
    </div>
    <p style="margin:16px 4px 0;font-size:11px;color:#8593a3;line-height:1.6;">${escape(payload.firmName ?? "Bridge Legal Services")} · Mukhtar Ahmad, Licensed Paralegal · 2428 Islington Ave, Suite 207, Etobicoke, ON M9W 3X8 · 416-876-4305</p>
  </div>
</body>
</html>`;
}

/** Brand the portal-link email. Inline styles only — email clients ignore <style> blocks. */
export function portalLinkEmailHtml(clientName: string, url: string): string {
  const safeName = clientName.replace(/[<>&]/g, "");
  const safeUrl = url.replace(/"/g, "%22");
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f1f3f6;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1d2733;">
    <div style="background:#101826;color:#ffffff;padding:18px 22px;border-radius:10px 10px 0 0;">
      <span style="font-size:15px;font-weight:700;letter-spacing:.04em;">Docketline</span>
      <span style="font-size:11px;color:#9fb0c3;margin-left:10px;">Traffic ticket case management</span>
    </div>
    <div style="background:#ffffff;padding:26px 22px;border:1px solid #e2e7ee;border-top:none;border-radius:0 0 10px 10px;">
      <p style="margin:0 0 14px;font-size:14px;line-height:1.55;">Hello ${safeName},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Your paralegal has opened a private portal for your case files. Use the button below to check your case status, upcoming court dates, payments and documents at any time — no login or password needed.</p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${safeUrl}" style="background:#1f6feb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Open my case portal</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">This link is personal to you — please don't forward it. The portal is read-only and updates automatically as your file progresses.</p>
    </div>
    <p style="margin:16px 4px 0;font-size:11px;color:#8593a3;line-height:1.6;">Questions about your file? Simply reply to this email or contact the office directly. You are receiving this because a portal link was requested for your case.</p>
  </div>
</body>
</html>`;
}

/** Brand the "here is how to get back into your account" email. */
export function passwordResetEmailHtml(payload: {
  name: string;
  url: string;
  expiresMinutes: number;
}): string {
  const escape = (v: string) => v.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] as string));
  const safeUrl = payload.url.replace(/"/g, "%22");
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f1f3f6;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1d2733;">
    <div style="background:#101826;color:#ffffff;padding:18px 22px;border-radius:10px 10px 0 0;">
      <span style="font-size:15px;font-weight:700;letter-spacing:.04em;">Docketline</span>
      <span style="font-size:11px;color:#9fb0c3;margin-left:10px;">Traffic ticket case management</span>
    </div>
    <div style="background:#ffffff;padding:26px 22px;border:1px solid #e2e7ee;border-top:none;border-radius:0 0 10px 10px;">
      <p style="margin:0 0 14px;font-size:14px;line-height:1.55;">Hello ${escape(payload.name)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Someone asked to reset the password for this Docketline account. If it was you, choose a new password with the button below. The link works once and expires in ${payload.expiresMinutes} minutes.</p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${safeUrl}" style="background:#1f6feb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Choose a new password</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">If you did not ask for this, you can ignore this email — your password stays as it is. Choosing a new password signs out every other device.</p>
    </div>
    <p style="margin:16px 4px 0;font-size:11px;color:#8593a3;line-height:1.6;">You are receiving this because a password reset was requested for your address.</p>
  </div>
</body>
</html>`;
}

/** Brand the "a retainer is waiting for your signature" email. */
export function signatureRequestEmailHtml(payload: {
  clientName: string;
  firmName: string;
  title: string;
  caseNumber: number;
  ticketNumber?: string | null;
  documentName?: string | null;
  url: string;
}): string {
  const escape = (v: string) => v.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c] as string));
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
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#f1f3f6;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1d2733;">
    <div style="background:#101826;color:#ffffff;padding:18px 22px;border-radius:10px 10px 0 0;">
      <span style="font-size:15px;font-weight:700;letter-spacing:.04em;">${escape(payload.firmName)}</span>
      <span style="font-size:11px;color:#9fb0c3;margin-left:10px;">Ontario traffic law</span>
    </div>
    <div style="background:#ffffff;padding:26px 22px;border:1px solid #e2e7ee;border-top:none;border-radius:0 0 10px 10px;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8593a3;">Signature requested</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;">Hello ${escape(payload.clientName)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;"><strong>${escape(payload.title)}</strong> is ready for your review. Please read it and sign online — it takes a minute and needs no printing, scanning or login.</p>
      <table style="width:100%;border-collapse:collapse;margin:0 0 6px;border-top:1px solid #eef1f5;">
        ${rows}
        <tr><td colspan="2" style="border-bottom:1px solid #eef1f5;padding:0;height:6px;"></td></tr>
      </table>
      <div style="text-align:center;margin:24px 0 18px;">
        <a href="${safeUrl}" style="background:#1f6feb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:12px 26px;border-radius:8px;display:inline-block;">Review and sign</a>
      </div>
      <p style="margin:0 0 6px;font-size:12px;color:#5b6b7c;line-height:1.6;">If the button doesn't work, paste this link into your browser:<br><a href="${safeUrl}" style="color:#1f6feb;word-break:break-all;">${safeUrl}</a></p>
      <p style="margin:18px 0 0;font-size:12px;color:#5b6b7c;line-height:1.6;">This link is personal to you — please don't forward it. Your typed name and drawn signature are recorded with the date and time, and are the legal equivalent of signing on paper.</p>
    </div>
    <p style="margin:16px 4px 0;font-size:11px;color:#8593a3;line-height:1.6;">Questions about this agreement? Simply reply to this email or contact ${escape(payload.firmName)} directly.</p>
  </div>
</body>
</html>`;
}
