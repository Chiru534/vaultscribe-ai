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

export function sanitizeAndPseudonymize(rawText: string): SanitizeResult {
  const tokens: RedactionToken[] = [];
  let workingText = rawText;

  const registerToken = (match: string, type: RedactionToken['type'], prefix: string) => {
    if (tokens.some(t => t.original === match)) return;
    const tokenHash = Math.abs(hashString(match)).toString(16).toUpperCase().slice(0, 4);
    const replacement = `[${prefix}_${tokenHash}]`;
    tokens.push({ original: match, replacement, type });
    workingText = workingText.split(match).join(replacement);
  };

  // 1. SSN Regex
  const ssnRegex = /\b\d{3}-\d{2}-\d{4}\b/g;
  const ssnMatches = rawText.match(ssnRegex) || [];
  for (const match of ssnMatches) {
    registerToken(match, 'SSN', 'SSN');
  }

  // 2. Email Regex
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  const emailMatches = rawText.match(emailRegex) || [];
  for (const match of emailMatches) {
    registerToken(match, 'EMAIL', 'EMAIL');
  }

  // 3. Phone numbers (handle optional leading +country code properly without \b before +)
  const phoneRegex = /(?:\+\d{1,3}[ \t.-]?|\b)\(?\d{3}\)?[ \t.-]?\d{3}[ \t.-]?\d{4}\b/g;
  const phoneMatches = rawText.match(phoneRegex) || [];
  for (const match of phoneMatches) {
    registerToken(match.trim(), 'PHONE', 'PHONE');
  }

  // 4. Financial Figures
  const financialRegex = /\$\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:[ \t]*(?:million|billion|M|B|USD|k))?/gi;
  const finMatches = rawText.match(financialRegex) || [];
  for (const match of finMatches) {
    if (match.length > 3) {
      registerToken(match.trim(), 'FINANCIAL', 'FINANCIAL');
    }
  }

  // 5. Known institutions & medical systems (run before labeled-field NER so entities keep specific tags)
  const institutionalEntities = [
    { name: 'Mount Zion Comprehensive Cancer Center', replacement: '[REGIONAL_HOSPITAL_SYS]', type: 'MEDICAL' as const },
    { name: 'Stanford Neurosurgical Oncology', replacement: '[TIER1_RESEARCH_CLINIC]', type: 'MEDICAL' as const },
    { name: 'Stanford Comprehensive Cancer Center', replacement: '[TIER1_RESEARCH_CLINIC]', type: 'MEDICAL' as const },
    { name: 'Synthetix Neural Systems Ltd', replacement: '[TARGET_ACQUISITION_CO]', type: 'FINANCIAL' as const },
    { name: 'Neuromorphic Labs Inc', replacement: '[TARGET_ACQUISITION_CO]', type: 'FINANCIAL' as const },
    { name: 'Horizon Ventures Global', replacement: '[LEAD_SPONSOR_FUND]', type: 'FINANCIAL' as const }
  ];

  for (const item of institutionalEntities) {
    if (workingText.includes(item.name)) {
      workingText = workingText.split(item.name).join(item.replacement);
      tokens.push({ original: item.name, replacement: item.replacement, type: item.type });
    }
  }

  // 6. Dynamic NER: Honorifics (horizontal whitespace only so names never cross newlines)
  const honorificRegex = /\b(?:Dr\.|Doctor|Prof\.|Professor|Mr\.|Ms\.|Mrs\.)[ \t]+([A-Z][a-zA-Z'-]+(?:[ \t]+[A-Z][a-zA-Z'-]+)+)/g;
  let match: RegExpExecArray | null;
  while ((match = honorificRegex.exec(workingText)) !== null) {
    registerToken(match[0], 'NAME', 'CLINICIAN');
  }

  // 7. Dynamic NER: Labeled Person Fields (horizontal whitespace only so names never cross newlines)
  const labeledPersonRegex = /\b(?:Patient(?:[ \t]+Name)?|Attending(?:[ \t]+Physician)?|Managing[ \t]+Director|Lead(?:[ \t]+Sponsor|[ \t]+Counsel|[ \t]+Negotiator|[ \t]+Researcher)?|Contact|Client|Subject|Author|User)[ \t]*[:—–-][ \t]*([A-Z][a-zA-Z'-]+(?:[ \t]+[A-Z][a-zA-Z'-]+)+)/g;
  while ((match = labeledPersonRegex.exec(rawText)) !== null) {
    if (workingText.includes(match[1])) {
      registerToken(match[1], 'NAME', 'PERSON');
    }
  }

  return {
    sanitizedText: workingText,
    tokens,
    entityCount: tokens.length
  };
}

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
