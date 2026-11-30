import { RedactionToken } from '../types';

export async function computeSha256(message: string): Promise<string> {
  const msgUint8 = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

interface SanitizeResult {
  sanitizedText: string;
  tokens: RedactionToken[];
  entityCount: number;
}

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

const KNOWN_INSTITUTIONS: { name: string; replacement: string; type: RedactionToken['type'] }[] = [
  { name: 'Mount Zion Comprehensive Cancer Center', replacement: '[REGIONAL_HOSPITAL_SYS]', type: 'MEDICAL' },
  { name: 'Stanford Neurosurgical Oncology', replacement: '[TIER1_RESEARCH_CLINIC]', type: 'MEDICAL' },
  { name: 'Stanford Comprehensive Cancer Center', replacement: '[TIER1_RESEARCH_CLINIC]', type: 'MEDICAL' },
  { name: 'Synthetix Neural Systems Ltd', replacement: '[TARGET_ACQUISITION_CO]', type: 'FINANCIAL' },
  { name: 'Neuromorphic Labs Inc', replacement: '[TARGET_ACQUISITION_CO]', type: 'FINANCIAL' },
  { name: 'Horizon Ventures Global', replacement: '[LEAD_SPONSOR_FUND]', type: 'FINANCIAL' }
];

/**
 * @param knownTokens Entities already quarantined elsewhere (e.g. the active note). A short form in
 *   this text ("Dr. Reynolds") is mapped onto the known entity ("Dr. Marcus Reynolds") instead of
 *   receiving an unrelated placeholder, so chat questions stay linked to the note's context.
 */
export function sanitizeAndPseudonymize(rawText: string, knownTokens: RedactionToken[] = []): SanitizeResult {
  const tokens: RedactionToken[] = [];
  const replacementOwner = new Map<string, string>(); // replacement -> first original that claimed it
  let workingText = rawText;

  /**
   * Registers `original` under `replacement` and masks every occurrence in the working text.
   * Distinct originals that collide on a replacement get a numeric suffix so re-hydration stays
   * unambiguous. `alias` deliberately shares the replacement of the same real-world entity
   * (e.g. "Sarah Chen" reuses the token already assigned to "Dr. Sarah Chen").
   */
  const register = (
    original: string,
    type: RedactionToken['type'],
    replacement: string,
    alias = false
  ): string | null => {
    if (!original) return null;
    const existing = tokens.find(t => t.original === original);
    if (existing) return existing.replacement;
    if (!workingText.includes(original)) return null;

    let finalReplacement = replacement;
    if (!alias) {
      let n = 2;
      while (replacementOwner.has(finalReplacement) && replacementOwner.get(finalReplacement) !== original) {
        finalReplacement = `${replacement.slice(0, -1)}_${n++}]`;
      }
    }
    if (!replacementOwner.has(finalReplacement)) replacementOwner.set(finalReplacement, original);

    tokens.push({ original, replacement: finalReplacement, type });
    workingText = workingText.split(original).join(finalReplacement);
    return finalReplacement;
  };

  const registerHashed = (original: string, type: RedactionToken['type'], prefix: string) => {
    const tokenHash = Math.abs(hashString(original)).toString(16).toUpperCase().padStart(4, '0').slice(0, 4);
    return register(original, type, `[${prefix}_${tokenHash}]`);
  };

  // 1. SSN
  for (const match of rawText.match(/\b\d{3}-\d{2}-\d{4}\b/g) || []) {
    registerHashed(match, 'SSN', 'SSN');
  }

  // 2. Email
  for (const match of rawText.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) || []) {
    registerHashed(match, 'EMAIL', 'EMAIL');
  }

  // 3. Phone numbers: optional +country code; a leading "(" of the area code stays inside the match
  const phoneRegex = /(?:\+\d{1,3}[ \t.-]?|\b|(?<![\w)])(?=\())\(?\d{3}\)?[ \t.-]?\d{3}[ \t.-]?\d{4}\b/g;
  for (const match of rawText.match(phoneRegex) || []) {
    registerHashed(match.trim(), 'PHONE', 'PHONE');
  }

  // 4. Financial figures ("$8M", "$142,000,000 USD", "$14.2 million")
  const financialRegex = /\$\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:million|billion|M|B|USD|k)\b)?/gi;
  for (const match of rawText.match(financialRegex) || []) {
    const figure = match.trim();
    if (figure.length > 2) registerHashed(figure, 'FINANCIAL', 'FINANCIAL');
  }

  // 5. Dates of birth and labeled record identifiers (HIPAA identifiers)
  const dobRegex = /\b(?:DOB|D\.O\.B\.?|Date[ \t]+of[ \t]+Birth)[ \t]*[:\-–—][ \t]*([0-9A-Za-z][0-9A-Za-z/.,\- ]*?[0-9])(?=[ \t]*(?:[|;()\n]|$))/gi;
  for (const m of rawText.matchAll(dobRegex)) {
    registerHashed(m[1].trim(), 'ID', 'DOB');
  }
  const recordIdRegex = /\b(?:MRN|Medical[ \t]+Record(?:[ \t]+(?:No\.?|Number))?|Patient[ \t]+ID|Lic(?:ense)?\.?|Policy(?:[ \t]+(?:No\.?|Number))?|Account(?:[ \t]+(?:No\.?|Number))?)[ \t]*(?:#|No\.?|:)?[ \t]*#?[ \t]*([A-Z]{0,4}-?\d[\dA-Z-]{4,})\b/g;
  for (const m of rawText.matchAll(recordIdRegex)) {
    registerHashed(m[1], 'ID', 'RECORD_ID');
  }

  // 6. Known institutions & medical systems (before name NER so entities keep specific tags)
  for (const item of KNOWN_INSTITUTIONS) {
    register(item.name, item.type, item.replacement);
  }

  // 7. Labeled person fields (horizontal whitespace only so names never cross newlines)
  const labeledPersonRegex = /\b(?:Patient(?:[ \t]+Name)?|Attending(?:[ \t]+Physician)?|Managing[ \t]+Director|Lead(?:[ \t]+Sponsor|[ \t]+Counsel|[ \t]+Negotiator|[ \t]+Researcher)?|Contact|Client|Subject|Author|User)[ \t]*[:—–-][ \t]*([A-Z][a-zA-Z'-]+(?:[ \t]+[A-Z][a-zA-Z'-]+)+)/g;
  for (const m of rawText.matchAll(labeledPersonRegex)) {
    registerHashed(m[1], 'NAME', 'PERSON');
  }

  // 8. Honorific names. Matches are collected from a snapshot first: masking rewrites the text,
  // so a live regex loop over it would skip names that follow a replaced one.
  // Abbreviated titles accept a lone surname ("Dr. Chen"); spelled-out titles need a full name.
  const honorificRegex = /\b(?:(?:Dr|Prof|Mr|Ms|Mrs)\.[ \t]+([A-Z][a-zA-Z'-]+(?:[ \t]+[A-Z][a-zA-Z'-]+)*)|(?:Doctor|Professor)[ \t]+([A-Z][a-zA-Z'-]+(?:[ \t]+[A-Z][a-zA-Z'-]+)+))/g;
  const honorifics = Array.from(workingText.matchAll(honorificRegex), m => ({ full: m[0], name: m[1] ?? m[2] }));
  const isFullName = (name: string) => /[ \t]/.test(name);

  for (const h of honorifics.filter(h => isFullName(h.name))) {
    const rep = registerHashed(h.full, 'NAME', 'CLINICIAN');
    // The same person mentioned later without the title maps to the same entity token
    if (rep) register(h.name, 'NAME', rep, true);
  }
  for (const h of honorifics.filter(h => !isFullName(h.name))) {
    const sameEntity = [...tokens, ...knownTokens].find(
      t => t.type === 'NAME' && /[ \t]/.test(t.original) && t.original.split(/[ \t]+/).pop() === h.name
    );
    if (sameEntity) {
      register(h.full, 'NAME', sameEntity.replacement, true);
    } else {
      registerHashed(h.full, 'NAME', 'CLINICIAN');
    }
  }

  return {
    sanitizedText: workingText,
    tokens,
    entityCount: new Set(tokens.map(t => t.replacement)).size
  };
}

