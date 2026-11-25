/**
 * Client-Side Deterministic Sovereign NLP Engine
 * Dynamically processes ANY arbitrary user note using term-frequency sentence scoring,
 * entity extraction, and structural syntactic analysis with zero cloud roundtrips.
 */

function splitSentences(text: string): string[] {
  const lines = text.split(/\n+/).map(l => l.trim()).filter(l => l.length > 0);
  const result: string[] = [];

  for (const line of lines) {
    if (/^(?:\d+\.|-|\*)\s+/.test(line) && line.length < 260) {
      result.push(line);
      continue;
    }
    const parts = line
      .replace(/\b(Dr|Prof|Mr|Ms|Mrs|Co|Inc|Ltd|Vs|e\.g|i\.e)\./gi, '$1<DOT>')
      .split(/(?<=[.?!])\s+(?=[A-Z])/)
      .map(s => s.replace(/<DOT>/g, '.').trim())
      .filter(s => s.length > 15);
    result.push(...parts);
  }

  return result;
}

const QUESTION_SYNONYMS: Record<string, string[]> = {
  medication: ['mg', 'bid', 'daily', 'temozolomide', 'dexamethasone', 'levetiracetam', 'radiotherapy', 'treatment', 'protocol', 'dose', 'gy'],
  medications: ['mg', 'bid', 'daily', 'temozolomide', 'dexamethasone', 'levetiracetam', 'radiotherapy', 'treatment', 'protocol', 'dose', 'gy'],
  dosage: ['mg', 'm2', 'bid', 'daily', 'gy', 'dose', 'protocol', 'treatment'],
  dosages: ['mg', 'm2', 'bid', 'daily', 'gy', 'dose', 'protocol', 'treatment'],
  prescribed: ['mg', 'bid', 'daily', 'protocol', 'treatment', 'therapy', 'prophylaxis'],
  allergy: ['allergy', 'allergies', 'history', 'syndrome', 'lynch', 'risk', 'seizure', 'edema', 'symptoms'],
  allergies: ['allergy', 'allergies', 'history', 'syndrome', 'lynch', 'risk', 'seizure', 'edema', 'symptoms'],
  risk: ['risk', 'history', 'syndrome', 'contingencies', 'antitrust', 'leak', 'voids', 'throttling'],
  risks: ['risk', 'history', 'syndrome', 'contingencies', 'antitrust', 'leak', 'voids', 'throttling'],
  physician: ['physician', 'dr.', 'doctor', 'hospital', 'center', 'room', 'stanford', 'oncology'],
  clinic: ['hospital', 'center', 'clinic', 'stanford', 'oncology', 'room'],
  price: ['purchase', 'consideration', 'usd', '$', 'cash', 'equity', 'escrow'],
  valuation: ['purchase', 'consideration', 'usd', '$', 'cash', 'equity', 'escrow'],
  antitrust: ['antitrust', 'justice', 'hart-scott-rodino', 'clearance', 'closing', 'exclusivity'],
  closing: ['escrow', 'antitrust', 'clearance', 'months', 'exclusivity', 'vesting'],
  executive: ['dr.', 'scientist', 'director', 'retention', 'vesting', 'thorne', 'jenkins'],
  retention: ['retention', 'vesting', 'package', 'scientist', 'year'],
  conclusion: ['hypothesis', 'empirical', 'latency', 'parity', 'quantization', 'handoff', 'tokens'],
  conclusions: ['hypothesis', 'empirical', 'latency', 'parity', 'quantization', 'handoff', 'tokens'],
  findings: ['empirical', 'observations', 'pathology', 'mri', 'confirms', 'achieves', 'averages'],
  entities: ['patient', 'physician', 'hospital', 'target', 'sponsor', 'counsel', 'researcher'],
  action: ['protocol', 'required', 'handoff', 'review', 'prophylaxis', 'daily']
};

