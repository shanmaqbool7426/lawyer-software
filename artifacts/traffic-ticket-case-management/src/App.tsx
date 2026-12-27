import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import {
  Activity, AlertCircle, AlertTriangle, ArrowDownToLine, ArrowLeft, ArrowRight, BadgeCheck, BarChart3, Bell, BriefcaseBusiness,
  Calendar, CalendarClock, Camera, Car, Check, ClipboardList, Copy, Download, ExternalLink, Eye, FilePlus2,
  FileSpreadsheet, FileText, FolderOpen, Import, KeyRound, LayoutDashboard, Link2, Loader2, LogOut, Mail,
  NotebookPen, PenLine, Phone, Plus, Receipt, Search, Settings2, Trash2, TrendingUp,
  Upload, UserRound, Users, UsersRound, X, ReceiptText, Wallet, CalendarDays, Gavel, RefreshCw, MessageCircle,
} from 'lucide-react';
import { InvoicesPage, NewInvoicePage, EditInvoicePage, InvoiceDetailPage } from '@/pages/invoices';
import { ExpensesPage } from '@/pages/expenses';
import { AppointmentsPage, UpcomingAppointmentsPanel, CaseAppointmentsPanel } from '@/pages/appointments';
import { InlineClientConflictWarning, InlineCaseConflictWarning, InlineIncidentWarning } from '@/pages/conflict-checker';
import { TeamPage } from '@/pages/team';
import { AuthProvider, useAuthState } from '@/lib/auth';
import { AccountPage, ForgotPasswordPage, ResetPasswordPage, SignInPage, SignUpPage } from '@/pages/auth';
import { CaseDocuments } from '@/components/CaseDocuments';
import { PdfPages } from '@/components/PdfPages';
import { PaperworkPicker, type PaperDraft } from '@/components/PaperworkPicker';
import { formatBytes, prepareChecked } from '@/lib/upload';
import { dataUrlToBlob, downloadDataUrl, readDocumentDataUrl, readPortalDocumentDataUrl, uploadDocument } from '@/lib/docTransfer';
import { CATEGORY_LABEL, missingCategories } from '@/lib/caseFile';
import {
  AreaChart, Area, BarChart, Bar, Cell, PieChart, Pie, Tooltip, ResponsiveContainer, XAxis, YAxis, CartesianGrid, Legend,
} from 'recharts';
import {
  getGetCaseQueryKey, getGetClientQueryKey, getGetDashboardQueryKey, getGetNotificationsQueryKey,
  getGetReportsAnalyticsQueryKey, getGetReportCollectionsQueryKey, getGetReportsSummaryQueryKey, getListCasesQueryKey, getListCaseDocumentsQueryKey, getListClientsQueryKey,
  getListSignatureRequestsQueryKey, getExportReportQueryKey, getListInvoicesQueryKey,
  getGetSignatureRecordQueryKey, getGoogleIntegrationQueryKey, getPortalView, getSignatureDocument, getSignatureRequest, signSignatureRequest,
  useCommitImport, useCreateCase, useCreateClient, useCreateCourtDate, useCreateDocument, useCreateNote,
  useCreatePayment, useCreatePortalLink, useCreateSignatureRequest,
  useDeleteCase, useDeleteCaseNote, useDeleteClient, useDeleteCourtDate, useDeleteSignatureRequest,
  useExportReport, useGetCalendarFeed, useGetCase, useGetClient, useGetDashboard, useGetMe,
  useGetNotifications, useGetReportsAnalytics, useGetReportCollections, useGetReportsSummary, useHealthCheck, useListCases, useListCaseDocuments, useListClients,
  useListSignatureRequests, usePreviewImport, useRegenerateCalendarFeed,
  useRevokePortalLink, useSendPortalEmail, useRefundCasePayment, useUpdateCase, useUpdateCaseNote, useUpdateClient, useVoidCasePayment,
  useGetSignatureRecord, useSendSignatureRequest,
} from '@workspace/api-client-react';
import type { Case, CaseDetail, Client, Payment, SignatureRecord } from '@workspace/api-client-react';
import { Link, Redirect, Route, Router as WouterRouter, Switch, useLocation, useParams } from 'wouter';
import { invoiceShareMessage, invoiceTag, whatsappShareUrl } from '@/lib/share';

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
// Set from /api/auth/status before anything renders: a demo deployment skips
// sign-in and shows a placeholder identity.
let demoMode = false;
const statuses = ['Signed', 'Open', 'Disclosure Requested', 'Disclosure Accepted', 'Filed', 'Confirmed', 'Resummoned', 'Awaiting Trial', 'Withdrawn', 'Resolved', 'Closed'];
const leadSources = ['Referral', 'Website', 'Google Search', 'Google Ads', 'Meta Ads', 'AI Assistant / Chatbot', 'Walk-in', 'Repeat Client', 'Other'];
const money = (value = 0) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(value);
// The API explains refusals in plain language ("Record who received the money.").
// Show that sentence, not a generic failure line — the person at the desk can act on it.
const apiErrorText = (error: unknown, fallback: string) => {
  const payload = (error as { data?: { error?: unknown } } | null | undefined)?.data;
  const message = payload && typeof payload.error === 'string' ? payload.error.trim() : '';
  return message || fallback;
};
// Date-only fields reach the client as UTC-midnight ISO strings; formatting them
// in the viewer's timezone shifts them back a day west of UTC. Format those on
// their own calendar day and leave real timestamps in local time.
const isUtcMidnight = (d: Date) => d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
const fmtDate = (value: string, options: Intl.DateTimeFormatOptions) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', isUtcMidnight(d) ? { ...options, timeZone: 'UTC' } : options).format(d);
};
const dateLabel = (value?: string | null) => (value ? fmtDate(value, { month: 'short', day: 'numeric', year: 'numeric' }) ?? '—' : '—');
const compactDate = (value?: string | null) => (value ? fmtDate(value, { month: 'short', day: 'numeric' }) ?? '—' : '—');
// Court times are office times — the client may be reading this from anywhere.
const firmTimeZone = 'America/Toronto';
const timeLabel = (value?: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: firmTimeZone }).format(d);
};
// An appearance carries its called-for time as HH:mm with no zone, and the room
// it sits in, so it reads back without a timezone detour.
const courtTimeLabel = (value?: string | null) => {
  if (!value) return '';
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return value;
  const hours = Number(match[1]);
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour}:${match[2]} ${hours >= 12 ? 'p.m.' : 'a.m.'}`;
};
// Where an appearance is called: the date's own courthouse and room when the
// notice named them, otherwise the ones recorded on the file.
const courtWhere = (
  courtDate?: { court?: string | null; roomNumber?: string | null } | null,
  file?: { courtLocation?: string | null; courtRoomNumber?: string | null } | null,
) => {
  const court = courtDate?.court || file?.courtLocation || '';
  const room = courtDate?.roomNumber || file?.courtRoomNumber || '';
  return [court, room ? `Room ${room}` : ''].filter(Boolean).join(' · ');
};
// A signature is a moment, not a day. "Signed Nov 9" is not a record; the
// office clock is, and it is the same clock the client sees on the receipt.
const signatureStamp = (value?: string | null) => {
  if (!value) return '—';
  const day = fmtDate(value, { month: 'short', day: 'numeric', year: 'numeric' });
  if (!day) return '—';
  const time = timeLabel(value);
  return `${day}${time ? `, ${time}` : ''}`;
};
// Day-only values travel as ISO strings; compare them as calendar days.
const isoDay = (value?: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
const invoiceLabel = (n?: number | null) => (typeof n === 'number' ? `INV-${String(n).padStart(4, '0')}` : 'Invoice');
// Upcoming dates first (soonest at the top), then history (most recent first).
function portalCourtDates<T extends { date: string }>(rows: T[], today: string): T[] {
  return [...rows].sort((a, b) => {
    const aSoon = isoDay(a.date) >= today ? 0 : 1;
    const bSoon = isoDay(b.date) >= today ? 0 : 1;
    if (aSoon !== bSoon) return aSoon - bSoon;
    return aSoon === 0 ? isoDay(a.date).localeCompare(isoDay(b.date)) : isoDay(b.date).localeCompare(isoDay(a.date));
  });
}
const localToday = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
// Calendar-day arithmetic on a yyyy-mm-dd string, immune to timezone drift.
const addDays = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return '';
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const initials = (name = 'Admin') => name.split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase();

// Court date countdown helpers
const daysUntil = (dateStr?: string | null): number | null => {
  if (!dateStr) return null;
  const target = new Date(dateStr);
  if (Number.isNaN(target.getTime())) return null;
  const targetDay = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate());
  const now = new Date();
  const todayDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((targetDay - todayDay) / 86400000);
};
const countdownLabel = (days: number | null): string => {
  if (days === null) return '';
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days}d`;
};
const countdownColor = (days: number | null): string => {
  if (days === null) return '';
  if (days < 0) return 'hsl(var(--destructive))';
  if (days <= 3) return 'hsl(var(--accent))';
  if (days <= 14) return 'hsl(var(--chart-3))';
  return 'hsl(var(--chart-2))';
};

// Legacy localStorage document store — read once per browser, migrated to the server, then cleared
type LegacyDocEntry = { name?: string; type?: string; size?: number; dataUrl?: string; caseId?: string };
const DOCS_KEY = 'docketline_docs_v1';
const readLegacyDocs = (): LegacyDocEntry[] => { try { return JSON.parse(localStorage.getItem(DOCS_KEY) || '[]'); } catch { return []; } };
const clearLegacyDocs = () => localStorage.removeItem(DOCS_KEY);

function StatusPill({ status }: { status?: string | null }) {
  const slug = (status || 'pending').toLowerCase().replace(/\s/g, '-');
  return <span data-testid={`status-${slug}`} className={`pill pill-${slug}`}>{status || 'Pending'}</span>;
}

function CountdownBadge({ date }: { date?: string | null }) {
  const days = daysUntil(date);
  if (days === null) return null;
  const label = countdownLabel(days);
  const color = countdownColor(days);
  return (
    <span className="countdown-badge" style={{ color, borderColor: color, background: `${color}18` }}>
      <CalendarClock size={11} />
      {label}
    </span>
  );
}

function LoadingState({ rows = 4 }: { rows?: number }) {
  return <div className="card" data-testid="state-loading">{Array.from({ length: rows }).map((_, i) => <div key={i} style={{ height: 54, margin: '0 16px', borderBottom: '1px solid hsl(var(--border))', display: 'flex', alignItems: 'center', gap: 14 }}><div className="skeleton" style={{ width: 34, height: 24 }} /><div className="skeleton" style={{ width: `${42 + (i * 11) % 32}%`, height: 11 }} /></div>)}</div>;
}

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return <div className="card error-panel" data-testid="state-error"><AlertCircle size={18} /><span>We couldn't load this view.</span><button className="button button-ghost" data-testid="button-retry" onClick={onRetry}>Try again</button></div>;
}

function EmptyState({ title, copy, action }: { title: string; copy: string; action?: React.ReactNode }) {
  return <div className="empty-state" data-testid="state-empty"><div className="empty-icon"><FolderOpen size={20} /></div><h3>{title}</h3><p>{copy}</p>{action}</div>;
}

function PageHeader({ eyebrow, title, copy, action }: { eyebrow: string; title: string; copy?: string; action?: React.ReactNode }) {
  return <div className="section-head" style={{ alignItems: 'flex-start', marginBottom: 25 }}><div><div className="eyebrow">{eyebrow}</div><h1 className="page-title">{title}</h1>{copy && <p className="page-copy">{copy}</p>}</div>{action && <div className="button-row" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{action}</div>}</div>;
}

function PaginationControls({ page, pageSize, total, onPageChange }: { page: number; pageSize: number; total: number; onPageChange: (page: number) => void }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (totalPages <= 1) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  const maxVisible = 5;
  let visiblePages: (number | string)[] = [];
  if (totalPages <= maxVisible) {
    visiblePages = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else {
    const half = Math.floor(maxVisible / 2);
    let left = Math.max(1, page - half);
    let right = Math.min(totalPages, left + maxVisible - 1);
    if (right - left < maxVisible - 1) left = Math.max(1, right - maxVisible + 1);
    visiblePages = Array.from({ length: right - left + 1 }, (_, i) => left + i);
    if (left > 1) visiblePages = [1, '…', ...visiblePages];
    if (right < totalPages) visiblePages = [...visiblePages, '…', totalPages];
  }
  return (
    <div className="pagination-bar">
      <div className="muted" style={{ fontSize: 11 }}>Showing {start}–{end} of {total}</div>
      <div className="pagination-pages">
        <button className="button button-ghost" disabled={page <= 1} onClick={() => onPageChange(page - 1)} style={{ minHeight: 28, padding: '0 10px' }}>Previous</button>
        {visiblePages.map((p, i) => (
          p === '…'
            ? <span key={`ellipsis-${i}`} className="muted" style={{ padding: '0 6px' }}>…</span>
            : <button key={p} className={`button ${p === page ? 'button-primary' : 'button-ghost'}`} onClick={() => onPageChange(p as number)} style={{ minHeight: 28, padding: '0 12px' }}>{p}</button>
        ))}
        <button className="button button-ghost" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} style={{ minHeight: 28, padding: '0 10px' }}>Next</button>
      </div>
    </div>
  );
}

function NavLink({ href, icon: Icon, children }: { href: string; icon: typeof LayoutDashboard; children: React.ReactNode }) {
  const [location] = useLocation();
  const active = href === '/' ? location === '/' : location.startsWith(href);
  return <Link href={href} data-testid={`link-${href.slice(1) || 'dashboard'}`} className={`nav-link ${active ? 'active' : ''}`}><Icon /> <span>{children}</span></Link>;
}

// Identity shown in the sidebar: the signed-in account, or a placeholder in demo mode.
function StaticIdentity({ name, role }: { name: string; role: string }) {
  return <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><div className="admin-avatar">{initials(name)}</div><div><div style={{ fontSize: 12, fontWeight: 700 }}>{name}</div><div style={{ fontSize: 10, color: 'hsl(var(--sidebar-foreground) / .5)', marginTop: 3 }}>{role}</div></div></div>;
}
function IdentityBadge({ role }: { role?: string }) {
  const { status } = useAuthState();
  return <StaticIdentity name={status?.user?.name || 'Admin'} role={role ?? (demoMode ? 'Principal paralegal' : 'Administrator')} />;
}
function GreetingName() {
  const { status } = useAuthState();
  return <>{status?.user?.name?.split(/\s+/)[0] || 'there'}</>;
}

// Sidebar modules in the order they appear. The server decides which of these an
// account may open; this table only supplies the route and icon for each key.
const NAV_ITEMS: { key: string; href: string; label: string; icon: typeof LayoutDashboard }[] = [
  { key: 'overview', href: '/', label: 'Overview', icon: LayoutDashboard },
  { key: 'cases', href: '/cases', label: 'Cases', icon: BriefcaseBusiness },
  { key: 'clients', href: '/clients', label: 'Clients', icon: UsersRound },
  { key: 'invoices', href: '/invoices', label: 'Invoices', icon: ReceiptText },
  { key: 'expenses', href: '/expenses', label: 'Expenses', icon: Wallet },
  { key: 'appointments', href: '/appointments', label: 'Appointments', icon: CalendarDays },
  { key: 'reports', href: '/reports', label: 'Reports', icon: BarChart3 },
  { key: 'imports', href: '/import', label: 'Import legacy', icon: Import },
];

// Mirrors the server's URL → module map, so a bookmarked or typed-in link lands
// on the same "no access" panel the API would answer with.
function moduleForLocation(location: string): string | null {
  if (location === '/' || location === '') return 'overview';
  const match = NAV_ITEMS.find((item) => item.href !== '/' && (location === item.href || location.startsWith(`${item.href}/`)));
  return match?.key ?? null;
}

// Shown instead of the app when the owner has not added this login (or has
// turned it off) — the sidebar would be empty, so explain why.
function AccessDenied({ message, onSignOut }: { message: string; onSignOut?: () => void }) {
  return (
    <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 28, background: 'hsl(var(--background))' }}>
      <div className="card" style={{ width: '100%', maxWidth: 470, padding: '32px 30px' }} data-testid="state-no-membership">
        <div className="eyebrow">Workspace access</div>
        <h1 className="page-title" style={{ fontSize: 25 }}>This account has no access</h1>
        <p className="page-copy">{message}</p>
        {onSignOut && <button className="button button-primary" data-testid="button-access-sign-out" style={{ marginTop: 20 }} onClick={onSignOut}>Sign out</button>}
      </div>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const health = useHealthCheck();
  const { signOut: endSession } = useAuthState();
  const signOut = demoMode ? undefined : endSession;
  const [location, setLocation] = useLocation();
  // /api/me drives both the sidebar and the module gate. Hiding a link is a
  // courtesy; the API refuses a module whether or not the browser draws it.
  const me = useGetMe();
  const allowed = new Set((me.data?.modules ?? []).filter((m) => m.allowed).map((m) => m.key));
  const activeModule = moduleForLocation(location);
  const blockedModule = me.data && activeModule !== null && !allowed.has(activeModule) ? activeModule : null;
  const membershipError = (me.error as { data?: { code?: string; error?: string } } | null)?.data;
  const accessBlocked = membershipError?.code === 'not_a_member' || membershipError?.code === 'disabled'
    ? membershipError.error || 'Ask the owner to add your email to the team.'
    : null;
  // If /api/me failed for any other reason, keep every link so a network blip
  // does not lock the desk out; the module gate waits for real data.
  const sessionEnded = (me.error as { status?: number } | null)?.status === 401;
  useEffect(() => { if (sessionEnded && !demoMode) window.location.assign(`${basePath}/sign-in`); }, [sessionEnded]);
  const offline = me.isError && !accessBlocked;
  const visible = me.data ? NAV_ITEMS.filter((item) => allowed.has(item.key)) : offline ? NAV_ITEMS : [];
  const home = visible[0] ?? NAV_ITEMS[0];
  const blockedItem = NAV_ITEMS.find((item) => item.key === blockedModule);
  const roleLabel = me.data ? (me.data.role === 'owner' ? 'Owner' : 'Team member') : undefined;
  const noModules = !!me.data && visible.length === 0;
  // Home belongs to the overview module, so a member without it lands on their
  // first module instead of a dead end the moment they sign in.
  const redirectingHome = location === '/' && !!blockedModule && !noModules;
  useEffect(() => {
    if (redirectingHome) setLocation(home.href);
  }, [redirectingHome, home.href, setLocation]);
  const nav = <>{visible.map(({ key, href, label, icon: Icon }) => <NavLink key={key} href={href} icon={Icon}>{label}</NavLink>)}{me.data?.canManageTeam && <NavLink href="/team" icon={Users}>Team</NavLink>}</>;
  if (accessBlocked) return <AccessDenied message={accessBlocked} onSignOut={signOut} />;
  return <div className="app-shell">
    <aside className="sidebar">
      <Link href="/" className="brand" data-testid="link-brand" style={{ color: 'inherit', textDecoration: 'none', display: 'flex', gap: 10, alignItems: 'center' }}><div className="brand-mark">TT</div><div><div className="brand-name">Docketline</div><div className="brand-sub">Ontario traffic law</div></div></Link>
      <div className="nav-label">Practice</div><nav>{nav}</nav>
       <div className="nav-label">Account</div>{!demoMode && <NavLink href="/account" icon={KeyRound}>Your account</NavLink>}<button className="nav-link" data-testid="link-sign-out" onClick={() => signOut?.()}><LogOut /><span>Sign out</span></button>
      <div className="sidebar-foot"><IdentityBadge role={roleLabel} /><div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 14, color: 'hsl(var(--sidebar-foreground) / .5)', fontSize: 10 }}><div className="health-dot" style={{ width: 6, height: 6 }} /> {health.isError ? 'Offline mode' : health.isLoading ? 'Checking system' : 'System operational'}</div></div>
    </aside>
    <div className="main-column">
      <div className="mobile-top"><Link href="/" data-testid="link-mobile-brand" style={{ color: 'inherit', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 9 }}><div className="brand-mark">TT</div><strong>Docketline</strong></Link><Link href="/account" data-testid="link-mobile-account" style={{ color: 'inherit' }}><UserRound size={18} /></Link></div>
      <div className="mobile-nav">{nav}</div>
      <header className="topbar"><div className="topbar-crumb" style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}><div className="muted" style={{ fontSize: 12 }}>Ontario / <strong style={{ color: 'hsl(var(--foreground))' }}>Operations desk</strong></div></div><div className="topbar-tools" style={{ display: 'flex', alignItems: 'center', gap: 14 }}><div className="health-dot" /><span className="muted topbar-sync" style={{ fontSize: 11 }}>{health.isError ? 'Connection issue' : 'Synced just now'}</span><NotificationsBell /><WorkspaceSettings /></div></header>
      <main className="page-wrap fade-in">{me.isLoading || redirectingHome ? <LoadingState rows={4} /> : noModules ? <EmptyState title="No modules on this account yet" copy="The owner has not given this account any sidebar modules. Ask them to add what you need, then reload this page." /> : blockedModule ? <EmptyState title={`${blockedItem?.label ?? 'This module'} is not part of your access`} copy="Ask the owner to grant this module to your account, then reload the page." action={<Link href={home.href} className="button button-primary" data-testid="link-module-home">Go to {home.label}</Link>} /> : children}</main>
    </div>
  </div>;
}

// ─── Shared chart tooltip ────────────────────────────────────────────────────
function ChartTooltip({ active, payload, label, money: isMoney }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div style={{ background: 'hsl(var(--sidebar))', border: '1px solid hsl(var(--sidebar-border))', borderRadius: 10, padding: '10px 14px', fontSize: 12, boxShadow: '0 8px 32px rgba(0,0,0,.18)', color: 'hsl(var(--sidebar-foreground))' }}>
      {label && <div style={{ fontWeight: 700, marginBottom: 7, fontSize: 11, opacity: .7, letterSpacing: '.06em', textTransform: 'uppercase', fontFamily: 'var(--app-font-mono)' }}>{label}</div>}
      {payload.map((entry: any) => (
        <div key={entry.name} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <div style={{ width: 8, height: 8, borderRadius: 2, background: entry.color, flexShrink: 0 }} />
          <span style={{ opacity: .65 }}>{entry.name}:</span>
          <strong>{isMoney ? money(entry.value) : entry.value}</strong>
        </div>
      ))}
    </div>
  );
}

