import { TargetEngine, RouterResult, TelemetryReport, RedactionToken } from '../types';
import { sanitizeAndPseudonymize, rehydrateText, computeSha256 } from './piiSanitizer';
import { queryCloudGeminiFlash } from './firebase';
import { generateLocalSummary, generateLocalFlashcards, answerLocalQuestion } from './localAiEngine';

function maskWithKnownTokens(input: string, noteTokens: RedactionToken[]): { sanitizedText: string; mergedTokens: RedactionToken[] } {
  let preMasked = input;
  for (const t of noteTokens) {
    preMasked = preMasked.split(t.original).join(t.replacement);
  }
  const extra = sanitizeAndPseudonymize(preMasked);
  const mergedTokens = [...noteTokens];
  for (const qt of extra.tokens) {
    if (!mergedTokens.some(t => t.replacement === qt.replacement)) {
      mergedTokens.push(qt);
    }
  }
  return { sanitizedText: extra.sanitizedText, mergedTokens };
}

interface ChromeAIWindow extends Window {
  ai?: {
    languageModel?: {
      capabilities?: () => Promise<{ available: string }>;
      create?: (options?: unknown) => Promise<{
        prompt: (text: string) => Promise<string>;
        destroy: () => void;
      }>;
    };
  };
}

/**
 * Attempts real execution via Chrome Built-in AI (Gemini Nano) if available in browser.
 */
async function callChromePromptApi(prompt: string): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const win = window as ChromeAIWindow;
  if (!win.ai?.languageModel?.create) return null;

  try {
    const session = await win.ai.languageModel.create();
    const result = await session.prompt(prompt);
    session.destroy();
    return result;
  } catch (err) {
    console.info('[VaultScribe] Native Gemini Nano prompt API bypassed or pending weights:', err);
    return null;
  }
}