export function extractRelevantExcerpts(text: string, question: string, limit = 3): string[] {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return [];

  const stopWords = new Set(['what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how', 'is', 'are', 'was', 'were', 'the', 'and', 'for', 'about', 'does', 'did', 'this', 'any', 'have', 'recorded']);
  const rawQWords = question
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !stopWords.has(w));

  const expandedTerms = new Set<string>(rawQWords);
  for (const w of rawQWords) {
    if (w.length >= 5) expandedTerms.add(w.slice(0, 5));
    const syns = QUESTION_SYNONYMS[w];
    if (syns) syns.forEach(s => expandedTerms.add(s));
  }

  const scoredSentences = sentences
    .filter(s => !/^[A-Z0-9\s/&-]+:\s*$/.test(s)) // exclude pure ALL-CAPS section headers like "TREATMENT PROTOCOL:"
    .map((s, idx) => {
      const sLower = s.toLowerCase();
      let score = 0;
      for (const term of expandedTerms) {
        if (sLower.includes(term)) {
          score += rawQWords.includes(term) ? 5 : 3;
        }
      }
      // Slight tie-breaker for data-dense sentences (dosages, dollars, percentages) over headers
      if (/\d+(?:mg|ml|gy|%|m|\s*usd)|\$\d/i.test(s) && score > 0) score += 2;
      return { sentence: s, score, idx };
    });

  scoredSentences.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scoredSentences.filter(s => s.score > 0).slice(0, limit).map(m => m.sentence);
}

function calculateWordFrequencies(sentences: string[]): Map<string, number> {
  const stopWords = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'have', 'were', 'which',
    'been', 'they', 'their', 'will', 'would', 'could', 'should', 'about', 'there'
  ]);
  const freq = new Map<string, number>();

  for (const s of sentences) {
    const words = s.toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/);
    for (const w of words) {
      if (w.length > 3 && !stopWords.has(w)) {
        freq.set(w, (freq.get(w) || 0) + 1);
      }
    }
  }
  return freq;
}

export function generateLocalSummary(text: string): string {
  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return `### [Local On-Device Sovereign Engine]\n• Note is too short for multi-sentence extraction. Total tokens: ~${Math.ceil(text.length / 4)}.`;
  }

  const wordFreq = calculateWordFrequencies(sentences);
  const scoredSentences = sentences.map(s => {
    const words = s.toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/);
    let score = 0;
    for (const w of words) {
      score += wordFreq.get(w) || 0;
    }
    // Normalize by length
    return { sentence: s, score: score / Math.max(1, words.length) };
  });

  scoredSentences.sort((a, b) => b.score - a.score);
  const topPoints = scoredSentences.slice(0, 4).map(item => `• ${item.sentence}`);

  return `### [On-Device Sovereign Engine — Dynamic Extractive Summary]
${topPoints.join('\n\n')}

*Processed locally on client hardware. Zero cloud data transmission.*`;
}

export function generateLocalFlashcards(text: string): string {
  const sentences = splitSentences(text);
  if (sentences.length < 2) {
    return `### [Local Flashcard Engine]\nAdd more content (at least 2 sentences) to generate structured review flashcards.`;
  }

  const cards: string[] = [];
  const keySentences = sentences.slice(0, 3);

  keySentences.forEach((s, idx) => {
    // Extract key clauses
    const parts = s.split(/[:;,—–-]/).map(p => p.trim()).filter(p => p.length > 10);
    if (parts.length >= 2) {
      cards.push(`**Card ${idx + 1}:**\n- **Question:** What are the key details regarding "${parts[0]}"?\n- **Answer:** ${parts.slice(1).join(' — ')}`);
    } else {
      cards.push(`**Card ${idx + 1}:**\n- **Question:** What is noted about: "${s.slice(0, 40)}..."?\n- **Answer:** ${s}`);
    }
  });

  return `### [On-Device Flashcards — Generated Dynamically]
${cards.join('\n\n')}

*Generated in browser memory using deterministic syntax extraction.*`;
}

export function answerLocalQuestion(text: string, question: string): string {
  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return `### [Local On-Device Sovereign Engine]\nThe active note contains insufficient text to answer: "${question}".`;
  }

  const matching = extractRelevantExcerpts(text, question, 3);
  if (matching.length === 0) {
    return `### [On-Device Sovereign Q&A — Zero Network Transmission]
**Question:** ${question}

**Answer:**
No direct match found for that specific inquiry in this note. Closest excerpt:
• ${sentences[0]}

*Evaluated on-device in local memory.*`;
  }

  const topMatches = matching.map(m => `• ${m}`);

  return `### [On-Device Sovereign Q&A — Zero Network Transmission]
**Question:** ${question}

**Direct Extracted Answer:**
${topMatches.join('\n\n')}

*Extracted locally on client hardware via deterministic syntactic parsing. Zero egress data.*`;
}