// ─── Animated counter ────────────────────────────────────────────────────────
function AnimatedNumber({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) {
  const [display, setDisplay] = useState(0);
  useMemo(() => {
    let start = 0;
    const end = value;
    if (start === end) { setDisplay(end); return; }
    const duration = 900;
    const step = 16;
    const increment = (end - start) / (duration / step);
    const timer = setInterval(() => {
      start += increment;
      if (start >= end) { setDisplay(end); clearInterval(timer); }
      else setDisplay(Math.floor(start));
    }, step);
    return () => clearInterval(timer);
  }, [value]);
  return <>{prefix}{display.toLocaleString()}{suffix}</>;
}

// ─── Notifications / calendar sync ──────────────────────────────────────────
const copyText = async (text: string) => {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
};

const NOTIF_ICONS: Record<string, { icon: typeof Bell; bg: string; color: string }> = {
  'court-date': { icon: CalendarClock, bg: 'hsl(var(--accent) / .12)', color: 'hsl(var(--accent))' },
  'follow-up': { icon: Bell, bg: 'hsl(var(--chart-3) / .14)', color: 'hsl(var(--chart-3))' },
  outstanding: { icon: Receipt, bg: 'hsl(var(--chart-4) / .12)', color: 'hsl(var(--chart-4))' },
  signature: { icon: PenLine, bg: 'hsl(var(--chart-2) / .12)', color: 'hsl(var(--chart-2))' },
  appointment: { icon: CalendarDays, bg: 'hsl(var(--chart-1) / .14)', color: 'hsl(var(--chart-1))' },
};

function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const feed = useGetNotifications({ query: { queryKey: getGetNotificationsQueryKey(), refetchInterval: 60000, staleTime: 30000 } });
  const items = feed.data?.items ?? [];
  const count = feed.data?.total ?? 0;
  return (
    <div style={{ position: 'relative' }}>
      <button className="button button-ghost" data-testid="button-notifications" style={{ minHeight: 30, padding: '0 8px', position: 'relative' }} onClick={() => setOpen((v) => !v)} title="Reminders">
        <Bell size={14} />
        {count > 0 && <span className="notif-count" data-testid="value-notification-count">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <>
          <div className="popover-backdrop" onClick={() => setOpen(false)} />
          <div className="topbar-popover notif-panel" data-testid="panel-notifications">
            <div className="notif-head">Reminders <span className="muted" style={{ fontWeight: 500 }}>· court dates, appointments, follow-ups, balances, signatures</span></div>
            {feed.isLoading ? (
              <div className="notif-empty">Loading reminders…</div>
            ) : !items.length ? (
              <div className="notif-empty">Nothing needs your attention. Enjoy the quiet docket.</div>
            ) : items.slice(0, 12).map((item, i) => {
              const meta = NOTIF_ICONS[item.kind] ?? NOTIF_ICONS['follow-up'];
              const Icon = meta.icon;
              return (
                <Link key={`${item.caseId}-${item.kind}-${i}`} href={`/cases/${item.caseId}`} className="notif-row" data-testid={`row-notification-${i}`} onClick={() => setOpen(false)}>
                  <div className="notif-kind" style={{ background: meta.bg, color: meta.color }}><Icon size={13} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 700 }}>{item.title} · {item.clientName}</div>
                    <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>#{item.caseNumber}{item.detail ? ` · ${item.detail}` : ''}{item.date ? ` · ${compactDate(item.date)}` : ''}</div>
                  </div>
                  <span className="notif-days" style={{ color: countdownColor(item.days) }}>{countdownLabel(item.days)}</span>
                </Link>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function WorkspaceSettings() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const feed = useGetCalendarFeed({ query: { queryKey: ['calendar-feed', 'current'], enabled: open, staleTime: 300000 } });
  const regen = useRegenerateCalendarFeed();
  const feedUrl = feed.data ? `${window.location.origin}${basePath}${feed.data.url}` : '';
  const copyFeed = async () => {
    if (!feedUrl) return;
    setCopied(await copyText(feedUrl));
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div style={{ position: 'relative' }}>
      <button className="button button-ghost" data-testid="button-settings" style={{ minHeight: 30, padding: '0 8px' }} onClick={() => setOpen((v) => !v)} title="Calendar sync"><Settings2 size={14} /></button>
      {open && (
        <>
          <div className="popover-backdrop" onClick={() => setOpen(false)} />
          <div className="topbar-popover" style={{ minWidth: 330 }} data-testid="panel-settings">
            <div className="notif-head">Calendar sync</div>
            <div style={{ padding: '12px 14px' }}>
              <div className="form-kicker" style={{ marginBottom: 8 }}>Subscribe once and court dates plus follow-ups appear in Google Calendar, Outlook or Apple Calendar automatically.</div>
              {feed.isLoading ? <div className="muted" style={{ fontSize: 11 }}>Loading feed…</div> : feed.isError ? (
                <div style={{ color: 'hsl(var(--destructive))', fontSize: 11 }}>The calendar feed could not be loaded.</div>
              ) : (
                <>
                  <div className="portal-link-box mono" data-testid="value-calendar-url" style={{ fontSize: 10 }}>{feedUrl}</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <a className="button button-primary" data-testid="button-open-calendar" style={{ textDecoration: 'none' }} href={feedUrl} target="_blank" rel="noreferrer"><Calendar size={14} /> Open feed</a>
                    <button className="button button-ghost" data-testid="button-copy-calendar" onClick={copyFeed}><Copy size={14} /> {copied ? 'Copied' : 'Copy URL'}</button>
                    <button className="button button-ghost" data-testid="button-regenerate-calendar" disabled={regen.isPending} title="Generate a new token (old subscriptions stop updating)" onClick={() => regen.mutate(undefined, { onSuccess: () => queryClient.invalidateQueries({ queryKey: ['calendar-feed'] }) })}>{regen.isPending ? <Loader2 className="animate-spin" size={14} /> : <ArrowDownToLine size={14} />} Reset</button>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Signature pad (public sign page) ───────────────────────────────────────
function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const inked = useRef(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1c2b3c';
  }, []);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const p = point(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    inked.current = true;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (inked.current) onChange(canvasRef.current?.toDataURL('image/png') ?? null);
  };
  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    inked.current = false;
    onChange(null);
  };
  return (
    <div>
      <canvas ref={canvasRef} className="sig-canvas" data-testid="input-signature-pad" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerLeave={end} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 7 }}>
        <button type="button" className="button button-ghost" data-testid="button-clear-signature" style={{ minHeight: 27, padding: '0 10px', fontSize: 11 }} onClick={clear}>Clear signature</button>
      </div>
    </div>
  );
}

// ─── First-run onboarding checklist (dashboard) ─────────────────────────────
function OnboardingCard({ caseCount, clientCount }: { caseCount: number; clientCount: number }) {
  const [dismissed, setDismissed] = useState(false);
  if (caseCount > 0 || dismissed) return null;
  const steps = [
    { done: clientCount > 0, label: 'Create your first client', copy: 'Clients live in the directory and power every case.', action: <Link href="/cases/new" className="button button-ghost" data-testid="link-onboard-client" style={{ minHeight: 27, padding: '0 10px' }}>Add client</Link> },
    { done: caseCount > 0, label: 'Open your first case', copy: 'Capture the ticket, the fee, and the first follow-up date.', action: <Link href="/cases/new" className="button button-ghost" data-testid="link-onboard-case" style={{ minHeight: 27, padding: '0 10px' }}>Open case</Link> },
    { done: false, label: 'Invite the client to their portal', copy: 'Issue a secure link from any client profile — clients check dates and documents on their own.', action: <Link href="/clients" className="button button-ghost" data-testid="link-onboard-portal" style={{ minHeight: 27, padding: '0 10px' }}>Clients</Link> },
    { done: false, label: 'Sync your calendar', copy: 'Use the gear icon above to subscribe Google, Outlook or Apple Calendar to your docket.', action: null },
  ];
  return (
    <section className="card detail-card onboard-card" data-testid="section-onboarding">
      <div className="section-head">
        <div>
          <div className="section-title">Set up your practice</div>
          <div className="section-kicker">Four small steps and Docketline is running at full tilt.</div>
        </div>
        <button className="button button-ghost" data-testid="button-dismiss-onboarding" style={{ minHeight: 27, padding: '0 8px' }} onClick={() => setDismissed(true)}><X size={13} /></button>
      </div>
      <div className="onboard-list">
        {steps.map((step, i) => (
          <div className="onboard-row" key={step.label}>
            <div className="onboard-check" style={{ background: step.done ? 'hsl(var(--chart-2) / .14)' : 'hsl(var(--muted))', color: step.done ? 'hsl(var(--chart-2))' : 'hsl(var(--muted-foreground))' }}>
              {step.done ? <Check size={13} /> : <span style={{ fontSize: 11, fontWeight: 800 }}>{i + 1}</span>}
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{step.label}</div>
              <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{step.copy}</div>
            </div>
            {step.action}
          </div>
        ))}
      </div>
    </section>
  );
}

function Dashboard() {
  const dashboard = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey(), staleTime: 30000 } });
  const cases     = useListCases({ page: 1, limit: 100, includeNotRetained: true },  { query: { queryKey: getListCasesQueryKey({ page: 1, limit: 100, includeNotRetained: true }),   staleTime: 30000 } });
  const clients   = useListClients({ page: 1, limit: 100 },{ query: { queryKey: getListClientsQueryKey({ page: 1, limit: 100 }), staleTime: 30000 } });
  const reports   = useGetReportsSummary(    { query: { queryKey: getGetReportsSummaryQueryKey(), staleTime: 30000 } });
  const caseRows = cases.data?.data ?? [];
  const clientTotal = clients.data?.total ?? 0;

  const hour = new Date().getHours();
  const greeting  = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const greetIcon = hour < 12 ? '🌤' : hour < 17 ? '☀️' : '🌙';
  const todayStr  = new Intl.DateTimeFormat('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());

  // ── Urgent court dates (next 7 days, served by the dashboard feed) ──
  const urgentCourtDates = useMemo(() =>
    (dashboard.data?.courtDates || [])
      .map((cd: any) => ({ caseId: cd.caseId, caseNumber: String(cd.caseNumber), clientName: cd.clientName, date: cd.date, days: daysUntil(cd.date) ?? 0 }))
      .filter((e) => e.days >= 0 && e.days <= 7)
      .sort((a, b) => a.days - b.days),
  [dashboard.data]);

  // ── Status donut ──
  const CHART_COLORS = ['#c95743','#2e8f7b','#e8a83e','#3d5e82','#a0765a','#7a8fa6'];
  const statusChartData = useMemo(() => {
    const counts: Record<string, number> = {};
    // The API already resolves the effective status, so a file with no signed
    // retainer lands under Not Retained unless a status was pinned on it.
    caseRows.forEach((c: any) => { const key = c.status || 'Unknown'; counts[key] = (counts[key] || 0) + 1; });
    return Object.entries(counts).map(([name, value], i) => ({ name, value, color: CHART_COLORS[i % CHART_COLORS.length] }));
  }, [caseRows]);

  // ── Lead source bar ──
  const leadSourceData = useMemo(() =>
    (reports.data?.leadSources || []).slice(0, 7).map((r: any) => ({
      name: r.label.length > 10 ? r.label.slice(0, 10) + '…' : r.label,
      fullName: r.label, cases: r.count,
    })),
  [reports.data]);

  // ── Revenue area (12 months) ──
  const revenueData = useMemo(() => {
    const now = new Date();
    const buckets: { month: string; collected: number; outstanding: number; total: number }[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.push({ month: d.toLocaleString('en-CA', { month: 'short' }), collected: 0, outstanding: 0, total: 0 });
    }
    caseRows.forEach((c: any) => {
      // Only files with a signed retainer are clients and carry revenue; files
      // without one must not inflate collected or fees.
      if (!c.retainerSignedDate) return;
      const d = new Date(c.intakeDate || c.updatedAt || '');
      if (isNaN(d.getTime())) return;
      const mo = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
      if (mo >= 0 && mo <= 11) {
        const idx = 11 - mo;
        const fee = c.totalFee || 0;
        const bal = c.balanceOwing || 0;
        buckets[idx].collected   += fee - bal;
        buckets[idx].outstanding += bal;
        buckets[idx].total       += fee;
      }
    });
    return buckets;
  }, [caseRows]);

  // ── Monthly new cases ──
  const caseVolumeData = useMemo(() => {
    const now = new Date();
    const buckets: { month: string; new: number; closed: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.push({ month: d.toLocaleString('en-CA', { month: 'short' }), new: 0, closed: 0 });
    }
    caseRows.forEach((c: any) => {
      const d = new Date(c.intakeDate || c.updatedAt || '');
      if (isNaN(d.getTime())) return;
      const mo = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
      if (mo >= 0 && mo <= 5) {
        buckets[5 - mo].new += 1;
        if (c.status === 'Closed' || c.status === 'Resolved') buckets[5 - mo].closed += 1;
      }
    });
    return buckets;
  }, [caseRows]);

  if (dashboard.isLoading || cases.isLoading) return (
    <div className="db-loading-shell">
      <div className="db-loading-hero">
        <div className="skeleton" style={{ width: 220, height: 14, borderRadius: 4 }} />
        <div className="skeleton" style={{ width: 380, height: 42, marginTop: 12, borderRadius: 8 }} />
        <div className="skeleton" style={{ width: 280, height: 14, marginTop: 10, borderRadius: 4 }} />
      </div>
      <div className="kpi-grid" style={{ marginTop: 32 }}>
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="card kpi-card" style={{ minHeight: 120 }}><div className="skeleton" style={{ width: 36, height: 36, borderRadius: 9 }} /><div className="skeleton" style={{ width: '60%', height: 10, marginTop: 18, borderRadius: 4 }} /><div className="skeleton" style={{ width: '80%', height: 28, marginTop: 10, borderRadius: 6 }} /></div>)}
      </div>
      <LoadingState rows={4} />
    </div>
  );
  if (dashboard.isError || !dashboard.data) return <><PageHeader eyebrow="Practice Overview" title="Dashboard" /><ErrorState onRetry={() => dashboard.refetch()} /></>;

  const data            = dashboard.data as any;
  const totalFees       = data.totalFees       || 0;
  const totalCollected  = data.totalCollected  || 0;
  const outstandingBal  = data.outstandingBalance || 0;
  const collectionRate  = totalFees > 0 ? Math.round(totalCollected / totalFees * 100) : 0;
  const totalClients    = clientTotal;
  const retainedCaseRows = caseRows.filter((c: any) => Number(c.amountReceived || 0) > 0);
  const resolvedCases   = retainedCaseRows.filter((c: any) => c.status === 'Resolved' || c.status === 'Closed').length;
  const winRate         = retainedCaseRows.length > 0 ? Math.round(resolvedCases / retainedCaseRows.length * 100) : 0;

  // ── KPI definitions ──
  const kpis = [
    { label: 'Active Cases',        value: data.activeCases,  rawValue: data.activeCases,  icon: BriefcaseBusiness, palette: 'accent',  foot: 'Matters in progress',        badge: null,                                  testid: 'value-active-cases' },
    { label: 'Revenue Collected',   value: money(totalCollected), rawValue: totalCollected, icon: TrendingUp,        palette: 'green',   foot: `${collectionRate}% of total billed`, badge: `${collectionRate}%`,          testid: 'value-total-collected' },
    { label: 'Outstanding',         value: money(outstandingBal), rawValue: outstandingBal, icon: Receipt,           palette: outstandingBal > 0 ? 'amber' : 'green', foot: outstandingBal > 0 ? 'Awaiting payment' : 'All settled', badge: null, testid: 'value-outstanding-balance' },
    { label: 'Follow-ups Due',      value: data.dueFollowUps, rawValue: data.dueFollowUps, icon: Bell,              palette: data.dueFollowUps > 0 ? 'amber' : 'green', foot: data.dueFollowUps > 0 ? 'Clients to call back' : 'All clear', badge: null, testid: 'value-due-followups' },
    { label: 'Total Clients',       value: totalClients,      rawValue: totalClients,       icon: Users,             palette: 'blue',    foot: 'Unique client records',      badge: null,                                  testid: 'value-total-clients' },
    { label: 'Court Dates / Week',  value: urgentCourtDates.length, rawValue: urgentCourtDates.length, icon: CalendarClock, palette: urgentCourtDates.length > 0 ? 'accent' : 'green', foot: urgentCourtDates.length > 0 ? 'Appearances this week' : 'Clear week ahead', badge: null, testid: 'value-court-week' },
  ] as const;

  const paletteMap: Record<string, { color: string; bg: string; glow: string }> = {
    accent: { color: '#c95743', bg: 'rgba(201,87,67,.1)',  glow: 'rgba(201,87,67,.18)' },
    green:  { color: '#2e8f7b', bg: 'rgba(46,143,123,.1)', glow: 'rgba(46,143,123,.15)' },
    amber:  { color: '#e8a83e', bg: 'rgba(232,168,62,.1)', glow: 'rgba(232,168,62,.15)' },
    blue:   { color: '#3d5e82', bg: 'rgba(61,94,130,.1)',  glow: 'rgba(61,94,130,.15)' },
  };

  return (
    <div className="db-root">

      {/* ══ HERO HEADER ══════════════════════════════════════════════════════ */}
      <div className="db-hero">
        <div className="db-hero-left">
          <div className="db-hero-eyebrow">
            <span className="db-live-dot" />
            {todayStr}
          </div>
          <h1 className="db-hero-title">
            {greetIcon} {greeting}, <GreetingName />.
          </h1>
          <p className="db-hero-sub">
            Your Ontario traffic law practice — live snapshot across {caseRows.length} {caseRows.length === 1 ? 'matter' : 'matters'} and {totalClients} {totalClients === 1 ? 'client' : 'clients'}.
          </p>
        </div>
        <div className="db-hero-actions">
          <Link href="/clients" className="button button-ghost" data-testid="link-view-clients" style={{ gap: 7 }}><Users size={14} /> Clients</Link>
          <Link href="/cases"   className="button button-ghost" data-testid="link-view-cases"   style={{ gap: 7 }}><BriefcaseBusiness size={14} /> Cases</Link>
          <Link href="/cases/new" className="button button-accent" data-testid="link-new-case"  style={{ gap: 7 }}><Plus size={14} /> New case</Link>
        </div>
      </div>

      {/* ══ FIRST-RUN ONBOARDING ════════════════════════════════════════════ */}
      <OnboardingCard caseCount={caseRows.length} clientCount={clientTotal} />

      {/* ══ COURT DATE ALERT ════════════════════════════════════════════════ */}
      {urgentCourtDates.length > 0 && (
        <div className="db-alert" data-testid="alert-urgent-court-dates">
          <div className="db-alert-pulse" />
          <Bell size={14} style={{ color: '#c95743', flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <strong style={{ fontSize: 13 }}>Court appearances this week</strong>
            <div className="db-alert-rows">
              {urgentCourtDates.map((e) => (
                <Link href={`/cases/${e.caseId}`} key={`${e.caseId}-${e.date}`} className="db-alert-row" data-testid={`alert-court-${e.caseId}`}>
                  <span style={{ fontWeight: 600 }}>{e.clientName}</span>
                  <span className="muted" style={{ fontSize: 11 }}>#{e.caseNumber}</span>
                  <CountdownBadge date={e.date} />
                  <span className="muted" style={{ fontSize: 10, marginLeft: 'auto' }}>{dateLabel(e.date)}</span>
                  <ArrowRight size={11} style={{ opacity: .5 }} />
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ══ KPI GRID ════════════════════════════════════════════════════════ */}
      <div className="kpi-grid">
        {kpis.map((kpi) => {
          const p = paletteMap[kpi.palette as string] ?? paletteMap.accent;
          return (
            <div className="db-kpi" key={kpi.label} style={{ '--kpi-color': p.color, '--kpi-bg': p.bg, '--kpi-glow': p.glow } as React.CSSProperties}>
              <div className="db-kpi-top">
                <div className="db-kpi-icon"><kpi.icon size={16} /></div>
                {kpi.badge && <span className="db-kpi-badge">{kpi.badge}</span>}
              </div>
              <div className="db-kpi-label">{kpi.label}</div>
              <div className="db-kpi-value" data-testid={kpi.testid}>{kpi.value}</div>
              <div className="db-kpi-foot">{kpi.foot}</div>
              <div className="db-kpi-bar">
                <div className="db-kpi-bar-fill" style={{ width: typeof kpi.rawValue === 'number' && kpi.rawValue > 0 ? '100%' : '0%' }} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ══ ROW 1 — Revenue + Status + Volume ══════════════════════════════ */}
      <div className="db-row db-row-top">

        {/* Revenue 12-month area chart */}
        <div className="card db-panel" style={{ flex: 2.2 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Revenue Overview</div>
              <div className="db-panel-sub">Collected vs outstanding · last 12 months</div>
            </div>
            <div style={{ display: 'flex', gap: 16 }}>
              <div className="db-legend-item"><span style={{ background: '#2e8f7b' }} />Collected</div>
              <div className="db-legend-item" style={{ opacity: .7 }}><span style={{ background: '#c95743' }} />Outstanding</div>
            </div>
          </div>
          <div style={{ height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={revenueData} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="gC" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%"  stopColor="#2e8f7b" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#2e8f7b" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="gO" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%"  stopColor="#c95743" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#c95743" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => v >= 1000 ? `$${(v/1000).toFixed(0)}k` : `$${v}`} tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} width={42} />
                <Tooltip content={<ChartTooltip money />} />
                <Area type="monotone" dataKey="collected"   name="Collected"   stroke="#2e8f7b" strokeWidth={2.5} fill="url(#gC)" dot={false} activeDot={{ r: 5, fill: '#2e8f7b' }} />
                <Area type="monotone" dataKey="outstanding" name="Outstanding" stroke="#c95743" strokeWidth={2}   fill="url(#gO)" dot={false} activeDot={{ r: 4, fill: '#c95743' }} strokeDasharray="5 3" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {/* Summary bar below chart */}
          <div className="db-revenue-summary">
            <div className="db-rev-item">
              <div className="db-rev-label">Total Billed</div>
              <div className="db-rev-value">{money(totalFees)}</div>
            </div>
            <div className="db-rev-divider" />
            <div className="db-rev-item">
              <div className="db-rev-label">Collected</div>
              <div className="db-rev-value" style={{ color: '#2e8f7b' }}>{money(totalCollected)}</div>
            </div>
            <div className="db-rev-divider" />
            <div className="db-rev-item">
              <div className="db-rev-label">Outstanding</div>
              <div className="db-rev-value" style={{ color: '#c95743' }}>{money(outstandingBal)}</div>
            </div>
            <div className="db-rev-divider" />
            <div className="db-rev-item">
              <div className="db-rev-label">Collection Rate</div>
              <div className="db-rev-value" style={{ color: collectionRate >= 80 ? '#2e8f7b' : '#e8a83e' }}>{collectionRate}%</div>
            </div>
          </div>
        </div>

        {/* Case status donut */}
        <div className="card db-panel" style={{ flex: 1 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Docket by Status</div>
              <div className="db-panel-sub">Active matter distribution</div>
            </div>
          </div>
          {statusChartData.length > 0 ? (
            <>
              <div style={{ position: 'relative', height: 170 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={statusChartData} cx="50%" cy="50%" innerRadius={50} outerRadius={76} paddingAngle={3} dataKey="value" stroke="none" animationBegin={0} animationDuration={900}>
                      {statusChartData.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                    </Pie>
                    <Tooltip content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return <div style={{ background: 'hsl(var(--sidebar))', border: '1px solid hsl(var(--sidebar-border))', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: 'hsl(var(--sidebar-foreground))' }}><strong>{d.name}</strong><br /><span style={{ opacity: .7 }}>{d.value} {d.value === 1 ? 'case' : 'cases'}</span></div>;
                    }} />
                  </PieChart>
                </ResponsiveContainer>
                {/* Center label */}
                <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', textAlign: 'center', pointerEvents: 'none' }}>
                  <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: '-.04em' }}>{caseRows.length}</div>
                  <div style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: '.1em', opacity: .5, marginTop: 2 }}>Total</div>
                </div>
              </div>
              <div className="db-donut-legend">
                {statusChartData.map((e) => (
                  <div key={e.name} className="db-donut-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                      <div style={{ width: 7, height: 7, borderRadius: 2, background: e.color, flexShrink: 0 }} />
                      <span style={{ fontSize: 11 }}>{e.name}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="db-donut-track"><div className="db-donut-fill" style={{ width: `${Math.round(e.value / Math.max(1, caseRows.length) * 100)}%`, background: e.color }} /></div>
                      <strong style={{ fontSize: 11, fontFamily: 'var(--app-font-mono)', minWidth: 16, textAlign: 'right' }}>{e.value}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : <EmptyState title="No cases yet" copy="Case status breakdown appears once matters are opened." />}
        </div>

        {/* Case volume grouped bar */}
        <div className="card db-panel" style={{ flex: 1 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Case Volume</div>
              <div className="db-panel-sub">New vs closed · last 6 months</div>
            </div>
          </div>
          <div style={{ height: 170, marginTop: 6 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={caseVolumeData} margin={{ top: 4, right: 4, left: -18, bottom: 0 }} barGap={2} barSize={10}>
                <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip content={<ChartTooltip />} />
                <Bar dataKey="new"    name="New"    fill="#3d5e82" radius={[3,3,0,0]} />
                <Bar dataKey="closed" name="Closed" fill="#2e8f7b" radius={[3,3,0,0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div style={{ display: 'flex', gap: 16, marginTop: 12, paddingTop: 12, borderTop: '1px solid hsl(var(--border))' }}>
            <div className="db-legend-item"><span style={{ background: '#3d5e82' }} />New</div>
            <div className="db-legend-item"><span style={{ background: '#2e8f7b' }} />Closed</div>
          </div>
          <div className="db-win-rate">
            <div style={{ fontSize: 11, opacity: .6 }}>Resolution rate</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: winRate >= 50 ? '#2e8f7b' : '#e8a83e', letterSpacing: '-.04em', marginTop: 4 }}>{winRate}%</div>
            <div className="db-win-track"><div className="db-win-fill" style={{ width: `${winRate}%` }} /></div>
          </div>
        </div>
      </div>

      {/* ══ ROW 2 — Lead Sources + Priority Cases + Payments ═══════════════ */}
      <div className="db-row db-row-bottom">

        {/* Lead source horizontal bars */}
        <div className="card db-panel" style={{ flex: 1 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Lead Sources</div>
              <div className="db-panel-sub">Where clients originate</div>
            </div>
          </div>
          {leadSourceData.length > 0 ? (
            <div style={{ height: 200, marginTop: 8 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={leadSourceData} layout="vertical" margin={{ top: 0, right: 12, left: 4, bottom: 0 }} barSize={10}>
                  <CartesianGrid strokeDasharray="2 4" stroke="hsl(var(--border))" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }} axisLine={false} tickLine={false} width={68} />
                  <Tooltip content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload;
                    return <div style={{ background: 'hsl(var(--sidebar))', border: '1px solid hsl(var(--sidebar-border))', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: 'hsl(var(--sidebar-foreground))' }}><strong>{d.fullName}</strong><br /><span style={{ opacity: .7 }}>{d.cases} {d.cases === 1 ? 'case' : 'cases'}</span></div>;
                  }} />
                  <Bar dataKey="cases" name="Cases" radius={[0, 4, 4, 0]}>
                    {leadSourceData.map((_: any, i: number) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <EmptyState title="No lead data" copy="Lead source stats appear after cases are created." />}
        </div>

        {/* Priority cases list */}
        <div className="card db-panel" style={{ flex: 1.5 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Priority Cases</div>
              <div className="db-panel-sub">Matters needing your next action</div>
            </div>
            <Link href="/cases" className="db-panel-link">All cases <ArrowRight size={11} /></Link>
          </div>
          <div className="db-priority-list">
            {(data as any).attentionCases?.length
              ? (data as any).attentionCases.slice(0, 7).map((item: any, idx: number) => (
                  <Link href={`/cases/${item.id}`} key={item.id} className="db-priority-row" data-testid={`row-attention-${item.id}`} style={{ animationDelay: `${idx * 55}ms` }}>
                    <div className="db-priority-num">{String(idx + 1).padStart(2, '0')}</div>
                    <div className="db-priority-accent" />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.clientName}</div>
                      <div style={{ fontSize: 10, opacity: .55, marginTop: 3 }}>#{item.caseNumber} · {item.offenceDescription || item.statuteCode || 'Traffic matter'}</div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                      <StatusPill status={item.status} />
                      <span style={{ fontSize: 10, fontFamily: 'var(--app-font-mono)', color: '#c95743' }}>
                        {item.nextFollowUpDate ? compactDate(item.nextFollowUpDate) : money(item.balanceOwing)}
                      </span>
                    </div>
                    <ArrowRight size={13} style={{ opacity: .35, flexShrink: 0 }} />
                  </Link>
                ))
              : <EmptyState title="All clear" copy="No overdue follow-ups right now. Nice work." />}
          </div>
        </div>

        {/* Recent payments feed */}
        <div className="card db-panel" style={{ flex: 1 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Recent Payments</div>
              <div className="db-panel-sub">Latest receipts across the practice</div>
            </div>
          </div>

          {/* Collected progress ring */}
          <div className="db-collection-ring">
            <svg width="86" height="86" viewBox="0 0 86 86">
              <circle cx="43" cy="43" r="36" fill="none" stroke="hsl(var(--muted))" strokeWidth="7" />
              <circle cx="43" cy="43" r="36" fill="none" stroke="#2e8f7b" strokeWidth="7"
                strokeDasharray={`${2 * Math.PI * 36 * collectionRate / 100} ${2 * Math.PI * 36}`}
                strokeLinecap="round" transform="rotate(-90 43 43)"
                style={{ transition: 'stroke-dasharray .9s cubic-bezier(.4,0,.2,1)' }} />
              <text x="43" y="39" textAnchor="middle" style={{ fontSize: 15, fontWeight: 700, fill: 'hsl(var(--foreground))', fontFamily: 'var(--app-font-mono)' }}>{collectionRate}%</text>
              <text x="43" y="53" textAnchor="middle" style={{ fontSize: 8, fill: 'hsl(var(--muted-foreground))', fontFamily: 'var(--app-font-mono)', textTransform: 'uppercase' }}>collected</text>
            </svg>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 11, opacity: .55 }}>Total billed</div>
              <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{money(totalFees)}</div>
              <div style={{ fontSize: 11, opacity: .55, marginTop: 8 }}>Collected</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#2e8f7b', marginTop: 2 }}>{money(totalCollected)}</div>
            </div>
          </div>

          <div className="db-payments-feed">
            {(data as any).recentPayments?.length
              ? (data as any).recentPayments.slice(0, 5).map((p: any) => (
                  <div key={p.id} className="db-payment-row">
                    <div className="db-payment-dot"><Check size={11} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{money(p.amount)}</div>
                      <div style={{ fontSize: 10, opacity: .55, marginTop: 2 }}>{p.method || 'Payment'}</div>
                    </div>
                    <div style={{ fontSize: 10, fontFamily: 'var(--app-font-mono)', opacity: .5 }}>{compactDate(p.date)}</div>
                  </div>
                ))
              : <EmptyState title="No payments yet" copy="Payments recorded on cases will show here." />}
          </div>
        </div>

        {/* Upcoming appointments panel */}
        <div className="card db-panel" style={{ flex: 1 }}>
          <div className="db-panel-head">
            <div>
              <div className="db-panel-title">Upcoming Appointments</div>
              <div className="db-panel-sub">Next scheduled meetings &amp; court dates</div>
            </div>
            <Link href="/appointments" className="db-panel-link">Calendar <ArrowRight size={11} /></Link>
          </div>
          <div style={{ padding: '4px 18px 14px' }}>
            <UpcomingAppointmentsPanel />
          </div>
        </div>
      </div>
    </div>
  );
}

function Cases() {
  const PAGE_SIZE = 20;
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('search') || '');
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [outstanding, setOutstanding] = useState(false);
  // Intake-month filter: "2026-01" means only files taken in January 2026.
  const [intakeMonth, setIntakeMonth] = useState('');
  const [sort, setSort] = useState<'appearance' | 'updatedAt' | 'caseNumber' | 'balanceOwing' | 'nextFollowUpDate'>('appearance');
  const [page, setPage] = useState(1);
  const intakeRange = useMemo(() => {
    if (!/^\d{4}-\d{2}$/.test(intakeMonth)) return {};
    const [year, month] = intakeMonth.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    return { dateFrom: `${intakeMonth}-01`, dateTo: `${intakeMonth}-${String(lastDay).padStart(2, '0')}` };
  }, [intakeMonth]);
  const filters = useMemo(() => ({ search: search || undefined, status: status || undefined, source: source || undefined, outstanding: outstanding || undefined, ...intakeRange }), [search, status, source, outstanding, intakeRange]);
  // The register opens on the nearest court appearance; the API orders it so
  // it holds across pages, not just the visible one.
  const params = useMemo(() => ({ ...filters, page, limit: PAGE_SIZE, sort }), [filters, page, sort]);
  const cases = useListCases(params, { query: { queryKey: getListCasesQueryKey(params), staleTime: 15000 } });
  const rows = useMemo(() => [...(cases.data?.data || [])].sort((a, b) => {
    if (sort === 'appearance') {
      const ad = a.nextAppearanceDate || '';
      const bd = b.nextAppearanceDate || '';
      if (ad && bd) return ad.localeCompare(bd) || b.caseNumber - a.caseNumber;
      if (ad) return -1;
      if (bd) return 1;
      return b.caseNumber - a.caseNumber;
    }
    // File numbers and balances are numbers: compare them as numbers so 1680
    // sits above 999 and $1,130 above $834.
    if (sort === 'caseNumber' || sort === 'balanceOwing') return Number(b[sort] ?? 0) - Number(a[sort] ?? 0);
    if (sort === 'updatedAt') return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
    return String(b[sort] || '').localeCompare(String(a[sort] || ''));
  }), [cases.data?.data, sort]);
  const urgentAppearances = rows.filter((item) => {
    if (!item.nextAppearanceDate) return false;
    const days = daysUntil(item.nextAppearanceDate);
    return days !== null && days >= 0 && days <= 7;
  }).length;
  useEffect(() => { setPage(1); }, [filters, sort]);
  return <><PageHeader eyebrow="Operations / Register" title="Cases" copy="Search the docket, spot balances, and move the next matter forward." action={<Link href="/cases/new" className="button button-accent" data-testid="link-cases-new"><Plus size={16} /> New case</Link>} />
    <section className="card table-card"><div className="toolbar cases-toolbar"><div className="input-wrap"><Search /><input className="field" data-testid="input-case-search" placeholder="Search client, phone, ticket, plate, court file, or case no." value={search} onChange={(e) => setSearch(e.target.value)} /></div><select className="select" data-testid="select-case-status" style={{ width: 145 }} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{statuses.map((item) => <option value={item} key={item}>{item}</option>)}<option value="Not Retained">Not Retained (no signed retainer)</option></select><select className="select" data-testid="select-case-source" style={{ width: 145 }} value={source} onChange={(e) => setSource(e.target.value)}><option value="">All sources</option>{leadSources.map((item) => <option value={item} key={item}>{item}</option>)}</select><button className={`button ${outstanding ? 'button-accent' : 'button-ghost'}`} data-testid="button-outstanding-filter" onClick={() => setOutstanding((value) => !value)}><Receipt size={14} /> Pending only</button><span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} title="Show only cases taken in this month"><CalendarDays size={14} style={{ color: 'hsl(var(--muted-foreground))' }} /><span className="intake-month-label">Intake month</span><input type="month" className="field" data-testid="input-case-intake-month" aria-label="Intake month" value={intakeMonth} onChange={(e) => setIntakeMonth(e.target.value)} style={{ width: 168 }} />{intakeMonth && <button type="button" className="button button-ghost" data-testid="button-clear-intake-month" aria-label="Show all intake months" title="Show all intake months" onClick={() => setIntakeMonth('')} style={{ minHeight: 38, padding: '0 8px' }}><X size={13} /></button>}</span><select className="select" data-testid="select-case-sort" style={{ width: 160 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="appearance">Next appearance (soonest)</option><option value="updatedAt">Recently updated</option><option value="caseNumber">Newest case first</option><option value="balanceOwing">Pending amount</option><option value="nextFollowUpDate">Follow-up date</option></select>{urgentAppearances > 0 && <span className="case-alert-pill" data-testid="pill-urgent-appearances"><AlertTriangle size={14} /> {urgentAppearances} appearance{urgentAppearances === 1 ? '' : 's'} this week</span>}</div>
      {cases.isLoading ? <LoadingState rows={7} /> : cases.isError ? <ErrorState onRetry={() => cases.refetch()} /> : rows.length === 0 ? <EmptyState title="No cases found" copy="Try a different search or clear your filters." action={<button className="button button-ghost" data-testid="button-clear-case-filters" onClick={() => { setSearch(''); setStatus(''); setSource(''); setOutstanding(false); setIntakeMonth(''); setPage(1); }}>Clear filters</button>} /> : <div className="table-scroll table-cards"><table className="data-table responsive-table cases-table"><thead><tr><th>Case</th><th>Client</th><th>Status</th><th>Intake</th><th>Appearance</th><th>Next follow-up</th><th>Total Payable</th><th>Received</th><th>Pending</th><th /></tr></thead><tbody>{rows.map((item) => { const nextDays = daysUntil(item.nextAppearanceDate); const urgent = nextDays !== null && nextDays >= 0 && nextDays <= 7; return <tr key={item.id} data-testid={`row-case-${item.id}`} className={urgent ? 'case-row-alert' : undefined}><td className="cell-primary"><Link href={`/cases/${item.id}`} className="data-link mono" data-testid={`link-case-${item.id}`}>#{item.caseNumber}</Link><div className="muted mono" style={{ marginTop: 4 }}>{(item.tickets?.[0]?.ticketNumber || item.ticketNumber || 'No ticket no.') + (item.tickets && item.tickets.length > 1 ? ` · ${item.tickets.length} tickets` : '')}</div></td><td className="cell-secondary"><Link href={`/cases/${item.id}`} className="data-link" data-testid={`link-client-case-${item.id}`}>{item.clientName}</Link><div className="muted" style={{ marginTop: 4 }}>{item.tickets && item.tickets.length > 1 ? `${item.tickets.length} tickets on one case` : item.offenceDescription || item.statuteCode || 'Traffic matter'}</div></td><td data-label="Status"><StatusPill status={item.status} />{(() => { const cats = item.documentCategories ?? []; if (cats.length > 0) return null; const gaps = missingCategories(item, cats); return gaps.length ? <div className="casefile-missing" data-testid={`text-missing-docs-${item.id}`} title={`Missing: ${gaps.map((key) => CATEGORY_LABEL[key]).join(', ')}`}>Missing {gaps.length === 1 ? CATEGORY_LABEL[gaps[0]].toLowerCase() : `${gaps.length} papers`}</div> : null; })()}</td><td className="mono" data-label="Intake" data-testid={`text-intake-${item.id}`} title={item.intakeDate ? dateLabel(item.intakeDate) : undefined}>{compactDate(item.intakeDate)}</td><td data-label="Appearance" className={urgent ? 'appearance-alert' : undefined}>{item.nextAppearanceDate ? <><div className="mono" style={{ fontWeight: urgent ? 700 : 500 }}>{compactDate(item.nextAppearanceDate)}{item.nextAppearanceTime ? <span className="muted" style={{ fontWeight: 400 }}> · {courtTimeLabel(item.nextAppearanceTime)}</span> : null}</div><CountdownBadge date={item.nextAppearanceDate} /></> : <span className="muted">—</span>}</td><td className="mono" data-label="Follow-up">{compactDate(item.nextFollowUpDate)}</td><td className="mono" data-label="Payable">{money(item.totalFee)}</td><td className="mono" data-label="Received" style={{ color: 'hsl(var(--chart-2))' }}>{money(Math.max(0, item.amountReceived ?? 0))}</td><td className="mono" data-label="Pending" style={{ color: item.balanceOwing > 0 ? 'hsl(var(--accent))' : 'hsl(var(--chart-2))' }}>{money(item.balanceOwing)}</td><td className="cell-action"><Link href={`/cases/${item.id}`} className="button button-ghost" data-testid={`button-open-case-${item.id}`} style={{ minHeight: 28, padding: '0 8px' }}>Open</Link></td></tr>; })}</tbody></table></div>}
      <PaginationControls page={cases.data?.page ?? 1} pageSize={cases.data?.pageSize ?? PAGE_SIZE} total={cases.data?.total ?? 0} onPageChange={setPage} />
    </section>
  </>;
}

function ClientForm({ onCreated }: { onCreated: (client: Client) => void }) {
  const create = useCreateClient();
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', leadSourceChannel: 'Referral', leadSourceDetail: '' });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = () => { if (!form.fullName.trim()) return; create.mutate({ data: { ...form, fullName: form.fullName.trim(), phone: form.phone || undefined, email: form.email || undefined, leadSourceDetail: form.leadSourceDetail || undefined } }, { onSuccess: (client) => { queryClient.invalidateQueries({ queryKey: getListClientsQueryKey() }); onCreated(client); } }); };
  return <div className="card detail-card"><div className="section-title">Add a client</div><div className="section-kicker">Create the client record first, then attach this case.</div><div className="form-grid" style={{ marginTop: 18 }}><div className="form-field full"><label className="form-label">Full name</label><input className="field" data-testid="input-client-name" value={form.fullName} onChange={(e) => set('fullName', e.target.value)} placeholder="e.g. Jordan Pereira" /><InlineClientConflictWarning name={form.fullName} phone={form.phone} email={form.email} /></div><div className="form-field"><label className="form-label">Phone</label><input className="field" data-testid="input-client-phone" value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="416 555 0182" /></div><div className="form-field"><label className="form-label">Email</label><input className="field" type="email" data-testid="input-client-email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="jordan@email.com" /></div><div className="form-field"><label className="form-label">Lead source</label><select className="select" data-testid="select-client-source" value={form.leadSourceChannel} onChange={(e) => set('leadSourceChannel', e.target.value)}>{leadSources.map((source) => <option key={source}>{source}</option>)}</select></div><div className="form-field"><label className="form-label">Source detail</label><input className="field" data-testid="input-client-source-detail" value={form.leadSourceDetail} onChange={(e) => set('leadSourceDetail', e.target.value)} placeholder="Who sent them?" /></div></div>{create.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 12 }}>Client could not be saved. Try again.</div>}<button className="button button-primary" data-testid="button-create-client" disabled={create.isPending || !form.fullName.trim()} onClick={submit} style={{ marginTop: 17 }}>{create.isPending ? <Loader2 className="animate-spin" size={15} /> : <Plus size={15} />} Create client</button></div>;
}

// A case is one client's bundle of tickets: every notice handed over at one
// stop is a row here, and the whole bundle is billed as a single matter.
type TicketDraft = { id: string; ticketNumber: string; statuteCode: string; offenceDescription: string };

const ticketDraftId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `t-${Math.random().toString(36).slice(2)}`;

const blankTicket = (): TicketDraft => ({ id: ticketDraftId(), ticketNumber: '', statuteCode: '', offenceDescription: '' });

const ticketDraftsFrom = (item?: {
  tickets?: { id: string; ticketNumber?: string | null; statuteCode?: string | null; offenceDescription?: string | null }[] | null;
  ticketNumber?: string | null;
  statuteCode?: string | null;
  offenceDescription?: string | null;
}): TicketDraft[] => {
  const rows = (item?.tickets ?? []).filter((ticket) => ticket.ticketNumber || ticket.statuteCode || ticket.offenceDescription);
  if (rows.length) {
    return rows.map((ticket) => ({ id: ticket.id, ticketNumber: ticket.ticketNumber || '', statuteCode: ticket.statuteCode || '', offenceDescription: ticket.offenceDescription || '' }));
  }
  if (item?.ticketNumber || item?.statuteCode || item?.offenceDescription) {
    return [{ id: ticketDraftId(), ticketNumber: item.ticketNumber || '', statuteCode: item.statuteCode || '', offenceDescription: item.offenceDescription || '' }];
  }
  return [blankTicket()];
};

// Blank rows are dropped before saving — an empty ticket is not a ticket.
const ticketPayload = (rows: TicketDraft[]) => rows
  .map((row) => ({
    id: row.id,
    ticketNumber: row.ticketNumber.trim() || null,
    statuteCode: row.statuteCode.trim() || null,
    offenceDescription: row.offenceDescription.trim() || null,
  }))
  .filter((row) => row.ticketNumber || row.statuteCode || row.offenceDescription);

function TicketRowsEditor({ rows, onChange }: { rows: TicketDraft[]; onChange: (rows: TicketDraft[]) => void }) {
  const setRow = (index: number, key: 'ticketNumber' | 'statuteCode' | 'offenceDescription', value: string) =>
    onChange(rows.map((row, position) => (position === index ? { ...row, [key]: value } : row)));
  const removeRow = (index: number) => onChange(rows.length <= 1 ? [blankTicket()] : rows.filter((_, position) => position !== index));
  return (
    <div className="ticket-rows" data-testid="ticket-rows">
      {rows.map((row, index) => (
        <div className="ticket-row" key={row.id} data-testid={`ticket-row-${index}`}>
          <div>
            <label className="form-label">Ticket number{rows.length > 1 ? ` ${index + 1}` : ''}</label>
            <input className="field" data-testid={index === 0 ? 'input-ticket-number' : `input-ticket-number-${index}`} value={row.ticketNumber} onChange={(e) => setRow(index, 'ticketNumber', e.target.value)} placeholder="e.g. T12345678" />
          </div>
          <div>
            <label className="form-label">Statute code</label>
            <input className="field" data-testid={index === 0 ? 'input-statute-code' : `input-statute-code-${index}`} value={row.statuteCode} onChange={(e) => setRow(index, 'statuteCode', e.target.value)} placeholder="HTA 128" />
          </div>
          <div>
            <label className="form-label">Offence</label>
            <input className="field" data-testid={index === 0 ? 'input-offence-description' : `input-offence-description-${index}`} value={row.offenceDescription} onChange={(e) => setRow(index, 'offenceDescription', e.target.value)} placeholder="Speeding 30 over" />
          </div>
          <button
            type="button"
            className="button button-ghost ticket-row-remove"
            aria-label="Remove this ticket"
            data-testid={`button-remove-ticket-${index}`}
            onClick={() => removeRow(index)}
            disabled={rows.length === 1 && !row.ticketNumber && !row.statuteCode && !row.offenceDescription}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="button button-ghost" data-testid="button-add-ticket" onClick={() => onChange([...rows, blankTicket()])}>
        <Plus size={14} /> Add another ticket
      </button>
      <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
        Several tickets for one client stay one case, with one fee and one invoice.
      </div>
    </div>
  );
}

type PaymentEditData = {
  amount: number;
  date: string;
  method: string;
  allocationType: string;
  receivedBy: string;
  reference?: string;
  note?: string;
};

// Payments are corrected in place: wrong amount, date, method or who took the
// money. The receipt number stays, and a recorded mistake can be removed.
function PaymentsEditor({ payments, onSave, onDelete, testIdPrefix = '', showEmpty = true }: {
  payments: Payment[];
  onSave: (paymentId: string, data: PaymentEditData) => Promise<void>;
  onDelete: (paymentId: string) => Promise<void>;
  testIdPrefix?: string;
  showEmpty?: boolean;
}) {
  const [editingId, setEditingId] = useState('');
  const [form, setForm] = useState({ amount: '', date: '', method: 'E-transfer', allocationType: 'Installment', receivedBy: '', reference: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = (p: Payment) => {
    setError('');
    setEditingId(p.id);
    setForm({
      amount: String(p.amount ?? ''),
      date: String(p.date ?? '').slice(0, 10),
      method: p.method || 'E-transfer',
      allocationType: p.allocationType || (p.isRefund ? 'Refund' : 'Installment'),
      receivedBy: p.receivedBy || '',
      reference: p.reference || '',
      note: p.note || '',
    });
  };
  const save = async (p: Payment) => {
    if (!editingId || !form.amount || !form.date) return;
    setBusy(true);
    setError('');
    try {
      await onSave(editingId, {
        amount: Number(form.amount),
        date: form.date,
        method: form.method,
        allocationType: p.isRefund ? 'Refund' : form.allocationType,
        receivedBy: form.receivedBy.trim(),
        reference: form.reference.trim() || undefined,
        note: form.note.trim() || undefined,
      });
      setEditingId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment could not be updated.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (p: Payment) => {
    const kind = p.isRefund ? 'refund' : 'payment';
    if (!window.confirm(`Delete the ${money(Number(p.amount))} ${kind}? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    try {
      await onDelete(p.id);
      if (editingId === p.id) setEditingId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment could not be deleted.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid={`${testIdPrefix}list-case-payments`}>
      {payments.length ? payments.map((p) => {
        const editing = editingId === p.id;
        return (
          <div key={p.id} data-testid={`${testIdPrefix}row-payment-${p.receiptNumber || p.id}`} style={{ borderTop: '1px solid hsl(var(--border))', padding: '7px 0', opacity: p.isVoided ? 0.6 : 1 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, fontSize: 12, flexWrap: 'wrap' }}>
              <span style={{ minWidth: 0, flex: 1 }}>
                <strong>{p.receiptNumber || (p.isRefund ? 'Refund' : 'Payment')}</strong>
                <span className="muted"> · {p.method || 'Other'} · {dateLabel(p.date ? new Date(p.date).toISOString().slice(0, 10) : null)}{p.receivedBy ? ` · ${p.receivedBy}` : ''}{p.allocationType ? ` · ${p.allocationType}` : ''}</span>
                {p.isRefund ? <span className="pill pill-refund" style={{ marginLeft: 6 }}>REFUND</span> : null}
                {p.isVoided ? <span className="pill pill-void" style={{ marginLeft: 6 }}>VOID</span> : null}
                {p.note ? <span className="muted"> · {p.note}</span> : null}
              </span>
              <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{p.isRefund ? `−${money(Number(p.amount))}` : money(Number(p.amount))}</span>
              <span style={{ display: 'inline-flex', gap: 6 }}>
                <button type="button" className="button button-ghost" style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} data-testid={`${testIdPrefix}button-edit-payment-${p.id}`} onClick={() => (editing ? setEditingId('') : start(p))}><PenLine size={12} /> {editing ? 'Close' : 'Edit'}</button>
                <button type="button" className="button button-danger" style={{ minHeight: 24, padding: '0 8px' }} data-testid={`${testIdPrefix}button-delete-payment-${p.id}`} title="Delete this payment" disabled={busy} onClick={() => remove(p)}><Trash2 size={12} /></button>
              </span>
            </div>
            {editing && (
              <div className="mini-form" style={{ marginTop: 8 }}>
                <div className="form-grid">
                  <div className="form-field"><label className="form-label">Amount (CAD)</label><input className="field" type="number" min="0.01" step="0.01" data-testid={`${testIdPrefix}input-edit-payment-amount-${p.id}`} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
                  <div className="form-field"><label className="form-label">Date</label><input className="field" type="date" data-testid={`${testIdPrefix}input-edit-payment-date-${p.id}`} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
                  <div className="form-field"><label className="form-label">Method</label><select className="select" data-testid={`${testIdPrefix}select-edit-payment-method-${p.id}`} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}><option>E-transfer</option><option>Cash</option><option>Card</option><option>Cheque</option><option>Money order</option><option>Wire</option><option>Other</option></select></div>
                  {!p.isRefund && <div className="form-field"><label className="form-label">Allocation</label><select className="select" data-testid={`${testIdPrefix}select-edit-payment-allocation-${p.id}`} value={form.allocationType} onChange={(e) => setForm({ ...form, allocationType: e.target.value })}><option>Installment</option><option>Retainer</option><option>Final Payment</option><option>Disbursement</option><option>General</option></select></div>}
                </div>
                {!p.isRefund && <div className="form-grid" style={{ marginTop: 10 }}>
                  <div className="form-field"><label className="form-label">Received by</label><input className="field" data-testid={`${testIdPrefix}input-edit-payment-received-by-${p.id}`} value={form.receivedBy} onChange={(e) => setForm({ ...form, receivedBy: e.target.value })} /></div>
                  <div className="form-field"><label className="form-label">Reference</label><input className="field" data-testid={`${testIdPrefix}input-edit-payment-reference-${p.id}`} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Cheque / transaction no." /></div>
                </div>}
                <input className="field" style={{ marginTop: 10 }} data-testid={`${testIdPrefix}input-edit-payment-note-${p.id}`} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Note" />
                <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="button button-primary" style={{ minHeight: 28, padding: '0 12px', fontSize: 11 }} data-testid={`${testIdPrefix}button-save-payment-${p.id}`} disabled={busy || !form.amount || !form.date} onClick={() => save(p)}>{busy ? <Loader2 className="animate-spin" size={13} /> : <Check size={13} />} Save payment</button>
                  <button type="button" className="button button-ghost" style={{ minHeight: 28, padding: '0 12px', fontSize: 11 }} onClick={() => { setEditingId(''); setError(''); }}>Cancel</button>
                </div>
                {error && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }} data-testid={`${testIdPrefix}error-edit-payment-${p.id}`}>{error}</div>}
              </div>
            )}
          </div>
        );
      }) : (showEmpty ? <div className="muted" style={{ fontSize: 12, padding: '6px 0' }}>No payment recorded on this file yet.</div> : null)}
      {error && !editingId ? <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }}>{error}</div> : null}
    </div>
  );
}

function NewCase() {
  const [, setLocation] = useLocation();
  const clients = useListClients({ page: 1, limit: 100 }, { query: { queryKey: getListClientsQueryKey({ page: 1, limit: 100 }), staleTime: 15000 } });
  const create = useCreateCase();
  const courtDate = useCreateCourtDate();
  // The paperwork is gathered once, as a single bundle, and rides onto the
  // case when it saves — no slot-by-slot detour on the desk.
  const [paper, setPaper] = useState<PaperDraft[]>([]);
  const [firstCourtDate, setFirstCourtDate] = useState('');
  const [firstCourtTime, setFirstCourtTime] = useState('');
  const [deadlineTouched, setDeadlineTouched] = useState(false);
  const [savingFiles, setSavingFiles] = useState('');
  const [saveWarning, setSaveWarning] = useState('');
  const [showClient, setShowClient] = useState(false);
  const [selectedClient, setSelectedClient] = useState('');
  const [createdClient, setCreatedClient] = useState<Client | null>(null);
  const [ticketRows, setTicketRows] = useState<TicketDraft[]>(() => [blankTicket()]);
  const [form, setForm] = useState({ intakeDate: localToday(), offenceDate: '', officeCode: '', courtLocation: 'Ontario Court of Justice', status: 'Open', totalFee: '', nextFollowUpDate: '', firstNote: '', responseDeadline: '', filedDate: '', retainerSignedDate: '', citationIssuingAgency: '', officerName: '', officerBadgeNumber: '', offenceLocation: '', speedAlleged: '', speedLimit: '', speedUnit: 'km/h', licencePlate: '', licencePlateRegion: 'ON', vehicleMake: '', vehicleModel: '', vehicleYear: '', vehicleColour: '', vehicleVIN: '', driversLicenceNumber: '', driversLicenceRegion: 'ON', driversLicenceExpiry: '', courtFileNumber: '', courtRoomNumber: '', courtJurisdiction: '', hearingType: '', partType: '', retainerAmount: '', retainerPaidDate: '', setFine: '', victimSurcharge: '', disbursements: '', priority: 'Normal', assignedTo: '', tags: '', disclosureRequestedDate: '', disclosureReceivedDate: '' });
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const num = (v: string) => (v === '' ? undefined : Number(v));
  const txt = (v: string) => (v.trim() ? v.trim() : undefined);
  // The notice gives 15 days from service to pick an option. Prefill the
  // deadline from the offence date until someone types their own.
  useEffect(() => {
    if (!deadlineTouched && form.offenceDate) {
      setForm((current) => ({ ...current, responseDeadline: addDays(form.offenceDate, 15) }));
    }
  }, [form.offenceDate, deadlineTouched]);

  // The case must exist before documents can hang off it, so the intake saves
  // the record first and then sends the bundle onto it, every page in turn.
  const saveIntakeFiles = async (caseId: string) => {
    setSaveWarning('');
    for (const [index, item] of paper.entries()) {
      setSavingFiles(`Uploading ${index + 1} of ${paper.length} — ${item.file.name}`);
      try {
        await uploadDocument(caseId, item.file, item.category);
      } catch {
        setSaveWarning('The case was saved, but some attachments did not upload. Add them from the case page.');
      }
    }
    if (firstCourtDate) {
      setSavingFiles('Saving the court date…');
      try {
        await courtDate.mutateAsync({ id: caseId, data: { date: firstCourtDate, time: firstCourtTime || undefined, court: txt(form.courtLocation), roomNumber: txt(form.courtRoomNumber) } });
        // The court date is mirrored into the schedule on the server: refresh it now.
        queryClient.invalidateQueries({ queryKey: ['/api/appointments'] });
      } catch {
        setSaveWarning('The case was saved, but the court date did not. Add it from the case page.');
      }
    }
    setSavingFiles('');
  };
  const submit = () => { if (!selectedClient || !form.offenceDate || !form.totalFee) return; const tickets = ticketPayload(ticketRows); const firstTicket = tickets[0]; create.mutate({ data: { clientId: selectedClient, intakeDate: form.intakeDate, offenceDate: form.offenceDate, status: form.status, totalFee: Number(form.totalFee), tickets, ticketNumber: firstTicket?.ticketNumber ?? undefined, statuteCode: firstTicket?.statuteCode ?? undefined, offenceDescription: firstTicket?.offenceDescription ?? undefined, officeCode: txt(form.officeCode), courtLocation: txt(form.courtLocation), nextFollowUpDate: form.nextFollowUpDate || undefined, firstNote: txt(form.firstNote), responseDeadline: form.responseDeadline || undefined, filedDate: form.filedDate || undefined, retainerSignedDate: form.retainerSignedDate || undefined, citationIssuingAgency: txt(form.citationIssuingAgency), officerName: txt(form.officerName), officerBadgeNumber: txt(form.officerBadgeNumber), offenceLocation: txt(form.offenceLocation), speedAlleged: num(form.speedAlleged), speedLimit: num(form.speedLimit), speedUnit: (form.speedUnit as 'km/h' | 'mph' | undefined) || undefined, licencePlate: txt(form.licencePlate), licencePlateRegion: txt(form.licencePlateRegion), vehicleMake: txt(form.vehicleMake), vehicleModel: txt(form.vehicleModel), vehicleYear: num(form.vehicleYear), vehicleColour: txt(form.vehicleColour), vehicleVIN: txt(form.vehicleVIN), driversLicenceNumber: txt(form.driversLicenceNumber), driversLicenceRegion: txt(form.driversLicenceRegion), driversLicenceExpiry: form.driversLicenceExpiry || undefined, courtFileNumber: txt(form.courtFileNumber), courtRoomNumber: txt(form.courtRoomNumber), courtJurisdiction: txt(form.courtJurisdiction), hearingType: txt(form.hearingType), partType: txt(form.partType), retainerAmount: num(form.retainerAmount), retainerPaidDate: form.retainerPaidDate || undefined, setFine: num(form.setFine), victimSurcharge: num(form.victimSurcharge), disbursements: num(form.disbursements), priority: (form.priority as 'Low' | 'Normal' | 'High' | 'Urgent' | undefined) || undefined, assignedTo: txt(form.assignedTo), tags: form.tags ? form.tags.split(',').map((t) => t.trim()).filter(Boolean) : undefined, disclosureRequestedDate: form.disclosureRequestedDate || undefined, disclosureReceivedDate: form.disclosureReceivedDate || undefined } }, { onSuccess: async (item) => { queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() }); queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); await saveIntakeFiles(item.id); queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(item.id) }); setLocation(`/cases/${item.id}`); } }); };
  if (clients.isLoading) return <><PageHeader eyebrow="Operations / Intake" title="New case" /><LoadingState rows={5} /></>;
  return <><PageHeader eyebrow="Operations / Intake" title="Open a new matter" copy="Start with the client, then capture only what the docket needs to move." action={<Link href="/cases" className="button button-ghost" data-testid="link-cancel-intake"><ArrowLeft size={15} /> Cancel</Link>} />
    {(!clients.data?.data?.length && !createdClient) || showClient ? <div style={{ marginBottom: 18 }}><ClientForm onCreated={(client) => { setCreatedClient(client); setSelectedClient(client.id); setShowClient(false); }} /></div> : null}
    <section className="card detail-card"><div className="section-title">Case intake</div><div className="section-kicker">Client, ticket, court date and the paperwork. Everything else can wait.</div><div className="form-grid" style={{ marginTop: 20 }}><div className="form-field full"><label className="form-label">Client</label><div style={{ display: 'flex', gap: 8 }}><select className="select" data-testid="select-intake-client" value={selectedClient} onChange={(e) => setSelectedClient(e.target.value)}><option value="">Select a client</option>{(clients.data?.data || []).map((client) => <option value={client.id} key={client.id}>{client.fullName}</option>)}</select>{!showClient && <button className="button button-ghost" data-testid="button-add-intake-client" onClick={() => setShowClient(true)}><Plus size={15} /> New client</button>}</div></div><div className="form-field"><label className="form-label">Intake date</label><input className="field" type="date" data-testid="input-intake-date" value={form.intakeDate} onChange={(e) => set('intakeDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Offence date</label><input className="field" type="date" data-testid="input-offence-date" value={form.offenceDate} onChange={(e) => set('offenceDate', e.target.value)} /></div><div className="form-field full"><label className="form-label">Tickets <span className="muted">(one row per notice)</span></label><TicketRowsEditor rows={ticketRows} onChange={setTicketRows} /></div><div className="form-field full"><InlineCaseConflictWarning ticketNumber={ticketRows[0]?.ticketNumber || ''} statuteCode={ticketRows[0]?.statuteCode || ''} clientId={selectedClient || undefined} /></div><div className="form-field full"><InlineIncidentWarning offenceDate={form.offenceDate} ticketNumber={ticketRows[0]?.ticketNumber || ''} officerName={form.officerName} officerBadgeNumber={form.officerBadgeNumber} offenceLocation={form.offenceLocation} clientId={selectedClient || undefined} /></div><div className="form-field"><label className="form-label">Response deadline <span className="muted">(15 days)</span></label><input className="field" type="date" data-testid="input-response-deadline" value={form.responseDeadline} onChange={(e) => { setDeadlineTouched(true); set('responseDeadline', e.target.value); }} /></div><div className="form-field"><label className="form-label">Court location</label><input className="field" data-testid="input-court-location" value={form.courtLocation} onChange={(e) => set('courtLocation', e.target.value)} /></div><div className="form-field"><label className="form-label">Status</label><select className="select" data-testid="select-intake-status" value={form.status} onChange={(e) => set('status', e.target.value)}>{statuses.map((item) => <option key={item}>{item}</option>)}</select></div><div className="form-field"><label className="form-label">Filed date <span className="muted">(when filed in court)</span></label><input className="field" type="date" data-testid="input-filed-date" value={form.filedDate} onChange={(e) => set('filedDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Retainer signed <span className="muted">(date client signed)</span></label><input className="field" type="date" data-testid="input-retainer-signed" value={form.retainerSignedDate} onChange={(e) => set('retainerSignedDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Total fee (CAD)</label><input className="field" type="number" min="0" data-testid="input-total-fee" value={form.totalFee} onChange={(e) => set('totalFee', e.target.value)} placeholder="1250" /></div><div className="form-field"><label className="form-label">Next follow-up</label><input className="field" type="date" data-testid="input-next-followup" value={form.nextFollowUpDate} onChange={(e) => set('nextFollowUpDate', e.target.value)} /></div><div className="form-field"><label className="form-label">First court date <span className="muted">(optional)</span></label><input className="field" type="date" data-testid="input-first-court-date" value={firstCourtDate} onChange={(e) => setFirstCourtDate(e.target.value)} /></div><div className="form-field"><label className="form-label">First court time</label><input className="field" type="time" data-testid="input-first-court-time" value={firstCourtTime} onChange={(e) => setFirstCourtTime(e.target.value)} /></div><div className="form-field full"><label className="form-label">First note <span className="muted">(optional)</span></label><textarea className="textarea" data-testid="input-first-note" value={form.firstNote} onChange={(e) => set('firstNote', e.target.value)} placeholder="What should you remember when you return to this file?" /></div></div><div className="intake-step"><span className="intake-step-num"><Camera size={11} /></span><div><div className="intake-step-title">Paperwork</div><div className="intake-step-sub">Everything goes in once — the notice, the licence, the ID, whatever else was handed over. They attach to the file the moment it opens.</div></div></div><PaperworkPicker files={paper} busy={!!savingFiles} setFiles={setPaper} /><div className="attach-note">Plate, licence number and officer details are printed on the ticket — they travel with the photo, so there is nothing to type.</div><details className="intake-extra" data-testid="details-intake-extended"><summary>Add ticket, vehicle, driver, court &amp; fee details (optional)</summary><div className="form-grid" style={{ marginTop: 14 }}><div className="form-field full"><div className="form-label" style={{ textTransform: 'uppercase', letterSpacing: '.07em', fontSize: 10 }}>Ticket &amp; officer</div></div><div className="form-field"><label className="form-label">Issuing agency</label><input className="field" data-testid="input-citation-agency" value={form.citationIssuingAgency} onChange={(e) => set('citationIssuingAgency', e.target.value)} placeholder="Peel Regional Police" /></div><div className="form-field"><label className="form-label">Officer name</label><input className="field" data-testid="input-officer-name" value={form.officerName} onChange={(e) => set('officerName', e.target.value)} placeholder="Const. J. Whitfield" /></div><div className="form-field"><label className="form-label">Badge number</label><input className="field" data-testid="input-officer-badge" value={form.officerBadgeNumber} onChange={(e) => set('officerBadgeNumber', e.target.value)} /></div><div className="form-field"><label className="form-label">Offence location</label><input className="field" data-testid="input-offence-location" value={form.offenceLocation} onChange={(e) => set('offenceLocation', e.target.value)} placeholder="Hwy 410 @ Courtneypark" /></div><div className="form-field full"><div className="form-label" style={{ textTransform: 'uppercase', letterSpacing: '.07em', fontSize: 10, marginTop: 6 }}>Vehicle &amp; speed</div></div><div className="form-field"><label className="form-label">Speed alleged</label><input className="field" type="number" data-testid="input-speed-alleged" value={form.speedAlleged} onChange={(e) => set('speedAlleged', e.target.value)} /></div><div className="form-field"><label className="form-label">Speed limit</label><input className="field" type="number" data-testid="input-speed-limit" value={form.speedLimit} onChange={(e) => set('speedLimit', e.target.value)} /></div><div className="form-field"><label className="form-label">Speed unit</label><select className="select" data-testid="select-speed-unit" value={form.speedUnit} onChange={(e) => set('speedUnit', e.target.value)}><option>km/h</option><option>mph</option></select></div><div className="form-field"><label className="form-label">Licence plate</label><input className="field" data-testid="input-licence-plate" value={form.licencePlate} onChange={(e) => set('licencePlate', e.target.value)} placeholder="DHD P231" /></div><div className="form-field"><label className="form-label">Plate region</label><input className="field" data-testid="input-plate-region" value={form.licencePlateRegion} onChange={(e) => set('licencePlateRegion', e.target.value)} /></div><div className="form-field"><label className="form-label">Make</label><input className="field" data-testid="input-vehicle-make" value={form.vehicleMake} onChange={(e) => set('vehicleMake', e.target.value)} placeholder="Honda" /></div><div className="form-field"><label className="form-label">Model</label><input className="field" data-testid="input-vehicle-model" value={form.vehicleModel} onChange={(e) => set('vehicleModel', e.target.value)} placeholder="Civic" /></div><div className="form-field"><label className="form-label">Year</label><input className="field" type="number" data-testid="input-vehicle-year" value={form.vehicleYear} onChange={(e) => set('vehicleYear', e.target.value)} placeholder="2023" /></div><div className="form-field"><label className="form-label">Colour</label><input className="field" data-testid="input-vehicle-colour" value={form.vehicleColour} onChange={(e) => set('vehicleColour', e.target.value)} /></div><div className="form-field"><label className="form-label">VIN</label><input className="field" data-testid="input-vehicle-vin" value={form.vehicleVIN} onChange={(e) => set('vehicleVIN', e.target.value)} /></div><div className="form-field full"><div className="form-label" style={{ textTransform: 'uppercase', letterSpacing: '.07em', fontSize: 10, marginTop: 6 }}>Driver's licence</div></div><div className="form-field"><label className="form-label">Driver&apos;s licence no.</label><input className="field" data-testid="input-dl-number" value={form.driversLicenceNumber} onChange={(e) => set('driversLicenceNumber', e.target.value)} placeholder="P0606 59409 30610" /></div><div className="form-field"><label className="form-label">Licence region</label><input className="field" data-testid="input-dl-region" value={form.driversLicenceRegion} onChange={(e) => set('driversLicenceRegion', e.target.value)} /></div><div className="form-field"><label className="form-label">Licence expiry</label><input className="field" type="date" data-testid="input-dl-expiry" value={form.driversLicenceExpiry} onChange={(e) => set('driversLicenceExpiry', e.target.value)} /></div><div className="form-field full"><div className="form-label" style={{ textTransform: 'uppercase', letterSpacing: '.07em', fontSize: 10, marginTop: 6 }}>Court</div></div><div className="form-field"><label className="form-label">Court file no.</label><input className="field" data-testid="input-court-file" value={form.courtFileNumber} onChange={(e) => set('courtFileNumber', e.target.value)} placeholder="CF-26-009871" /></div><div className="form-field"><label className="form-label">Room</label><input className="field" data-testid="input-court-room" value={form.courtRoomNumber} onChange={(e) => set('courtRoomNumber', e.target.value)} /></div><div className="form-field"><label className="form-label">Jurisdiction</label><input className="field" data-testid="input-court-jurisdiction" value={form.courtJurisdiction} onChange={(e) => set('courtJurisdiction', e.target.value)} placeholder="Brampton" /></div><div className="form-field"><label className="form-label">Hearing type</label><input className="field" data-testid="input-hearing-type" value={form.hearingType} onChange={(e) => set('hearingType', e.target.value)} placeholder="Trial" /></div><div className="form-field"><label className="form-label">Part type</label><input className="field" data-testid="input-part-type" value={form.partType} onChange={(e) => set('partType', e.target.value)} placeholder="Part I" /></div><div className="form-field full"><div className="form-label" style={{ textTransform: 'uppercase', letterSpacing: '.07em', fontSize: 10, marginTop: 6 }}>Fees, retainer &amp; workflow</div></div><div className="form-field"><label className="form-label">Retainer amount</label><input className="field" type="number" data-testid="input-retainer-amount" value={form.retainerAmount} onChange={(e) => set('retainerAmount', e.target.value)} /></div><div className="form-field"><label className="form-label">Retainer paid date</label><input className="field" type="date" data-testid="input-retainer-paid" value={form.retainerPaidDate} onChange={(e) => set('retainerPaidDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Set fine</label><input className="field" type="number" data-testid="input-set-fine" value={form.setFine} onChange={(e) => set('setFine', e.target.value)} /></div><div className="form-field"><label className="form-label">Victim surcharge</label><input className="field" type="number" data-testid="input-victim-surcharge" value={form.victimSurcharge} onChange={(e) => set('victimSurcharge', e.target.value)} /></div><div className="form-field"><label className="form-label">Disbursements</label><input className="field" type="number" data-testid="input-disbursements" value={form.disbursements} onChange={(e) => set('disbursements', e.target.value)} /></div><div className="form-field"><label className="form-label">Priority</label><select className="select" data-testid="select-priority" value={form.priority} onChange={(e) => set('priority', e.target.value)}>{['Low', 'Normal', 'High', 'Urgent'].map((p) => <option key={p}>{p}</option>)}</select></div><div className="form-field"><label className="form-label">Assigned to</label><input className="field" data-testid="input-assigned-to" value={form.assignedTo} onChange={(e) => set('assignedTo', e.target.value)} /></div><div className="form-field"><label className="form-label">Tags <span className="muted">(comma separated)</span></label><input className="field" data-testid="input-tags" value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="speeding, trial" /></div><div className="form-field"><label className="form-label">Disclosure requested</label><input className="field" type="date" data-testid="input-disclosure-requested" value={form.disclosureRequestedDate} onChange={(e) => set('disclosureRequestedDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Disclosure received</label><input className="field" type="date" data-testid="input-disclosure-received" value={form.disclosureReceivedDate} onChange={(e) => set('disclosureReceivedDate', e.target.value)} /></div></div></details>{saveWarning && <div className="intake-warn">{saveWarning}</div>}{create.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 12, marginTop: 15 }}>Case could not be created. Check the required fields and try again.</div>}<div className="form-actions"><span className="intake-progress">{savingFiles}</span><Link href="/cases" className="button button-ghost" data-testid="button-cancel-case">Cancel</Link><button className="button button-accent" data-testid="button-create-case" disabled={create.isPending || !!savingFiles || !selectedClient || !form.offenceDate || !form.totalFee} onClick={submit}>{create.isPending ? <Loader2 className="animate-spin" size={15} /> : <FilePlus2 size={15} />} Open case</button></div></section>
  </>;
}

function CaseDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const { status: authStatus } = useAuthState();
  const detail = useGetCase(id, { query: { queryKey: getGetCaseQueryKey(id), staleTime: 10000 } });
  const update = useUpdateCase();
  const remove = useDeleteCase();
  const payment = useCreatePayment();
  const note = useCreateNote();
  const [editing, setEditing] = useState(false);
  const [paymentForm, setPaymentForm] = useState({ amount: '', date: localToday(), method: 'E-transfer', note: '', reference: '', allocationType: 'Installment', receivedBy: '' });
  // What the desk has to hand over after a payment: the receipt, and the
  // invoice the payment opened or settled — both shareable without a detour.
  const [lastPayment, setLastPayment] = useState<{
    receipt: string;
    amount: number;
    total: number;
    balance: number;
    invoice: { id: string; number: number; status: string; created: boolean } | null;
  } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteVisible, setNoteVisible] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [ticketRows, setTicketRows] = useState<TicketDraft[]>(() => [blankTicket()]);
  const item = detail.data;
  const startEdit = () => { if (!item) return; setForm({ intakeDate: item.intakeDate?.slice(0, 10) || '', offenceDate: item.offenceDate?.slice(0, 10) || '', ticketNumber: item.ticketNumber || '', statuteCode: item.statuteCode || '', offenceDescription: item.offenceDescription || '', officeCode: item.officeCode || '', courtLocation: item.courtLocation || '', status: item.status || 'Open', totalFee: String(item.totalFee), nextFollowUpDate: item.nextFollowUpDate?.slice(0, 10) || '', responseDeadline: item.responseDeadline?.slice(0, 10) || '', filedDate: item.filedDate?.slice(0, 10) || '', retainerSignedDate: item.retainerSignedDate?.slice(0, 10) || '', citationIssuingAgency: item.citationIssuingAgency || '', officerName: item.officerName || '', officerBadgeNumber: item.officerBadgeNumber || '', offenceLocation: item.offenceLocation || '', speedAlleged: String(item.speedAlleged ?? ''), speedLimit: String(item.speedLimit ?? ''), speedUnit: item.speedUnit || 'km/h', licencePlate: item.licencePlate || '', licencePlateRegion: item.licencePlateRegion || '', vehicleMake: item.vehicleMake || '', vehicleModel: item.vehicleModel || '', vehicleYear: String(item.vehicleYear ?? ''), vehicleColour: item.vehicleColour || '', vehicleVIN: item.vehicleVIN || '', driversLicenceNumber: item.driversLicenceNumber || '', driversLicenceRegion: item.driversLicenceRegion || '', driversLicenceExpiry: item.driversLicenceExpiry?.slice(0, 10) || '', courtFileNumber: item.courtFileNumber || '', courtRoomNumber: item.courtRoomNumber || '', courtJurisdiction: item.courtJurisdiction || '', hearingType: item.hearingType || '', partType: item.partType || '', retainerAmount: String(item.retainerAmount ?? ''), retainerPaidDate: item.retainerPaidDate?.slice(0, 10) || '', setFine: String(item.setFine ?? ''), victimSurcharge: String(item.victimSurcharge ?? ''), disbursements: String(item.disbursements ?? ''), outcome: item.outcome || '', reducedCharge: item.reducedCharge || '', courtFineAmount: String(item.courtFineAmount ?? ''), demeritPoints: String(item.demeritPoints ?? ''), licenceSuspended: item.licenceSuspended == null ? '' : String(item.licenceSuspended), suspensionDays: String(item.suspensionDays ?? ''), closedDate: item.closedDate?.slice(0, 10) || '', priority: item.priority || 'Normal', assignedTo: item.assignedTo || '', tags: (item.tags || []).join(', '), disclosureRequestedDate: item.disclosureRequestedDate?.slice(0, 10) || '', disclosureReceivedDate: item.disclosureReceivedDate?.slice(0, 10) || '' }); setTicketRows(ticketDraftsFrom(item)); setEditing(true); };
  const editNum = (v?: string) => (v === undefined || v === '' ? undefined : Number(v));
  const editTxt = (v?: string) => (v === undefined || v.trim() === '' ? null : v.trim());
  const editDay = (v?: string) => (v === undefined || v === '' ? null : v);
  const saveEdit = () => { if (!item) return; const tickets = ticketPayload(ticketRows); const firstTicket = tickets[0]; update.mutate({ id, data: { intakeDate: form.intakeDate, offenceDate: form.offenceDate, tickets, ticketNumber: firstTicket?.ticketNumber ?? undefined, statuteCode: firstTicket?.statuteCode ?? undefined, offenceDescription: firstTicket?.offenceDescription ?? undefined, officeCode: form.officeCode || undefined, courtLocation: form.courtLocation || undefined, status: form.status, totalFee: Number(form.totalFee), nextFollowUpDate: form.nextFollowUpDate || null, responseDeadline: editDay(form.responseDeadline), filedDate: editDay(form.filedDate), retainerSignedDate: editDay(form.retainerSignedDate), citationIssuingAgency: editTxt(form.citationIssuingAgency), officerName: editTxt(form.officerName), officerBadgeNumber: editTxt(form.officerBadgeNumber), offenceLocation: editTxt(form.offenceLocation), speedAlleged: editNum(form.speedAlleged), speedLimit: editNum(form.speedLimit), speedUnit: editTxt(form.speedUnit), licencePlate: editTxt(form.licencePlate), licencePlateRegion: editTxt(form.licencePlateRegion), vehicleMake: editTxt(form.vehicleMake), vehicleModel: editTxt(form.vehicleModel), vehicleYear: editNum(form.vehicleYear), vehicleColour: editTxt(form.vehicleColour), vehicleVIN: editTxt(form.vehicleVIN), driversLicenceNumber: editTxt(form.driversLicenceNumber), driversLicenceRegion: editTxt(form.driversLicenceRegion), driversLicenceExpiry: editDay(form.driversLicenceExpiry), courtFileNumber: editTxt(form.courtFileNumber), courtRoomNumber: editTxt(form.courtRoomNumber), courtJurisdiction: editTxt(form.courtJurisdiction), hearingType: editTxt(form.hearingType), partType: editTxt(form.partType), retainerAmount: editNum(form.retainerAmount), retainerPaidDate: editDay(form.retainerPaidDate), setFine: editNum(form.setFine), victimSurcharge: editNum(form.victimSurcharge), disbursements: editNum(form.disbursements), outcome: editTxt(form.outcome), reducedCharge: editTxt(form.reducedCharge), courtFineAmount: editNum(form.courtFineAmount), demeritPoints: editNum(form.demeritPoints), licenceSuspended: form.licenceSuspended === '' ? null : form.licenceSuspended === 'true', suspensionDays: editNum(form.suspensionDays), closedDate: editDay(form.closedDate), priority: editTxt(form.priority), assignedTo: editTxt(form.assignedTo), tags: form.tags ? form.tags.split(',').map((t) => t.trim()).filter(Boolean) : null, disclosureRequestedDate: editDay(form.disclosureRequestedDate), disclosureReceivedDate: editDay(form.disclosureReceivedDate) } }, { onSuccess: (updated) => { queryClient.setQueryData(getGetCaseQueryKey(id), (old) => old ? { ...old, ...updated } : updated);
        // The PATCH response is the flat case only; the audit note it just wrote
        // (and any court mirror) live in the detail payload, so refetch it.
        queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        setEditing(false);
      } }); };
  const changeStatus = (next: string) => {
    if (!item || !next || next === item.status) return;
    update.mutate({ id, data: { status: next } }, { onSuccess: (updated) => {
      queryClient.setQueryData(getGetCaseQueryKey(id), (old) => old ? { ...old, ...updated } : updated);
      queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    } });
  };
  const addPayment = () => {
    const receivedBy = paymentForm.receivedBy.trim();
    if (!paymentForm.amount) return;
    const amount = Number(paymentForm.amount);
    const total = item?.totalOwed ?? amount;
    // Without a signed retainer the file has no receivable yet, so the first
    // payment is measured against the quoted fee; once signed, balanceOwing rules.
    const balanceBefore = item?.retainerSignedDate ? (item?.balanceOwing ?? total) : total;
    setLastPayment(null);
    payment.mutate({ id, data: { amount, date: paymentForm.date, method: paymentForm.method, note: paymentForm.note || undefined, reference: paymentForm.reference.trim() || undefined, allocationType: paymentForm.allocationType as 'Retainer' | 'Installment' | 'Final Payment' | 'Disbursement' | 'General', receivedBy: receivedBy || undefined } }, {
      onSuccess: (recorded) => {
        queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetReportsSummaryQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetReportCollectionsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
        const invoiceStatus = recorded.invoiceStatus ?? 'sent';
        setLastPayment({
          receipt: recorded.receiptNumber ?? '',
          amount,
          total,
          balance: invoiceStatus === 'paid' ? 0 : Math.max(0, Math.round((balanceBefore - amount) * 100) / 100),
          invoice: recorded.invoiceId && recorded.invoiceNumber != null
            ? { id: recorded.invoiceId, number: recorded.invoiceNumber, status: invoiceStatus, created: !!recorded.invoiceCreated }
            : null,
        });
        setPaymentForm((current) => ({ ...current, amount: '', note: '', reference: '' }));
        setShowPaymentForm(false);
      },
    });
  };
  const addNote = () => { if (!noteText.trim()) return; note.mutate({ id, data: { text: noteText.trim(), clientVisible: noteVisible || undefined } }, { onSuccess: () => { queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) }); setNoteText(''); setNoteVisible(false); setShowNoteForm(false); } }); };
  const noteUpdate = useUpdateCaseNote();
  const noteDelete = useDeleteCaseNote();
  const voidPayment = useVoidCasePayment();
  const refundPayment = useRefundCasePayment();
  const afterPaymentChange = (updated: CaseDetail) => { queryClient.setQueryData(getGetCaseQueryKey(id), updated); queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); queryClient.invalidateQueries({ queryKey: getGetReportsSummaryQueryKey() }); queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() }); };
  // Editing or deleting a payment re-reads the case detail so the money band,
  // invoice status and reports all settle to the corrected ledger.
  const updatePayment = async (paymentId: string, data: PaymentEditData) => {
    const res = await fetch(`${basePath}/api/cases/${id}/payments/${paymentId}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(data),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((payload as { error?: string }).error || 'Payment could not be updated.');
    afterPaymentChange(payload as CaseDetail);
    queryClient.invalidateQueries({ queryKey: getGetReportsSummaryQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetReportCollectionsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
  };
  const deletePayment = async (paymentId: string) => {
    const res = await fetch(`${basePath}/api/cases/${id}/payments/${paymentId}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((payload as { error?: string }).error || 'Payment could not be deleted.');
    afterPaymentChange(payload as CaseDetail);
    setLastPayment(null);
    queryClient.invalidateQueries({ queryKey: getGetReportsSummaryQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetReportCollectionsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListInvoicesQueryKey() });
  };
  const editNote = (noteId: string, text: string) => { const next = window.prompt('Edit note', text); if (next === null || !next.trim() || next.trim() === text) return; noteUpdate.mutate({ id, noteId, data: { text: next.trim() } }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) }) }); };
  const deleteNote = (noteId: string) => { if (!window.confirm('Delete this note? This cannot be undone.')) return; noteDelete.mutate({ id, noteId }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) }) }); };
  const voidPay = (paymentId: string, amount: number) => { const reason = window.prompt(`Void the ${money(amount)} payment? Reason:`, ''); if (reason === null) return; voidPayment.mutate({ id, paymentId, data: { reason: reason.trim() || 'Voided' } }, { onSuccess: afterPaymentChange }); };
  const refundPay = (paymentId: string, amount: number) => { const reason = window.prompt(`Refund the ${money(amount)} payment. Reason:`, ''); if (reason === null) return; refundPayment.mutate({ id, paymentId, data: { reason: reason.trim() || 'Refund issued' } }, { onSuccess: afterPaymentChange }); };
  const deleteThis = () => { if (window.confirm('Move this case out of the active docket?')) remove.mutate({ id }, { onSuccess: () => { queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() }); queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); setLocation('/cases'); } }); };

  // Court dates (server-synced)
  const courtDate = useCreateCourtDate();
  const removeCourtDate = useDeleteCourtDate();
  // An appearance is called for at a courthouse, in a room, at a time — all
  // three are printed on the notice, so all three sit with the date. They are
  // pre-filled from the file because the next date usually sits where the last
  // one did.
  const blankCourtForm = () => ({ date: '', time: '', court: item?.courtLocation || '', roomNumber: item?.courtRoomNumber || '', outcome: '', notes: '' });
  const [courtForm, setCourtForm] = useState(blankCourtForm);

  // Documents (server-synced)
  const uploadDoc = useCreateDocument();
  const docsQuery = useListCaseDocuments(id, { query: { queryKey: getListCaseDocumentsQueryKey(id), staleTime: 10000 } });
  const docs = docsQuery.data?.data || [];
  // The firm retainer template is the default attachment for every new signature
  // request. Signed copies are proof of a past signing, never a document to send
  // out again, so they are skipped both here and in the picker.
  const isSignedCopy = (doc: { name: string; category?: string | null }) => / — signed /i.test(doc.name);
  const retainerTemplateDoc = () => docs.find((doc) => doc.category === 'retainer' && !isSignedCopy(doc));

  // Court confirmation: once a matter is Confirmed the paper that proves it
  // belongs on the file — one tap here, and it shows up in the client portal.
  const confirmationInput = useRef<HTMLInputElement>(null);
  const [confirmationUpload, setConfirmationUpload] = useState<{ state: 'idle' | 'busy' | 'error'; error?: string }>({ state: 'idle' });
  const confirmationDocs = docs.filter((doc) => doc.category === 'confirmation');
  const uploadConfirmation = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setConfirmationUpload({ state: 'busy' });
    const prepared = await prepareChecked(file);
    if ('error' in prepared) {
      setConfirmationUpload({ state: 'error', error: prepared.error });
      return;
    }
    try {
      await uploadDocument(id, prepared.file, 'confirmation');
      queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      setConfirmationUpload({ state: 'idle' });
    } catch (err) {
      setConfirmationUpload({ state: 'error', error: err instanceof Error ? err.message : 'The confirmation could not be uploaded.' });
    }
  };

  // Client portal — the same private link the client record hands out, right
  // on the file the office is working.
  const clientId = item?.clientId ?? '';
  const clientQuery = useGetClient(clientId, { query: { queryKey: getGetClientQueryKey(clientId), enabled: !!clientId, staleTime: 15000 } });
  const issuePortal = useCreatePortalLink();
  const revokePortal = useRevokePortalLink();
  const emailPortal = useSendPortalEmail();
  const [copiedPortal, setCopiedPortal] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState('');
  const portalUrl = clientQuery.data?.portalToken ? `${window.location.origin}${basePath}/portal/${clientQuery.data.portalToken}` : '';
  const refreshClient = () => queryClient.invalidateQueries({ queryKey: getGetClientQueryKey(clientId) });
  const copyPortalLink = async () => {
    if (!portalUrl) return;
    setCopiedPortal(await copyText(portalUrl));
    setTimeout(() => setCopiedPortal(false), 1800);
  };
  const emailPortalLink = () => {
    const fallback = clientQuery.data?.email || item?.email || '';
    const address = window.prompt('Send the portal link to:', fallback);
    if (address === null) return;
    const trimmed = address.trim();
    if (!trimmed) {
      setEmailFeedback('No email address given — add one to the client record or copy the link instead.');
      return;
    }
    emailPortal.mutate({ id: clientId, data: { email: trimmed } }, {
      onSuccess: (result) => {
        refreshClient();
        setEmailFeedback(result.emailed
          ? `Portal link emailed to ${result.to ?? trimmed}.`
          : `Email service not configured on the server — the link is ready to copy below (intended for ${result.to ?? trimmed}).`);
      },
    });
  };

  // Signature requests
  const sigQuery = useListSignatureRequests(id, { query: { queryKey: getListSignatureRequestsQueryKey(id) } });
  const sigCreate = useCreateSignatureRequest();
  const sigDelete = useDeleteSignatureRequest();
  const sigSend = useSendSignatureRequest();
  const [sigForm, setSigForm] = useState({ title: '', documentId: '', agreementText: '' });
  const [sigEmailOnCreate, setSigEmailOnCreate] = useState(true);
  const [copiedSig, setCopiedSig] = useState('');
  const [sigNotice, setSigNotice] = useState<Record<string, string>>({});
  const sigFormRef = useRef<HTMLDivElement>(null);
  const [openRecordId, setOpenRecordId] = useState('');
  const [printRecord, setPrintRecord] = useState<SignatureRecord | null>(null);
  const [printSeq, setPrintSeq] = useState(0);
  // Every add-form on this page is secondary to the file itself, so they open
  // on request instead of turning the page into a stack of empty inputs.
  const [showCourtForm, setShowCourtForm] = useState(false);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [showNoteForm, setShowNoteForm] = useState(false);
  const [showSigForm, setShowSigForm] = useState(false);
  // Reopening application (Ontario Form 102.1, Early Resolution): the office
  // fills the court form from the file, saves the PDF under Filing / NOI, and
  // sends it for the client's signature on the defendant line.
  const reopeningMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const buildReopeningDefaults = () => {
    const now = new Date();
    return {
      clientName: item?.clientName ?? '',
      streetNumber: '',
      street: '',
      apartment: '',
      municipality: '',
      postalCode: '',
      phone: item?.phone ?? '',
      email: item?.email ?? '',
      offenceDescription: item?.offenceDescription ?? '',
      fileNumber: item?.courtFileNumber || item?.ticketNumber || '',
      offenceDate: item?.offenceDate ? String(item.offenceDate).slice(0, 10) : '',
      convictionDate: '',
      ground: 'a' as 'a' | 'b',
      aAttempt: '' as '' | 'trial' | 'early_resolution',
      aExplain: '',
      bNotice: '' as '' | 'offence_notice' | 'early_resolution_notice' | 'notice_of_trial',
      bOption: '' as '' | 'early_resolution' | 'trial',
      bExplain: '',
      attentionDay: '',
      attentionMonth: '',
      attentionYear: '',
      previousApplication: false,
      swornAt: 'Etobicoke',
      swornDay: String(now.getDate()),
      swornMonth: now.toLocaleString('en-CA', { month: 'long' }),
      swornYear: String(now.getFullYear()),
    };
  };
  const [showReopeningForm, setShowReopeningForm] = useState(false);
  const [reopeningFields, setReopeningFields] = useState(() => buildReopeningDefaults());
  const [reopeningBusy, setReopeningBusy] = useState(false);
  const [reopeningError, setReopeningError] = useState('');
  const [reopeningNotice, setReopeningNotice] = useState('');
  const reopeningFormRef = useRef<HTMLDivElement>(null);
  const signatureRequests = sigQuery.data?.data ?? [];
  const recordQuery = useGetSignatureRecord(id, openRecordId, {
    query: { queryKey: getGetSignatureRecordQueryKey(id, openRecordId), enabled: !!openRecordId },
  });
  const addSignatureRequest = () => {
    if (!sigForm.title.trim()) return;
    const emailNow = sigEmailOnCreate;
    sigCreate.mutate(
      { id, data: { title: sigForm.title.trim(), documentId: sigForm.documentId || undefined, agreementText: sigForm.agreementText || undefined } },
      {
        onSuccess: (created) => {
          queryClient.invalidateQueries({ queryKey: getListSignatureRequestsQueryKey(id) });
          setSigForm({ title: '', documentId: '', agreementText: '' });
          setShowSigForm(false);
          // Sending is the point of the request, so the office can ask for it
          // now instead of finding the row and pressing Email afterwards.
          if (emailNow) sendSignature(created.id);
        },
      },
    );
  };
  const deleteSignatureRequest = (requestId: string) => {
    sigDelete.mutate({ id, requestId }, { onSuccess: () => queryClient.invalidateQueries({ queryKey: getListSignatureRequestsQueryKey(id) }) });
  };
  const copySignLink = async (token: string) => {
    const copied = await copyText(`${window.location.origin}${basePath}/sign/${token}`);
    if (copied) {
      setCopiedSig(token);
      setTimeout(() => setCopiedSig(''), 1800);
    }
  };
  // Sending is the step that makes this a retainer rather than a note to self.
  // Every failure still leaves the office holding the link, so it degrades to
  // copy-paste instead of a dead end.
  const sendSignature = (requestId: string) => {
    sigSend.mutate(
      { id, requestId },
      {
        onSuccess: (result) => {
          const notice = result.sent
            ? `Emailed to ${result.to ?? 'the client'}.`
            : result.reason === 'not_configured'
              ? 'Email is not set up on this server — copy the link instead.'
              : result.reason === 'no_client_email'
                ? 'This client has no email on file — copy the link instead.'
                : 'The email did not send — copy the link instead.';
          setSigNotice((current) => ({ ...current, [requestId]: notice }));
          queryClient.invalidateQueries({ queryKey: getListSignatureRequestsQueryKey(id) });
        },
        onError: () => setSigNotice((current) => ({ ...current, [requestId]: 'The email could not be sent — copy the link instead.' })),
      },
    );
  };
  // A retainer is 90% boilerplate. Filling it from the file means the office
  // edits a fee line instead of retyping the whole agreement for every client.
  const retainerTerms = () => {
    const fee = item?.totalFee ? { total: money(item.totalFee), retainer: item.retainerAmount ? money(item.retainerAmount) : '' } : null;
    return [
      `I retain this office to act for me on the ticket described on this file (case #${item?.caseNumber ?? ''}${item?.ticketNumber ? `, ticket ${item.ticketNumber}` : ''}).`,
      fee
        ? `Fee: ${fee.total}${fee.retainer ? `, with ${fee.retainer} payable on signing and the balance within 30 days` : ', payable within 30 days'}.`
        : '',
      'Court costs, disbursements and any attendance outside this scope are extra and will be quoted before they are incurred.',
      'I understand that no particular outcome is guaranteed, that I must tell the office at once if my contact details change, and that I may end this retainer in writing at any time.',
    ].filter(Boolean).join('\n\n');
  };
  // The firm's retainer PDF (retainer-source-updated.pdf): every blank starts
  // from this file, stays editable for what the file does not hold, and the
  // paralegal signs it here before it goes out for the client's signature.
  const buildRetainerDefaults = () => {
    // Case fees are stored tax-inclusive: split the 13% HST out of the total
    // so the retainer reads fee $300 + HST $39 = total $339, not $339 + HST.
    // Prices are whole dollars — no cents or decimal points on the retainer.
    const gross = Math.round(Number(item?.totalFee ?? 0));
    const fee = gross ? Math.round(gross / 1.13) : 0;
    const hst = gross ? gross - fee : 0;
    const now = new Date();
    const charge = [item?.statuteCode, item?.offenceDescription].filter(Boolean).join(' — ');
    const details = [
      `Case #${item?.caseNumber ?? ''}`,
      item?.ticketNumber ? `Ticket ${item.ticketNumber}` : '',
      charge,
      item?.courtLocation ?? '',
    ].filter(Boolean).join(' · ');
    return {
      clientName: item?.clientName ?? '',
      matterType: 'traffic' as 'traffic' | 'immigration' | 'other',
      details,
      legalFee: gross ? String(fee) : '',
      hst: gross ? String(hst) : '',
      total: gross ? String(gross) : '',
      datedAt: 'Etobicoke',
      day: String(now.getDate()),
      month: now.toLocaleString('en-CA', { month: 'long' }),
      year: String(now.getFullYear()),
      paralegalName: 'Mukhtar Ahmad',
    };
  };
  const [showRetainer, setShowRetainer] = useState(false);
  const [retainerFields, setRetainerFields] = useState(() => buildRetainerDefaults());
  const [lawyerSignature, setLawyerSignature] = useState<string | null>(null);
  const [retainerPadKey, setRetainerPadKey] = useState(0);
  const [retainerBusy, setRetainerBusy] = useState(false);
  const [retainerError, setRetainerError] = useState('');
  // Signatures the office saved once; picking one stamps it on the retainer.
  type SavedSignature = { id: string; name: string; dataUrl: string };
  const [savedSignatures, setSavedSignatures] = useState<SavedSignature[]>([]);
  const [selectedSignatureId, setSelectedSignatureId] = useState('');
  const [savingSignature, setSavingSignature] = useState(false);
  const [signatureNotice, setSignatureNotice] = useState('');
  const [signatureName, setSignatureName] = useState('');
  const loadSavedSignatures = async (preferredName?: string) => {
    try {
      const res = await fetch(`${basePath}/api/signatures`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { data?: SavedSignature[] };
      const list = Array.isArray(data.data) ? data.data : [];
      setSavedSignatures(list);
      // Signed by the authorized paralegal by default: their saved signature is
      // pre-selected so a retainer is never generated with a blank line.
      const clean = (name: string) => name.trim().toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ');
      const wanted = clean(preferredName ?? '');
      const first = wanted.split(' ')[0] ?? '';
      const match = wanted
        ? list.find((sig) => clean(sig.name) === wanted)
          // Saved names can differ by a letter (Mukhtar Ahmad vs Ahamad).
          ?? list.find((sig) => first.length > 1 && clean(sig.name).split(' ')[0] === first)
        : undefined;
      if (match) {
        setSelectedSignatureId(match.id);
        setLawyerSignature(match.dataUrl);
        setRetainerPadKey((key) => key + 1);
        setSignatureNotice(`Using saved signature — ${match.name}.`);
      }
    } catch {
      // Saved signatures are a convenience; drawing on the pad still works.
    }
  };
  const pickSavedSignature = (sig: SavedSignature) => {
    setSelectedSignatureId(sig.id);
    setLawyerSignature(sig.dataUrl);
    setRetainerPadKey((key) => key + 1);
    setSignatureNotice(`Using saved signature — ${sig.name}.`);
  };
  const onDrawSignature = (dataUrl: string | null) => {
    setLawyerSignature(dataUrl);
    if (dataUrl) setSelectedSignatureId('');
  };
  const saveSignature = async () => {
    if (!lawyerSignature) return;
    const fallback = authStatus?.user?.name || retainerFields.paralegalName || 'Paralegal';
    const name = (signatureName.trim() || fallback).slice(0, 80);
    if (!name) return;
    setSavingSignature(true);
    setSignatureNotice('');
    try {
      const res = await fetch(`${basePath}/api/signatures`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ name, dataUrl: lawyerSignature }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'The signature could not be saved.');
      const saved = data as SavedSignature;
      setSavedSignatures((current) => [saved, ...current.filter((sig) => sig.id !== saved.id)]);
      setSelectedSignatureId(saved.id);
      setSignatureNotice(`Saved — next time just pick “${saved.name}”.`);
    } catch (err) {
      setSignatureNotice(err instanceof Error ? err.message : 'The signature could not be saved.');
    } finally {
      setSavingSignature(false);
    }
  };
  const deleteSavedSignature = async (sig: SavedSignature) => {
    const res = await fetch(`${basePath}/api/signatures/${sig.id}`, { method: 'DELETE', credentials: 'same-origin' }).catch(() => null);
    if (!res || !res.ok) return;
    setSavedSignatures((current) => current.filter((item) => item.id !== sig.id));
    if (selectedSignatureId === sig.id) setSelectedSignatureId('');
  };
  // Retainer viewer: the paper is shown in a dialog before (or after) it is
  // sent, so the office never has to leave the case to check what the client
  // will read.
  const [retainerView, setRetainerView] = useState<{ name: string; type: string; url: string } | null>(null);
  const [retainerViewOpen, setRetainerViewOpen] = useState(false);
  const [retainerViewLoading, setRetainerViewLoading] = useState(false);
  const [retainerViewError, setRetainerViewError] = useState('');
  const [retainerViewBroken, setRetainerViewBroken] = useState(false);
  const retainerViewUrl = useRef('');
  const closeRetainerView = () => {
    if (retainerViewUrl.current) URL.revokeObjectURL(retainerViewUrl.current);
    retainerViewUrl.current = '';
    setRetainerViewOpen(false);
    setRetainerView(null);
    setRetainerViewLoading(false);
    setRetainerViewBroken(false);
  };
  const viewRetainerDoc = async (doc: { id: string; name: string; type?: string | null; size?: number | null }) => {
    setRetainerViewError('');
    setRetainerViewBroken(false);
    setRetainerViewLoading(true);
    setRetainerViewOpen(true);
    if (retainerViewUrl.current) {
      URL.revokeObjectURL(retainerViewUrl.current);
      retainerViewUrl.current = '';
    }
    setRetainerView(null);
    try {
      const dataUrl = await readDocumentDataUrl(id, doc);
      const blob = await (await fetch(dataUrl)).blob();
      const url = URL.createObjectURL(blob);
      retainerViewUrl.current = url;
      setRetainerView({ name: doc.name, type: doc.type || 'application/pdf', url });
    } catch {
      setRetainerViewError(`Could not open ${doc.name}.`);
    } finally {
      setRetainerViewLoading(false);
    }
  };
  useEffect(() => {
    if (!retainerViewOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRetainerView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [retainerViewOpen]);
  useEffect(() => () => {
    if (retainerViewUrl.current) URL.revokeObjectURL(retainerViewUrl.current);
  }, []);
  // Matches a signature request to the document on file it points at, even
  // for older rows that only carry the name. A signed request opens its filed
  // signed copy (same title, "— signed DATE.pdf") rather than the blank template.
  const docForRequest = (request: { title?: string | null; status?: string | null; documentId?: string | null; documentName?: string | null }) => {
    if (request.status === 'signed' && request.title) {
      const signed = docs.find((doc) => doc.name.startsWith(`${request.title} — signed `));
      if (signed) return signed;
    }
    return docs.find((doc) => doc.id === request.documentId) ?? docs.find((doc) => doc.name === request.documentName);
  };
  const attachedRetainerDoc = docs.find((doc) => doc.id === sigForm.documentId);
  const retainerAmount = (value: string) => Math.max(0, Number(String(value).replace(/[^0-9.]/g, '')) || 0);
  // Editing the fee or HST keeps the total in step; the total can still be typed over.
  // Every figure is rounded to whole dollars — no cents or decimal points.
  const setRetainerFee = (value: string) => {
    const fee = Math.round(retainerAmount(value));
    const hst = Math.round(fee * 0.13);
    setRetainerFields((current) => ({
      ...current,
      legalFee: value,
      hst: value ? String(hst) : '',
      total: value ? String(fee + hst) : '',
    }));
  };
  const setRetainerHst = (value: string) => {
    const fee = Math.round(retainerAmount(retainerFields.legalFee));
    const hst = Math.round(retainerAmount(value));
    setRetainerFields((current) => ({
      ...current,
      hst: value,
      total: current.legalFee || value ? String(fee + hst) : '',
    }));
  };
  // The client-facing total includes HST: typing it back-splits the 13%.
  const setRetainerTotal = (value: string) => {
    const gross = Math.round(retainerAmount(value));
    const fee = gross ? Math.round(gross / 1.13) : 0;
    const hst = gross ? gross - fee : 0;
    setRetainerFields((current) => ({
      ...current,
      total: value,
      legalFee: value ? String(fee) : '',
      hst: value ? String(hst) : '',
    }));
  };
  const useRetainerTemplate = () => {
    const defaults = buildRetainerDefaults();
    setRetainerFields(defaults);
    setLawyerSignature(null);
    setSelectedSignatureId('');
    setSignatureNotice('');
    setSignatureName('Mukhtar Ahmad');
    setRetainerPadKey((key) => key + 1);
    setRetainerError('');
    setShowReopeningForm(false);
    setShowRetainer(true);
    setShowSigForm(true);
    void loadSavedSignatures(defaults.paralegalName);
    setSigForm((current) => ({
      title: current.title.trim() || 'Retainer agreement',
      documentId: current.documentId,
      agreementText: current.agreementText.trim() || retainerTerms(),
    }));
    setSigNotice((current) => ({ ...current, __template: 'Fields filled from this file — check them, sign as the authorized paralegal, then generate the PDF.' }));
    setTimeout(() => sigFormRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  };
  const generateRetainerPdf = async () => {
    if (!retainerFields.clientName.trim()) return;
    setRetainerBusy(true);
    setRetainerError('');
    try {
      const res = await fetch(`${basePath}/api/cases/${id}/retainer`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ fields: retainerFields, lawyerSignatureDataUrl: lawyerSignature }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'The retainer PDF could not be generated.');
      await queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(id) });
      setSigForm((current) => ({ ...current, title: current.title.trim() || 'Retainer agreement', documentId: (data as { id?: string }).id || '' }));
      setSigNotice((current) => ({
        ...current,
        __template: `${(data as { name?: string }).name || 'Retainer agreement'} generated${lawyerSignature ? ' with your signature' : ''} and attached below — create the signing link to send it to the client.`,
      }));
    } catch (err) {
      setRetainerError(err instanceof Error ? err.message : 'The retainer PDF could not be generated.');
    } finally {
      setRetainerBusy(false);
    }
  };
  // Reopening application (Form 102.1) — filled from this file, saved under
  // Filing / NOI, and sent to the client for signature when ready.
  const setReopeningField = <K extends keyof ReturnType<typeof buildReopeningDefaults>>(
    key: K,
    value: ReturnType<typeof buildReopeningDefaults>[K],
  ) => {
    setReopeningFields((current) => ({ ...current, [key]: value }));
  };
  const openReopeningForm = () => {
    setReopeningFields(buildReopeningDefaults());
    setReopeningError('');
    setReopeningNotice('');
    setShowReopeningForm(true);
    setShowSigForm(false);
    setTimeout(() => reopeningFormRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  };
  const saveReopeningForm = async () => {
    const res = await fetch(`${basePath}/api/cases/${id}/reopening-form`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ fields: reopeningFields }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error || 'The reopening form could not be generated.');
    return data as { id: string; name: string; type?: string; size?: number };
  };
  const previewReopeningForm = async () => {
    setReopeningBusy(true);
    setReopeningError('');
    try {
      const doc = await saveReopeningForm();
      await queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(id) });
      setReopeningNotice(`${doc.name} is saved on the case under Filing / NOI.`);
      await viewRetainerDoc(doc);
    } catch (err) {
      setReopeningError(err instanceof Error ? err.message : 'The reopening form could not be generated.');
    } finally {
      setReopeningBusy(false);
    }
  };
  const sendReopeningToClient = async () => {
    setReopeningBusy(true);
    setReopeningError('');
    setReopeningNotice('');
    try {
      const doc = await saveReopeningForm();
      await queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(id) });
      const created = await sigCreate.mutateAsync({
        id,
        data: { title: 'Reopening application (Form 102.1)', documentId: doc.id },
      });
      queryClient.invalidateQueries({ queryKey: getListSignatureRequestsQueryKey(id) });
      setSigForm({ title: '', documentId: '', agreementText: '' });
      let notice = 'Signing request created — press Email on the row to send the link.';
      if (sigEmailOnCreate) {
        try {
          const result = await sigSend.mutateAsync({ id, requestId: created.id });
          notice = result.sent
            ? `Emailed to ${result.to ?? 'the client'}.`
            : result.reason === 'not_configured'
              ? 'Email is not set up on this server — copy the link from the row below instead.'
              : result.reason === 'no_client_email'
                ? 'This client has no email on file — copy the link from the row below instead.'
                : 'The email did not send — copy the link from the row below instead.';
        } catch {
          notice = 'The email could not be sent — copy the link from the row below.';
        }
        queryClient.invalidateQueries({ queryKey: getListSignatureRequestsQueryKey(id) });
      }
      setSigNotice((current) => ({ ...current, [created.id]: notice }));
      setReopeningNotice(`Reopening application filed under Filing / NOI for ${reopeningFields.clientName || 'the client'}. ${notice}`);
      setShowReopeningForm(false);
    } catch (err) {
      setReopeningError(err instanceof Error ? err.message : 'The reopening application could not be sent.');
    } finally {
      setReopeningBusy(false);
    }
  };
  // Opening the form attaches the firm retainer template by default — nobody
  // has to pick it. If the current pick is a signed copy, swap it for the
  // template so the client is never asked to sign an already-signed page.
  useEffect(() => {
    if (!showSigForm) return;
    const templateDoc = retainerTemplateDoc();
    setSigForm((current) => {
      if (current.documentId) {
        const picked = docs.find((doc) => doc.id === current.documentId);
        if (!picked || !isSignedCopy(picked)) return current;
      }
      return { ...current, documentId: templateDoc?.id ?? '' };
    });
  }, [showSigForm, docs]);
  // The sheet stays mounted (hidden on screen) so a reprint is one click and
  // the print dialog never opens twice for the same click.
  useEffect(() => {
    if (!printSeq) return;
    const timer = setTimeout(() => window.print(), 150);
    return () => clearTimeout(timer);
  }, [printSeq]);

  const courtDates = useMemo(
    () => [...(item?.courtDates || [])].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    [item?.courtDates],
  );

  // One-time migration: push legacy localStorage documents to the server, then clear the key
  const docsMigrated = useRef(false);
  useEffect(() => {
    if (!item || docsMigrated.current) return;
    docsMigrated.current = true;
    const legacy = readLegacyDocs();
    if (!legacy.length) return;
    clearLegacyDocs();
    (async () => {
      for (const entry of legacy) {
        if (!entry.caseId || !entry.name || !entry.dataUrl) continue;
        try {
          await uploadDoc.mutateAsync({ id: entry.caseId, data: { name: entry.name, type: entry.type || undefined, size: entry.size ?? undefined, dataUrl: entry.dataUrl } });
        } catch { /* skip entries that fail validation */ }
      }
      queryClient.invalidateQueries({ queryKey: getListCaseDocumentsQueryKey(id) });
    })();
  }, [item]);

  // One-time migration: push legacy localStorage court dates to the server, then clear the key
  const courtMigrated = useRef(false);
  useEffect(() => {
    if (!item || courtMigrated.current) return;
    courtMigrated.current = true;
    const key = `docketline_court_${id}`;
    let legacy: { date?: string; outcome?: string; notes?: string }[] = [];
    try { legacy = JSON.parse(localStorage.getItem(key) || '[]'); } catch { legacy = []; }
    if (!legacy.length) return;
    localStorage.removeItem(key);
    (async () => {
      for (const entry of legacy) {
        if (!entry.date) continue;
        try {
          await courtDate.mutateAsync({ id, data: { date: entry.date, outcome: entry.outcome || undefined, notes: entry.notes || undefined } });
        } catch { /* skip entries that fail validation */ }
      }
      queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      queryClient.invalidateQueries({ queryKey: ['/api/appointments'] });
    })();
  }, [item]);

  const addCourtDate = () => {
    if (!courtForm.date) return;
    courtDate.mutate({ id, data: { date: courtForm.date, time: courtForm.time || undefined, court: courtForm.court.trim() || undefined, roomNumber: courtForm.roomNumber.trim() || undefined, outcome: courtForm.outcome || undefined, notes: courtForm.notes || undefined } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        // A court date is mirrored into the schedule (and pushed to Google when
        // connected) on the server: refresh the calendar and its sync status now.
        queryClient.invalidateQueries({ queryKey: ['/api/appointments'] });
        queryClient.invalidateQueries({ queryKey: getGoogleIntegrationQueryKey() });
        setCourtForm(blankCourtForm());
        setShowCourtForm(false);
      },
    });
  };

  const deleteCourtDate = (cdId: string) => {
    removeCourtDate.mutate({ id, courtDateId: cdId }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetCaseQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        queryClient.invalidateQueries({ queryKey: ['/api/appointments'] });
        queryClient.invalidateQueries({ queryKey: getGoogleIntegrationQueryKey() });
      },
    });
  };

  if (detail.isLoading) return <><PageHeader eyebrow="Case file" title="Loading case…" /><LoadingState rows={6} /></>;
  if (detail.isError || !item) return <><PageHeader eyebrow="Case file" title="Case unavailable" /><ErrorState onRetry={() => detail.refetch()} /></>;
  const timeline = [...(item.notes || []).map((entry) => ({ key: `n-${entry.id}`, kind: 'note' as const, noteId: entry.id, text: entry.text, date: entry.createdAt, title: 'Case note', copy: entry.text, clientVisible: entry.clientVisible ?? false, payment: undefined as Payment | undefined })), ...(item.payments || []).map((entry) => ({ key: `p-${entry.id}`, kind: 'payment' as const, noteId: '', text: '', clientVisible: false, date: entry.date, title: entry.isVoided ? `Payment voided · ${money(entry.amount)}` : entry.isRefund ? `Refund issued · −${money(entry.amount)}` : `Payment recorded · ${money(entry.amount)}`, copy: [entry.receiptNumber, entry.method, entry.isVoided ? (entry.voidReason || 'Voided') : null, entry.note].filter(Boolean).join(' · ') || 'Payment activity', payment: entry as Payment | undefined })), ...(item.courtDates || []).map((entry) => ({ key: `c-${entry.id}`, kind: 'court' as const, noteId: '', text: '', clientVisible: false, date: entry.date, title: `Court date${entry.time ? ` · ${courtTimeLabel(entry.time)}` : ''}`, copy: [courtWhere(entry, item), entry.outcome].filter(Boolean).join(' · ') || 'Scheduled appearance', payment: undefined as Payment | undefined }))].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const setField = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  // A card is only rendered when it holds something worth reading — an empty
  // vehicle panel or a "Priority: Normal" card is noise on a thin file.
  const hasVehicle = Boolean(item.licencePlate || item.vehicleMake || item.vehicleModel || item.vehicleYear || item.vehicleColour || item.vehicleVIN || item.driversLicenceNumber || item.driversLicenceExpiry || item.speedAlleged || item.offenceLocation);
  // Every notice in the matter. Files opened before the ticket list existed
  // still carry their single ticket in the legacy columns, so fall back to it.
  const tickets = (item.tickets ?? []).filter((ticket) => ticket.ticketNumber || ticket.statuteCode || ticket.offenceDescription);
  const ticketSummary = tickets.length > 1
    ? `${tickets[0]?.ticketNumber || 'Multiple tickets'} +${tickets.length - 1} more`
    : tickets[0]?.ticketNumber || item.ticketNumber || 'Ticket number pending';
  const workflowRows = ([
    ['Intake date', item.intakeDate ? dateLabel(item.intakeDate) : ''],
    ['Retainer', item.retainerAmount ? `${money(item.retainerAmount)}${item.retainerPaidDate ? ` · paid ${dateLabel(item.retainerPaidDate)}` : ''}` : ''],
    ['Retainer signed', item.retainerSignedDate ? dateLabel(item.retainerSignedDate) : ''],
    ['Set fine', item.setFine ? money(item.setFine) : ''],
    ['Victim surcharge', item.victimSurcharge ? money(item.victimSurcharge) : ''],
    ['Disbursements', item.disbursements ? money(item.disbursements) : ''],
    ['Filed date', item.filedDate ? dateLabel(item.filedDate) : ''],
    ['Disclosure requested', item.disclosureRequestedDate ? dateLabel(item.disclosureRequestedDate) : ''],
    ['Disclosure received', item.disclosureReceivedDate ? dateLabel(item.disclosureReceivedDate) : ''],
    ['Outcome', item.outcome || ''],
    ['Reduced charge', item.reducedCharge || ''],
    ['Court fine', item.courtFineAmount ? money(item.courtFineAmount) : ''],
    ['Demerit points', item.demeritPoints ? String(item.demeritPoints) : ''],
    ['Licence suspended', item.licenceSuspended === true ? `Yes${item.suspensionDays ? ` · ${item.suspensionDays} days` : ''}` : item.licenceSuspended === false ? 'No' : ''],
    ['Closed date', item.closedDate ? dateLabel(item.closedDate) : ''],
  ] as [string, string][]).filter(([, value]) => value);
  const nextAppearance = courtDates.find((entry) => (daysUntil(entry.date) ?? -1) >= 0);
  // Plain-language "what to do next" for this file, with a tap to the right card.
  const jumpTo = (key: string, after?: () => void) => {
    after?.();
    setTimeout(() => document.getElementById(key)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  };
  const missingDocs = missingCategories(item, docs.map((doc) => doc.category));
  const pendingSignature = signatureRequests.find((request) => request.status === 'pending');
  const hasSignedRetainer = signatureRequests.some((request) => request.status === 'signed');
  const nextSteps: { key: string; title: string; copy: string; action: string; run: () => void }[] = [];
  if (missingDocs.length) {
    nextSteps.push({
      key: 'docs',
      title: `Upload ${missingDocs.map((key) => CATEGORY_LABEL[key]).join(' · ')}`,
      copy: 'Still needed before this file is complete.',
      action: 'Open case file',
      run: () => jumpTo('case-documents'),
    });
  }
  if (pendingSignature) {
    nextSteps.push({
      key: 'retainer-pending',
      title: `Waiting on the client to sign — ${pendingSignature.title}`,
      copy: 'Email the signing link again, or copy it to send yourself.',
      action: 'Open signatures',
      run: () => jumpTo('case-signatures'),
    });
  } else if (!hasSignedRetainer) {
    nextSteps.push({
      key: 'retainer',
      title: 'Prepare and send the retainer',
      copy: 'Fill the firm template, sign it as the authorized paralegal, then send the link to the client.',
      action: 'Open retainer',
      run: () => jumpTo('case-signatures', useRetainerTemplate),
    });
  }
  if (item.balanceOwing > 0) {
    nextSteps.push({
      key: 'balance',
      title: `${money(item.balanceOwing)} still owing`,
      copy: 'Record a payment when the client pays — the receipt and invoice update themselves.',
      action: 'Record payment',
      run: () => jumpTo('case-payments', () => setShowPaymentForm(true)),
    });
  }
  if (!nextAppearance) {
    nextSteps.push({
      key: 'court',
      title: 'No upcoming court date',
      copy: 'Add the next appearance so it shows on the calendar and dashboard.',
      action: 'Add court date',
      run: () => jumpTo('case-court-dates', () => setShowCourtForm(true)),
    });
  }
  return <><div className="detail-hero"><div><Link href="/cases" className="muted" data-testid="link-back-cases" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, textDecoration: 'none', fontSize: 11 }}><ArrowLeft size={13} /> Case register</Link><div className="eyebrow" style={{ marginTop: 20 }}>Case file</div><h1 className="page-title">{item.clientName}</h1><div className="detail-id">CASE #{item.caseNumber} <span style={{ opacity: .45 }}>·</span> {ticketSummary}</div><div className="detail-contact" style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, marginTop: 8 }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Phone size={12} className="muted" />{item.phone ? <a href={`tel:${item.phone}`} data-testid="link-case-phone" style={{ color: 'hsl(var(--accent))', textDecoration: 'none', fontWeight: 700 }}>{item.phone}</a> : <span className="muted" data-testid="text-case-phone-empty">—</span>}</span><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Mail size={12} className="muted" />{item.email ? <a href={`mailto:${item.email}`} data-testid="link-case-email" style={{ color: 'hsl(var(--accent))', textDecoration: 'none', fontWeight: 700 }}>{item.email}</a> : <span className="muted" data-testid="text-case-email-empty">—</span>}</span></div></div><div className="button-row" style={{ display: 'flex', gap: 8 }}>{item.priority && item.priority !== 'Normal' ? <span className="pill pill-default">{item.priority} priority</span> : null}<StatusPill status={item.status} /><select className="select" aria-label="Update case status" data-testid="select-case-status-quick" style={{ width: 168 }} value={item.status || 'Open'} disabled={update.isPending} onChange={(e) => changeStatus(e.target.value)}>{statuses.map((s) => <option key={s} value={s}>{s}</option>)}{!item.retainerSignedDate && <option value="Not Retained">Not Retained</option>}</select><button className="button button-ghost" data-testid="button-edit-case" onClick={() => editing ? setEditing(false) : startEdit()}>{editing ? <X size={15} /> : <NotebookPen size={15} />} {editing ? 'Cancel edit' : 'Edit record'}</button><button className="button button-danger" data-testid="button-delete-case" onClick={deleteThis} disabled={remove.isPending}><Trash2 size={14} /></button></div></div>
    {(item.totalOwed > 0 || item.amountReceived > 0 || item.creditBalance > 0) && <div className="money-band"><div className="money-cell"><div className="money-label">{item.retainerSignedDate ? 'Total owed' : 'Quoted fee'}</div><div className="money-value">{money(item.totalOwed)}</div></div>{item.amountReceived > 0 && <div className="money-cell"><div className="money-label">Received</div><div className="money-value" style={{ color: 'hsl(var(--chart-2))' }}>{money(item.amountReceived)}</div></div>}{item.retainerSignedDate ? <div className="money-cell"><div className="money-label">Balance owing</div><div className="money-value warn">{money(item.balanceOwing)}</div></div> : <div className="money-cell"><div className="money-label">Retainer status</div><div className="money-value warn">{item.amountReceived > 0 ? 'Not signed (not counted)' : 'Not retained'}</div></div>}{item.creditBalance > 0 && <div className="money-cell"><div className="money-label">Client credit</div><div className="money-value" data-testid="value-case-credit" style={{ color: 'hsl(var(--chart-2))' }}>{money(item.creditBalance)}</div></div>}</div>}
    {/* The facts this file is worked from, above the fold. The ticket number
        already sits under the client name, so it is not repeated here. */}
    <div className="case-strip">
      <div className="case-strip-cell"><span>Offence date</span><strong>{item.offenceDate ? dateLabel(item.offenceDate) : '—'}</strong></div>
      <div className="case-strip-cell"><span>Filed date</span><strong data-testid="text-strip-filed-date">{item.filedDate ? dateLabel(item.filedDate) : '—'}</strong></div>
      <div className="case-strip-cell"><span>Next appearance</span><strong>{nextAppearance ? <>{dateLabel(nextAppearance.date)}{nextAppearance.time ? ` · ${courtTimeLabel(nextAppearance.time)}` : ''} <CountdownBadge date={nextAppearance.date} /></> : '—'}</strong></div>
      <div className="case-strip-cell"><span>Court</span><strong>{courtWhere(nextAppearance, item) || courtWhere(null, item) || '—'}</strong></div>
      <div className="case-strip-cell"><span>Court file no.</span><strong className="mono">{item.courtFileNumber || '—'}</strong></div>
      <div className="case-strip-cell"><span>Documents</span><strong data-testid="text-strip-doc-count">{docs.length}{(() => { const gaps = missingCategories(item, docs.map((doc) => doc.category)).length; return gaps ? <span className="casefile-missing-inline"> · {gaps} missing</span> : null; })()}</strong></div>
    </div>
    {/* Quick jump: one tap to the part of the file you need. */}
    <nav className="case-nav" aria-label="Case sections" data-testid="case-nav">
      {([['case-overview', 'Overview'], ['case-documents', 'Documents'], ['case-signatures', 'Retainer & signatures'], ['case-court-dates', 'Court dates'], ['case-payments', 'Payments'], ['case-notes', 'Notes'], ['case-portal', 'Client portal']] as [string, string][]).map(([key, label]) => (
        <button key={key} type="button" className="case-nav-link" onClick={() => jumpTo(key)}>{label}</button>
      ))}
    </nav>

    {/* What to do next on this file, in plain words. */}
    <section className={`card detail-card case-next${nextSteps.length ? '' : ' case-next-done'}`} data-testid="section-next-steps">
      <div className="section-head">
        <div>
          <div className="section-title">{nextSteps.length ? 'What to do next' : 'All caught up'}</div>
          <div className="section-kicker">{nextSteps.length ? 'The open tasks on this file, in order of importance.' : 'Nothing is outstanding on this file right now.'}</div>
        </div>
        <BadgeCheck size={18} style={{ color: 'hsl(var(--chart-2))' }} />
      </div>
      {nextSteps.length > 0 && (
        <div className="case-next-list">
          {nextSteps.map((step, index) => (
            <div key={step.key} className="case-next-row" data-testid={`next-step-${step.key}`}>
              <span className="case-next-num">{index + 1}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="case-next-title">{step.title}</div>
                <div className="case-next-copy">{step.copy}</div>
              </div>
              <button type="button" className="button button-ghost" data-testid={`button-next-${step.key}`} onClick={step.run} style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{step.action} <ArrowRight size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </section>
    {editing ? <section className="card detail-card" style={{ marginBottom: 18 }}><div className="section-head"><div><div className="section-title">Edit case record</div><div className="section-kicker">Changes save back to the case register.</div></div><button className="button button-accent" data-testid="button-save-case" disabled={update.isPending} onClick={saveEdit}>{update.isPending ? <Loader2 className="animate-spin" size={15} /> : <Check size={15} />} Save changes</button></div><div className="form-grid">{[['intakeDate','Intake date','date'],['offenceDate','Offence date','date'],['filedDate','Filed date','date'],['officeCode','Office code','text'],['courtLocation','Court location','text'],['courtFileNumber','Court file no.','text'],['courtRoomNumber','Court room','text'],['totalFee','Total fee (CAD)','number'],['nextFollowUpDate','Next follow-up','date']].map(([key, label, type]) => <div className="form-field" key={key}><label className="form-label">{label}</label><input className="field" type={type} data-testid={`input-edit-${key}`} value={form[key] || ''} onChange={(e) => setField(key, e.target.value)} /></div>)}<div className="form-field"><label className="form-label">Retainer signed <span className="muted">(client signed retainer)</span></label><div style={{ display: 'flex', gap: 6 }}><input className="field" type="date" data-testid="input-edit-retainerSignedDate" value={form.retainerSignedDate || ''} onChange={(e) => setField('retainerSignedDate', e.target.value)} /><button type="button" className="button button-ghost" data-testid="button-mark-retainer-signed" style={{ whiteSpace: 'nowrap', padding: '0 8px' }} onClick={() => setField('retainerSignedDate', localToday())}>Today</button></div></div><div className="form-field"><label className="form-label">Status</label><select className="select" data-testid="select-edit-status" value={form.status || ''} onChange={(e) => setField('status', e.target.value)}>{statuses.map((entry) => <option key={entry}>{entry}</option>)}{!item.retainerSignedDate && <option>Not Retained</option>}</select></div><div className="form-field full"><label className="form-label">Tickets</label><TicketRowsEditor rows={ticketRows} onChange={setTicketRows} /></div><details className="intake-extra"><summary>Edit ticket, vehicle, driver, court, fees &amp; outcome details</summary><div className="form-grid" style={{ marginTop: 14 }}>{[['responseDeadline','Response deadline','date'],['citationIssuingAgency','Issuing agency','text'],['officerName','Officer name','text'],['officerBadgeNumber','Badge number','text'],['offenceLocation','Offence location','text'],['speedAlleged','Speed alleged','number'],['speedLimit','Speed limit','number'],['licencePlate','Licence plate','text'],['licencePlateRegion','Plate region','text'],['vehicleMake','Make','text'],['vehicleModel','Model','text'],['vehicleYear','Vehicle year','number'],['vehicleColour','Colour','text'],['vehicleVIN','VIN','text'],['driversLicenceNumber','Licence number','text'],['driversLicenceRegion','Licence region','text'],['driversLicenceExpiry','Licence expiry','date'],['courtJurisdiction','Jurisdiction','text'],['hearingType','Hearing type','text'],['partType','Part type','text'],['retainerAmount','Retainer amount','number'],['retainerPaidDate','Retainer paid date','date'],['setFine','Set fine','number'],['victimSurcharge','Victim surcharge','number'],['disbursements','Disbursements','number'],['outcome','Outcome','text'],['reducedCharge','Reduced charge','text'],['courtFineAmount','Court fine (CAD)','number'],['demeritPoints','Demerit points','number'],['suspensionDays','Suspension days','number'],['closedDate','Closed date','date'],['assignedTo','Assigned to','text']].map(([key, label, type]) => <div className="form-field" key={key}><label className="form-label">{label}</label><input className="field" type={type} data-testid={`input-edit-${key}`} value={form[key] || ''} onChange={(e) => setField(key, e.target.value)} /></div>)}<div className="form-field"><label className="form-label">Speed unit</label><select className="select" value={form.speedUnit || 'km/h'} onChange={(e) => setField('speedUnit', e.target.value)}><option>km/h</option><option>mph</option></select></div><div className="form-field"><label className="form-label">Licence suspended</label><select className="select" value={form.licenceSuspended || ''} onChange={(e) => setField('licenceSuspended', e.target.value)}><option value="">Unknown</option><option value="true">Yes</option><option value="false">No</option></select></div><div className="form-field"><label className="form-label">Priority</label><select className="select" value={form.priority || 'Normal'} onChange={(e) => setField('priority', e.target.value)}>{['Low', 'Normal', 'High', 'Urgent'].map((p) => <option key={p}>{p}</option>)}</select></div><div className="form-field full"><label className="form-label">Tags <span className="muted">(comma separated)</span></label><input className="field" value={form.tags || ''} onChange={(e) => setField('tags', e.target.value)} /></div><div className="form-field"><label className="form-label">Disclosure requested</label><input className="field" type="date" value={form.disclosureRequestedDate || ''} onChange={(e) => setField('disclosureRequestedDate', e.target.value)} /></div><div className="form-field"><label className="form-label">Disclosure received</label><input className="field" type="date" value={form.disclosureReceivedDate || ''} onChange={(e) => setField('disclosureReceivedDate', e.target.value)} /></div></div></details><div className="form-field full" style={{ gridColumn: '1 / -1', marginTop: 14 }}><label className="form-label">Payments on this case <span className="muted">(edit or delete a recorded payment)</span></label><PaymentsEditor payments={item.payments || []} onSave={updatePayment} onDelete={deletePayment} testIdPrefix="edit-" showEmpty={false} /></div></div>{update.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 13 }}>Could not save changes.</div>}</section> : null}
    {item.status === 'Confirmed' && confirmationDocs.length === 0 && <section className="card detail-card confirmation-prompt" data-testid="section-confirmation">
      <input ref={confirmationInput} type="file" accept="image/*,application/pdf" hidden data-testid="input-confirmation-upload" onChange={uploadConfirmation} />
      <div className="section-head">
        <div>
          <div className="section-title">Court confirmation</div>
          <div className="section-kicker">This matter is marked <strong>Confirmed</strong>. Attach the court's confirmation — the stamped notice or acceptance email — so it stays on the file and appears in the client portal.</div>
        </div>
        <BadgeCheck size={19} style={{ color: 'hsl(var(--chart-2))' }} />
      </div>
      <div className="button-row" style={{ marginTop: 14 }}>
        <button type="button" className="button button-accent" data-testid="button-upload-confirmation" disabled={confirmationUpload.state === 'busy'} onClick={() => confirmationInput.current?.click()}>
          {confirmationUpload.state === 'busy' ? <Loader2 className="animate-spin" size={15} /> : <Upload size={15} />}
          {confirmationUpload.state === 'busy' ? 'Uploading…' : 'Attach confirmation'}
        </button>
        <span className="muted" style={{ fontSize: 11 }}>Photos are resized for you · PDFs up to about 9 MB</span>
      </div>
      {confirmationUpload.error && <div className="intake-warn" data-testid="status-confirmation-error">{confirmationUpload.error}</div>}
    </section>}
    <div className="detail-grid"><div className="stack"><section id="case-overview" className="card detail-card"><div className="section-head"><div><div className="section-title">Matter details</div><div className="section-kicker">The facts you need at a glance.</div></div><ClipboardList size={18} className="muted" /></div><div className="form-grid"><div><div className="form-label">Offence</div><div style={{ fontSize: 13, marginTop: 5 }}>{item.offenceDescription || 'Not provided'}</div></div><div><div className="form-label">Statute</div><div className="mono" style={{ marginTop: 5 }}>{item.statuteCode || '—'}</div></div><div><div className="form-label">Next follow-up</div><div style={{ fontSize: 13, marginTop: 5, color: 'hsl(var(--accent))' }}>{dateLabel(item.nextFollowUpDate)}</div></div><div><div className="form-label">Intake date</div><div className="mono" style={{ marginTop: 5 }}>{dateLabel(item.intakeDate)}</div></div>{([['Officer', item.officerName || ''], ['Badge number', item.officerBadgeNumber || ''], ['Issuing agency', item.citationIssuingAgency || ''], ['Office code', item.officeCode || ''], ['Court location', item.courtLocation || ''], ['Court file no.', item.courtFileNumber || ''], ['Hearing', [item.hearingType, item.courtRoomNumber, item.courtJurisdiction].filter(Boolean).join(' · ')]] as [string, string][]).filter(([, value]) => value).map(([label, value]) => <div key={label}><div className="form-label">{label}</div><div className="mono" style={{ fontSize: 12, marginTop: 5 }}>{value}</div></div>)}{item.assignedTo ? <div><div className="form-label">Assigned to</div><div style={{ fontSize: 13, marginTop: 5 }}>{item.assignedTo}</div></div> : null}{(item.tags || []).length ? <div><div className="form-label">Tags</div><div style={{ fontSize: 13, marginTop: 5 }}>{(item.tags || []).join(', ')}</div></div> : null}{!hasVehicle ? <div style={{ gridColumn: '1 / -1' }} className="muted">Vehicle &amp; licence details are not recorded — use Edit record to add them.</div> : null}</div></section>

      {/* ── TICKETS ── */}
      {tickets.length > 0 && <section className="card detail-card" data-testid="section-tickets">
        <div className="section-head">
          <div><div className="section-title">Tickets</div><div className="section-kicker">Every notice in this one matter — one case, one fee, one invoice.</div></div>
          <span className="pill pill-default" style={{ whiteSpace: 'nowrap' }}>{tickets.length} {tickets.length === 1 ? 'ticket' : 'tickets'}</span>
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          {tickets.map((ticket, index) => (
            <div key={ticket.id} data-testid={`ticket-row-${ticket.id}`} style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: 12, alignItems: 'baseline', borderTop: index ? '1px solid hsl(var(--border))' : 'none', paddingTop: index ? 10 : 0 }}>
              <div className="mono" style={{ fontSize: 12, fontWeight: 700 }}>{ticket.ticketNumber || `Ticket ${index + 1}`}</div>
              <div style={{ fontSize: 12 }}>{ticket.offenceDescription || 'Offence not described'}</div>
              <div className="mono muted" style={{ fontSize: 11 }}>{ticket.statuteCode || '—'}</div>
            </div>
          ))}
        </div>
      </section>}

      {/* ── VEHICLE & DRIVER ── */}
      {hasVehicle && <section className="card detail-card" data-testid="section-vehicle">
        <div className="section-head">
          <div><div className="section-title">Vehicle, driver &amp; licence</div><div className="section-kicker">Ticket particulars captured at intake.</div></div>
          <Car size={18} className="muted" />
        </div>
        <div className="form-grid">
          {([['Licence plate', item.licencePlate ? `${item.licencePlate}${item.licencePlateRegion ? ` · ${item.licencePlateRegion}` : ''}` : ''], ['Vehicle', [item.vehicleYear, item.vehicleMake, item.vehicleModel].filter(Boolean).join(' ')], ['Colour', item.vehicleColour || ''], ['VIN', item.vehicleVIN || ''], ["Driver's licence", item.driversLicenceNumber ? `${item.driversLicenceNumber}${item.driversLicenceRegion ? ` · ${item.driversLicenceRegion}` : ''}` : ''], ['Licence expiry', item.driversLicenceExpiry ? dateLabel(item.driversLicenceExpiry) : ''], ['Speed alleged', item.speedAlleged ? `${item.speedAlleged} ${item.speedUnit || 'km/h'} (limit ${item.speedLimit ?? '—'})` : ''], ['Offence location', item.offenceLocation || '']] as [string, string][]).filter(([, value]) => value).map(([label, value]) => (
            <div key={label}><div className="form-label">{label}</div><div className="mono" style={{ fontSize: 12, marginTop: 5 }}>{value}</div></div>
          ))}
        </div>
      </section>}
      {workflowRows.length > 0 && <section className="card detail-card" data-testid="section-workflow">
        <div className="section-head">
          <div><div className="section-title">Fees &amp; outcome</div><div className="section-kicker">Retainer, disclosure dates and how the matter resolved.</div></div>
          <Wallet size={18} className="muted" />
        </div>
        <div className="form-grid">
          {workflowRows.map(([label, value]) => (
            <div key={label}><div className="form-label">{label}</div><div style={{ fontSize: 13, marginTop: 5 }}>{value}</div></div>
          ))}
        </div>
      </section>}

      {/* ── COURT DATES ── */}
      <section id="case-court-dates" className="card detail-card" data-testid="section-court-dates">
        <div className="section-head">
          <div><div className="section-title">Court dates</div><div className="section-kicker">Schedule appearances and log outcomes.</div></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <Calendar size={18} className="muted" />
            <button className="button button-ghost" data-testid="button-toggle-court-form" style={{ minHeight: 28, padding: '0 10px' }} onClick={() => { if (!showCourtForm) setCourtForm(blankCourtForm()); setShowCourtForm(!showCourtForm); }}>{showCourtForm ? <X size={13} /> : <Plus size={13} />} {showCourtForm ? 'Cancel' : 'Add date'}</button>
          </div>
        </div>
        {courtDates.length > 0 && (
          <div className="court-dates-list">
            {courtDates.map((cd) => {
              const days = daysUntil(cd.date);
              return (
                <div className="court-date-row" key={cd.id} data-testid={`row-court-${cd.id}`}>
                  <div className="court-date-left">
                    <div className="court-date-icon" style={{ background: days !== null && days < 0 ? 'hsl(var(--destructive) / .1)' : days !== null && days <= 3 ? 'hsl(var(--accent) / .1)' : 'hsl(var(--chart-2) / .1)', color: countdownColor(days) }}><Calendar size={14} /></div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{dateLabel(cd.date)}{cd.time ? ` · ${courtTimeLabel(cd.time)}` : ''}</div>
                      {courtWhere(cd, item) && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{courtWhere(cd, item)}</div>}
                      {cd.outcome && <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{cd.outcome}</div>}
                      {cd.notes && <div className="muted" style={{ fontSize: 11, marginTop: 2, fontStyle: 'italic' }}>{cd.notes}</div>}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CountdownBadge date={cd.date} />
                    <button className="button button-danger" style={{ minHeight: 28, padding: '0 8px' }} data-testid={`button-delete-court-${cd.id}`} onClick={() => deleteCourtDate(cd.id)}><Trash2 size={13} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {showCourtForm && <div className="mini-form">
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label">Date</label>
              <input className="field" type="date" data-testid="input-court-date" value={courtForm.date} onChange={(e) => setCourtForm({ ...courtForm, date: e.target.value })} />
            </div>
            <div className="form-field">
              <label className="form-label">Time <span className="muted">(optional)</span></label>
              <input className="field" type="time" data-testid="input-court-time" value={courtForm.time} onChange={(e) => setCourtForm({ ...courtForm, time: e.target.value })} />
            </div>
            <div className="form-field">
              <label className="form-label">Courthouse</label>
              <input className="field" data-testid="input-court-court" value={courtForm.court} onChange={(e) => setCourtForm({ ...courtForm, court: e.target.value })} placeholder="Toronto North — 1000 Finch Ave W" />
            </div>
            <div className="form-field">
              <label className="form-label">Room <span className="muted">(optional)</span></label>
              <input className="field" data-testid="input-court-room-number" value={courtForm.roomNumber} onChange={(e) => setCourtForm({ ...courtForm, roomNumber: e.target.value })} placeholder="102" />
            </div>
            <div className="form-field">
              <label className="form-label">Outcome <span className="muted">(optional)</span></label>
              <input className="field" data-testid="input-court-outcome" value={courtForm.outcome} onChange={(e) => setCourtForm({ ...courtForm, outcome: e.target.value })} placeholder="e.g. Adjourned, Withdrawn" />
            </div>
            <div className="form-field">
              <label className="form-label">Notes <span className="muted">(optional)</span></label>
              <input className="field" data-testid="input-court-notes" value={courtForm.notes} onChange={(e) => setCourtForm({ ...courtForm, notes: e.target.value })} placeholder="Judge's name, what was said, etc." />
            </div>
          </div>
          <button className="button button-primary" data-testid="button-add-court-date" disabled={!courtForm.date || courtDate.isPending} onClick={addCourtDate} style={{ marginTop: 12 }}>{courtDate.isPending ? <Loader2 className="animate-spin" size={15} /> : <Plus size={15} />} Add court date</button>
          {courtDate.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }}>Court date was not saved.</div>}
        </div>}
      </section>

      {/* ── APPOINTMENTS ── */}
      <section className="card detail-card" data-testid="section-appointments">
        <CaseAppointmentsPanel caseId={id} clientId={item?.clientId} clientName={item?.clientName} />
      </section>

      {/* ── DOCUMENTS ── */}
      <div id="case-documents"><CaseDocuments caseId={id} facts={item} /></div>

      {/* ── RETAINER, REOPENING FORM & SIGNATURES ── */}
      <section id="case-signatures" className="card detail-card" data-testid="section-signatures">
        <div className="section-head">
          <div><div className="section-title">Retainer, reopening form &amp; signatures</div><div className="section-kicker">Send an agreement or a Form 102.1 reopening application for signature — the signed PDF is filed on the case automatically.</div></div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button className="button button-ghost" data-testid="button-toggle-reopening-form" style={{ minHeight: 30, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => { if (showReopeningForm) { setShowReopeningForm(false); } else { openReopeningForm(); } }}>{showReopeningForm ? <X size={13} /> : <FileText size={13} />} Reopening form</button>
            <button className="button button-ghost" data-testid="button-toggle-signature-form" style={{ minHeight: 30, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => { if (showSigForm) { setShowSigForm(false); } else { setShowReopeningForm(false); useRetainerTemplate(); } }}>{showSigForm ? <X size={13} /> : <Plus size={13} />} {showSigForm ? 'Close' : 'New request'}</button>
          </div>
        </div>
        {reopeningNotice && !showReopeningForm && <div className="sig-notice" data-testid="notice-reopening-form" style={{ marginBottom: 10 }}>{reopeningNotice}</div>}
        {showReopeningForm && <div className="mini-form" data-testid="section-reopening-builder" ref={reopeningFormRef} style={{ marginBottom: 12 }}>
          <div className="section-head" style={{ marginBottom: 6 }}>
            <div>
              <div className="section-title" style={{ fontSize: 15 }}>Reopening application — Form 102.1 (Early Resolution)</div>
              <div className="section-kicker">Ontario Court of Justice, s. 11(1) Provincial Offences Act. Pre-filled from this file — check every field, then save the PDF or send it to the client to sign.</div>
            </div>
            <button className="button button-ghost" data-testid="button-close-reopening-form" style={{ minHeight: 28, padding: '0 8px', flexShrink: 0 }} onClick={() => setShowReopeningForm(false)}><X size={13} /> Close</button>
          </div>
          <div className="form-grid">
            <div className="form-field full">
              <label className="form-label">Client's full legal name</label>
              <input className="field" data-testid="input-reopening-client" value={reopeningFields.clientName} onChange={(e) => setReopeningField('clientName', e.target.value)} />
            </div>
            <div className="form-field"><label className="form-label">Street number</label><input className="field" data-testid="input-reopening-street-number" value={reopeningFields.streetNumber} onChange={(e) => setReopeningField('streetNumber', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Street</label><input className="field" data-testid="input-reopening-street" value={reopeningFields.street} onChange={(e) => setReopeningField('street', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Apt. number</label><input className="field" data-testid="input-reopening-apartment" value={reopeningFields.apartment} onChange={(e) => setReopeningField('apartment', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Municipality</label><input className="field" data-testid="input-reopening-municipality" value={reopeningFields.municipality} onChange={(e) => setReopeningField('municipality', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Postal code</label><input className="field" data-testid="input-reopening-postal" value={reopeningFields.postalCode} onChange={(e) => setReopeningField('postalCode', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Phone</label><input className="field" data-testid="input-reopening-phone" value={reopeningFields.phone} onChange={(e) => setReopeningField('phone', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Email</label><input className="field" type="email" data-testid="input-reopening-email" value={reopeningFields.email} onChange={(e) => setReopeningField('email', e.target.value)} /></div>
            <div className="form-field full">
              <label className="form-label">Offence description <span className="muted">(item 1)</span></label>
              <input className="field" data-testid="input-reopening-offence" value={reopeningFields.offenceDescription} onChange={(e) => setReopeningField('offenceDescription', e.target.value)} />
            </div>
            <div className="form-field"><label className="form-label">File number</label><input className="field" data-testid="input-reopening-file" value={reopeningFields.fileNumber} onChange={(e) => setReopeningField('fileNumber', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Offence date</label><input className="field" type="date" data-testid="input-reopening-offence-date" value={reopeningFields.offenceDate} onChange={(e) => setReopeningField('offenceDate', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Conviction date</label><input className="field" type="date" data-testid="input-reopening-conviction-date" value={reopeningFields.convictionDate} onChange={(e) => setReopeningField('convictionDate', e.target.value)} /></div>
            <div className="form-field full">
              <label className="form-label">Ground <span className="muted">(item 2 — through no fault of my own)</span></label>
              <select className="select" data-testid="select-reopening-ground" value={reopeningFields.ground} onChange={(e) => setReopeningField('ground', e.target.value as 'a' | 'b')}>
                <option value="a">(a) I did not have the opportunity to dispute the charge or attend an early resolution meeting</option>
                <option value="b">(b) I did not receive delivery of a notice or document relating to the offence</option>
              </select>
            </div>
            {reopeningFields.ground === 'a' ? (
              <>
                <div className="form-field full">
                  <label className="form-label">What the client was not able to do <span className="muted">(check one on the form)</span></label>
                  <select className="select" data-testid="select-reopening-a-attempt" value={reopeningFields.aAttempt} onChange={(e) => setReopeningField('aAttempt', e.target.value as typeof reopeningFields.aAttempt)}>
                    <option value="">Choose…</option>
                    <option value="trial">Dispute the charge at trial</option>
                    <option value="early_resolution">Attend an early resolution meeting</option>
                  </select>
                </div>
                <div className="form-field full">
                  <label className="form-label">Explanation <span className="muted">(printed on the lines under 2(a))</span></label>
                  <textarea className="textarea" data-testid="input-reopening-a-explain" style={{ minHeight: 70 }} value={reopeningFields.aExplain} onChange={(e) => setReopeningField('aExplain', e.target.value)} placeholder="Why the client could not dispute the charge or attend the meeting…" />
                </div>
              </>
            ) : (
              <>
                <div className="form-field">
                  <label className="form-label">Notice or document not received</label>
                  <select className="select" data-testid="select-reopening-b-notice" value={reopeningFields.bNotice} onChange={(e) => setReopeningField('bNotice', e.target.value as typeof reopeningFields.bNotice)}>
                    <option value="">Choose…</option>
                    <option value="offence_notice">Offence Notice</option>
                    <option value="early_resolution_notice">Early Resolution Meeting Notice</option>
                    <option value="notice_of_trial">Notice of Trial</option>
                  </select>
                </div>
                <div className="form-field">
                  <label className="form-label">Option the client wants</label>
                  <select className="select" data-testid="select-reopening-b-option" value={reopeningFields.bOption} onChange={(e) => setReopeningField('bOption', e.target.value as typeof reopeningFields.bOption)}>
                    <option value="">Choose…</option>
                    <option value="early_resolution">Early Resolution — Meet with Prosecutor</option>
                    <option value="trial">Trial Option</option>
                  </select>
                </div>
                <div className="form-field full">
                  <label className="form-label">Explanation <span className="muted">(printed on the lines under 2(b))</span></label>
                  <textarea className="textarea" data-testid="input-reopening-b-explain" style={{ minHeight: 70 }} value={reopeningFields.bExplain} onChange={(e) => setReopeningField('bExplain', e.target.value)} placeholder="How the client learned about the conviction…" />
                </div>
              </>
            )}
            <div className="form-field full">
              <label className="form-label">The conviction first came to the client's attention on <span className="muted">(item 3)</span></label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="field" data-testid="input-reopening-attention-day" aria-label="Attention day" placeholder="Day" style={{ maxWidth: 90 }} value={reopeningFields.attentionDay} onChange={(e) => setReopeningField('attentionDay', e.target.value)} />
                <select className="select" data-testid="select-reopening-attention-month" aria-label="Attention month" value={reopeningFields.attentionMonth} onChange={(e) => setReopeningField('attentionMonth', e.target.value)}>
                  <option value="">Month</option>
                  {reopeningMonths.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <input className="field" data-testid="input-reopening-attention-year" aria-label="Attention year" placeholder="Year" style={{ maxWidth: 110 }} value={reopeningFields.attentionYear} onChange={(e) => setReopeningField('attentionYear', e.target.value)} />
              </div>
            </div>
            <div className="form-field full">
              <label className="check-row" data-testid="label-reopening-previous" style={{ marginTop: 0 }}>
                <input type="checkbox" data-testid="checkbox-reopening-previous" checked={reopeningFields.previousApplication} onChange={(e) => setReopeningField('previousApplication', e.target.checked)} />
                <span>I have made a previous application for reopening in relation to this matter (item 4).</span>
              </label>
            </div>
            <div className="form-field"><label className="form-label">Sworn/affirmed at</label><input className="field" data-testid="input-reopening-sworn-at" value={reopeningFields.swornAt} onChange={(e) => setReopeningField('swornAt', e.target.value)} placeholder="Etobicoke" /></div>
            <div className="form-field"><label className="form-label">Sworn day</label><input className="field" data-testid="input-reopening-sworn-day" value={reopeningFields.swornDay} onChange={(e) => setReopeningField('swornDay', e.target.value)} /></div>
            <div className="form-field"><label className="form-label">Sworn month</label><select className="select" data-testid="select-reopening-sworn-month" value={reopeningFields.swornMonth} onChange={(e) => setReopeningField('swornMonth', e.target.value)}>{reopeningMonths.map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
            <div className="form-field"><label className="form-label">Sworn year</label><input className="field" data-testid="input-reopening-sworn-year" value={reopeningFields.swornYear} onChange={(e) => setReopeningField('swornYear', e.target.value)} /></div>
          </div>
          {reopeningError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }} data-testid="error-reopening-form">{reopeningError}</div>}
          <label className="check-row" data-testid="label-reopening-email" style={{ marginTop: 10 }}>
            <input type="checkbox" data-testid="checkbox-reopening-email" checked={sigEmailOnCreate} onChange={(e) => setSigEmailOnCreate(e.target.checked)} />
            <span>Email the signing link to the client as soon as it is created</span>
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
            <button className="button button-ghost" data-testid="button-preview-reopening" disabled={reopeningBusy || !reopeningFields.clientName.trim()} onClick={previewReopeningForm} style={{ marginTop: 0 }}>{reopeningBusy ? <Loader2 className="animate-spin" size={14} /> : <Eye size={14} />} Save &amp; preview PDF</button>
            <button className="button button-primary" data-testid="button-send-reopening" disabled={reopeningBusy || !reopeningFields.clientName.trim()} onClick={sendReopeningToClient} style={{ marginTop: 0 }}>{reopeningBusy ? <Loader2 className="animate-spin" size={14} /> : <Mail size={14} />} Save &amp; send to client to sign</button>
            <span className="muted" style={{ fontSize: 11 }}>The client's signature is stamped on the “Signature of defendant” line when they sign the link.</span>
          </div>
        </div>}
        {sigQuery.isLoading ? <LoadingState rows={2} /> : signatureRequests.length ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {signatureRequests.map((request) => {
              const isOpen = openRecordId === request.id;
              const rowRecord = isOpen ? recordQuery.data : undefined;
              return (
                <div key={request.id}>
                  <div className="sig-row" data-testid={`row-signature-${request.id}`}>
                    <div className="sig-icon"><PenLine size={14} /></div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{request.title}</div>
                      <div className="muted" style={{ fontSize: 10, marginTop: 3 }}>
                        {request.documentName ? `Document · ${request.documentName}` : 'Written agreement'}
                        {request.status === 'signed' && request.signerName
                          ? ` · signed by ${request.signerName} ${signatureStamp(request.signedAt)} · signed copy filed on the case`
                          : request.sendCount
                            ? ` · emailed ${signatureStamp(request.sentAt)}${request.sendCount > 1 ? ` · ${request.sendCount} sends` : ''}`
                            : ' · not sent yet'}
                      </div>
                    </div>
                    <div className="sig-row-actions">
                      <span className={`pill pill-${request.status}`} data-testid={`status-signature-${request.id}`}>{request.status}</span>
                      {(() => { const doc = docForRequest(request); return doc ? (
                        <button className="button button-ghost" data-testid={`button-view-retainer-${request.id}`} style={{ minHeight: 28, padding: '0 8px' }} title={`View ${doc.name}`} onClick={() => void viewRetainerDoc(doc)}><FileText size={13} /> View</button>
                      ) : null; })()}
                      {request.status === 'pending' && (
                        <>
                          <button className="button button-accent" data-testid={`button-email-sign-${request.id}`} style={{ minHeight: 28, padding: '0 10px' }} onClick={() => sendSignature(request.id)} disabled={sigSend.isPending} title="Email the signing link to the client">
                            {sigSend.isPending ? <Loader2 className="animate-spin" size={13} /> : <Mail size={13} />} Email
                          </button>
                          <button className="button button-ghost" data-testid={`button-copy-sign-${request.id}`} style={{ minHeight: 28, padding: '0 8px' }} title="Copy signing link" onClick={() => copySignLink(request.token)}>
                            {copiedSig === request.token ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                        </>
                      )}
                      <button className="button button-ghost" data-testid={`button-view-sign-${request.id}`} style={{ minHeight: 28, padding: '0 8px' }} title="View the signed record" onClick={() => setOpenRecordId(isOpen ? '' : request.id)}>
                        <Eye size={13} />
                      </button>
                      <button className="button button-danger" data-testid={`button-delete-sign-${request.id}`} style={{ minHeight: 28, padding: '0 8px' }} onClick={() => deleteSignatureRequest(request.id)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                  {sigNotice[request.id] && <div className="sig-notice" data-testid={`notice-signature-${request.id}`}>{sigNotice[request.id]}</div>}
                  {isOpen && (
                    <div className="sig-record" data-testid={`record-signature-${request.id}`}>
                      {recordQuery.isLoading ? <LoadingState rows={2} /> : rowRecord ? (
                        <>
                          <div className="sig-record-grid">
                            <div><span>Signer</span><strong>{rowRecord.signerName || rowRecord.clientName}</strong></div>
                            <div><span>{rowRecord.status === 'signed' ? 'Signed' : 'Status'}</span><strong>{rowRecord.status === 'signed' ? signatureStamp(rowRecord.signedAt) : 'Not signed yet'}</strong></div>
                            <div><span>Link sent</span><strong>{rowRecord.sentAt ? signatureStamp(rowRecord.sentAt) : 'Not emailed'}</strong></div>
                            <div><span>Terms read</span><strong>{rowRecord.consentGiven ? 'Confirmed by client' : 'Not confirmed'}</strong></div>
                            <div><span>Document</span><strong>{rowRecord.documentName || 'Written agreement'}</strong></div>
                            <div><span>Method</span><strong>Electronic signature</strong></div>
                          </div>
                          {rowRecord.agreementText && <div className="sig-record-terms">{rowRecord.agreementText}</div>}
                          {rowRecord.signatureData && (
                            <div className="sig-record-sign">
                              <img src={rowRecord.signatureData} alt={`Signature of ${rowRecord.signerName || rowRecord.clientName}`} data-testid={`image-signature-${request.id}`} />
                              <div className="muted" style={{ marginTop: 6 }}>{rowRecord.signerName || rowRecord.clientName} · {signatureStamp(rowRecord.signedAt)}</div>
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                            {rowRecord.status === 'signed' && <button className="button button-ghost" data-testid={`button-print-sign-${request.id}`} onClick={() => { setPrintRecord(rowRecord); setPrintSeq((n) => n + 1); }}><Download size={13} /> Print signed copy</button>}
                            <button className="button button-ghost" onClick={() => setOpenRecordId('')}>Close</button>
                          </div>
                        </>
                      ) : <div className="muted" style={{ fontSize: 12 }}>That record could not be loaded.</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : <div className="muted" style={{ fontSize: 12, padding: '6px 0' }}>Nothing sent for signature on this file yet — start from the retainer template, fill the reopening form, or attach an uploaded document.</div>}
        {showSigForm && <div className="mini-form" ref={sigFormRef}>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label">Title</label>
              <input className="field" data-testid="input-sign-title" value={sigForm.title} onChange={(e) => setSigForm({ ...sigForm, title: e.target.value })} placeholder="Retainer agreement" />
            </div>
            <div className="form-field">
              <label className="form-label">Attached retainer <span className="muted">(filled from the firm template)</span></label>
              <select className="select" data-testid="select-sign-document" value={sigForm.documentId} onChange={(e) => setSigForm({ ...sigForm, documentId: e.target.value })}>
                <option value="">None — written agreement</option>
                {docs.filter((doc) => !isSignedCopy(doc)).map((doc) => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
              </select>
              <div className="muted" style={{ fontSize: 10 }}>{sigForm.documentId ? 'The firm retainer PDF is attached by default — nobody has to pick it. Change only if you need another document.' : 'Generate the retainer PDF above and it attaches automatically.'}</div>
            </div>
            <div className="form-field full">
              <label className="form-label">Agreement text <span className="muted">(shown under the document)</span></label>
              <textarea className="textarea" data-testid="input-sign-agreement" style={{ minHeight: 96 }} value={sigForm.agreementText} onChange={(e) => setSigForm({ ...sigForm, agreementText: e.target.value })} placeholder="I, the client, retain Docketline to represent me on this matter…" />
            </div>
          </div>
          {showRetainer && <div data-testid="section-retainer-builder" style={{ marginTop: 12, borderTop: '1px solid hsl(var(--border))', paddingTop: 12 }}>
            <div className="section-kicker" style={{ marginBottom: 8 }}>Retainer PDF — fields start from this file and stay editable; sign as the authorized paralegal before generating.</div>
            <div className="form-grid">
              <div className="form-field">
                <label className="form-label">Client name</label>
                <input className="field" data-testid="input-retainer-client" value={retainerFields.clientName} onChange={(e) => setRetainerFields({ ...retainerFields, clientName: e.target.value })} />
              </div>
              <div className="form-field">
                <label className="form-label">Matter type</label>
                <select className="select" data-testid="select-retainer-matter-type" value={retainerFields.matterType} onChange={(e) => setRetainerFields({ ...retainerFields, matterType: e.target.value as typeof retainerFields.matterType })}>
                  <option value="traffic">Traffic Ticket Matter</option>
                  <option value="immigration">Immigration</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="form-field full">
                <label className="form-label">Details</label>
                <input className="field" data-testid="input-retainer-details" value={retainerFields.details} onChange={(e) => setRetainerFields({ ...retainerFields, details: e.target.value })} placeholder="Case #, ticket, charge, court" />
              </div>
              <div className="form-field">
                <label className="form-label">Legal fee ($) <span className="muted">before HST</span></label>
                <input className="field" type="number" min="0" step="1" data-testid="input-retainer-fee" value={retainerFields.legalFee} onChange={(e) => setRetainerFee(e.target.value)} />
              </div>
              <div className="form-field">
                <label className="form-label">HST ($) <span className="muted">13%</span></label>
                <input className="field" type="number" min="0" step="1" data-testid="input-retainer-hst" value={retainerFields.hst} onChange={(e) => setRetainerHst(e.target.value)} />
              </div>
              <div className="form-field">
                <label className="form-label">Total ($) <span className="muted">with HST</span></label>
                <input className="field" type="number" min="0" step="1" data-testid="input-retainer-total" value={retainerFields.total} onChange={(e) => setRetainerTotal(e.target.value)} />
              </div>
              <div className="form-field">
                <label className="form-label">Dated at</label>
                <input className="field" data-testid="input-retainer-dated-at" value={retainerFields.datedAt} onChange={(e) => setRetainerFields({ ...retainerFields, datedAt: e.target.value })} placeholder="Etobicoke" />
              </div>
              <div className="form-field">
                <label className="form-label">Day</label>
                <input className="field" data-testid="input-retainer-day" value={retainerFields.day} onChange={(e) => setRetainerFields({ ...retainerFields, day: e.target.value })} />
              </div>
              <div className="form-field">
                <label className="form-label">Month</label>
                <input className="field" data-testid="input-retainer-month" value={retainerFields.month} onChange={(e) => setRetainerFields({ ...retainerFields, month: e.target.value })} />
              </div>
              <div className="form-field">
                <label className="form-label">Year</label>
                <input className="field" data-testid="input-retainer-year" value={retainerFields.year} onChange={(e) => setRetainerFields({ ...retainerFields, year: e.target.value })} />
              </div>
              <div className="form-field full">
                <label className="form-label">Authorized paralegal</label>
                <input className="field" data-testid="input-retainer-paralegal" value={retainerFields.paralegalName} onChange={(e) => setRetainerFields({ ...retainerFields, paralegalName: e.target.value })} placeholder="Mukhtar Ahmad" />
              </div>
              <div className="form-field full">
                <label className="form-label">Signature of the authorized paralegal <span className="muted">(stamped on the retainer)</span></label>
                {savedSignatures.length > 0 ? (
                  <div data-testid="saved-signatures" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    {savedSignatures.map((sig) => (
                      <span key={sig.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: selectedSignatureId === sig.id ? '1px solid hsl(var(--accent))' : '1px solid hsl(var(--border))', borderRadius: 10, padding: '4px 6px', background: selectedSignatureId === sig.id ? 'hsl(var(--accent) / .08)' : 'transparent' }}>
                        <button type="button" data-testid={`button-use-signature-${sig.id}`} onClick={() => pickSavedSignature(sig)} title={`Use the saved signature of ${sig.name}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, background: 'transparent', cursor: 'pointer', padding: 0 }}>
                          <img src={sig.dataUrl} alt={`Saved signature — ${sig.name}`} style={{ height: 30, maxWidth: 120, objectFit: 'contain', background: '#fff', borderRadius: 6, border: '1px solid hsl(var(--border))' }} />
                          <span style={{ fontSize: 11, fontWeight: 600 }}>{sig.name}</span>
                        </button>
                        <button type="button" className="button button-ghost" data-testid={`button-delete-signature-${sig.id}`} onClick={() => deleteSavedSignature(sig)} title="Remove saved signature" style={{ minHeight: 22, padding: '0 6px' }}><Trash2 size={11} /></button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="muted" style={{ fontSize: 11, marginBottom: 6 }}>Draw your signature once and save it here — next retainer you just pick it.</div>
                )}
                <SignaturePad key={retainerPadKey} onChange={onDrawSignature} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  <input className="field" data-testid="input-signature-name" value={signatureName} onChange={(e) => setSignatureName(e.target.value)} placeholder="Name on saved signature" aria-label="Name on saved signature" style={{ maxWidth: 220, minHeight: 30, fontSize: 12 }} />
                  <button type="button" className="button button-ghost" data-testid="button-save-signature" disabled={!lawyerSignature || savingSignature || !!selectedSignatureId} onClick={saveSignature} style={{ minHeight: 27, padding: '0 10px', fontSize: 11 }}>{savingSignature ? <Loader2 className="animate-spin" size={12} /> : <PenLine size={12} />} {selectedSignatureId ? 'Saved signature selected' : 'Save signature for next time'}</button>
                  {signatureNotice && <span className="muted" data-testid="text-signature-notice" style={{ fontSize: 11 }}>{signatureNotice}</span>}
                </div>
              </div>
            </div>
            {retainerError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }}>{retainerError}</div>}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
              <button className="button button-primary" data-testid="button-generate-retainer" disabled={retainerBusy || !retainerFields.clientName.trim()} onClick={generateRetainerPdf} style={{ marginTop: 0 }}>{retainerBusy ? <Loader2 className="animate-spin" size={15} /> : <FileText size={15} />} Generate retainer PDF</button>
              {attachedRetainerDoc && <button type="button" className="button button-ghost" data-testid="button-view-attached-retainer" onClick={() => void viewRetainerDoc(attachedRetainerDoc)} style={{ marginTop: 0 }}><Eye size={14} /> View attached retainer</button>}
              <span className="muted" style={{ fontSize: 11 }}>The client's signature is stamped on the “Signature of the client” line when they sign the link.</span>
            </div>
          </div>}
          {sigNotice.__template && <div className="sig-notice" data-testid="notice-retainer-template" style={{ marginTop: 10 }}>{sigNotice.__template}</div>}
          <label className="check-row" data-testid="label-sign-email-on-create" style={{ marginTop: 10 }}>
            <input type="checkbox" data-testid="checkbox-sign-email-on-create" checked={sigEmailOnCreate} onChange={(e) => setSigEmailOnCreate(e.target.checked)} />
            <span>Email the signing link to the client as soon as it is created</span>
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button className="button button-ghost" data-testid="button-retainer-template" onClick={useRetainerTemplate} title="Fill the terms from this file's fee and ticket" style={{ marginTop: 0 }}><FileText size={13} /> Use retainer template</button>
            <button className="button button-primary" data-testid="button-add-signature" disabled={sigCreate.isPending || !sigForm.title.trim() || (!sigForm.documentId && !sigForm.agreementText.trim())} onClick={addSignatureRequest} style={{ marginTop: 0 }}>{sigCreate.isPending ? <Loader2 className="animate-spin" size={15} /> : <PenLine size={15} />} Create signing link</button>
          </div>
          {sigCreate.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }}>Signature request was not created.</div>}
          <div className="sig-notice" style={{ marginTop: 8 }}>If a retainer is already on this file it is attached automatically, so the client reads the document on the signing page. Email can be re-sent, or the link copied, from the request row at any time.</div>
        </div>}
      </section>

      <section id="case-activity" className="card detail-card"><div className="section-head"><div><div className="section-title">Activity timeline</div><div className="section-kicker">Notes, payments, and appearances in one thread.</div></div><Activity size={18} className="muted" /></div>{timeline.length ? <div className="timeline">{timeline.map((entry) => <div className="timeline-item" key={entry.key}><div className="timeline-dot" /><div className="timeline-date">{dateLabel(entry.date)}</div><div className="timeline-title">{entry.title}{entry.kind === 'note' && entry.clientVisible ? <span className="pill pill-shared" style={{ marginLeft: 6 }}>CLIENT</span> : null}{entry.payment?.isVoided ? <span className="pill pill-void" style={{ marginLeft: 6 }}>VOID</span> : entry.payment?.isRefund ? <span className="pill pill-refund" style={{ marginLeft: 6 }}>REFUND</span> : null}{entry.payment && !entry.payment.isVoided && !entry.payment.isRefund ? <span className="pill pill-default" style={{ marginLeft: 6 }}>{entry.payment.allocationType}</span> : null}</div><div className="timeline-copy">{entry.copy}</div>{entry.kind === 'note' ? <div style={{ display: 'flex', gap: 6, marginTop: 7 }}><button className="button button-ghost" style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} data-testid={`button-edit-note-${entry.noteId}`} onClick={() => editNote(entry.noteId, entry.text)}><PenLine size={12} /> Edit</button><button className="button button-danger" style={{ minHeight: 24, padding: '0 8px' }} data-testid={`button-delete-note-${entry.noteId}`} onClick={() => deleteNote(entry.noteId)}><Trash2 size={12} /></button></div> : null}{entry.kind === 'payment' && entry.payment && !entry.payment.isVoided && !entry.payment.isRefund ? <div style={{ display: 'flex', gap: 6, marginTop: 7 }}><button className="button button-ghost" style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} data-testid={`button-void-payment-${entry.payment.id}`} onClick={() => voidPay(entry.payment!.id, entry.payment!.amount)}><X size={12} /> Void</button><button className="button button-ghost" style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} data-testid={`button-refund-payment-${entry.payment.id}`} onClick={() => refundPay(entry.payment!.id, entry.payment!.amount)}><Receipt size={12} /> Refund</button></div> : null}</div>)}</div> : <EmptyState title="No activity yet" copy="Add the first note or payment to start the case history." />}</section></div>
      <div className="stack">
        <section id="case-payments" className="card detail-card" data-testid="section-payments">
          <div className="section-head">
            <div><div className="section-title">Payments</div><div className="section-kicker">A receipt is issued and the case invoice is updated automatically.</div></div>
            <button className="button button-ghost" data-testid="button-toggle-payment-form" style={{ minHeight: 28, padding: '0 10px', whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => setShowPaymentForm((v) => !v)}>{showPaymentForm ? <X size={13} /> : <Plus size={13} />} {showPaymentForm ? 'Cancel' : 'Record payment'}</button>
          </div>
          {!payment.isError && lastPayment && (
            <div data-testid="text-payment-receipt" style={{ marginBottom: showPaymentForm ? 12 : 0 }}>
              <div style={{ color: 'hsl(var(--chart-2))', fontSize: 12 }}>Receipt {lastPayment.receipt} issued.</div>
              {lastPayment.invoice && (
                <div style={{ marginTop: 8, borderTop: '1px solid hsl(var(--border))', paddingTop: 8 }}>
                  <div style={{ fontSize: 12 }} data-testid="text-payment-invoice">
                    Invoice {invoiceTag(lastPayment.invoice.number)}{' '}
                    {lastPayment.invoice.status === 'paid'
                      ? 'settled — paid in full.'
                      : <>{lastPayment.invoice.created ? 'opened' : 'updated'} — <strong>{money(lastPayment.balance)}</strong> still owing.</>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    <Link href={`/invoices/${lastPayment.invoice.id}`} className="button button-ghost" style={{ minHeight: 26, padding: '0 10px', fontSize: 11 }} data-testid="link-payment-invoice"><ReceiptText size={12} /> Open invoice</Link>
                    <a href={whatsappShareUrl(invoiceShareMessage({ clientName: item?.clientName || 'there', invoiceNumber: lastPayment.invoice.number, total: lastPayment.total, balanceOwing: lastPayment.balance, receiptNumber: lastPayment.receipt }), item?.phone)} target="_blank" rel="noreferrer" className="button button-ghost" style={{ minHeight: 26, padding: '0 10px', fontSize: 11 }} data-testid="link-payment-whatsapp"><MessageCircle size={12} /> Share on WhatsApp</a>
                  </div>
                </div>
              )}
            </div>
          )}
          {/* The card used to claim "no payment recorded" on every visit because
              it only knew about a receipt taken in this session. Show the file's
              actual receipts so the ledger on screen matches the one in reports;
              each row can be corrected or removed without re-entering the case. */}
          {!showPaymentForm && <PaymentsEditor payments={item?.payments || []} onSave={updatePayment} onDelete={deletePayment} />}
          {showPaymentForm && <div style={{ marginTop: 10 }}><PaymentsEditor payments={item?.payments || []} onSave={updatePayment} onDelete={deletePayment} /></div>}
          {showPaymentForm && <div className="mini-form">
            <div className="form-field"><label className="form-label">Amount (CAD)</label><input className="field" type="number" min="0.01" data-testid="input-payment-amount" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} placeholder="250" /></div>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="form-field"><label className="form-label">Date</label><input className="field" type="date" data-testid="input-payment-date" value={paymentForm.date} onChange={(e) => setPaymentForm({ ...paymentForm, date: e.target.value })} /></div>
              <div className="form-field"><label className="form-label">Method</label><select className="select" data-testid="select-payment-method" value={paymentForm.method} onChange={(e) => setPaymentForm({ ...paymentForm, method: e.target.value })}><option>E-transfer</option><option>Cash</option><option>Card</option><option>Cheque</option><option>Money order</option><option>Wire</option><option>Other</option></select></div>
            </div>
            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="form-field"><label className="form-label">Allocation</label><select className="select" data-testid="select-payment-allocation" value={paymentForm.allocationType} onChange={(e) => setPaymentForm({ ...paymentForm, allocationType: e.target.value })}><option>Installment</option><option>Retainer</option><option>Final Payment</option><option>Disbursement</option><option>General</option></select></div>
              <div className="form-field"><label className="form-label">Received by</label><input className="field" data-testid="input-payment-received-by" value={paymentForm.receivedBy} onChange={(e) => setPaymentForm({ ...paymentForm, receivedBy: e.target.value })} placeholder="Who handled the money? (optional)" /><div className="muted" style={{ fontSize: 10, marginTop: 5 }}>Optional — printed on the receipt and counted in the day book if entered.</div></div>
            </div>
            <input className="field" style={{ marginTop: 12 }} data-testid="input-payment-reference" value={paymentForm.reference} onChange={(e) => setPaymentForm({ ...paymentForm, reference: e.target.value })} placeholder="Reference / transaction no. (optional)" />
            <input className="field" style={{ marginTop: 12 }} data-testid="input-payment-note" value={paymentForm.note} onChange={(e) => setPaymentForm({ ...paymentForm, note: e.target.value })} placeholder="Optional note" />
            <button className="button button-primary" data-testid="button-record-payment" disabled={payment.isPending || !paymentForm.amount} onClick={addPayment}>{payment.isPending ? <Loader2 className="animate-spin" size={15} /> : <Plus size={15} />} Record payment</button>
            {payment.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }} data-testid="error-record-payment">{apiErrorText(payment.error, 'Payment was not recorded.')}</div>}
          </div>}
        </section>
        <section id="case-notes" className="card detail-card" data-testid="section-notes">
          <div className="section-head">
            <div><div className="section-title">Notes</div><div className="section-kicker">Leave a clear breadcrumb for future you.</div></div>
            <button className="button button-ghost" data-testid="button-toggle-note-form" style={{ minHeight: 28, padding: '0 10px', whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => setShowNoteForm((v) => !v)}>{showNoteForm ? <X size={13} /> : <Plus size={13} />} {showNoteForm ? 'Cancel' : 'Add note'}</button>
          </div>
          {showNoteForm && <div className="mini-form">
            <textarea className="textarea" data-testid="input-case-note" value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="e.g. Client sent disclosure by email…" />
            <label className="check-row" data-testid="label-note-client-visible"><input type="checkbox" data-testid="checkbox-note-client-visible" checked={noteVisible} onChange={(e) => setNoteVisible(e.target.checked)} /><span>Share with client — appears on their portal page</span></label>
            <button className="button button-primary" data-testid="button-add-note" disabled={note.isPending || !noteText.trim()} onClick={addNote}>{note.isPending ? <Loader2 className="animate-spin" size={15} /> : <NotebookPen size={15} />} Add note</button>
            {note.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 8 }}>Note was not added.</div>}
          </div>}
        </section>
      {/* ── CLIENT PORTAL ── */}
      <section id="case-portal" className="card detail-card" data-testid="section-portal">
        <div className="section-head">
          <div><div className="section-title">Client portal</div><div className="section-kicker">A private link this client can open to see their cases, dates, and documents.</div></div>
          <Link2 size={18} className="muted" />
        </div>
        {portalUrl ? (
          <>
            <div className="portal-link-box mono" data-testid="value-portal-url">{portalUrl}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <a className="button button-primary" data-testid="button-open-portal" style={{ textDecoration: 'none' }} href={portalUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open portal</a>
              <button className="button button-ghost" data-testid="button-copy-portal" onClick={copyPortalLink}><Copy size={14} /> {copiedPortal ? 'Copied' : 'Copy link'}</button>
              <button className="button button-ghost" data-testid="button-email-portal" disabled={emailPortal.isPending} title="Email this link to the client" onClick={emailPortalLink}><Mail size={14} /> {emailPortal.isPending ? 'Sending…' : 'Email link'}</button>
              <button className="button button-ghost" data-testid="button-rotate-portal" disabled={issuePortal.isPending} title="Issue a fresh link (the old one stops working)" onClick={() => issuePortal.mutate({ id: clientId }, { onSuccess: refreshClient })}>{issuePortal.isPending ? 'Rotating…' : 'Rotate'}</button>
              <button className="button button-danger" data-testid="button-revoke-portal" disabled={revokePortal.isPending} onClick={() => { if (window.confirm('Revoke this client\u2019s portal link? They will no longer be able to open it.')) revokePortal.mutate({ id: clientId }, { onSuccess: refreshClient }); }}><Trash2 size={14} /> Revoke</button>
            </div>
          </>
        ) : (
          <>
            <div className="muted" style={{ fontSize: 12 }}>{clientQuery.isLoading ? 'Checking the client record…' : 'No portal link yet. Issue one and share it with the client — no login needed on their side.'}</div>
            <button className="button button-primary" data-testid="button-issue-portal" style={{ marginTop: 12 }} disabled={issuePortal.isPending || !clientId} onClick={() => issuePortal.mutate({ id: clientId }, { onSuccess: refreshClient })}>{issuePortal.isPending ? <Loader2 className="animate-spin" size={15} /> : <Link2 size={15} />} Issue portal link</button>
            <button className="button button-ghost" data-testid="button-email-portal-new" style={{ marginTop: 8 }} disabled={emailPortal.isPending || !clientId} onClick={emailPortalLink}><Mail size={14} /> {emailPortal.isPending ? 'Sending…' : 'Email portal link'}</button>
          </>
        )}
        {issuePortal.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 10 }}>Portal link could not be issued.</div>}
        {emailFeedback && <div data-testid="text-portal-email-feedback" style={{ fontSize: 11, marginTop: 10, color: emailFeedback.startsWith('Portal link emailed') ? 'hsl(var(--chart-2))' : 'hsl(var(--accent))' }}>{emailFeedback}</div>}
      </section>
      </div>
    </div>
    {/* The paper copy the office prints for a physical file. Hidden on screen
        and the only thing left visible when the print dialog opens. */}
    {printRecord && (
      <div className="print-sheet" aria-hidden="true">
        <h1>{printRecord.title}</h1>
        <div>Docketline · Case #{printRecord.caseNumber} · {printRecord.clientName}</div>
        {printRecord.documentName && <div>Document: {printRecord.documentName}</div>}
        <div className="print-terms">{printRecord.agreementText || 'The client signed the document attached to this file.'}</div>
        <div className="print-sig">
          {printRecord.signatureData && <img src={printRecord.signatureData} alt={`Signature of ${printRecord.signerName || printRecord.clientName}`} />}
          <div style={{ borderTop: '1px solid #000', width: 300, marginTop: 8, paddingTop: 5 }}>{printRecord.signerName || printRecord.clientName}</div>
          <div>Signed {signatureStamp(printRecord.signedAt)} · electronic signature{printRecord.consentGiven ? ' · terms read and confirmed' : ''}</div>
        </div>
      </div>
    )}
    {/* Retainer preview dialog — portalled so the fixed overlay covers the page. */}
    {retainerViewOpen && createPortal(
      <div className="casefile-viewer" role="dialog" aria-modal="true" aria-label={retainerView?.name || 'Retainer document'} onClick={closeRetainerView} data-testid="dialog-retainer-viewer">
        <div className="casefile-viewer-bar" onClick={(event) => event.stopPropagation()}>
          <span>{retainerView?.name || 'Retainer document'}</span>
          {retainerView && <a className="button casefile-viewer-link" href={retainerView.url} target="_blank" rel="noopener noreferrer">Open in new tab</a>}
          <button type="button" className="casefile-viewer-step" aria-label="Close" onClick={closeRetainerView}><X size={15} /></button>
        </div>
        <div className="casefile-viewer-body" onClick={(event) => event.stopPropagation()}>
          {retainerViewLoading
            ? <Loader2 size={22} className="animate-spin" />
            : retainerViewError
              ? <div className="casefile-viewer-none">{retainerViewError}</div>
              : !retainerView
                ? <div className="casefile-viewer-none">This file cannot be opened right now.</div>
                : retainerView.type.startsWith('image/') && !retainerViewBroken
                  ? <img src={retainerView.url} alt={retainerView.name} onError={() => setRetainerViewBroken(true)} />
                  : retainerView.type === 'application/pdf' && !retainerViewBroken
                    ? <PdfPages src={retainerView.url} />
                    : <div className="casefile-viewer-none">No preview for this file type. <a href={retainerView.url} download={retainerView.name}>Download it</a>.</div>}
        </div>
      </div>,
      document.body,
    )}
  </>;
}

function Clients() {
  const PAGE_SIZE = 20;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const params = useMemo(() => ({ search: search || undefined, page, limit: PAGE_SIZE }), [search, page]);
  const clients = useListClients(params, { query: { queryKey: getListClientsQueryKey(params), staleTime: 15000 } });
  const rows = clients.data?.data || [];
  useEffect(() => { setPage(1); }, [search]);
  return <><PageHeader eyebrow="Directory" title="Clients" copy="One clean list for every person behind the paperwork." action={<Link href="/cases/new" className="button button-accent" data-testid="link-client-new-case"><Plus size={16} /> New case</Link>} /><section className="card table-card"><div className="toolbar clients-toolbar"><div className="input-wrap"><Search /><input className="field" data-testid="input-client-search" placeholder="Search clients by name, phone, or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div></div>{clients.isLoading ? <LoadingState rows={6} /> : clients.isError ? <ErrorState onRetry={() => clients.refetch()} /> : !rows.length ? <EmptyState title="No clients found" copy="Your client directory is empty for this search." action={<button className="button button-ghost" data-testid="button-clear-client-search" onClick={() => { setSearch(''); setPage(1); }}>Clear search</button>} /> : <div className="table-scroll table-cards"><table className="data-table responsive-table clients-table"><thead><tr><th>Client</th><th>Contact</th><th>Lead source</th><th>Added</th><th /></tr></thead><tbody>{rows.map((client) => <tr key={client.id} data-testid={`row-client-${client.id}`}><td className="cell-primary"><Link href={`/clients/${client.id}`} className="data-link" data-testid={`link-client-${client.id}`}>{client.fullName}</Link><div className="muted mono" style={{ marginTop: 4 }}>{initials(client.fullName)} · Client record</div></td><td className="cell-secondary" data-label="Contact"><div>{client.phone || 'No phone'}</div><div className="muted" style={{ marginTop: 4 }}>{client.email || 'No email'}</div></td><td data-label="Lead source"><StatusPill status={client.leadSourceChannel} /><div className="muted" style={{ marginTop: 4 }}>{client.leadSourceDetail || '—'}</div></td><td className="mono" data-label="Added">{dateLabel(client.createdAt)}</td><td className="cell-action"><Link href={`/clients/${client.id}`} className="button button-ghost" data-testid={`button-client-cases-${client.id}`} style={{ minHeight: 28, padding: '0 8px' }}>View profile</Link></td></tr>)}</tbody></table></div>}
      <PaginationControls page={clients.data?.page ?? 1} pageSize={clients.data?.pageSize ?? PAGE_SIZE} total={clients.data?.total ?? 0} onPageChange={setPage} />
    </section></>;
}

function ClientDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const clientQuery = useGetClient(id, { query: { queryKey: getGetClientQueryKey(id), staleTime: 15000 } });
  const allCases = useListCases({ clientId: id, page: 1, limit: 100, includeNotRetained: true }, { query: { queryKey: getListCasesQueryKey({ clientId: id, page: 1, limit: 100, includeNotRetained: true }), staleTime: 15000 } });
  const update = useUpdateClient();
  const remove = useDeleteClient();
  const issuePortal = useCreatePortalLink();
  const revokePortal = useRevokePortalLink();
  const emailPortal = useSendPortalEmail();
  const [copiedPortal, setCopiedPortal] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState('');
  const portalUrl = clientQuery.data?.portalToken ? `${window.location.origin}${basePath}/portal/${clientQuery.data.portalToken}` : '';
  const refreshClient = () => queryClient.invalidateQueries({ queryKey: getGetClientQueryKey(id) });
  const copyPortalLink = async () => {
    if (!portalUrl) return;
    setCopiedPortal(await copyText(portalUrl));
    setTimeout(() => setCopiedPortal(false), 1800);
  };
  const emailPortalLink = () => {
    const fallback = clientQuery.data?.email || '';
    const address = window.prompt('Send the portal link to:', fallback);
    if (address === null) return;
    const trimmed = address.trim();
    if (!trimmed) {
      setEmailFeedback('No email address given — add one to the client record or copy the link instead.');
      return;
    }
    emailPortal.mutate({ id, data: { email: trimmed } }, {
      onSuccess: (result) => {
        refreshClient();
        setEmailFeedback(result.emailed
          ? `Portal link emailed to ${result.to ?? trimmed}.`
          : `Email service not configured on the server — the link is ready to copy below (intended for ${result.to ?? trimmed}).`);
      },
    });
  };
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', email: '', leadSourceChannel: 'Referral', leadSourceDetail: '' });
  const [deleteError, setDeleteError] = useState('');

  const clientCases = useMemo(() => allCases.data?.data || [], [allCases.data]);

  const totalFees = clientCases.filter((c: any) => Number(c.amountReceived || 0) > 0).reduce((sum: number, c: any) => sum + (c.totalFee || 0), 0);
  const totalCollected = clientCases.reduce((sum: number, c: any) => sum + Number(c.amountReceived || 0), 0);
  const totalOwing = clientCases.reduce((sum: number, c: any) => sum + (c.balanceOwing || 0), 0);

  if (clientQuery.isLoading) return <><PageHeader eyebrow="Client file" title="Loading…" /><LoadingState rows={5} /></>;
  if (clientQuery.isError || !clientQuery.data) return <><PageHeader eyebrow="Client file" title="Client not found" /><ErrorState onRetry={() => clientQuery.refetch()} /></>;
  const client = clientQuery.data;

  const setField = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const startEdit = () => {
    setForm({ fullName: client.fullName, phone: client.phone || '', email: client.email || '', leadSourceChannel: client.leadSourceChannel || 'Referral', leadSourceDetail: client.leadSourceDetail || '' });
    setEditing(true);
  };
  const saveEdit = () => {
    if (!form.fullName.trim()) return;
    update.mutate({ id, data: { fullName: form.fullName.trim(), phone: form.phone || undefined, email: form.email || undefined, leadSourceChannel: form.leadSourceChannel, leadSourceDetail: form.leadSourceDetail || undefined } }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getGetClientQueryKey(id) });
        queryClient.invalidateQueries({ queryKey: getListClientsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        setEditing(false);
      },
    });
  };
  const deleteThis = () => {
    if (!window.confirm('Remove this client from the directory?')) return;
    setDeleteError('');
    remove.mutate({ id }, {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: getListClientsQueryKey() });
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        setLocation('/clients');
      },
      onError: (error: any) => {
        setDeleteError(error?.status === 409
          ? 'This client still has active cases. Delete or close those cases first.'
          : 'Client could not be deleted. Try again.');
      },
    });
  };

  return <>
    <div className="detail-hero">
      <div>
        <Link href="/clients" className="muted" data-testid="link-back-clients" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, textDecoration: 'none', fontSize: 11 }}><ArrowLeft size={13} /> Client directory</Link>
        <div className="eyebrow" style={{ marginTop: 20 }}>Client profile</div>
        <h1 className="page-title">{client.fullName}</h1>
        <div className="detail-id">CLIENT · Added {dateLabel(client.createdAt)}</div>
      </div>
      <div className="button-row" style={{ display: 'flex', gap: 8 }}>
        <StatusPill status={client.leadSourceChannel} />
        <button className="button button-ghost" data-testid="button-edit-client" onClick={() => editing ? setEditing(false) : startEdit()}>{editing ? <X size={15} /> : <NotebookPen size={15} />} {editing ? 'Cancel edit' : 'Edit record'}</button>
        <button className="button button-accent" data-testid="link-client-new-case-profile" onClick={() => setLocation('/cases/new')}><Plus size={15} /> New case</button>
        <button className="button button-danger" data-testid="button-delete-client" onClick={deleteThis} disabled={remove.isPending || clientCases.length > 0} aria-label={clientCases.length > 0 ? 'Delete client (delete or close cases first)' : 'Delete client'} title={clientCases.length > 0 ? 'Delete or close this client\u2019s cases first' : 'Remove client'}><Trash2 size={14} /><span className="mobile-button-label">Delete client</span></button>
      </div>
    </div>
    {deleteError && <div className="card error-panel" style={{ marginBottom: 18 }} data-testid="status-delete-client-error"><AlertCircle size={16} /><span>{deleteError}</span></div>}
    {editing ? (
      <section className="card detail-card" style={{ marginBottom: 20 }}>
        <div className="section-head">
          <div><div className="section-title">Edit client record</div><div className="section-kicker">Changes save back to the client directory.</div></div>
          <button className="button button-accent" data-testid="button-save-client" disabled={update.isPending || !form.fullName.trim()} onClick={saveEdit}>{update.isPending ? <Loader2 className="animate-spin" size={15} /> : <Check size={15} />} Save changes</button>
        </div>
        <div className="form-grid">
          <div className="form-field full"><label className="form-label">Full name</label><input className="field" data-testid="input-edit-client-name" value={form.fullName} onChange={(e) => setField('fullName', e.target.value)} /></div>
          <div className="form-field"><label className="form-label">Phone</label><input className="field" data-testid="input-edit-client-phone" value={form.phone} onChange={(e) => setField('phone', e.target.value)} placeholder="416 555 0182" /></div>
          <div className="form-field"><label className="form-label">Email</label><input className="field" type="email" data-testid="input-edit-client-email" value={form.email} onChange={(e) => setField('email', e.target.value)} placeholder="client@email.com" /></div>
          <div className="form-field"><label className="form-label">Lead source</label><select className="select" data-testid="select-edit-client-source" value={form.leadSourceChannel} onChange={(e) => setField('leadSourceChannel', e.target.value)}>{leadSources.map((source) => <option key={source}>{source}</option>)}</select></div>
          <div className="form-field"><label className="form-label">Source detail</label><input className="field" data-testid="input-edit-client-source-detail" value={form.leadSourceDetail} onChange={(e) => setField('leadSourceDetail', e.target.value)} placeholder="Who sent them?" /></div>
        </div>
        {update.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 13 }}>Could not save changes.</div>}
      </section>
    ) : null}

    <div className="detail-grid" style={{ marginBottom: 20 }}>
      <div className="stack">
        {/* Contact info card */}
        <section className="card detail-card">
          <div className="section-head">
            <div><div className="section-title">Contact information</div><div className="section-kicker">How to reach this client.</div></div>
            <UserRound size={18} className="muted" />
          </div>
          <div className="form-grid">
            <div>
              <div className="form-label">Phone</div>
              <div style={{ fontSize: 14, marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                {client.phone
                  ? <a href={`tel:${client.phone}`} style={{ color: 'hsl(var(--accent))', textDecoration: 'none', fontWeight: 700 }}>{client.phone}</a>
                  : <span className="muted">Not provided</span>}
              </div>
            </div>
            <div>
              <div className="form-label">Email</div>
              <div style={{ fontSize: 14, marginTop: 6 }}>
                {client.email
                  ? <a href={`mailto:${client.email}`} style={{ color: 'hsl(var(--accent))', textDecoration: 'none', fontWeight: 700 }}>{client.email}</a>
                  : <span className="muted">Not provided</span>}
              </div>
            </div>
            <div>
              <div className="form-label">Lead source</div>
              <div style={{ fontSize: 13, marginTop: 6 }}>{client.leadSourceChannel || '—'}</div>
            </div>
            <div>
              <div className="form-label">Source detail</div>
              <div style={{ fontSize: 13, marginTop: 6 }}>{client.leadSourceDetail || '—'}</div>
            </div>
          </div>
        </section>

        {/* Client portal access */}
        <section className="card detail-card" data-testid="section-portal">
          <div className="section-head">
            <div><div className="section-title">Client portal</div><div className="section-kicker">A private link this client can open to see their cases, dates, and documents.</div></div>
            <Link2 size={18} className="muted" />
          </div>
          {portalUrl ? (
            <>
              <div className="portal-link-box mono" data-testid="value-portal-url">{portalUrl}</div>
              <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                <a className="button button-primary" data-testid="button-open-portal" style={{ textDecoration: 'none' }} href={portalUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Open portal</a>
                <button className="button button-ghost" data-testid="button-copy-portal" onClick={copyPortalLink}><Copy size={14} /> {copiedPortal ? 'Copied' : 'Copy link'}</button>
                                <button className="button button-ghost" data-testid="button-email-portal" disabled={emailPortal.isPending} title="Email this link to the client" onClick={emailPortalLink}><Mail size={14} /> {emailPortal.isPending ? 'Sending…' : 'Email link'}</button>
                <button className="button button-ghost" data-testid="button-rotate-portal" disabled={issuePortal.isPending} title="Issue a fresh link (the old one stops working)" onClick={() => issuePortal.mutate({ id }, { onSuccess: refreshClient })}>{issuePortal.isPending ? 'Rotating…' : 'Rotate'}</button>
                <button className="button button-danger" data-testid="button-revoke-portal" disabled={revokePortal.isPending} onClick={() => { if (window.confirm('Revoke this client\u2019s portal link? They will no longer be able to open it.')) revokePortal.mutate({ id }, { onSuccess: refreshClient }); }}><Trash2 size={14} /> Revoke</button>
              </div>
            </>
          ) : (
            <>
              <div className="muted" style={{ fontSize: 12 }}>No portal link yet. Issue one and share it with the client — no login needed on their side.</div>
              <button className="button button-primary" data-testid="button-issue-portal" style={{ marginTop: 12 }} disabled={issuePortal.isPending} onClick={() => issuePortal.mutate({ id }, { onSuccess: refreshClient })}>{issuePortal.isPending ? <Loader2 className="animate-spin" size={15} /> : <Link2 size={15} />} Issue portal link</button>
                            <button className="button button-ghost" data-testid="button-email-portal-new" style={{ marginTop: 8 }} disabled={emailPortal.isPending} onClick={emailPortalLink}><Mail size={14} /> {emailPortal.isPending ? 'Sending…' : 'Email portal link'}</button>
            </>
          )}
          {issuePortal.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 10 }}>Portal link could not be issued.</div>}
                    {emailFeedback && <div data-testid="text-portal-email-feedback" style={{ fontSize: 11, marginTop: 10, color: emailFeedback.startsWith('Portal link emailed') ? 'hsl(var(--chart-2))' : 'hsl(var(--accent))' }}>{emailFeedback}</div>}
        </section>

        {/* Cases for this client */}
        <section className="card table-card">
          <div style={{ padding: '20px 20px 4px' }}>
            <div className="section-title">Cases</div>
            <div className="section-kicker">All matters for this client.</div>
            <div className="section-divider" />
          </div>
          {allCases.isLoading ? <LoadingState rows={3} /> : clientCases.length === 0
            ? <EmptyState title="No cases" copy="No cases are linked to this client yet." action={<Link href="/cases/new" className="button button-ghost">Open a case</Link>} />
            : <div className="table-scroll table-cards"><table className="data-table responsive-table client-cases-table"><thead><tr><th>Case</th><th>Offence</th><th>Status</th><th>Follow-up</th><th>Balance</th><th /></tr></thead><tbody>
              {clientCases.map((c: any) => <tr key={c.id} data-testid={`row-client-case-${c.id}`}>
                <td className="cell-primary"><Link href={`/cases/${c.id}`} className="data-link mono" data-testid={`link-client-case-detail-${c.id}`}>#{c.caseNumber}</Link><div className="muted mono" style={{ marginTop: 4 }}>{c.ticketNumber || 'No ticket'}</div></td>
                <td data-label="Offence"><div style={{ fontSize: 12 }}>{c.offenceDescription || c.statuteCode || 'Traffic matter'}</div><div className="muted" style={{ marginTop: 3, fontSize: 11 }}>{c.courtLocation || ''}</div></td>
                <td data-label="Status"><StatusPill status={c.status} /></td>
                <td className="mono" data-label="Follow-up">{compactDate(c.nextFollowUpDate)}</td>
                <td className="mono" data-label="Balance" style={{ color: c.balanceOwing > 0 ? 'hsl(var(--accent))' : 'hsl(var(--chart-2))' }}>{money(c.balanceOwing)}</td>
                <td className="cell-action"><Link href={`/cases/${c.id}`} className="button button-ghost" style={{ minHeight: 28, padding: '0 8px' }}>Open</Link></td>
              </tr>)}
            </tbody></table></div>}
        </section>
      </div>

      {/* Right column: financial summary */}
      <div className="stack">
        <div className="money-band" style={{ marginBottom: 0 }}>
          <div className="money-cell"><div className="money-label">Total cases</div><div className="money-value">{clientCases.length}</div></div>
          <div className="money-cell"><div className="money-label">Total fees</div><div className="money-value">{money(totalFees)}</div></div>
          <div className="money-cell"><div className="money-label">Balance owing</div><div className={`money-value${totalOwing > 0 ? ' warn' : ''}`}>{money(totalOwing)}</div></div>
        </div>
        <section className="card detail-card">
          <div className="section-title" style={{ marginBottom: 4 }}>Collection summary</div>
          <div className="section-kicker" style={{ marginBottom: 14 }}>Fees vs collected across all matters.</div>
          <div className="section-divider" style={{ marginBottom: 18 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}><span className="muted">Collected</span><strong style={{ fontFamily: 'var(--app-font-mono)', color: 'hsl(var(--chart-2))' }}>{money(totalCollected)}</strong></div>
              <div className="status-bar-track"><div className="status-bar-fill" style={{ width: totalFees > 0 ? `${Math.round(totalCollected / totalFees * 100)}%` : '0%' }} /></div>
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}><span className="muted">Outstanding</span><strong style={{ fontFamily: 'var(--app-font-mono)', color: 'hsl(var(--accent))' }}>{money(totalOwing)}</strong></div>
              <div className="status-bar-track"><div style={{ height: '100%', background: 'hsl(var(--accent))', borderRadius: 'inherit', width: totalFees > 0 ? `${Math.round(totalOwing / totalFees * 100)}%` : '0%' }} /></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  </>;
}

function ReportList({ title, copy, rows }: { title: string; copy: string; rows: { label: string; count: number }[] }) {
  const max = Math.max(...rows.map((row) => row.count), 1);
  return <section className="card"><div style={{ padding: '18px 18px 2px' }}><div className="section-title">{title}</div><div className="section-kicker">{copy}</div></div><div className="report-list">{rows.length ? rows.map((row) => <div className="report-line" key={row.label}><div className="report-line-label">{row.label}</div><div className="report-bar"><span style={{ width: `${Math.max(7, row.count / max * 100)}%` }} /></div><div className="report-line-value">{row.count}</div></div>) : <EmptyState title="No report data" copy="There isn't enough activity to show this breakdown yet." />}</div></section>;
}

// ─── Reporting ───────────────────────────────────────────────────────────────
type ReportPeriodKey = 'thisMonth' | 'lastMonth' | 'last3' | 'ytd' | 'last12';

const REPORT_PERIODS: { key: ReportPeriodKey; label: string }[] = [
  { key: 'thisMonth', label: 'This month' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'last3', label: 'Last 3 months' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'last12', label: 'Last 12 months' },
];

const toIsoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

// Chart axis money in thousands, but never two ticks that read the same: a plain
// round(x/1000) prints "$1k" twice on a $2,500 axis and looks like a bug.
function axisMoney(value: number): string {
  if (Math.abs(value) < 1000) return `$${Math.round(value)}`;
  return `$${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
}

// Month boundaries are cut in the firm's own timezone, not UTC — a Toronto
// practice that flips its reporting month at 8pm on the last day is wrong.
function reportRange(key: ReportPeriodKey): { from: string; to: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  switch (key) {
    case 'thisMonth': return { from: toIsoDay(new Date(year, month, 1)), to: toIsoDay(now) };
    case 'lastMonth': return { from: toIsoDay(new Date(year, month - 1, 1)), to: toIsoDay(new Date(year, month, 0)) };
    case 'last3':     return { from: toIsoDay(new Date(year, month - 2, 1)), to: toIsoDay(now) };
    case 'ytd':       return { from: toIsoDay(new Date(year, 0, 1)), to: toIsoDay(now) };
    default:          return { from: toIsoDay(new Date(year, month - 11, 1)), to: toIsoDay(now) };
  }
}

// Column order for the day book. Only buckets that actually hold money in the
// selected period get a column, so a cash-only practice sees a narrow sheet.
const DAYBOOK_METHODS = ['Cash', 'Cheque', 'E-transfer', 'Card', 'Wire', 'Money order', 'Other'];

function ReportBucketRow({ label, amount, count, max, color }: { label: string; amount: number; count: number; max: number; color?: string }) {
  return (
    <div className="report-line">
      <div className="report-line-label">{label}<span className="muted" style={{ marginLeft: 7, fontSize: 10 }}>{count} {count === 1 ? 'file' : 'files'}</span></div>
      <div className="report-bar" style={{ width: 130 }}><span style={{ width: `${max > 0 ? Math.max(2, (amount / max) * 100) : 0}%`, background: color }} /></div>
      <div className="report-line-value" style={{ minWidth: 84, textAlign: 'right' }}>{money(amount)}</div>
    </div>
  );
}

function Reports() {
  const [period, setPeriod] = useState<ReportPeriodKey>('last12');
  const range = useMemo(() => reportRange(period), [period]);
  const analytics = useGetReportsAnalytics(range, { query: { queryKey: getGetReportsAnalyticsQueryKey(range), staleTime: 30000 } });
  // Lead sources stay all-time — that is how acquisition reads, and the overview
  // page shares the same cached response.
  const summary = useGetReportsSummary({ query: { queryKey: getGetReportsSummaryQueryKey(), staleTime: 60000 } });
  const agingCsv = useExportReport({ report: 'aging', ...range }, { query: { enabled: false, queryKey: getExportReportQueryKey({ report: 'aging', ...range }) } });
  const revenueCsv = useExportReport({ report: 'revenue', ...range }, { query: { enabled: false, queryKey: getExportReportQueryKey({ report: 'revenue', ...range }) } });
  const collectionsCsv = useExportReport({ report: 'collections', ...range }, { query: { enabled: false, queryKey: getExportReportQueryKey({ report: 'collections', ...range }) } });
  const earningsCsv = useExportReport({ report: 'earnings', ...range }, { query: { enabled: false, queryKey: getExportReportQueryKey({ report: 'earnings', ...range }) } });
  const cashflowQuery = useGetReportCollections(range, { query: { queryKey: getGetReportCollectionsQueryKey(range), staleTime: 30000 } });

  const download = async (which: 'aging' | 'revenue' | 'collections' | 'earnings') => {
    const query = which === 'aging' ? agingCsv : which === 'revenue' ? revenueCsv : which === 'collections' ? collectionsCsv : earningsCsv;
    const result = await query.refetch();
    if (!result.data) return;
    const url = URL.createObjectURL(new Blob([result.data], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `docketline-${which}-${range.from}-to-${range.to}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const header = (
    <PageHeader
      eyebrow="Reporting"
      title="Reports"
      copy="Receivables, cash flow and resolution results for the period you pick."
      action={<>
        <button className="button button-ghost" data-testid="button-export-aging" onClick={() => download('aging')} disabled={agingCsv.isFetching}>{agingCsv.isFetching ? <Loader2 className="animate-spin" size={15} /> : <ArrowDownToLine size={15} />} Aging CSV</button>
        <button className="button button-primary" data-testid="button-export-revenue" onClick={() => download('revenue')} disabled={revenueCsv.isFetching}>{revenueCsv.isFetching ? <Loader2 className="animate-spin" size={15} /> : <ArrowDownToLine size={15} />} Revenue CSV</button>
      </>}
    />
  );

  const periodBar = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
      <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }} data-testid="group-report-period">
        {REPORT_PERIODS.map((option) => (
          <button
            key={option.key}
            className={`button ${period === option.key ? 'button-primary' : 'button-ghost'}`}
            data-testid={`button-period-${option.key}`}
            onClick={() => setPeriod(option.key)}
            style={{ minHeight: 30, padding: '0 11px', fontSize: 11 }}
          >{option.label}</button>
        ))}
      </div>
      <span className="muted" style={{ fontSize: 11, fontFamily: 'var(--app-font-mono)' }}>{dateLabel(range.from)} → {dateLabel(range.to)}</span>
    </div>
  );

  if (analytics.isLoading) return <>{header}{periodBar}<LoadingState rows={6} /></>;
  if (analytics.isError || !analytics.data) return <>{header}{periodBar}<ErrorState onRetry={() => analytics.refetch()} /></>;

  const data = analytics.data;
  const cashflow = cashflowQuery.data;
  const methodColumns = DAYBOOK_METHODS.filter((method) => (cashflow?.byDay ?? []).some((day) => (day.methods[method] ?? 0) !== 0));
  const bucketMax = Math.max(...data.aging.buckets.map((bucket) => bucket.amount), 1);
  const shape = summary.data;

  return <>
    {header}
    {periodBar}

    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }} data-testid="group-report-caseload">
      <span className="pill">{data.caseload.total} matters</span>
      <span className="pill">{data.caseload.open} open</span>
      <span className="pill">{data.caseload.closed} closed</span>
      <span className="pill">{data.caseload.openedInPeriod} opened in period</span>
      <span className="pill">{data.caseload.closedInPeriod} resolved in period</span>
    </div>

    <div className="stat-grid" style={{ marginBottom: 18 }}>
      <div className="card stat-card">
        <div className="stat-label">Collected</div>
        <div className="stat-value" data-testid="value-report-collected">{money(data.money.collected)}</div>
        <div className="stat-foot">Receipts dated in this period</div>
      </div>
      <div className="card stat-card">
        <div className="stat-label">Written</div>
        <div className="stat-value" data-testid="value-report-written">{money(data.money.written)}</div>
        <div className="stat-foot">Fees + disbursements on {data.caseload.openedInPeriod} new {data.caseload.openedInPeriod === 1 ? 'file' : 'files'}</div>
      </div>
      <div className="card stat-card">
        <div className="stat-label">Outstanding</div>
        <div className="stat-value" data-testid="value-report-outstanding" style={{ color: data.money.outstanding > 0 ? 'hsl(var(--accent))' : 'hsl(var(--chart-2))' }}>{money(data.money.outstanding)}</div>
        <div className="stat-foot">{data.aging.count} {data.aging.count === 1 ? 'file' : 'files'}{data.money.outstandingOnClosed > 0 ? ` · ${money(data.money.outstandingOnClosed)} on closed files` : ''}</div>
      </div>
      <div className="card stat-card">
        <div className="stat-label">Collection rate</div>
        <div className="stat-value" data-testid="value-report-collection-rate">{data.money.collectionRate}%</div>
        <div className="stat-foot">Lifetime {money(data.money.collectedAllTime)} of {money(data.money.billedAllTime)}</div>
      </div>
    </div>

    {cashflow ? <>
      <section className="card" style={{ marginBottom: 18 }} data-testid="section-report-earnings">
        <div className="section-head" style={{ padding: '18px 18px 0', marginBottom: 14 }}>
          <div><div className="section-title">Earnings</div><div className="section-kicker">Cash you kept: receipts dated in this period, less the expenses dated in it.</div></div>
          <button className="button button-ghost" data-testid="button-export-earnings" onClick={() => download('earnings')} disabled={earningsCsv.isFetching}>{earningsCsv.isFetching ? <Loader2 className="animate-spin" size={15} /> : <ArrowDownToLine size={15} />} Earnings CSV</button>
        </div>
        <div className="money-band" style={{ margin: '0 18px 18px' }}>
          <div className="money-cell"><div className="money-label">Cash in</div><div className="money-value" data-testid="value-earnings-cash-in">{money(cashflow.earnings.cashIn)}</div></div>
          <div className="money-cell"><div className="money-label">Expenses</div><div className="money-value" data-testid="value-earnings-expenses">{money(cashflow.earnings.expenses)}</div></div>
          <div className="money-cell"><div className="money-label">Net cash</div><div className="money-value" data-testid="value-earnings-net" style={{ color: cashflow.earnings.netCash >= 0 ? 'hsl(var(--chart-2))' : 'hsl(var(--accent))' }}>{money(cashflow.earnings.netCash)}</div></div>
          <div className="money-cell"><div className="money-label">HST input credit</div><div className="money-value" data-testid="value-earnings-hst">{money(cashflow.earnings.hstInputCredit)}</div></div>
          <div className="money-cell"><div className="money-label">Unbilled</div><div className="money-value" data-testid="value-earnings-unbilled">{money(cashflow.earnings.unbilled)}</div></div>
        </div>
        {cashflow.earnings.byCategory.length > 0 && (
          <div className="report-list" style={{ paddingTop: 0 }}>
            <div className="section-kicker" style={{ marginBottom: 2 }}>Biggest expense categories in this period</div>
            {cashflow.earnings.byCategory.slice(0, 4).map((row) => (
              <div className="report-line" key={row.label} data-testid={`row-earnings-category-${row.label}`}>
                <div className="report-line-label">{row.label}</div>
                <div className="report-line-value">{money(row.amount)}</div>
              </div>
            ))}
          </div>
        )}
        <div style={{ padding: '0 18px 16px' }}><div className="muted" style={{ fontSize: 10.5, lineHeight: 1.5 }}>HST input credit assumes expenses are HST-inclusive at 13%. Unbilled is all-time disbursements never invoiced — money already spent that no invoice has recovered.</div></div>
      </section>

      <section className="card table-card" style={{ marginBottom: 18 }} data-testid="section-report-daybook">
        <div className="section-head" style={{ padding: '18px 18px 0', marginBottom: 10 }}>
          <div><div className="section-title">Day book</div><div className="section-kicker">Every receipt by the day it landed — the sheet you reconcile against the bank.</div></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {cashflow.voidedCount > 0 && <span className="pill" data-testid="pill-daybook-voided" style={{ color: 'hsl(var(--accent))' }}>{cashflow.voidedCount} voided</span>}
            <button className="button button-ghost" data-testid="button-export-collections" onClick={() => download('collections')} disabled={collectionsCsv.isFetching}>{collectionsCsv.isFetching ? <Loader2 className="animate-spin" size={15} /> : <ArrowDownToLine size={15} />} Day book CSV</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '0 18px 12px' }} data-testid="group-daybook-totals">
          <span className="pill">{cashflow.totals.count} receipts</span>
          <span className="pill">{money(cashflow.totals.gross)} in</span>
          {cashflow.totals.refundCount > 0 && <span className="pill">{money(cashflow.totals.refunds)} refunded</span>}
          <span className="pill">Net {money(cashflow.totals.net)}</span>
        </div>
        {cashflow.byDay.length === 0 ? <EmptyState title="No receipts in this period" copy="Record a payment on a case and it appears here the same day." /> : <>
          <div className="table-scroll">
            <table className="data-table" data-testid="table-report-daybook" style={{ minWidth: methodColumns.length > 3 ? 840 : 600 }}>
              <thead><tr><th>Date</th>{methodColumns.map((method) => <th key={method}>{method}</th>)}<th>Refunds</th><th>Net</th><th>Receipts</th></tr></thead>
              <tbody>
                {[...cashflow.byDay].sort((a, b) => b.date.localeCompare(a.date)).map((day) => (
                  <tr key={day.date} data-testid={`row-daybook-${day.date}`}>
                    <td className="mono">{dateLabel(day.date)}</td>
                    {methodColumns.map((method) => <td key={method} className="mono" style={{ color: day.methods[method] ? undefined : 'hsl(var(--muted-foreground))' }}>{day.methods[method] ? money(day.methods[method]) : '—'}</td>)}
                    <td className="mono" style={{ color: day.refunds ? 'hsl(var(--accent))' : undefined }}>{day.refunds ? money(day.refunds) : '—'}</td>
                    <td className="mono" style={{ fontWeight: 700 }}>{money(day.net)}</td>
                    <td className="mono">{day.count || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cashflow.byStaff.length > 0 && <>
            <div className="section-divider" style={{ margin: '0 18px 6px' }} />
            <div style={{ padding: '4px 18px 6px' }}><div className="section-title" style={{ fontSize: 13 }}>By person</div></div>
            <div className="report-list">
              {cashflow.byStaff.map((row) => (
                <div className="report-line" key={row.label} data-testid={`row-staff-${row.label}`}>
                  <div className="report-line-label">{row.label}<span className="muted" style={{ marginLeft: 7, fontSize: 10 }}>{row.count} {row.count === 1 ? 'receipt' : 'receipts'}</span></div>
                  <div className="report-line-value">{money(row.amount)}</div>
                </div>
              ))}
            </div>
          </>}
        </>}
      </section>
    </> : <section className="card" style={{ marginBottom: 18 }}><LoadingState rows={3} /></section>}

    <div className="detail-grid" style={{ marginBottom: 18 }}>
      <section className="card" style={{ padding: 22 }} data-testid="section-report-revenue">
        <div className="section-head" style={{ marginBottom: 12 }}>
          <div><div className="section-title">Collected vs written</div><div className="section-kicker">Cash received against the fee value of files opened, by month.</div></div>
          <span className="pill">{data.period.months} mo</span>
        </div>
        <div style={{ height: 248 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart key={`${data.period.from}:${data.period.to}`} data={data.money.byMonth} barGap={3} margin={{ top: 4, right: 4, left: -14, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} interval="preserveStartEnd" />
              <YAxis tickLine={false} axisLine={false} width={58} tick={{ fontSize: 10 }} tickFormatter={axisMoney} />
              <Tooltip content={<ChartTooltip money />} cursor={{ fill: 'hsl(var(--accent) / .06)' }} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
              <Bar dataKey="written" name="Written" fill="#3d5e82" radius={[4, 4, 0, 0]} maxBarSize={24} />
              <Bar dataKey="collected" name="Collected" fill="#2e8f7b" radius={[4, 4, 0, 0]} maxBarSize={24} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="card" style={{ padding: 22 }} data-testid="section-report-resolutions">
        <div className="section-title">Resolution results</div>
        <div className="section-kicker" style={{ marginBottom: 16 }}>How resolved matters ended — the record referral sources ask about.</div>
        {data.outcomes.resolved === 0 ? <EmptyState title="No outcomes recorded" copy="Record the outcome when a case closes and this fills in." /> : <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
            <div style={{ fontFamily: 'var(--app-font-mono)', fontWeight: 700, fontSize: 34, letterSpacing: '-.04em' }} data-testid="value-report-favourable-rate">{data.outcomes.favourableRate}%</div>
            <div className="muted" style={{ fontSize: 11, lineHeight: 1.5 }}>favourable<br />{data.outcomes.favourable} of {data.outcomes.resolved} resolved</div>
          </div>
          <div className="status-bar-track" style={{ marginTop: 14 }}>
            <div className="status-bar-fill" style={{ width: `${Math.min(100, data.outcomes.favourableRate)}%`, background: 'hsl(var(--chart-2))' }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
            {data.outcomes.counts.slice(0, 5).map((row) => (
              <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span className="muted">{row.label}</span>
                <strong style={{ fontFamily: 'var(--app-font-mono)' }}>{row.count}</strong>
              </div>
            ))}
          </div>
          <div className="section-divider" style={{ margin: '16px 0 12px' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
            <span className="muted">Charges reduced</span><strong style={{ fontFamily: 'var(--app-font-mono)' }}>{data.outcomes.reduced}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginTop: 6 }}>
            <span className="muted">Resolutions at zero points</span>
            <strong style={{ fontFamily: 'var(--app-font-mono)' }}>{data.outcomes.noPoints} of {data.outcomes.pointsRecorded} recorded</strong>
          </div>
        </>}
      </section>
    </div>

    <section className="card" style={{ marginBottom: 18 }} data-testid="section-report-aging">
      <div className="section-head" style={{ padding: '18px 18px 0', marginBottom: 10 }}>
        <div><div className="section-title">Receivables aging</div><div className="section-kicker">Aged from the last receipt on each file, or from intake when nothing has been paid.</div></div>
        <div style={{ textAlign: 'right' }}>
          <div className="stat-label">Total owing</div>
          <div style={{ fontFamily: 'var(--app-font-mono)', fontWeight: 700, fontSize: 18, marginTop: 4, color: data.aging.total > 0 ? 'hsl(var(--accent))' : 'hsl(var(--chart-2))' }}>{money(data.aging.total)}</div>
        </div>
      </div>
      {data.aging.count === 0 ? <EmptyState title="Nothing outstanding" copy="Every file in the book is settled." /> : <>
        <div className="report-list">
          {data.aging.buckets.map((bucket, index) => (
            <ReportBucketRow key={bucket.label} label={bucket.label} amount={bucket.amount} count={bucket.count} max={bucketMax} color={index >= 2 ? 'hsl(var(--accent))' : undefined} />
          ))}
        </div>
        <div className="section-divider" style={{ margin: '0 18px 6px' }} />
        <div style={{ padding: '4px 18px 6px' }}><div className="section-title" style={{ fontSize: 13 }}>Oldest balances</div></div>
        <div className="table-scroll">
          <table className="data-table" data-testid="table-report-aging" style={{ minWidth: 660 }}>
            <thead><tr><th>Case</th><th>Client</th><th>Status</th><th>Balance</th><th>Last receipt</th><th>Age</th></tr></thead>
            <tbody>
              {data.aging.oldest.map((row) => (
                <tr key={row.caseId} data-testid={`row-aging-${row.caseNumber}`}>
                  <td><Link href={`/cases/${row.caseId}`} style={{ fontFamily: 'var(--app-font-mono)', fontWeight: 700, color: 'hsl(var(--accent))', textDecoration: 'none' }}>#{row.caseNumber}</Link></td>
                  <td>{row.clientName}</td>
                  <td><StatusPill status={row.status} /></td>
                  <td style={{ fontFamily: 'var(--app-font-mono)', fontWeight: 700, color: 'hsl(var(--accent))' }}>{money(row.balanceOwing)}</td>
                  <td style={{ fontFamily: 'var(--app-font-mono)' }}>{row.lastReceipt ? dateLabel(row.lastReceipt) : <span className="muted">No payment</span>}</td>
                  <td><span className="pill" style={row.days > 90 ? { background: 'hsl(var(--accent) / .12)', color: 'hsl(var(--accent))' } : undefined}>{row.days} days</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </section>

    <div className="report-grid" style={{ marginBottom: 18 }}>
      <ReportList title="What we handle" copy="Charges by statute code across the book." rows={data.topCharges} />
      <ReportList title="Where we appear" copy="Court locations with files." rows={data.courts} />
    </div>

    <div className="report-grid" style={{ marginBottom: 18 }}>
      <ReportList title="Lead sources" copy="Where new matters originate." rows={shape?.leadSources ?? []} />
      <ReportList title="Referral breakdown" copy="Who is sending work your way." rows={shape?.referralBreakdown ?? []} />
    </div>

    {data.workload.length > 0 && (
      <section className="card table-card" style={{ marginBottom: 18 }} data-testid="section-report-workload">
        <div className="section-head" style={{ padding: '18px 18px 0', marginBottom: 8 }}>
          <div><div className="section-title">Workload by assignee</div><div className="section-kicker">Files and money carried by each name on the docket.</div></div>
        </div>
        <div className="table-scroll">
          <table className="data-table" style={{ minWidth: 620 }}>
            <thead><tr><th>Assignee</th><th>Open</th><th>Closed</th><th>Collected</th><th>Outstanding</th></tr></thead>
            <tbody>
              {data.workload.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td style={{ fontFamily: 'var(--app-font-mono)' }}>{row.open}</td>
                  <td style={{ fontFamily: 'var(--app-font-mono)' }}>{row.closed}</td>
                  <td style={{ fontFamily: 'var(--app-font-mono)' }}>{money(row.collected)}</td>
                  <td style={{ fontFamily: 'var(--app-font-mono)', color: row.outstanding > 0 ? 'hsl(var(--accent))' : undefined }}>{money(row.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    )}
  </>;
}

// Legacy import column mapping — keys match the backend's logical field names in getColumn()
const IMPORT_FIELDS: { key: string; label: string; required?: boolean; aliases: string[] }[] = [
  { key: 'clientName', label: 'Client name', required: true, aliases: ['clientName', 'client_name', 'Client Name', 'client name', 'Full Name', 'full name', 'Name', 'name'] },
  { key: 'intakeDate', label: 'Intake date', aliases: ['intakeDate', 'intake_date', 'Intake Date', 'intake date'] },
  { key: 'offenceDate', label: 'Offence date', aliases: ['offenceDate', 'offence_date', 'Offence Date', 'offence date'] },
  { key: 'ticketNumber', label: 'Ticket number', aliases: ['ticketNumber', 'ticket_number', 'Ticket Number', 'ticket number', 'Ticket', 'ticket'] },
  { key: 'statuteCode', label: 'Statute code', aliases: ['statuteCode', 'statute_code', 'Statute Code', 'statute code'] },
  { key: 'offenceDescription', label: 'Offence description', aliases: ['offenceDescription', 'offence_description', 'Offence Description', 'offence description'] },
  { key: 'officeCode', label: 'Office code', aliases: ['officeCode', 'office_code', 'Office Code', 'office code'] },
  { key: 'totalFee', label: 'Total fee', aliases: ['totalFee', 'total_fee', 'Total Fee', 'total fee', 'Fee', 'fee'] },
  { key: 'status', label: 'Status', aliases: ['status', 'Status'] },
  { key: 'rawNote', label: 'Status / payment notes', aliases: ['statusNotes', 'status_notes', 'Notes', 'notes', 'note'] },
];
// Rows per commit request. A legacy sheet can hold 10,000 rows and every row
// writes a client, a case, a note and possibly receipts, so they go in batches.
const COMMIT_CHUNK = 250;
const autoDetectMapping = (csvHeaders: string[]): Record<string, string> => {
  const byLower = new Map(csvHeaders.filter(Boolean).map((header) => [header.toLowerCase(), header]));
  const detected: Record<string, string> = {};
  for (const field of IMPORT_FIELDS) {
    for (const alias of field.aliases) {
      const match = byLower.get(alias.toLowerCase());
      if (match) { detected[field.key] = match; break; }
    }
  }
  return detected;
};

function ImportPage() {
  const preview = usePreviewImport();
  const commit = useCommitImport();
  const [raw, setRaw] = useState('');
  const [payload, setPayload] = useState<{ rows: Record<string, string>[] } | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const parseCsvLine = (line: string): string[] => {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        values.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    values.push(current.trim());
    return values;
  };
  const parse = () => {
    const lines = raw.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return;
    const headers = parseCsvLine(lines[0]);
    const rows = lines.slice(1).map((line) => {
      const values = parseCsvLine(line);
      return headers.reduce<Record<string, string>>((acc, key, index) => {
        acc[key] = (values[index] || '').trim();
        return acc;
      }, {});
    });
    const next = { rows };
    setHeaders(headers.filter(Boolean));
    setMapping(autoDetectMapping(headers));
    setPayload(next);
    setResult(null);
    preview.mutate({ data: next });
  };
  const commitRows = async () => {
    if (!payload) return;
    const mappingPayload = Object.fromEntries(Object.entries(mapping).filter(([, column]) => column));
    const total = payload.rows.length;
    if (!window.confirm(`Add ${total} ${total === 1 ? 'row' : 'rows'} to the live docket?\n\nThis creates clients, cases and receipts immediately and cannot be undone from here.`)) return;
    const fallbackMapping = Object.keys(mappingPayload).length ? mappingPayload : undefined;
    let imported = 0;
    let skipped = 0;
    setFailure(null);
    try {
      // One request per chunk. A legacy sheet of 10,000 rows cannot finish inside
      // a single request before the platform times out, and each row already
      // writes several documents, so the work is batched instead.
      for (let start = 0; start < total; start += COMMIT_CHUNK) {
        setProgress({ done: start, total });
        const done = await commit.mutateAsync({ data: { rows: payload.rows.slice(start, start + COMMIT_CHUNK), mapping: fallbackMapping } });
        imported += done.imported;
        skipped += done.skipped;
      }
    } catch {
      setProgress(null);
      setFailure(imported > 0
        ? `Stopped after ${imported} of ${total} rows. Do not re-run this same file — the first ${imported} would be duplicated. Check the cases list, then import only the remaining rows.`
        : 'Import failed. No rows were changed.');
      queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
      queryClient.invalidateQueries({ queryKey: getListClientsQueryKey() });
      return;
    }
    setProgress(null);
    setResult({ imported, skipped });
    // Clearing the preview and the pasted sheet is what stops the same file being
    // committed twice: left in place, one click on Preview would arm it again.
    setPayload(null);
    setRaw('');
    preview.reset();
    queryClient.invalidateQueries({ queryKey: getListCasesQueryKey() });
    queryClient.invalidateQueries({ queryKey: getListClientsQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
  };
  const example = 'clientName,ticketNumber,offenceDate,totalFee,status,notes\nJordan Pereira,T12345678,2024-08-16,1250,Open,pd500 initial\nMina Okafor,T12345991,2024-08-22,980,Awaiting Trial,filed and waiting';
  return <><PageHeader eyebrow="Migration / One-time" title="Bring in the old docket" copy="Preview your legacy rows before they become part of the system of record." /><div className="import-layout"><section className="card detail-card"><div className="section-title">1. Paste legacy rows</div><div className="section-kicker">CSV exports from Excel work best. Keep the first row as headers. Payment amounts such as pd500, paid 500, or received 500 are extracted automatically; status keywords like filed, withdrawn, or resummoned are detected from notes.</div><textarea className="textarea" data-testid="input-import-csv" style={{ minHeight: 170, marginTop: 18, fontFamily: 'var(--app-font-mono)', fontSize: 10 }} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={example} /><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 11 }}><button className="button button-ghost" data-testid="button-use-example" onClick={() => setRaw(example)}><FileSpreadsheet size={15} /> Use example</button><button className="button button-accent" data-testid="button-preview-import" disabled={preview.isPending || !raw.trim()} onClick={parse}>{preview.isPending ? <Loader2 className="animate-spin" size={15} /> : <Search size={15} />} Preview rows</button></div>{preview.isError && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 12 }}>The preview could not be generated. Check the CSV headers.</div>}</section><section className="card detail-card"><div className="section-title">2. Map columns and commit</div><div className="section-kicker">Columns are auto-detected where headers fit — adjust any assignment before committing.</div>{payload ? <><div className="form-grid" style={{ marginTop: 18 }}>{IMPORT_FIELDS.map((field) => <div className="form-field" key={field.key}><label className="form-label">{field.label}{field.required ? <span className="muted"> *</span> : ''}</label><select className="select" data-testid={`select-map-${field.key}`} value={mapping[field.key] || ''} onChange={(e) => setMapping((current) => ({ ...current, [field.key]: e.target.value }))}><option value="">Not mapped</option>{headers.map((header) => <option key={header} value={header}>{header}</option>)}</select></div>)}</div>{!mapping.clientName ? <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 10 }}>Map the client name column — rows without one are skipped.</div> : null}</> : null}{preview.data ? <><div className="stat-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: 18 }}><div className="stat-card" style={{ minHeight: 90 }}><div className="stat-label">Rows detected</div><div className="stat-value" data-testid="value-import-rows">{preview.data.rowCount}</div></div><div className="stat-card" style={{ minHeight: 90 }}><div className="stat-label">Fields mapped</div><div className="stat-value" data-testid="value-import-mapped">{Object.values(mapping).filter(Boolean).length}/{IMPORT_FIELDS.length}</div></div><div className="stat-card" style={{ minHeight: 90 }}><div className="stat-label">Showing sample</div><div className="stat-value">{preview.data.sample.length}</div></div></div><div className="table-scroll" style={{ marginTop: 18 }}><table className="data-table"><thead><tr>{Object.keys(preview.data.sample[0] || {}).slice(0, 5).map((key) => <th key={key}>{key}</th>)}</tr></thead><tbody>{preview.data.sample.map((row, index) => <tr key={index}>{Object.keys(preview.data.sample[0] || {}).slice(0, 5).map((key) => <td key={key} className="mono">{row[key] || '—'}</td>)}</tr>)}</tbody></table></div><button className="button button-primary" data-testid="button-commit-import" style={{ marginTop: 18 }} disabled={commit.isPending} onClick={commitRows}>{commit.isPending ? <Loader2 className="animate-spin" size={15} /> : <Check size={15} />} {progress ? `Importing ${progress.done} of ${progress.total}…` : `Commit ${preview.data.rowCount} rows`}</button></> : result ? <div className="empty-state"><div className="empty-icon"><Check size={20} /></div><h3>Import complete</h3><p>{result.imported} {result.imported === 1 ? 'row' : 'rows'} imported and {result.skipped} skipped. Your register is up to date.</p><button className="button button-ghost" data-testid="button-import-another" onClick={() => { setRaw(''); setPayload(null); setResult(null); setHeaders([]); setMapping({}); setFailure(null); setProgress(null); }}>Import another file</button></div> : <div className="dropzone" style={{ marginTop: 18 }}><div><Upload /><p>Preview will appear here</p><small>Rows, sample values, and validation status</small></div></div>}{commit.isError && !failure && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 12 }}>Import failed. No rows were changed.</div>}{failure && <div style={{ color: 'hsl(var(--destructive))', fontSize: 11, marginTop: 12 }} data-testid="status-import-failure">{failure}</div>}{commit.data && !result ? <div className="login-status" data-testid="status-import-success">Imported {commit.data.imported} rows; {commit.data.skipped} skipped.</div> : null}</section></div></>;
}

// ─── Public pages (token-authenticated, no sign-in) ───────────────────────────
function PublicShell({ children }: { children: React.ReactNode }) {
  return <div className="portal-page"><div className="portal-wrap">{children}<div className="portal-foot"><div className="brand-mark" style={{ width: 22, height: 22, fontSize: 9 }}>BL</div><div><strong>Bridge Legal Services</strong> · Licensed Paralegal Representation · Ontario</div></div></div></div>;
}

function PortalPage() {
  const { token = '' } = useParams<{ token: string }>();
  const portal = useQuery({
    queryKey: ['portal', token],
    queryFn: () => getPortalView(token),
    retry: false,
    staleTime: 20000,
    // Clients leave this page open. A new court date or receipt must appear on
    // its own, without them knowing they have to reload.
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
  const [docView, setDocView] = useState<{ name: string; type: string; url: string } | null>(null);
  const [docBusyId, setDocBusyId] = useState('');
  const [docError, setDocError] = useState('');
  const docUrlRef = useRef<string | null>(null);
  const closeDocView = () => {
    if (docUrlRef.current) URL.revokeObjectURL(docUrlRef.current);
    docUrlRef.current = null;
    setDocView(null);
  };
  useEffect(() => {
    if (!docView) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDocView(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docView]);
  useEffect(() => () => { if (docUrlRef.current) URL.revokeObjectURL(docUrlRef.current); }, []);
  // Phones and in-app browsers refuse data: links, so the file is turned into
  // a blob and shown in a viewer (with a real blob download as a backup).
  const openDoc = async (doc: { id: string; name: string; type?: string | null; size?: number | null }) => {
    setDocError('');
    setDocBusyId(doc.id);
    try {
      const dataUrl = await readPortalDocumentDataUrl(token, doc);
      const blob = dataUrlToBlob(dataUrl);
      const mime = (blob.type || doc.type || '').toLowerCase();
      const isPdf = mime.includes('pdf') || /\.pdf$/i.test(doc.name || '');
      const type = mime || (isPdf ? 'application/pdf' : 'application/octet-stream');
      if (docUrlRef.current) URL.revokeObjectURL(docUrlRef.current);
      const url = URL.createObjectURL(isPdf && !mime.includes('pdf') ? new Blob([blob], { type: 'application/pdf' }) : blob);
      docUrlRef.current = url;
      setDocView({ name: doc.name, type: isPdf ? 'application/pdf' : type, url });
    } catch (err) {
      setDocError(err instanceof Error && err.message ? err.message : 'The file could not be opened. Please try again.');
    } finally {
      setDocBusyId('');
    }
  };
  const downloadDoc = async (doc: { id: string; name: string; size?: number | null }) => {
    setDocError('');
    setDocBusyId(doc.id);
    try {
      const dataUrl = await readPortalDocumentDataUrl(token, doc);
      downloadDataUrl(dataUrl, doc.name);
    } catch (err) {
      setDocError(err instanceof Error && err.message ? err.message : 'The file could not be downloaded. Please try again.');
    } finally {
      setDocBusyId('');
    }
  };
  if (portal.isLoading) return <PublicShell><div className="portal-card"><LoadingState rows={4} /></div></PublicShell>;
  if (portal.isError || !portal.data) return <PublicShell><div className="portal-card"><EmptyState title="This link is no longer active" copy="Ask your paralegal for a fresh portal link. Links can be revoked or rotated at any time." /></div></PublicShell>;
  const data = portal.data;
  const nextUp = data.agenda[0] ?? null;
  const unpaid = data.invoices.filter((invoice) => invoice.status === 'sent');
  const overdue = unpaid.filter((invoice) => invoice.dueDate < data.today);
  const openFiles = data.cases.filter((c) => !['closed', 'resolved', 'withdrawn'].includes((c.status || '').toLowerCase())).length;
  return (
    <PublicShell>
      <div className="portal-card" data-testid="section-portal-view">
        <div className="portal-head">
          <div>
            <div className="eyebrow">Client portal{data.firmName ? ` · ${data.firmName}` : ''}</div>
            <h1 className="portal-title">Hello, {data.clientName}</h1>
            <p className="portal-sub">
              {data.summary.files === 0 ? 'Your account' : data.summary.files === 1 ? 'Your file' : `Your ${data.summary.files} files`} at a glance — what is scheduled, what has been paid, and every paper our office holds for you.
            </p>
          </div>
          <div className="portal-head-side">
            <button className="portal-refresh" onClick={() => portal.refetch()} disabled={portal.isFetching} title="Refresh now" data-testid="button-portal-refresh">
              <RefreshCw size={12} className={portal.isFetching ? 'portal-spin' : undefined} />
              {portal.isFetching ? 'Updating' : 'Refresh'}
            </button>
            <div className="portal-updated" data-testid="text-portal-updated">Updated {timeLabel(data.generatedAt)}</div>
          </div>
        </div>

        {nextUp ? (
          <div className="portal-next" data-testid="section-portal-next">
            <div className="portal-next-icon">{nextUp.kind === 'court' ? <Gavel size={17} /> : <CalendarDays size={17} />}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="portal-next-label">Next up</div>
              <div className="portal-next-title">{nextUp.title || (nextUp.kind === 'court' ? 'Court appearance' : 'Appointment')}</div>
              <div className="portal-next-meta">
                {dateLabel(nextUp.date)}
                {nextUp.startAt ? ` at ${timeLabel(nextUp.startAt)}` : ''}
                {nextUp.location ? ` · ${nextUp.location}` : ''}
                {nextUp.caseNumber ? ` · Case #${nextUp.caseNumber}` : ''}
              </div>
            </div>
            <CountdownBadge date={nextUp.date} />
          </div>
        ) : (
          <div className="portal-next quiet" data-testid="section-portal-next">
            <div className="portal-next-icon"><CalendarDays size={17} /></div>
            <div style={{ flex: 1 }}>
              <div className="portal-next-label">Nothing scheduled</div>
              <div className="portal-next-meta">No court date or meeting is booked right now. Anything new appears here the moment our office enters it.</div>
            </div>
          </div>
        )}

        <div className="portal-summary" data-testid="section-portal-summary">
          <div className="portal-sum-cell">
            <div className="money-label">Balance owing</div>
            <div className={`money-value${data.summary.balanceOwing > 0 ? ' warn' : ''}`}>{money(data.summary.balanceOwing)}</div>
            {overdue.length > 0 && <div className="portal-sum-note">{overdue.length} invoice{overdue.length > 1 ? 's' : ''} past due</div>}
          </div>
          <div className="portal-sum-cell">
            <div className="money-label">Paid to date</div>
            <div className="money-value" style={{ color: 'hsl(var(--chart-2))' }}>{money(data.summary.amountReceived)}</div>
            <div className="portal-sum-note">{data.summary.creditBalance > 0 ? `${money(data.summary.creditBalance)} in credit` : 'Receipted payments'}</div>
          </div>
          <div className="portal-sum-cell">
            <div className="money-label">Total fees</div>
            <div className="money-value">{money(data.summary.totalOwed)}</div>
            <div className="portal-sum-note">Fees and disbursements</div>
          </div>
          <div className="portal-sum-cell">
            <div className="money-label">Files</div>
            <div className="money-value">{openFiles}<span className="portal-sum-unit">open</span></div>
            <div className="portal-sum-note">{data.summary.files} in total</div>
          </div>
        </div>

        {(unpaid.length > 0 || data.summary.balanceOwing > 0) && (
          <div className="portal-pay">
            <Wallet size={14} />
            <span>
              {unpaid.length > 0
                ? `${unpaid.length} invoice${unpaid.length > 1 ? 's are' : ' is'} waiting for payment${overdue.length > 0 ? ` — ${overdue.length} now past due` : ''}.`
                : 'A balance is still open on your file.'}{' '}
              To pay, contact {data.firmName || 'our office'} with your case number — every payment is receipted here.
            </span>
          </div>
        )}

        {data.invoices.length > 0 && (
          <div className="portal-panel" data-testid="section-portal-invoices">
            <div className="portal-block-title"><ReceiptText size={13} /> Invoices</div>
            {data.invoices.map((invoice) => {
              const pastDue = invoice.status === 'sent' && invoice.dueDate < data.today;
              return (
                <div className="portal-invoice" key={invoice.id} data-testid={`row-portal-invoice-${invoice.id}`}>
                  <div className="portal-invoice-head">
                    <span className="mono" style={{ fontWeight: 700 }}>{invoiceLabel(invoice.invoiceNumber)}</span>
                    <span className={`pill ${invoice.status === 'paid' ? 'pill-paid' : pastDue ? 'pill-overdue' : 'pill-sent'}`}>
                      {invoice.status === 'paid' ? 'Paid' : pastDue ? 'Overdue' : 'Due'}
                    </span>
                    {invoice.caseNumber ? <span className="muted" style={{ fontSize: 10.5 }}>Case #{invoice.caseNumber}</span> : null}
                    <span className="mono portal-invoice-total">{money(invoice.total)}</span>
                  </div>
                  <div className="portal-invoice-meta">
                    Issued {dateLabel(invoice.issueDate)} · {invoice.status === 'paid' ? `paid ${dateLabel(invoice.paidAt)}` : `due ${dateLabel(invoice.dueDate)}`}
                  </div>
                  {invoice.items.length > 0 && (
                    <div className="portal-invoice-items">
                      {invoice.items.map((item, i) => (
                        <div className="portal-invoice-item" key={i}>
                          <span>{item.description}{item.quantity > 1 ? ` × ${item.quantity}` : ''}</span>
                          <span className="mono">{money(item.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {data.cases.length === 0 ? (
          <EmptyState title="No open files" copy="When your paralegal opens a matter for you, it will appear here." />
        ) : data.cases.map((c) => (
          <div className="portal-case" key={c.id} data-testid={`row-portal-case-${c.id}`}>
            <div className="portal-case-head">
              <div>
                <div style={{ fontWeight: 800, fontSize: 15 }}>Case #{c.caseNumber}</div>
                <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>{c.offenceDescription || 'Traffic matter'}{c.ticketNumber ? ` · Ticket ${c.ticketNumber}` : ''}</div>
              </div>
              <StatusPill status={c.status} />
            </div>
            {(() => {
              const next = data.agenda.find((item) => item.caseId === c.id);
              if (!next) return null;
              return (
                <div className="portal-case-next" data-testid={`portal-next-${c.id}`}>
                  <CalendarClock size={13} />
                  <span className="portal-case-next-text">
                    <strong>{dateLabel(next.date)}{next.startAt ? ` at ${timeLabel(next.startAt)}` : ''}</strong>
                    {next.location ? ` · ${next.location}` : ''}
                  </span>
                  <CountdownBadge date={next.date} />
                </div>
              );
            })()}
            <div className="portal-meta">
              <div className="portal-meta-item"><div className="portal-meta-label">Offence date</div><div className="portal-meta-value">{dateLabel(c.offenceDate)}</div></div>
              {c.ticketNumber && <div className="portal-meta-item"><div className="portal-meta-label">Ticket</div><div className="portal-meta-value mono">{c.ticketNumber}</div></div>}
              {c.offenceLocation && <div className="portal-meta-item"><div className="portal-meta-label">Where it happened</div><div className="portal-meta-value">{c.offenceLocation}</div></div>}
              {(c.citationIssuingAgency || c.officerName) && <div className="portal-meta-item"><div className="portal-meta-label">Issued by</div><div className="portal-meta-value">{[c.citationIssuingAgency, c.officerName].filter(Boolean).join(' · ')}</div></div>}
              {(c.courtLocation || c.courtRoomNumber) && <div className="portal-meta-item"><div className="portal-meta-label">Courthouse</div><div className="portal-meta-value">{[c.courtLocation, c.courtRoomNumber ? `Room ${c.courtRoomNumber}` : null].filter(Boolean).join(' · ')}</div></div>}
              {c.courtFileNumber && <div className="portal-meta-item"><div className="portal-meta-label">Court file</div><div className="portal-meta-value mono">{c.courtFileNumber}</div></div>}
              {c.hearingType && <div className="portal-meta-item"><div className="portal-meta-label">Hearing</div><div className="portal-meta-value">{c.hearingType}</div></div>}
              {c.assignedTo && <div className="portal-meta-item"><div className="portal-meta-label">Looking after your file</div><div className="portal-meta-value">{c.assignedTo}</div></div>}
              {c.intakeDate && <div className="portal-meta-item"><div className="portal-meta-label">Opened</div><div className="portal-meta-value">{dateLabel(c.intakeDate)}</div></div>}
              {c.responseDeadline && <div className="portal-meta-item"><div className="portal-meta-label">Respond by</div><div className={`portal-meta-value${isoDay(c.responseDeadline) < data.today ? ' warn' : ''}`}>{dateLabel(c.responseDeadline)}</div></div>}
            </div>
            <div className="money-band">
              <div className="money-cell"><div className="money-label">Total owed</div><div className="money-value">{money(c.totalOwed)}</div></div>
              <div className="money-cell"><div className="money-label">Paid</div><div className="money-value" style={{ color: 'hsl(var(--chart-2))' }}>{money(c.amountReceived)}</div></div>
              <div className="money-cell"><div className="money-label">Balance owing</div><div className={`money-value${c.balanceOwing > 0 ? ' warn' : ''}`}>{money(c.balanceOwing)}</div></div>
              {c.creditBalance > 0 && <div className="money-cell"><div className="money-label">Credit on account</div><div className="money-value" style={{ color: 'hsl(var(--chart-2))' }} data-testid={`value-portal-credit-${c.id}`}>{money(c.creditBalance)}</div></div>}
            </div>
            {(c.outcome || c.reducedCharge || c.courtFineAmount != null || c.demeritPoints != null || c.licenceSuspended != null || c.closedDate) && (
              <div className="portal-outcome" data-testid={`section-portal-outcome-${c.id}`}>
                <div className="portal-block-title"><Gavel size={13} /> Outcome</div>
                <div className="portal-outcome-grid">
                  {c.outcome && <div><div className="portal-meta-label">Result</div><div className="portal-meta-value">{c.outcome}</div></div>}
                  {c.reducedCharge && <div><div className="portal-meta-label">Reduced to</div><div className="portal-meta-value">{c.reducedCharge}</div></div>}
                  {c.courtFineAmount != null && <div><div className="portal-meta-label">Court fine</div><div className="portal-meta-value">{money(c.courtFineAmount)}</div></div>}
                  {c.demeritPoints != null && <div><div className="portal-meta-label">Demerit points</div><div className="portal-meta-value">{c.demeritPoints}</div></div>}
                  {c.licenceSuspended != null && <div><div className="portal-meta-label">Licence</div><div className="portal-meta-value">{c.licenceSuspended ? `Suspended${c.suspensionDays ? ` for ${c.suspensionDays} days` : ''}` : 'Not suspended'}</div></div>}
                  {c.closedDate && <div><div className="portal-meta-label">File closed</div><div className="portal-meta-value">{dateLabel(c.closedDate)}</div></div>}
                </div>
              </div>
            )}
            {c.courtDates.length > 0 && (
              <div className="portal-block">
                <div className="portal-block-title"><CalendarClock size={13} /> Court dates</div>
                {portalCourtDates(c.courtDates, data.today).map((cd, i) => (
                  <div className="portal-line" key={i}>
                    <span className="mono">{dateLabel(cd.date)}{cd.time ? ` · ${courtTimeLabel(cd.time)}` : ''}</span>
                    <span className="muted">{[courtWhere(cd, c), cd.outcome || (isoDay(cd.date) >= data.today ? 'Scheduled appearance' : 'Appearance held — no note recorded')].filter(Boolean).join(' · ')}</span>
                    {/* A past date is history, not something the client is late for. */}
                    {isoDay(cd.date) >= data.today && <CountdownBadge date={cd.date} />}
                  </div>
                ))}
              </div>
            )}
            {c.payments.length > 0 && (
              <div className="portal-block">
                <div className="portal-block-title"><Receipt size={13} /> Receipts</div>
                {c.payments.map((p, i) => (
                  <div className="portal-line" key={i} data-testid={`portal-payment-${i}`}>
                    <span className="mono" style={{ fontWeight: 700, color: p.isRefund ? 'hsl(var(--accent))' : undefined }}>{p.isRefund ? '−' : ''}{money(p.amount)}</span>
                    <span className="muted">{p.isRefund ? 'Refund' : p.method || 'Payment'} · {dateLabel(p.date)}</span>
                    <span className="mono" style={{ fontSize: 10, color: 'hsl(var(--muted-foreground))' }}>{p.receiptNumber || ''}</span>
                  </div>
                ))}
                {c.creditBalance > 0 && <div className="muted" style={{ fontSize: 10.5, marginTop: 8 }}>A credit of {money(c.creditBalance)} sits on this file and will be applied to the next charge.</div>}
              </div>
            )}
            {(c.updates?.length ?? 0) > 0 && (
              <div className="portal-block">
                <div className="portal-block-title"><Bell size={13} /> Updates from our office</div>
                {c.updates.map((u, i) => (
                  <div className="portal-line" key={i} data-testid={`portal-update-${i}`}>
                    <span className="mono">{dateLabel(u.createdAt)}</span>
                    <span className="muted" style={{ fontSize: 12 }}>{u.text}{u.author ? ` — ${u.author}` : ''}</span>
                  </div>
                ))}
              </div>
            )}
            {docError && (
              <div role="alert" data-testid="text-portal-doc-error" style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 8, background: 'hsl(var(--destructive) / .08)', border: '1px solid hsl(var(--destructive) / .25)', color: 'hsl(var(--destructive))', fontSize: 12 }}>
                {docError}
              </div>
            )}
            {c.documents.length > 0 && (
              <div className="portal-block">
                <div className="portal-block-title"><FileText size={13} /> Documents</div>
                {c.documents.map((doc) => (
                  <div className="portal-doc-row" key={doc.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button className="portal-line portal-doc" style={{ flex: 1, minWidth: 0 }} data-testid={`button-portal-doc-${doc.id}`} disabled={docBusyId === doc.id} onClick={() => void openDoc(doc)}>
                      {docBusyId === doc.id ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
                      <span style={{ fontWeight: 700 }}>{doc.name}</span>
                      <span className="muted" style={{ fontSize: 10 }}>{doc.category ? `${CATEGORY_LABEL[doc.category]} · ` : ''}{formatBytes(doc.size)}</span>
                      {doc.category === 'confirmation' && <span className="pill pill-confirmed" style={{ whiteSpace: 'nowrap' }}>Court confirmation</span>}
                      <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, opacity: .7, fontSize: 11 }}>View</span>
                    </button>
                    <button type="button" className="portal-refresh" data-testid={`button-portal-doc-download-${doc.id}`} title={`Download ${doc.name}`} aria-label={`Download ${doc.name}`} disabled={docBusyId === doc.id} onClick={() => void downloadDoc(doc)}>
                      <Download size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {(data.clientEmail || data.clientPhone) && (
          <div className="portal-contact" data-testid="section-portal-contact">
            <div className="portal-block-title"><UserRound size={13} /> Your details on file</div>
            {data.clientEmail && (
              <div className="portal-contact-row"><Mail size={12} /><span className="portal-meta-value">{data.clientEmail}</span></div>
            )}
            {data.clientPhone && (
              <div className="portal-contact-row"><Phone size={12} /><span className="portal-meta-value">{data.clientPhone}</span></div>
            )}
            <div className="portal-contact-hint">Court notices go to these details — tell {data.firmName || 'our office'} if either has changed.</div>
          </div>
        )}
        <div className="portal-note">
          This page refreshes itself — dates, invoices and receipts appear here as soon as our office records them. To change anything or arrange payment, reply to {data.firmName || 'your paralegal'} with your case number. Every payment is receipted here.
        </div>
      </div>
      {docView && createPortal(
        <div className="casefile-viewer" role="dialog" aria-modal="true" aria-label={docView.name} onClick={closeDocView} data-testid="dialog-portal-doc-viewer">
          <div className="casefile-viewer-bar" onClick={(event) => event.stopPropagation()}>
            <span>{docView.name}</span>
            <a className="button casefile-viewer-link" href={docView.url} download={docView.name}>Download</a>
            <a className="button casefile-viewer-link" href={docView.url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
            <button type="button" className="casefile-viewer-step" aria-label="Close" onClick={closeDocView}><X size={15} /></button>
          </div>
          <div className="casefile-viewer-body" onClick={(event) => event.stopPropagation()}>
            {docView.type.startsWith('image/')
              ? <img src={docView.url} alt={docView.name} />
              : docView.type === 'application/pdf'
                ? <PdfPages src={docView.url} />
                : <div className="casefile-viewer-none">No preview for this file type. <a href={docView.url} download={docView.name}>Download it</a>.</div>}
          </div>
        </div>,
        document.body,
      )}
    </PublicShell>
  );
}

function SignPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [signerName, setSignerName] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [readConfirmed, setReadConfirmed] = useState(false);
  const [padKey, setPadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const view = useQuery({
    queryKey: ['sign', token],
    queryFn: () => getSignatureRequest(token),
    retry: false,
    staleTime: 30000,
  });
  const data = view.data;
  const docQuery = useQuery({
    queryKey: ['sign-doc', token],
    queryFn: () => getSignatureDocument(token),
    enabled: !!data?.documentId,
    retry: false,
    staleTime: 60000,
  });
  // Chrome will not render a PDF straight from a data: URL, so hand it a blob.
  const [docUrl, setDocUrl] = useState('');
  useEffect(() => {
    const dataUrl = docQuery.data?.dataUrl;
    if (!dataUrl) return;
    let cancelled = false;
    let objectUrl = '';
    fetch(dataUrl)
      .then((response) => response.blob())
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setDocUrl(objectUrl);
      })
      .catch(() => setDocUrl(''));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [docQuery.data?.dataUrl]);
  const sign = async () => {
    const ink = signature;
    if (!signerName.trim() || !ink || !readConfirmed) return;
    setSubmitting(true);
    setError('');
    try {
      await signSignatureRequest(token, { signerName: signerName.trim(), signatureData: ink, consentGiven: readConfirmed });
      view.refetch();
    } catch (err: any) {
      setError(err?.status === 409 ? 'This document has already been signed.' : 'The signature could not be saved. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };
  if (view.isLoading) return <PublicShell><div className="portal-card"><LoadingState rows={4} /></div></PublicShell>;
  if (view.isError || !data) return <PublicShell><div className="portal-card"><EmptyState title="This signing link is no longer active" copy="Ask your paralegal for a fresh signing link." /></div></PublicShell>;
  const isPdf = /pdf/i.test(data.documentType || '') || /\.pdf$/i.test(data.documentName || '');
  const isReopening = /reopen/i.test(`${data.title} ${data.documentName ?? ''}`);
  const signer = data.signerName || signerName;
  return (
    <PublicShell>
      <div className="portal-card" data-testid="section-sign-view">
        <div className="sign-head">
          <div className="brand-mark" style={{ width: 42, height: 42, fontSize: 13, flexShrink: 0 }}>TT</div>
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">Signature request</div>
            <h1 className="portal-title">{data.title}</h1>
            <p className="portal-sub" style={{ margin: 0 }}>Case #{data.caseNumber} · {data.clientName}</p>
          </div>
        </div>
        {data.status === 'signed' ? (
          <div className="sign-receipt" data-testid="status-sign-complete">
            <div className="portal-signed-icon"><Check size={22} /></div>
            <h3 style={{ margin: '14px 0 6px', fontSize: 19 }}>Signed{signer ? ` by ${signer}` : ''}</h3>
            <p className="portal-sub" style={{ margin: '0 auto', maxWidth: '44ch' }}>Recorded {signatureStamp(data.signedAt)} — the office has been notified and this file is being processed.</p>
            {signature && <img className="sign-receipt-img" src={signature} alt="Your signature" data-testid="image-signed-signature" />}
            <div className="sign-receipt-meta">
              <div><span>Matter</span><strong>Case #{data.caseNumber}</strong></div>
              <div><span>Signed</span><strong>{signatureStamp(data.signedAt)}</strong></div>
              <div><span>Document</span><strong>{data.documentName || 'Written agreement'}</strong></div>
              <div><span>Method</span><strong>Electronic signature</strong></div>
            </div>
            <p className="portal-sub" style={{ marginTop: 18 }}>Keep this page, or print it for your records. If anything looks wrong, reply to the office email straight away.</p>
          </div>
        ) : (
          <>
            {data.documentId ? (
              <div className="sign-doc" data-testid="section-sign-document">
                <div className="sign-doc-bar">
                  <span className="sign-doc-name"><FileText size={13} /> {data.documentName || 'Attached document'}</span>
                  {data.documentSize ? <span className="mono">{formatBytes(data.documentSize)}</span> : null}
                  {docQuery.data?.dataUrl && (
                    <button type="button" className="button button-ghost" style={{ marginLeft: 'auto', minHeight: 24, padding: '0 8px', fontSize: 11 }} onClick={() => downloadDataUrl(docQuery.data?.dataUrl ?? '', data.documentName || 'document')} data-testid="link-open-sign-document"><Download size={12} /> Download</button>
                  )}
                </div>
                {docQuery.isLoading ? (
                  <div style={{ padding: 18 }}><LoadingState rows={3} /></div>
                ) : docUrl ? (
                  isPdf ? (
                    <div className="sign-doc-view" data-testid="frame-sign-document">
                      <PdfPages src={docUrl} />
                    </div>
                  ) : (
                    <img className="sign-doc-image" src={docUrl} alt={data.documentName || 'Document'} data-testid="image-sign-document" />
                  )
                ) : (
                  <div className="muted" style={{ padding: 16, fontSize: 12 }}>The document could not be opened here — ask the office to email it to you.</div>
                )}
              </div>
            ) : null}
            {data.agreementText ? (
              <>
                <div className="sign-terms-label">{data.documentId ? 'Terms of the agreement' : 'The agreement'}</div>
                <div className="portal-agreement" data-testid="value-agreement-text">{data.agreementText}</div>
              </>
            ) : null}
            <label className="check-row sign-read" data-testid="label-read-agreement">
              <input type="checkbox" data-testid="checkbox-read-agreement" checked={readConfirmed} onChange={(e) => setReadConfirmed(e.target.checked)} />
              <span>{isReopening ? 'I have read the application above and confirm that the information in it is true and correct, and that this signature is mine.' : <>I have read {data.documentId ? 'the document' : 'the agreement'} above and I agree to it.</>}</span>
            </label>
            <div className="sign-form">
              <div className="form-field">
                <label className="form-label">Your full legal name</label>
                <input className="field" data-testid="input-signer-name" autoComplete="name" value={signerName} onChange={(e) => setSignerName(e.target.value)} placeholder="Type your full name" />
              </div>
              <div className="form-field" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <label className="form-label">Signature</label>
                  <button type="button" className="button button-ghost" style={{ minHeight: 24, padding: '0 8px', fontSize: 11 }} onClick={() => { setSignature(null); setPadKey((key) => key + 1); }}>Clear</button>
                </div>
                <SignaturePad key={padKey} onChange={setSignature} />
              </div>
              {error && <div style={{ color: 'hsl(var(--destructive))', fontSize: 12, marginTop: 8 }}>{error}</div>}
              <button className="button button-primary" data-testid="button-submit-signature" style={{ marginTop: 14 }} disabled={submitting || !readConfirmed || !signerName.trim() || !signature} onClick={sign}>
                {submitting ? <Loader2 className="animate-spin" size={15} /> : <PenLine size={15} />} Sign and submit
              </button>
              <div className="sign-legal">By signing you agree that this electronic signature is the legal equivalent of your handwritten signature. Your name, your signature and the date and time are recorded on case #{data.caseNumber}.</div>
            </div>
          </>
        )}
      </div>
    </PublicShell>
  );
}

const appRoutes = (
  <Switch><Route path="/" component={Dashboard} /><Route path="/cases/new" component={NewCase} /><Route path="/cases/:id" component={CaseDetailPage} /><Route path="/cases" component={Cases} /><Route path="/clients/:id" component={ClientDetailPage} /><Route path="/clients" component={Clients} /><Route path="/reports" component={Reports} /><Route path="/invoices/new" component={NewInvoicePage} /><Route path="/invoices/:id/edit" component={EditInvoicePage} /><Route path="/invoices/:id" component={InvoiceDetailPage} /><Route path="/invoices" component={InvoicesPage} /><Route path="/expenses" component={ExpensesPage} /><Route path="/appointments" component={AppointmentsPage} /><Route path="/import" component={ImportPage} /><Route path="/team" component={TeamPage} /><Route path="/account" component={AccountPage} /><Route component={() => <EmptyState title="Page not found" copy="That docket page does not exist." action={<Link href="/" className="button button-primary" data-testid="link-not-found-home">Back to overview</Link>} />} /></Switch>
);

function ProtectedRoutes() {
  const { status } = useAuthState();
  if (!status) return <div className="login-page"><LoadingState rows={4} /></div>;
  if (!status.signedIn) return <Redirect to="/sign-in" />;
  return <Shell>{appRoutes}</Shell>;
}

function Router() {
  const { status } = useAuthState();
  const signedIn = !!status?.signedIn;
  return <Switch>
    <Route path="/login" component={() => <Redirect to="/sign-in" />} />
    <Route path="/sign-in/*?" component={signedIn ? () => <Redirect to="/" /> : SignInPage} />
    <Route path="/sign-up/*?" component={signedIn ? () => <Redirect to="/" /> : SignUpPage} />
    <Route path="/forgot-password/*?" component={signedIn ? () => <Redirect to="/" /> : ForgotPasswordPage} />
    <Route path="/reset-password/*?" component={ResetPasswordPage} />
    {/* Public token-authenticated pages — no sign-in needed */}
    <Route path="/portal/:token" component={PortalPage} />
    <Route path="/sign/:token" component={SignPage} />
    <Route component={ProtectedRoutes} />
  </Switch>;
}

function RoutedErrorBoundary({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function AuthBoot() {
  const { status, error, refresh } = useAuthState();
  if (error && !status) {
    return (
      <div className="login-page">
        <div className="card" data-testid="state-boot-problem" style={{ padding: 30, maxWidth: 470 }}>
          <div className="eyebrow">Connection</div>
          <h1 className="page-title" style={{ fontSize: 24 }}>The workspace did not answer</h1>
          <p className="page-copy">This page could not reach the server. Check the connection, then try again.</p>
          <button className="button button-primary" style={{ marginTop: 18 }} onClick={() => void refresh()}>Try again</button>
        </div>
      </div>
    );
  }
  if (!status) return <div className="login-page"><LoadingState rows={4} /></div>;
  // Children read this while they render, so set it before returning.
  demoMode = status.demo;
  return <WouterRouter base={basePath}><RoutedErrorBoundary><Router /></RoutedErrorBoundary><Toaster /></WouterRouter>;
}

function App() {
  return <QueryClientProvider client={queryClient}><AuthProvider><AuthBoot /></AuthProvider></QueryClientProvider>;
}

export default App;