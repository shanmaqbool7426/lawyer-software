import {
  Document,
  Image,
  Page,
  Text,
  View,
  StyleSheet,
} from '@react-pdf/renderer';
import type { Invoice, InvoiceItem } from '@workspace/api-client-react';
import {
  FIRM_ADDRESS,
  FIRM_COLORS as C,
  FIRM_LICENSEE,
  FIRM_NAME,
  FIRM_PAYMENTS_EMAIL,
  FIRM_PHONE,
  FIRM_REGULATOR,
  FIRM_TAGLINE,
  FIRM_WEBSITE,
  firmSealUrl,
} from '@/lib/brand';

// ─── Styles ──────────────────────────────────────────────────────────────────
// Navy + gold on warm ivory, taken from the firm's website so the sheet a client
// downloads looks like the office's own stationery.
const s = StyleSheet.create({
  page: {
    fontFamily: 'Helvetica',
    fontSize: 9.5,
    color: C.ink,
    backgroundColor: C.white,
    paddingBottom: 82,
  },

  // ── Letterhead band ──
  band: {
    backgroundColor: C.navy,
    paddingTop: 22,
    paddingBottom: 20,
    paddingHorizontal: 44,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bandLeft: { flexDirection: 'row', alignItems: 'center' },
  // The seal is delivered on a black square; a circular window turns it into a
  // medallion instead of a pasted-on photo.
  sealRing: {
    width: 62,
    height: 62,
    borderRadius: 31,
    overflow: 'hidden',
    backgroundColor: C.navyDeep,
    marginRight: 14,
  },
  seal: { width: 62, height: 62 },
  firmName: {
    fontFamily: 'Times-Bold',
    fontSize: 17,
    color: C.white,
    letterSpacing: 0.2,
  },
  firmTagline: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 5.8,
    color: C.gold,
    letterSpacing: 1.3,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  firmRule: {
    height: 0.7,
    backgroundColor: C.gold,
    opacity: 0.55,
    marginTop: 6,
    marginBottom: 5,
    width: 208,
  },
  firmMeta: { fontSize: 6.4, color: C.goldSoft, lineHeight: 1.5 },
  bandRight: { alignItems: 'flex-end' },
  docType: {
    fontFamily: 'Times-Bold',
    fontSize: 19,
    color: C.white,
    letterSpacing: 3.4,
  },
  docNumber: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 9.5,
    color: C.gold,
    letterSpacing: 1,
    marginTop: 3,
  },
  goldRule: { height: 2.5, backgroundColor: C.gold },

  // ── Billing strip ──
  strip: {
    flexDirection: 'row',
    backgroundColor: C.ivory,
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    borderBottomStyle: 'solid',
    paddingVertical: 16,
    paddingHorizontal: 44,
  },
  stripBlock: { flex: 1, paddingRight: 10 },
  stripLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 6.4,
    color: C.goldDeep,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 5,
  },
  stripValue: { fontFamily: 'Helvetica-Bold', fontSize: 10.5, color: C.ink },
  stripSub: { fontSize: 7.8, color: C.muted, marginTop: 3 },
  stripStatus: { flex: 1, alignItems: 'flex-end', paddingRight: 0 },
  statusPill: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 2,
    marginTop: 2,
  },
  statusText: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 6.8,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },

  // ── Body ──
  body: { paddingHorizontal: 44, paddingTop: 24 },

  tableHead: {
    flexDirection: 'row',
    paddingVertical: 7,
    paddingHorizontal: 8,
    backgroundColor: C.cream,
    borderTopWidth: 1,
    borderTopColor: C.gold,
    borderTopStyle: 'solid',
    borderBottomWidth: 1,
    borderBottomColor: C.border,
    borderBottomStyle: 'solid',
  },
  th: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 6.4,
    color: C.navy,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  row: {
    flexDirection: 'row',
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderBottomWidth: 0.7,
    borderBottomColor: C.border,
    borderBottomStyle: 'solid',
  },
  colDesc: { flex: 1 },
  colQty: { width: 42, textAlign: 'right' },
  colPrice: { width: 78, textAlign: 'right' },
  colAmount: { width: 82, textAlign: 'right' },
  cell: { fontSize: 9.4, color: C.ink },
  cellBold: { fontFamily: 'Helvetica-Bold', fontSize: 9.4, color: C.ink },
  emptyRow: { paddingVertical: 12, paddingHorizontal: 8, fontSize: 9, color: C.muted },

  // ── Totals ──
  totalsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginTop: 18,
  },
  payBlock: { width: 214 },
  payLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 6.4,
    color: C.goldDeep,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 5,
  },
  payText: { fontSize: 7.8, color: C.muted, lineHeight: 1.55 },
  payStrong: { fontFamily: 'Helvetica-Bold', color: C.ink },
  totalsBlock: { width: 232 },
  totalLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  totalLabel: { fontSize: 9, color: C.muted },
  totalValue: { fontSize: 9.4, color: C.ink },
  totalRule: {
    borderTopWidth: 0.7,
    borderTopColor: C.border,
    borderTopStyle: 'solid',
    marginVertical: 5,
  },
  grandBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: C.navy,
    borderRadius: 2,
    paddingVertical: 9,
    paddingHorizontal: 11,
    marginTop: 3,
  },
  grandLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 7.6,
    color: C.goldSoft,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
  },
  grandValue: { fontFamily: 'Times-Bold', fontSize: 15, color: C.gold },

  // ── Notes ──
  notes: {
    marginTop: 22,
    backgroundColor: C.ivory,
    borderLeftWidth: 2,
    borderLeftColor: C.gold,
    borderLeftStyle: 'solid',
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  notesLabel: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 6.4,
    color: C.goldDeep,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  notesText: { fontSize: 8.4, color: C.muted, lineHeight: 1.55 },
  terms: { fontSize: 7.4, color: C.muted, marginTop: 14, lineHeight: 1.5 },

  // ── Footer ──
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 44,
    paddingTop: 10,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: C.gold,
    borderTopStyle: 'solid',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  footerLeft: { width: '64%' },
  footerFirm: {
    fontFamily: 'Helvetica-Bold',
    fontSize: 7,
    color: C.navy,
    letterSpacing: 0.6,
    marginBottom: 3,
  },
  footerLine: { fontSize: 6.6, color: C.muted, lineHeight: 1.5 },
  footerRight: { alignItems: 'flex-end' },
  footerPage: { fontSize: 6.6, color: C.muted, marginTop: 3 },
});

