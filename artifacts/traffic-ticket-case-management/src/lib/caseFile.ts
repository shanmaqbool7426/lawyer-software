import type { DocumentCategory } from '@workspace/api-client-react';

// The papers an Ontario traffic file is worked from. The order here is the
// order a matter collects them in, and the order the checklist shows them.
export const CASE_FILE: { key: DocumentCategory; label: string; hint: string }[] = [
  { key: 'ticket', label: 'Ticket / summons', hint: 'Offence notice or Part III summons — front and back' },
  { key: 'licence', label: "Driver's licence", hint: 'Front and back of the licence' },
  { key: 'photo_id', label: 'Photo ID', hint: 'Passport, health card, PR card or other ID' },
  { key: 'filing', label: 'Filing / NOI', hint: 'Notice of intention to appear, trial or early-resolution request' },
  { key: 'confirmation', label: 'Court confirmation', hint: "The court's confirmation that the matter is filed — stamped notice or acceptance email" },
  { key: 'court_notice', label: 'Court notice', hint: 'Notice of trial, hearing date, resummons' },
  { key: 'disclosure_request', label: 'Disclosure request', hint: 'The request sent to the prosecutor' },
  { key: 'disclosure', label: 'Disclosure', hint: "Officer's notes, radar/laser records, Crown brief" },
  { key: 'suspension', label: 'Suspension / impound', hint: 'Roadside suspension or vehicle impound notice' },
  { key: 'vehicle', label: 'Ownership & insurance', hint: 'Vehicle permit, insurance pink slip' },
  { key: 'abstract', label: "Driver's abstract", hint: 'MTO driving record' },
  { key: 'retainer', label: 'Retainer / authorization', hint: 'Signed retainer or authorization to represent' },
  { key: 'evidence', label: 'Evidence', hint: 'Scene photos, dashcam, diagrams, witness statements' },
  { key: 'correspondence', label: 'Correspondence', hint: 'Letters and emails with the court or prosecutor' },
  { key: 'outcome', label: 'Outcome', hint: 'Withdrawal, conviction record, fine receipt' },
  { key: 'other', label: 'Other', hint: 'Anything else for this file' },
];

export const CATEGORY_LABEL = Object.fromEntries(CASE_FILE.map((entry) => [entry.key, entry.label])) as Record<DocumentCategory, string>;

const CLOSED = ['Withdrawn', 'Resolved', 'Closed'];
const AT_TRIAL = ['Awaiting Trial', 'Resummoned'];

type CaseFacts = {
  status?: string | null;
  statuteCode?: string | null;
  offenceDescription?: string | null;
  licenceSuspended?: boolean | null;
  disclosureRequestedDate?: string | null;
  disclosureReceivedDate?: string | null;
};

/** A stunt-driving charge (HTA s.172) comes with a roadside suspension and impound. */
export const isStuntCharge = (facts: CaseFacts) =>
  /\b172\b|stunt|racing/i.test(`${facts.statuteCode ?? ''} ${facts.offenceDescription ?? ''}`);

/**
 * Which papers this file should hold by now, given where the matter is. Every
 * rule follows the case: nothing is "missing" before the matter has reached
 * the step that produces it.
 */
export function neededCategories(facts: CaseFacts): DocumentCategory[] {
  const status = facts.status ?? 'Open';
  const needed: DocumentCategory[] = ['ticket', 'licence'];
  if (CLOSED.includes(status)) {
    needed.push('outcome');
  } else {
    if (status !== 'Open') needed.push('filing');
    // Marked Confirmed because the court took the filing — the court's own
    // confirmation is the paper that proves it.
    if (status === 'Confirmed' || status === 'Resummoned' || status === 'Awaiting Trial') needed.push('confirmation');
    if (status === 'Disclosure Requested' || AT_TRIAL.includes(status) || facts.disclosureRequestedDate) needed.push('disclosure_request');
    if (status === 'Awaiting Trial' || facts.disclosureReceivedDate) needed.push('disclosure');
    if (AT_TRIAL.includes(status)) needed.push('court_notice');
  }
  if (isStuntCharge(facts) || facts.licenceSuspended) needed.push('suspension');
  return needed;
}

/** The needed papers that are not on file yet. */
export function missingCategories(facts: CaseFacts, onFile: Iterable<string>): DocumentCategory[] {
  const have = new Set(onFile);
  return neededCategories(facts).filter((key) => !have.has(key));
}
