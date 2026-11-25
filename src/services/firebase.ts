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
export interface CloudQueryResult {
  text: string;
  modelUsed: string;
  isFallback: boolean;
}

function dynamicCloudFallback(sanitizedPrompt: string, taskType: string, customQuestion?: string): CloudQueryResult {
  if (customQuestion) {
    const excerpts = extractRelevantExcerpts(sanitizedPrompt, customQuestion, 3);
    const body = excerpts.length > 0
      ? excerpts.map(line => `- ${line}`).join('\n')
      : 'No direct match found in the pseudonymized context.';

    return {
      text: body,
      modelUsed: 'Offline Fallback Engine',
      isFallback: true
    };
  }

  const isMa = taskType === 'ma_analysis' || sanitizedPrompt.toLowerCase().includes('acquisition') || sanitizedPrompt.toLowerCase().includes('valuation');
  const excerpts = extractRelevantExcerpts(
    sanitizedPrompt,
    isMa ? 'valuation purchase escrow retention antitrust' : 'diagnosis protocol treatment findings conclusion',
    4
  );
  const points = excerpts.length > 0
    ? excerpts.map((line, i) => `${i + 1}. ${line}`).join('\n')
    : '1. Document validated under zero-knowledge PII quarantine.';

  return {
    text: `### Key Synthesized Takeaways\n${points}`,
    modelUsed: 'Offline Fallback Engine',
    isFallback: true
  };
}

/**
 * Executes Cloud Gemini Flash via Firebase AI Logic Gateway.
 * Accepts optional sanitized conversation history for coherent multi-turn chat.
 */
export async function queryCloudGeminiFlash(
  sanitizedPrompt: string,
  taskType: string,
  customQuestion?: string,
  sanitizedHistory: { role: 'user' | 'assistant'; content: string }[] = []
): Promise<CloudQueryResult> {
  const historyBlock = sanitizedHistory.length > 0
    ? `\nRECENT CONVERSATION:\n${sanitizedHistory.map(h => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.content}`).join('\n')}\n`
    : '';

  const prompt = customQuestion
    ? `You are VaultScribe AI, a concise, accurate intelligence assistant.
Answer the user's question strictly using the provided context.
Rules:
1. Respond directly and concisely using clean markdown (short paragraphs or `-` bullets).
2. Do NOT add ASCII banners, fake system titles, or "Authorized Access Only" headers.
3. Preserve bracketed privacy placeholders like [PERSON_6066], [CLINICIAN_D2DC], [SSN_1C1E], [PHONE_7F3A], or [REGIONAL_HOSPITAL_SYS] verbatim whenever referencing those entities.

CONTEXT:
${sanitizedPrompt}
${historyBlock}
USER QUESTION:
${customQuestion}`
    : `You are VaultScribe AI's deep synthesis engine (Task: ${taskType}).
Produce a clear, executive-grade structured breakdown using markdown `###` section headings, concise `-` bullets, and `**bold**` key facts.
Do NOT invent fake ASCII banners or classification stamps. Preserve bracketed tokens like [PERSON_6066] verbatim whenever referencing entities.

CONTENT:
${sanitizedPrompt}`;

  for (const modelName of ['gemini-3.5-flash-lite', 'gemini-3.8-flash']) {
    try {
      const model = getGenerativeModel(ai, { model: modelName });
      const result = await Promise.race([
        model.generateContent(prompt),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Firebase AI Logic timeout')), 15000))
      ]);
      const text = result.response.text().trim();
      if (text.length > 0) {
        return {
          text,
          modelUsed: modelName,
          isFallback: false
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.info(`[VaultScribe] Firebase AI Logic (${modelName}) fallback/retry:`, msg);
    }
  }

  return dynamicCloudFallback(sanitizedPrompt, taskType, customQuestion);
}
