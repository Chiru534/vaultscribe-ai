import { VaultNote } from '../types';

export interface ScoredVaultNote extends VaultNote {
  relevanceScore?: number;
}

/**
 * Tokenizes text into lowercase normalized word stems.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2);
}

/**
 * Computes a term-frequency vector map for text.
 */
function computeTermVector(text: string): Map<string, number> {
  const tokens = tokenize(text);
  const vector = new Map<string, number>();
  for (const t of tokens) {
    vector.set(t, (vector.get(t) || 0) + 1);
  }
  return vector;
}

/**
 * Computes Cosine Similarity between query vector and document vector:
 * cos(theta) = (u . v) / (||u|| * ||v||)
 */
function cosineSimilarity(queryVec: Map<string, number>, docVec: Map<string, number>): number {
  let dotProduct = 0;
  let queryMag = 0;
  let docMag = 0;

  for (const [, val] of queryVec) {
    queryMag += val * val;
  }
  for (const [, val] of docVec) {
    docMag += val * val;
  }

  if (queryMag === 0 || docMag === 0) return 0;

  for (const [term, qVal] of queryVec) {
    const dVal = docVec.get(term) || 0;
    dotProduct += qVal * dVal;
  }

  return dotProduct / (Math.sqrt(queryMag) * Math.sqrt(docMag));
}

/**
 * Executes a 100% client-side semantic vector search across notes.
 */
export function searchNotesVector(notes: VaultNote[], query: string): ScoredVaultNote[] {
  if (!query.trim()) return notes;

  const queryVec = computeTermVector(query);

  const scored = notes.map(note => {
    const fullText = `${note.title} ${note.category} ${note.content}`;
    const docVec = computeTermVector(fullText);
    const score = cosineSimilarity(queryVec, docVec);

    // Also bonus if exact substring exists in title or content
    const containsBonus = fullText.toLowerCase().includes(query.toLowerCase()) ? 0.2 : 0;
    const finalScore = Math.min(1.0, score + containsBonus);

    return {
      ...note,
      relevanceScore: Number(finalScore.toFixed(3))
    };
  });

  return scored
    .filter(n => (n.relevanceScore || 0) > 0.05)
    .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0));
}
