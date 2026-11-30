import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import { getAI, getGenerativeModel, InferenceMode, InferenceSource, OnDeviceParams } from 'firebase/ai';
import { initializeAppCheck, ReCaptchaV3Provider, CustomProvider } from 'firebase/app-check';
import { TargetEngine } from '../types';
import { extractRelevantExcerpts } from './localAiEngine';
import { getNanoAvailability, NANO_SESSION_OPTIONS } from './chromeAi';

// Firebase web app config, read from .env.local at build time (see .env.example).
// Nothing is hard-coded here so the repository carries no project keys.
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  console.warn('[VaultScribe] Firebase config is missing. Copy .env.example to .env.local and fill it in. Cloud features are off; on-device features still work.');
}

let app: FirebaseApp;
if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApps()[0];
}

/**
 * Firebase App Check. Attests that requests to Firebase AI Logic come from this app.
 *  - VITE_FIREBASE_RECAPTCHA_KEY: reCAPTCHA v3 site key registered for the web app (hosted builds)
 *  - VITE_FIREBASE_APPCHECK_DEBUG_TOKEN: a debug token registered in the Firebase console
 *    (local development). "true" makes the SDK print a fresh token to register.
 */
const recaptchaKey: string | undefined = import.meta.env.VITE_FIREBASE_RECAPTCHA_KEY;
const debugToken: string | undefined = import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN;

function startAppCheck(): 'recaptcha' | 'debug' | 'off' {
  if (typeof window === 'undefined' || (!recaptchaKey && !debugToken)) return 'off';
  try {
    if (debugToken) {
      (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string | boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN =
        debugToken === 'true' ? true : debugToken;
    }
    initializeAppCheck(app, {
      provider: recaptchaKey
        ? new ReCaptchaV3Provider(recaptchaKey)
        // With a debug token the SDK exchanges that token and never asks the provider
        : new CustomProvider({
            getToken: () => Promise.reject(new Error('This build attests with an App Check debug token only'))
          }),
      isTokenAutoRefreshEnabled: true
    });
    return debugToken ? 'debug' : 'recaptcha';
  } catch (err) {
    console.info('[VaultScribe] Firebase App Check initialization skipped:', err);
    return 'off';
  }
}

export const APP_CHECK_MODE = startAppCheck();

// Firebase AI Logic instance. Every model call in the app, on-device or cloud, goes through it.
const ai = getAI(app);

/** Cloud models in priority order; the next one is tried when a call fails or times out. */
export const CLOUD_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'] as const;
export const FIREBASE_PROJECT_ID: string = firebaseConfig.projectId || 'not configured';
const CLOUD_TIMEOUT_MS = 15000;
const HYBRID_TIMEOUT_MS = 30000;
const ON_DEVICE_TIMEOUT_MS = 45000;

export const NANO_LABEL = 'Gemini Nano (Firebase AI Logic)';

// The SDK's default on-device session also asks for image input. Chrome can report that
// combination as unavailable while the text model is ready, which made every on-device
// call fail. The app only sends text, so it asks for a text-only session.
const ON_DEVICE_PARAMS: OnDeviceParams = { createOptions: NANO_SESSION_OPTIONS };

export { app, ai };

function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms);
    })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Runs a prompt on Gemini Nano through Firebase AI Logic hybrid inference in
 * ONLY_ON_DEVICE mode, so the text can never be routed to the cloud.
 * Returns null when the on-device model is not ready (a multi-gigabyte download is never
 * started in the middle of a request) or the call fails; callers then use the local engine.
 */
export async function queryOnDeviceNano(prompt: string): Promise<string | null> {
  if ((await getNanoAvailability()) !== 'available') return null;
  try {
    const model = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: ON_DEVICE_PARAMS });
    const result = await withTimeout(model.generateContent(prompt), ON_DEVICE_TIMEOUT_MS, 'On-device inference');
    return result.response.text().trim() || null;
  } catch (err) {
    console.info('[VaultScribe] On-device inference unavailable, using the local extractive engine:', err);
    return null;
  }
}

/**
 * Context-aware fallback used when Firebase AI Logic API is disabled, offline,
 * or quota-limited. Extracts directly from the already-sanitized payload so
 * token re-hydration and privacy guarantees stay intact.
 */
