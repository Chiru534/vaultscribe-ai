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

  // Helper to safely register and replace a token
  const registerToken = (match: string, type: RedactionToken['type'], prefix: string) => {
    if (tokens.some(t => t.original === match)) return;
    const tokenHash = Math.abs(hashString(match)).toString(16).toUpperCase().slice(0, 4);
    const replacement = `[${prefix}_${tokenHash}]`;
    tokens.push({ original: match, replacement, type });
    workingText = workingText.split(match).join(replacement);
  };

  // 1. SSN Regex (\b\d{3}-\d{2}-\d{4}\b)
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

  // 3. Phone numbers
  const phoneRegex = /\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;
  const phoneMatches = rawText.match(phoneRegex) || [];
  for (const match of phoneMatches) {
    registerToken(match, 'PHONE', 'PHONE');
  }

  // 4. Financial Figures (e.g. $142,000,000 USD or $14.2M)
  const financialRegex = /\$\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|billion|M|B|USD|k))?/gi;
  const finMatches = rawText.match(financialRegex) || [];
  for (const match of finMatches) {
    if (match.length > 3) {
      registerToken(match, 'FINANCIAL', 'FINANCIAL');
    }
  }

  // 5. Dynamic Rule-Based Named Entity Recognition (NER) for Arbitrary Names
  // Matches honorifics: Dr. First Last, Prof. First Last, Mr./Ms. First Last
  const honorificRegex = /\b(?:Dr\.|Doctor|Prof\.|Professor|Mr\.|Ms\.|Mrs\.)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;
  let match: RegExpExecArray | null;
  while ((match = honorificRegex.exec(rawText)) !== null) {
    const fullMatch = match[0];
    registerToken(fullMatch, 'NAME', 'CLINICIAN');
  }

  // Matches labeled person fields: Patient: John Doe, Contact: Sarah Jenkins, Lead: Marcus Sterling
  const labeledPersonRegex = /\b(?:Patient(?:\s+Name)?|Attending(?:\s+Physician)?|Lead(?:\s+Sponsor|\s+Counsel|\s+Negotiator)?|Contact|Client|Subject|Author|User)\s*[:—–-]\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/g;
  while ((match = labeledPersonRegex.exec(rawText)) !== null) {
    const nameMatch = match[1];
    registerToken(nameMatch, 'NAME', 'PERSON');
  }

  // 6. Pre-seeded institutional & corporate entities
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
