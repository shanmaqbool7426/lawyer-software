// The case file: which papers a traffic matter is worked from. One key per kind
// of document so the case page can show what is on file and what is missing.
export const DOCUMENT_CATEGORIES = [
  "ticket",
  "licence",
  "photo_id",
  "filing",
  // The court's acknowledgement that the matter is filed — asked for as soon
  // as a case is marked Confirmed.
  "confirmation",
  "court_notice",
  "disclosure_request",
  "disclosure",
  "suspension",
  "vehicle",
  "abstract",
  "retainer",
  "evidence",
  "correspondence",
  "outcome",
  "other",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  ticket: "Ticket / summons",
  licence: "Driver's licence",
  photo_id: "Photo ID",
  filing: "Filing / NOI",
  confirmation: "Court confirmation",
  court_notice: "Court notice",
  disclosure_request: "Disclosure request",
  disclosure: "Disclosure",
  suspension: "Suspension / impound notice",
  vehicle: "Ownership & insurance",
  abstract: "Driver's abstract",
  retainer: "Retainer / authorization",
  evidence: "Evidence",
  correspondence: "Correspondence",
  outcome: "Outcome",
  other: "Other",
};

export function isDocumentCategory(value: unknown): value is DocumentCategory {
  return typeof value === "string" && (DOCUMENT_CATEGORIES as readonly string[]).includes(value);
}

// Ordered: the first pattern that matches wins, so "disclosure request" is
// tested before plain "disclosure", and "notice of trial" before "ticket".
const NAME_RULES: [RegExp, DocumentCategory][] = [
  [/disclosure[\s_-]*req|request[\s_-]*(for[\s_-]*)?disclosure/i, "disclosure_request"],
  [/disclosure|officer'?s?[\s_-]*notes|radar|lidar|laser|calibration|crown[\s_-]*brief/i, "disclosure"],
  [/notice[\s_-]*of[\s_-]*trial|trial[\s_-]*notice|court[\s_-]*notice|hearing[\s_-]*notice|resummon/i, "court_notice"],
  // "Filed in court", "confirmed", "stamped"—the court's acknowledgement of
  // the filing, which is a different paper from the NOI that asked for it.
  [/confirm|stamped|court[\s_-]*filing|filed[\s_-]*in[\s_-]*court|acknowledg/i, "confirmation"],
  [/filing|filed|\bnoi\b|intention[\s_-]*to[\s_-]*appear|trial[\s_-]*request|early[\s_-]*resolution/i, "filing"],
  [/suspen|impound|\bavsp\b|\bstunt\b/i, "suspension"],
  [/abstract|driving[\s_-]*record|\bmto\b/i, "abstract"],
  [/licen[cs]e|\bdl\b/i, "licence"],
  [/passport|health[\s_-]*card|photo[\s_-]*id|id[\s_-]*card|\bpr[\s_-]*card/i, "photo_id"],
  [/ownership|permit|registration|insurance|pink[\s_-]*slip|liability/i, "vehicle"],
  [/retainer|authori[sz]ation|designation|engagement/i, "retainer"],
  [/ticket|offen[cs]e[\s_-]*notice|summons|certificate[\s_-]*of[\s_-]*offen[cs]e|citation|part[\s_-]*(iii|3|i|1)\b/i, "ticket"],
  [/dash[\s_-]*cam|witness|scene|diagram|evidence|video/i, "evidence"],
  [/outcome|result|conviction|withdraw|dismiss|sentence|fine[\s_-]*receipt|plea/i, "outcome"],
  [/letter|email|correspond|prosecutor|crown/i, "correspondence"],
];

/** Best guess from a file name. Anything unrecognised is "other". */
export function guessDocumentCategory(name: string | null | undefined): DocumentCategory {
  const text = String(name ?? "");
  for (const [pattern, category] of NAME_RULES) {
    if (pattern.test(text)) return category;
  }
  return "other";
}

/** Stored category, or a guess for rows saved before categories existed. */
export function documentCategoryOf(doc: { category?: string | null; name?: string | null }): DocumentCategory {
  return isDocumentCategory(doc.category) ? doc.category : guessDocumentCategory(doc.name);
}
