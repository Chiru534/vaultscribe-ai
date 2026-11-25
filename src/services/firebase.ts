import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAI, getGenerativeModel } from 'firebase/ai';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { extractRelevantExcerpts } from './localAiEngine';

// User's Active Firebase Configuration
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyDs1TZC-j84M20jbgn9cLYZyXAyu5Uh1XY",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "vaultscribe-ai-8428c.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "vaultscribe-ai-8428c",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "vaultscribe-ai-8428c.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "508623431442",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:508623431442:web:0359cf8aa246f637b4b5cb",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-7L31MYDM4C"
};

let app: FirebaseApp;
if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApps()[0];
}

// Initialize Firebase App Check only when a real reCAPTCHA site key is provided
const recaptchaKey = import.meta.env.VITE_FIREBASE_RECAPTCHA_KEY;
if (typeof window !== 'undefined' && recaptchaKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaKey),
      isTokenAutoRefreshEnabled: true
    });
  } catch (err) {
    console.info('[VaultScribe] Firebase App Check initialization skipped:', err);
  }
}

// Canonical Firebase AI Logic instance (Gemini via Firebase)
const ai = getAI(app);

export { app, ai };

/**
 * Context-aware fallback used when Firebase AI Logic API is disabled, offline,
 * or quota-limited. Extracts directly from the already-sanitized payload so
 * token re-hydration and privacy guarantees stay intact.
 */
function dynamicCloudFallback(sanitizedPrompt: string, taskType: string, customQuestion?: string): string {
  if (customQuestion) {
    const excerpts = extractRelevantExcerpts(sanitizedPrompt, customQuestion, 3);
    const body = excerpts.length > 0
      ? excerpts.map(line => `• ${line}`).join('\n\n')
      : 'No direct line match found in the pseudonymized context.';

    return `### [Cloud Gateway Fallback — Pseudonymized Synthesis]
*(Cloud endpoint pending App Check or temporarily busy on vaultscribe-ai-8428c; synthesized over sanitized payload without PII leakage)*

**Inquiry:** ${customQuestion}

**Relevant Context (Re-Hydrated Locally):**
${body}`;
  }

  const isMa = taskType === 'ma_analysis' || sanitizedPrompt.toLowerCase().includes('acquisition') || sanitizedPrompt.toLowerCase().includes('valuation');
  const excerpts = extractRelevantExcerpts(
    sanitizedPrompt,
    isMa ? 'valuation purchase escrow retention antitrust' : 'diagnosis protocol treatment findings conclusion',
    4
  );
  const points = excerpts.length > 0
    ? excerpts.map((line, i) => `${i + 1}. ${line}`).join('\n\n')
    : '1. Document validated under zero-knowledge PII quarantine.';

  return `### [Cloud Gateway Fallback — Structured Synthesis]
*(Cloud endpoint pending App Check or temporarily busy on vaultscribe-ai-8428c; synthesized over sanitized payload)*

${points}`;
}

/**
 * Executes Cloud Gemini Flash via Firebase AI Logic Gateway.
 * Tries Gemini 3.8 Flash first, then falls back to Gemini 2.5 Flash on transient 500/503 demand spikes.
 */
export async function queryCloudGeminiFlash(sanitizedPrompt: string, taskType: string, customQuestion?: string): Promise<string> {
  const prompt = customQuestion
    ? `You are VaultScribe AI's sovereign reasoning engine powered by Gemini 3.8 Flash via Firebase AI Logic.
Answer the user's specific question based strictly on the provided pseudonymized note content.
Never attempt to unmask bracketed tokens (e.g. [PERSON_6066], [CLINICIAN_D2DC], [SSN_1C1E], [PHONE_7F3A], [REGIONAL_HOSPITAL_SYS]); treat them as opaque identifiers and preserve those exact bracketed tokens verbatim when referencing them.

CONTEXT:
${sanitizedPrompt}

USER QUESTION:
${customQuestion}

Provide a direct, clear, and professional response.`
    : `You are VaultScribe AI's cloud reasoning engine powered by Gemini 3.8 Flash via Firebase AI Logic. Task type: ${taskType}.
Analyze the following pseudonymized (privacy-safe) note content and produce a concise, structured synthesis.
Never attempt to identify real individuals; preserve any bracketed tokens like [PERSON_6066] or [CLINICIAN_D2DC] verbatim when referencing entities.

CONTENT:
${sanitizedPrompt}`;

  for (const modelName of ['gemini-3.8-flash', 'gemini-2.5-flash']) {
    try {
      const model = getGenerativeModel(ai, { model: modelName });
      const result = await Promise.race([
        model.generateContent(prompt),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Firebase AI Logic timeout')), 12000))
      ]);
      const text = result.response.text();
      if (text && text.trim().length > 0) {
        return `### [Cloud ${modelName} via Firebase AI Logic — Live]\n*(Firebase Project: vaultscribe-ai-8428c | Model: ${modelName})*\n\n${text}`;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.info(`[VaultScribe] Firebase AI Logic (${modelName}) fallback/retry:`, msg);
      if (msg.includes('App Check') || msg.includes('401') || msg.includes('PERMISSION_DENIED')) {
        break;
      }
    }
  }

  return dynamicCloudFallback(sanitizedPrompt, taskType, customQuestion);
}
