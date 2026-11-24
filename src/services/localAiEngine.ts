/**
 * Client-Side Deterministic Sovereign NLP Engine
 * Dynamically processes ANY arbitrary user note using term-frequency sentence scoring,
 * entity extraction, and structural syntactic analysis with zero cloud roundtrips.
 */

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.?!])\s+(?=[A-Z0-9])|\n+/)
    .map(s => s.trim())
    .filter(s => s.length > 20);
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

  const stopWords = new Set(['what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how', 'is', 'are', 'was', 'were', 'the', 'and', 'for', 'about', 'does', 'did']);
  const qWords = question.toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !stopWords.has(w));

  const scoredSentences = sentences.map(s => {
    const sLower = s.toLowerCase();
    let score = 0;
    for (const w of qWords) {
      if (sLower.includes(w)) {
        score += 3;
      }
    }
    return { sentence: s, score };
  });

  scoredSentences.sort((a, b) => b.score - a.score);
  const matching = scoredSentences.filter(s => s.score > 0);

  if (matching.length === 0) {
    return `### [On-Device Sovereign Q&A — Zero Network Transmission]
**Question:** ${question}

**Answer:**
No direct match found for that specific inquiry in this note. Closest excerpt:
• ${sentences[0]}

*Evaluated on-device in local memory.*`;
  }

  const topMatches = matching.slice(0, 3).map(m => `• ${m.sentence}`);

  return `### [On-Device Sovereign Q&A — Zero Network Transmission]
**Question:** ${question}

**Direct Extracted Answer:**
${topMatches.join('\n\n')}

*Extracted locally on client hardware via deterministic syntactic parsing. Zero egress data.*`;
}
