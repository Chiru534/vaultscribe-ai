import { TargetEngine, RouterResult, TelemetryReport, RedactionToken } from '../types';
import { sanitizeAndPseudonymize, rehydrateText, computeSha256 } from './piiSanitizer';
import { queryCloudGeminiFlash, queryOnDeviceNano, NANO_LABEL } from './firebase';
import { generateLocalSummary, generateLocalFlashcards, answerLocalQuestion } from './localAiEngine';
import { hasPromptApi } from './chromeAi';

function maskWithKnownTokens(input: string, noteTokens: RedactionToken[]): { sanitizedText: string; mergedTokens: RedactionToken[] } {
  let preMasked = input;
  // Longest originals first so "Dr. Sarah Chen" is masked before its alias "Sarah Chen"
  const byLength = [...noteTokens].sort((a, b) => b.original.length - a.original.length);
  for (const t of byLength) {
    preMasked = preMasked.split(t.original).join(t.replacement);
  }
  const extra = sanitizeAndPseudonymize(preMasked, noteTokens);
  const mergedTokens = [...noteTokens];
  for (const qt of extra.tokens) {
    if (!mergedTokens.some(t => t.replacement === qt.replacement)) {
      mergedTokens.push(qt);
    }
  }
  return { sanitizedText: extra.sanitizedText, mergedTokens };
}

/** Distinct quarantined entities of the given types (aliases of one entity count once). */
function countEntities(tokens: RedactionToken[], ...types: RedactionToken['type'][]): number {
  return new Set(tokens.filter(t => types.includes(t.type)).map(t => t.replacement)).size;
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
  const hasNativeNano = hasPromptApi();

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

- **SSNs / Tax IDs:** ${countEntities(tokens, 'SSN')} detected & masked
- **Dates of Birth & Record IDs:** ${countEntities(tokens, 'ID')} detected & masked
- **Email Addresses:** ${countEntities(tokens, 'EMAIL')} detected & masked
- **Phone Numbers:** ${countEntities(tokens, 'PHONE')} detected & masked
- **People & Institutions:** ${countEntities(tokens, 'NAME', 'MEDICAL')} pseudonymized
- **Financial Figures & Companies:** ${countEntities(tokens, 'FINANCIAL')} masked`;
    } else if (actionType === 'chat_qa') {
      const question = customQuestion || 'What are the key facts in this document?';
      const promptInstruction = `Based strictly on this confidential text, answer the question accurately and concisely:\n\nTEXT:\n${noteContent}\n\nQUESTION:\n${question}`;

      let realNanoOutput: string | null = null;
      if (hasNativeNano) {
        realNanoOutput = await queryOnDeviceNano(promptInstruction);
      }

      if (realNanoOutput && realNanoOutput.trim().length > 0) {
        engine = 'ON_DEVICE_NANO';
        modelLabel = NANO_LABEL;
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
        realNanoOutput = await queryOnDeviceNano(promptInstruction);
      }

      if (realNanoOutput && realNanoOutput.trim().length > 0) {
        engine = 'ON_DEVICE_NANO';
        modelLabel = NANO_LABEL;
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
    // Cloud escalation through Firebase AI Logic. Only masked text is passed on from here.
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
      engine = cloudRes.engine;
      modelLabel = cloudRes.modelUsed;
      isFallback = cloudRes.isFallback;
      output = rehydrateText(cloudRes.text, combinedTokens);
    } else {
      const taskKey = noteContent.toLowerCase().includes('acquisition') || noteContent.toLowerCase().includes('valuation')
        ? 'ma_analysis'
        : 'deep_synthesis';
      const cloudRes = await queryCloudGeminiFlash(sanitizedText, taskKey);
      engine = cloudRes.engine;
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
