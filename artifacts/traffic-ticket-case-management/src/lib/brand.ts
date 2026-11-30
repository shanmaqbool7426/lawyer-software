// The firm's own artwork, supplied by the owner. It is reproduced exactly as
// delivered — never redrawn, recoloured or cropped — so the invoice letterhead
// matches the letterhead the office prints on paper.
export const FIRM_NAME = 'Bridge Legal Services';
export const FIRM_TAGLINE = 'Licensed Paralegal Representation · Ontario';
export const FIRM_LICENSEE = 'Mukhtar Ahmad | Licensed Paralegal';
export const FIRM_PHONE = '416-876-4305';
export const FIRM_WEBSITE = 'bridgelegalservices.ca';
export const FIRM_ADDRESS =
  '2428 Islington Ave, Suite 207, Elmhurst Plaza, Etobicoke, ON M9W 3X8';
export const FIRM_REGULATOR = 'Law Society of Ontario';
export const FIRM_PAYMENTS_EMAIL = 'bridgelegal2@gmail.com';

/**
 * Palette lifted from bridgelegalservices.ca — deep navy, refined gold and warm
 * ivory. Documents use these rather than the app's red accent so a client sees
 * the firm's colours, not the software's.
 */
export const FIRM_COLORS = {
  navy: '#0B1628',
  navyDeep: '#020819',
  navyLight: '#1F2E47',
  gold: '#E0AF3B',
  goldSoft: '#F0D49B',
  goldDeep: '#905D00',
  ivory: '#FDFAF4',
  cream: '#F6F3ED',
  border: '#E1E5EA',
  ink: '#0B1628',
  muted: '#4F5661',
  white: '#ffffff',
  green: '#2F7D5D',
  risk: '#A33A32',
} as const;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Path relative to the app base, for <img> tags. */
export const FIRM_LOGO_PATH = `${basePath}/bridge-legal-logo.jpg`;

/**
 * The same seal with the square's corners cut away by a circular mask, so a PDF
 * or an email shows a round medallion without relying on CSS clipping.
 */
export const FIRM_SEAL_PATH = `${basePath}/bridge-legal-seal.png`;

/**
 * Absolute URL. @react-pdf/renderer resolves image sources with XHR in the
 * browser, so a site-relative path is not enough there.
 */
export const firmLogoUrl = () => new URL(FIRM_LOGO_PATH, window.location.origin).href;
export const firmSealUrl = () => new URL(FIRM_SEAL_PATH, window.location.origin).href;
