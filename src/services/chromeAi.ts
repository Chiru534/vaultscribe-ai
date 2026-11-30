/**
 * Read-only availability probe for Chrome's built-in Gemini Nano (Prompt API).
 * Inference itself never happens here: prompts run through Firebase AI Logic hybrid
 * inference (see firebase.ts). This module only answers "is the on-device model ready?"
 * so the app can avoid starting a multi-gigabyte download mid-request and can report
 * status in the Hardware Probe dialog. Supports the global `LanguageModel` API and the
 * legacy `window.ai.languageModel` shape.
 */

export type NanoAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

interface LanguageModelSession {
  prompt: (text: string) => Promise<string>;
  destroy: () => void;
}

interface LanguageModelFactory {
  availability?: (options?: unknown) => Promise<string>;
  capabilities?: () => Promise<{ available: string }>;
  create?: (options?: unknown) => Promise<LanguageModelSession>;
}

/**
 * Text-only English sessions. firebase.ts passes the same options to Firebase AI Logic,
 * so the probe and the real call always ask Chrome about the same kind of session.
 */
export const NANO_SESSION_OPTIONS: {
  expectedInputs: { type: 'text'; languages: string[] }[];
  expectedOutputs: { type: 'text'; languages: string[] }[];
} = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }]
};

function getFactory(): LanguageModelFactory | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    LanguageModel?: LanguageModelFactory;
    ai?: { languageModel?: LanguageModelFactory };
  };
  return g.LanguageModel ?? g.ai?.languageModel ?? null;
}

export function hasPromptApi(): boolean {
  return Boolean(getFactory()?.create);
}

export async function getNanoAvailability(): Promise<NanoAvailability> {
  const factory = getFactory();
  if (!factory?.create) return 'unavailable';
  try {
    if (factory.availability) {
      const status = await factory.availability(NANO_SESSION_OPTIONS);
      if (status === 'available' || status === 'downloadable' || status === 'downloading') return status;
      // Some Chrome builds report "readily" from older drafts
      return status === 'readily' ? 'available' : 'unavailable';
    }
    if (factory.capabilities) {
      const { available } = await factory.capabilities();
      if (available === 'readily') return 'available';
      if (available === 'after-download') return 'downloadable';
      return 'unavailable';
    }
  } catch {
    return 'unavailable';
  }
  return 'available';
}