/**
 * Restores originals for every placeholder. When several originals share one placeholder
 * (aliases of the same entity), the first registered — most complete — form is used.
 */
export function rehydrateText(sanitizedResponse: string, tokens: RedactionToken[]): string {
  let output = sanitizedResponse;
  for (const token of tokens) {
    output = output.split(token.replacement).join(token.original);
  }
  return output;
}

export interface Segment {
  text: string;
  isPii: boolean;
  type?: string;
  replacement?: string;
}

/**
 * Splits raw text into visual segments highlighting quarantined entities.
 */
export function getVisualPiiSegments(rawText: string): Segment[] {
  const { tokens } = sanitizeAndPseudonymize(rawText);
  if (tokens.length === 0) {
    return [{ text: rawText, isPii: false }];
  }

  // Sort tokens by descending length so larger phrases match first
  const sorted = [...tokens].sort((a, b) => b.original.length - a.original.length);

  // Build a master regex of all original tokens escaped
  const escaped = sorted.map(t => t.original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const regex = new RegExp(`(${escaped})`, 'g');

  const segments: Segment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(rawText)) !== null) {
    const start = match.index;
    const matchedText = match[0];

    if (start > lastIndex) {
      segments.push({ text: rawText.slice(lastIndex, start), isPii: false });
    }

    const matchedToken = sorted.find(t => t.original === matchedText);
    segments.push({
      text: matchedText,
      isPii: true,
      type: matchedToken?.type,
      replacement: matchedToken?.replacement
    });

    lastIndex = start + matchedText.length;
  }

  if (lastIndex < rawText.length) {
    segments.push({ text: rawText.slice(lastIndex), isPii: false });
  }

  return segments;
}