export async function executeHybridAI(
  noteContent: string,
  actionType: 'summarize' | 'flashcards' | 'deep_synthesis' | 'audit_pii' | 'chat_qa',
  isAirGapped: boolean,
  customQuestion?: string,
  chatHistory: { role: 'user' | 'assistant'; content: string }[] = []
): Promise<RouterResult> {
  const startTime = performance.now();
  const tokenLength = Math.ceil(noteContent.length / 4);

  // 1. Sanitization & Entity Quarantine
  const { sanitizedText, tokens, entityCount } = sanitizeAndPseudonymize(noteContent);
  const rawHash = await computeSha256(noteContent);
  const wireHash = await computeSha256(sanitizedText);

  // 2. Hardware Capability Probe
  const win = typeof window !== 'undefined' ? (window as ChromeAIWindow) : null;
  const hasNativeNano = Boolean(win?.ai?.languageModel?.create);

  // 3. Routing Logic:
  // - If AirGapped OR simple action (summarize/flashcards/audit) -> Local On-Device
  // - If Deep Synthesis OR Cloud Chat (when AirGap is off) -> Cloud Escalation via Firebase AI Logic
  const mustRunLocal = isAirGapped || actionType === 'summarize' || actionType === 'flashcards' || actionType === 'audit_pii';

  let output = '';
  let engine: TargetEngine = 'CLIENT_OFFLINE_WASM';
  let modelLabel = 'Local Extractive Engine';
  let isFallback = false;

  if (mustRunLocal) {
    if (actionType === 'audit_pii') {
      engine = 'CLIENT_OFFLINE_WASM';
      modelLabel = 'Local PII Quarantine NER';
      output = `### Entity Quarantine Audit
**Total Protected Entities:** ${entityCount} quarantined in browser memory (zero bytes transmitted)

- **SSNs / Tax IDs:** ${tokens.filter(t => t.type === 'SSN').length} detected & masked
- **Email Addresses:** ${tokens.filter(t => t.type === 'EMAIL').length} detected & masked
- **Phone Numbers:** ${tokens.filter(t => t.type === 'PHONE').length} detected & masked
- **People & Institutions:** ${tokens.filter(t => t.type === 'NAME' || t.type === 'MEDICAL').length} pseudonymized
- **Financial Figures:** ${tokens.filter(t => t.type === 'FINANCIAL').length} masked`;
    } else if (actionType === 'chat_qa') {
      const question = customQuestion || 'What are the key facts in this document?';
      const promptInstruction = `Based strictly on this confidential text, answer the question accurately and concisely:\n\nTEXT:\n${noteContent}\n\nQUESTION:\n${question}`;

      let realNanoOutput: string | null = null;
      if (hasNativeNano) {
        realNanoOutput = await callChromePromptApi(promptInstruction);
      }

      if (realNanoOutput && realNanoOutput.trim().length > 0) {
        engine = 'ON_DEVICE_NANO';
        modelLabel = 'Gemini Nano (Chrome AI)';
        output = realNanoOutput.trim();
      } else {
        engine = 'CLIENT_OFFLINE_WASM';
        modelLabel = 'Local Extractive Q&A';
        output = answerLocalQuestion(noteContent, question);
      }
    } else {
      const promptInstruction = actionType === 'flashcards'
        ? `Create 3 concise Q&A study flashcards in markdown based on this confidential text:\n${noteContent}`
        : `Provide a concise 3-bullet summary in markdown of this confidential text:\n${noteContent}`;

      let realNanoOutput: string | null = null;
      if (hasNativeNano) {
        realNanoOutput = await callChromePromptApi(promptInstruction);
      }

      if (realNanoOutput && realNanoOutput.trim().length > 0) {
        engine = 'ON_DEVICE_NANO';
        modelLabel = 'Gemini Nano (Chrome AI)';
        output = realNanoOutput.trim();
      } else {
        engine = 'CLIENT_OFFLINE_WASM';
        modelLabel = 'Local Extractive Engine';
        output = actionType === 'flashcards'
          ? generateLocalFlashcards(noteContent)
          : generateLocalSummary(noteContent);
      }
    }
  } else {
    // Cloud Escalation via Firebase AI Logic Gateway
    engine = 'CLOUD_FLASH_FIREBASE';
    if (actionType === 'chat_qa' && customQuestion) {
      const qResult = maskWithKnownTokens(customQuestion, tokens);
      let combinedTokens = qResult.mergedTokens;
      const sanitizedHistory = chatHistory.slice(-4).map(h => {
        const masked = maskWithKnownTokens(h.content, combinedTokens);
        combinedTokens = masked.mergedTokens;
        return { role: h.role, content: masked.sanitizedText };
      });

      const cloudRes = await queryCloudGeminiFlash(sanitizedText, 'chat_qa', qResult.sanitizedText, sanitizedHistory);
      modelLabel = cloudRes.modelUsed;
      isFallback = cloudRes.isFallback;
      output = rehydrateText(cloudRes.text, combinedTokens);
    } else {
      const taskKey = noteContent.toLowerCase().includes('acquisition') || noteContent.toLowerCase().includes('valuation')
        ? 'ma_analysis'
        : 'deep_synthesis';
      const cloudRes = await queryCloudGeminiFlash(sanitizedText, taskKey);
      modelLabel = cloudRes.modelUsed;
      isFallback = cloudRes.isFallback;
      output = rehydrateText(cloudRes.text, tokens);
    }
  }

  const endTime = performance.now();
  const latencyMs = Math.max(1, Math.round(endTime - startTime));

  // Cost and Token calculations ($0.00015 per 1,000 cloud tokens avoided)
  const tokensSaved = mustRunLocal ? tokenLength : 0;
  const estimatedCostSavedUsd = Number(((tokensSaved / 1000) * 0.00015).toFixed(5));

  const telemetry: TelemetryReport = {
    engine,
    modelLabel,
    isFallback,
    latencyMs,
    tokensProcessed: tokenLength,
    tokensSaved,
    estimatedCostSavedUsd,
    isAirGapped,
    redactedEntitiesCount: entityCount,
    sha256Proof: wireHash.slice(0, 16),
    timestamp: new Date().toLocaleTimeString()
  };

  return {
    output,
    telemetry,
    rawPayloadHash: rawHash,
    wirePayloadHash: wireHash,
    tokens
  };
}