export interface CloudQueryResult {
  text: string;
  modelUsed: string;
  isFallback: boolean;
  /** Where the answer was actually produced. */
  engine: TargetEngine;
}

function dynamicCloudFallback(sanitizedPrompt: string, taskType: string, customQuestion?: string): CloudQueryResult {
  if (customQuestion) {
    const excerpts = extractRelevantExcerpts(sanitizedPrompt, customQuestion, 3);
    const body = excerpts.length > 0
      ? excerpts.map(line => `- ${line}`).join('\n')
      : 'No direct match found in the pseudonymized context.';

    return {
      text: body,
      modelUsed: 'Local Extractive Engine',
      isFallback: true,
      engine: 'CLIENT_OFFLINE_WASM'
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
    : '1. No summary could be extracted from the masked text.';

  return {
    text: `### Key Synthesized Takeaways\n${points}`,
    modelUsed: 'Local Extractive Engine',
    isFallback: true,
    engine: 'CLIENT_OFFLINE_WASM'
  };
}

/**
 * Sends an already-masked prompt to Gemini Flash through Firebase AI Logic hybrid inference.
 * Order: cloud model 1, cloud model 2 with on-device fallback, then the local extractive engine.
 * Accepts optional masked conversation history for coherent multi-turn chat.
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
1. Respond directly and concisely using clean markdown (short paragraphs or "-" bullets).
2. Do NOT add ASCII banners, fake system titles, or "Authorized Access Only" headers.
3. Preserve bracketed privacy placeholders like [PERSON_6066], [CLINICIAN_D2DC], [SSN_1C1E], [PHONE_7F3A], or [REGIONAL_HOSPITAL_SYS] verbatim whenever referencing those entities.

CONTEXT:
${sanitizedPrompt}
${historyBlock}
USER QUESTION:
${customQuestion}`
    : `You are VaultScribe AI's deep synthesis engine (Task: ${taskType}).
Produce a clear, executive-grade structured breakdown using markdown "###" section headings, concise "-" bullets, and "**bold**" key facts.
Do NOT invent fake ASCII banners or classification stamps. Preserve bracketed tokens like [PERSON_6066] verbatim whenever referencing entities.

CONTENT:
${sanitizedPrompt}`;

  // Last resort before the extractive engine: the same masked prompt on Gemini Nano
  const onDeviceFallback = async (): Promise<CloudQueryResult> => {
    const text = await queryOnDeviceNano(prompt);
    return text
      ? { text, modelUsed: NANO_LABEL, isFallback: true, engine: 'ON_DEVICE_NANO' }
      : dynamicCloudFallback(sanitizedPrompt, taskType, customQuestion);
  };

  // Don't burn cloud timeouts when the browser already knows it has no network
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return onDeviceFallback();
  }

  // Attempt 1 stays strictly in the cloud. Attempt 2 uses PREFER_IN_CLOUD, so Firebase AI Logic
  // itself falls back to the on-device model when the cloud call fails.
  const attempts = [
    { modelName: CLOUD_MODELS[0], mode: InferenceMode.ONLY_IN_CLOUD, timeoutMs: CLOUD_TIMEOUT_MS },
    { modelName: CLOUD_MODELS[1], mode: InferenceMode.PREFER_IN_CLOUD, timeoutMs: HYBRID_TIMEOUT_MS }
  ];

  for (const { modelName, mode, timeoutMs } of attempts) {
    try {
      const model = getGenerativeModel(ai, { mode, inCloudParams: { model: modelName }, onDeviceParams: ON_DEVICE_PARAMS });
      const result = await withTimeout(model.generateContent(prompt), timeoutMs, `Firebase AI Logic (${modelName})`);
      const text = result.response.text().trim();
      if (text.length > 0) {
        const ranOnDevice = result.response.inferenceSource === InferenceSource.ON_DEVICE;
        return ranOnDevice
          ? { text, modelUsed: NANO_LABEL, isFallback: true, engine: 'ON_DEVICE_NANO' }
          : { text, modelUsed: modelName, isFallback: false, engine: 'CLOUD_FLASH_FIREBASE' };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.info(`[VaultScribe] Firebase AI Logic (${modelName}) fallback/retry:`, msg);
    }
  }

  return dynamicCloudFallback(sanitizedPrompt, taskType, customQuestion);
}