// ─── Helpers ─────────────────────────────────────────────────────────────────
const fmt = (v = 0) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(v);

// Date-only values arrive as UTC-midnight ISO strings; format them on their own
// calendar day so they do not shift a day in timezones west of UTC.
const fmtDate = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  const utcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
  return new Intl.DateTimeFormat('en-CA', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    ...(utcMidnight ? { timeZone: 'UTC' } : {}),
  }).format(d);
};
const todayLocal = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  draft:  { bg: C.cream, text: C.muted },
  sent:   { bg: '#F7EBCB', text: C.goldDeep },
  paid:   { bg: '#E6F1EA', text: C.green },
  void:   { bg: '#F8E9E7', text: C.risk },
};

// ─── PDF Document ─────────────────────────────────────────────────────────────
export function InvoicePDF({ invoice }: { invoice: Invoice }) {
  const statusMeta = STATUS_COLORS[invoice.status] ?? STATUS_COLORS.draft;
  const invoiceCode = `INV-${String(invoice.invoiceNumber).padStart(4, '0')}`;
  const isOverdue =
    invoice.status === 'sent' &&
    invoice.dueDate < todayLocal();

  return (
    <Document
      title={`${invoiceCode} — ${invoice.clientName}`}
      author={FIRM_NAME}
      subject="Invoice"
      creator={`${FIRM_NAME} · ${FIRM_TAGLINE}`}
    >
      <Page size="A4" style={s.page}>

        {/* ── LETTERHEAD ──────────────────────────────────────────────── */}
        <View style={s.band}>
          <View style={s.bandLeft}>
            <View style={s.sealRing}>
              <Image src={firmSealUrl()} style={s.seal} />
            </View>
            <View>
              <Text style={s.firmName}>{FIRM_NAME}</Text>
              <Text style={s.firmTagline}>{FIRM_TAGLINE}</Text>
              <View style={s.firmRule} />
              <Text style={s.firmMeta}>{FIRM_LICENSEE}</Text>
              <Text style={s.firmMeta}>
                {FIRM_PHONE}  ·  {FIRM_WEBSITE}
              </Text>
            </View>
          </View>
          <View style={s.bandRight}>
            <Text style={s.docType}>INVOICE</Text>
            <Text style={s.docNumber}>{invoiceCode}</Text>
          </View>
        </View>
        <View style={s.goldRule} />

        {/* ── BILLING STRIP ───────────────────────────────────────────── */}
        <View style={s.strip}>
          <View style={s.stripBlock}>
            <Text style={s.stripLabel}>Billed to</Text>
            <Text style={s.stripValue}>{invoice.clientName}</Text>
            {invoice.caseNumber ? (
              <Text style={s.stripSub}>Case #{invoice.caseNumber}</Text>
            ) : null}
          </View>
          <View style={s.stripBlock}>
            <Text style={s.stripLabel}>Issue date</Text>
            <Text style={s.stripValue}>{fmtDate(invoice.issueDate)}</Text>
          </View>
          <View style={s.stripBlock}>
            <Text style={s.stripLabel}>Due date</Text>
            <Text style={[s.stripValue, isOverdue ? { color: C.risk } : {}]}>
              {fmtDate(invoice.dueDate)}
            </Text>
            {isOverdue ? <Text style={[s.stripSub, { color: C.risk }]}>Overdue</Text> : null}
          </View>
          <View style={s.stripStatus}>
            <Text style={s.stripLabel}>Status</Text>
            <View style={[s.statusPill, { backgroundColor: statusMeta.bg }]}>
              <Text style={[s.statusText, { color: statusMeta.text }]}>
                {invoice.status}
              </Text>
            </View>
          </View>
        </View>

        <View style={s.body}>

          {/* ── LINE ITEMS ──────────────────────────────────────────────── */}
          <View style={s.tableHead}>
            <Text style={[s.th, s.colDesc]}>Description</Text>
            <Text style={[s.th, s.colQty]}>Qty</Text>
            <Text style={[s.th, s.colPrice]}>Unit price</Text>
            <Text style={[s.th, s.colAmount]}>Amount</Text>
          </View>

          {invoice.items.length === 0 ? (
            <Text style={s.emptyRow}>No line items on this invoice.</Text>
          ) : (
            invoice.items.map((item: InvoiceItem) => (
              <View key={item.id} style={s.row} wrap={false}>
                <Text style={[s.cell, s.colDesc]}>{item.description}</Text>
                <Text style={[s.cell, s.colQty]}>{item.quantity}</Text>
                <Text style={[s.cell, s.colPrice]}>{fmt(item.unitPrice)}</Text>
                <Text style={[s.cellBold, s.colAmount]}>{fmt(item.amount)}</Text>
              </View>
            ))
          )}

          {/* ── PAYMENT + TOTALS ────────────────────────────────────────── */}
          <View style={s.totalsRow} wrap={false}>
            <View style={s.payBlock}>
              {invoice.status === 'paid' ? (
                <>
                  <Text style={s.payLabel}>Paid</Text>
                  <Text style={s.payText}>
                    Received in full{invoice.paidAt ? ` on ${fmtDate(invoice.paidAt)}` : ''}. Thank
                    you — a receipt is on file with the office.
                  </Text>
                </>
              ) : (
                <>
                  <Text style={s.payLabel}>How to pay</Text>
                  <Text style={s.payText}>
                    Interac e-Transfer to{' '}
                    <Text style={s.payStrong}>{FIRM_PAYMENTS_EMAIL}</Text>
                    {'. '}
                    Please quote <Text style={s.payStrong}>{invoiceCode}</Text> in the message
                    field. A receipt follows the same day the transfer clears.
                  </Text>
                </>
              )}
            </View>

            <View style={s.totalsBlock}>
              <View style={s.totalLine}>
                <Text style={s.totalLabel}>Subtotal</Text>
                <Text style={s.totalValue}>{fmt(invoice.subtotal)}</Text>
              </View>

              {invoice.taxRate > 0 && (
                <View style={s.totalLine}>
                  <Text style={s.totalLabel}>HST / Tax ({invoice.taxRate}%)</Text>
                  <Text style={s.totalValue}>{fmt(invoice.taxAmount)}</Text>
                </View>
              )}

              <View style={s.totalRule} />

              <View style={s.grandBox}>
                <Text style={s.grandLabel}>Total due</Text>
                <Text style={s.grandValue}>{fmt(invoice.total)}</Text>
              </View>
            </View>
          </View>

          {/* ── NOTES ───────────────────────────────────────────────────── */}
          {invoice.notes ? (
            <View style={s.notes}>
              <Text style={s.notesLabel}>Notes</Text>
              <Text style={s.notesText}>{invoice.notes}</Text>
            </View>
          ) : null}

          <Text style={s.terms}>
            {invoice.status === 'paid'
              ? `Paid ${fmtDate(invoice.paidAt ?? invoice.dueDate)}. Please keep this sheet with your records.`
              : `Payment is due by ${fmtDate(invoice.dueDate)}. Call ${FIRM_PHONE} with any questions about this invoice.`}
          </Text>

        </View>

        {/* ── FOOTER ────────────────────────────────────────────────────── */}
        <View style={[s.footer, { flexDirection: 'row' }]} fixed>
          <View style={s.footerLeft}>
            <Text style={s.footerFirm}>{FIRM_NAME.toUpperCase()}</Text>
            <Text style={s.footerLine}>{FIRM_ADDRESS}</Text>
            <Text style={s.footerLine}>
              {FIRM_WEBSITE}  ·  {FIRM_PHONE}  ·  {FIRM_REGULATOR}
            </Text>
          </View>
          <View style={s.footerRight}>
            <Text style={s.footerLine}>Total due {fmt(invoice.total)}</Text>
            <Text
              style={s.footerPage}
              render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
            />
          </View>
        </View>

      </Page>
    </Document>
  );
}
