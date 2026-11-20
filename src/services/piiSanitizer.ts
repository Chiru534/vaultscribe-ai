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

export function sanitizeAndPseudonymize(rawText: string): SanitizeResult {
  const tokens: RedactionToken[] = [];
  let workingText = rawText;

  // 1. SSN Regex
  const ssnRegex = /\b\d{3}-\d{2}-\d{4}\b/g;
  workingText = workingText.replace(ssnRegex, (match) => {
    const replacement = `[SSN_${Math.abs(hashString(match)).toString(16).slice(0, 4)}]`;
    tokens.push({ original: match, replacement, type: 'SSN' });
    return replacement;
  });

  // 2. Email Regex
  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g;
  workingText = workingText.replace(emailRegex, (match) => {
    const replacement = `[EMAIL_${Math.abs(hashString(match)).toString(16).slice(0, 4)}]`;
    tokens.push({ original: match, replacement, type: 'EMAIL' });
    return replacement;
  });

  // 3. Phone numbers
  const phoneRegex = /\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g;
  workingText = workingText.replace(phoneRegex, (match) => {
    const replacement = `[PHONE_${Math.abs(hashString(match)).toString(16).slice(0, 4)}]`;
    tokens.push({ original: match, replacement, type: 'PHONE' });
    return replacement;
  });

  // 4. Known named entities & VIPs in sample dossiers
  const knownEntities = [
    { name: 'Eleanor Vance', replacement: '[PATIENT_7A3F]', type: 'NAME' as const },
    { name: 'Dr. Marcus Reynolds', replacement: '[CLINICIAN_9C12]', type: 'NAME' as const },
    { name: 'Sarah Jenkins', replacement: '[MANAGING_DIR_4B1A]', type: 'NAME' as const },
    { name: 'Dr. Aris Thorne', replacement: '[CHIEF_SCIENTIST_8D22]', type: 'NAME' as const },
    { name: 'Synthetix Neural Systems Ltd', replacement: '[TARGET_ACQUISITION_CO]', type: 'FINANCIAL' as const },
    { name: 'Horizon Ventures Global', replacement: '[LEAD_SPONSOR_FUND]', type: 'FINANCIAL' as const },
    { name: 'Mount Zion Comprehensive Cancer Center', replacement: '[REGIONAL_HOSPITAL_SYS]', type: 'MEDICAL' as const },
    { name: 'Stanford Neurosurgical Oncology', replacement: '[TIER1_RESEARCH_CLINIC]', type: 'MEDICAL' as const }
  ];

  for (const item of knownEntities) {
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

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}
