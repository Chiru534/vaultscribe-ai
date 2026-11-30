# VaultScribe AI

VaultScribe AI is a notes workspace for confidential text such as clinical notes, deal documents and research. Notes are stored in the browser. Summaries, flashcards and PII audits run on the device. Chat questions can either stay on the device or go to a cloud Gemini model through Firebase AI Logic, and in the cloud case names and identifiers are replaced with placeholders before the request leaves the browser.

- Live app: https://vaultscribe-ai-8428c.web.app
- Hackathon: [#BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/)
- Platform: Web (Chrome)

The whole project was built during the submission period. The first commit is dated 20 November 2026.

## How it uses Firebase AI Logic

Firebase AI Logic hybrid inference (`src/services/firebase.ts`) is the only path to a generative model. The app uses three inference modes, chosen by the Air-Gap Flight Mode switch in the top bar.

| Situation | Inference mode | Model | What is sent |
| --- | --- | --- | --- |
| Air-gap on | `ONLY_ON_DEVICE` | Gemini Nano in Chrome | Nothing leaves the device. The raw note is used. |
| Air-gap off, first attempt | `ONLY_IN_CLOUD` | `gemini-3.5-flash-lite` (15 s timeout) | Masked note, masked question, last 4 chat turns (masked) |
| Air-gap off, second attempt | `PREFER_IN_CLOUD` | `gemini-3.8-flash`, falling back to on-device Gemini Nano | The same masked text |

```ts
import { getAI, getGenerativeModel, InferenceMode } from 'firebase/ai';

const ai = getAI(app);

// Air-gap on: Gemini Nano in the browser, no network request
const onDevice = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE });

// Air-gap off: cloud first, on-device Gemini Nano if the cloud call fails
const hybrid = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_IN_CLOUD,
  inCloudParams: { model: 'gemini-3.8-flash' },
});
```

Fallbacks:

- If Gemini Nano is not downloaded or ready, a local extractive engine (`src/services/localAiEngine.ts`) answers instead. It scores sentences by term frequency and uses no model, so the app works in any browser.
- If both cloud attempts fail, the same local extractive engine answers from the masked text.
- When the browser is offline, the cloud attempts are skipped.

Summary, Flashcards and Audit PII always run on the device, even with air-gap off. Only chat questions and "Escalate to Gemini Flash" can use the cloud.

App Check is initialised when `VITE_FIREBASE_RECAPTCHA_KEY` (a reCAPTCHA v3 site key) or `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN` (a debug token registered in the Firebase console) is set in `.env.local`. Without either, App Check is skipped.

## Features

- **Air-Gap Flight Mode.** A switch that keeps all inference on the device.
- **PII masking.** Rule-based detection in the browser replaces each detected value with a placeholder such as `[PERSON_6066]` or `[CLINICIAN_D2DC]`. Real values are restored in the answer locally.
- **Wire Diff.** A side-by-side dialog showing the stored note and the exact masked text a cloud request would carry, each with its SHA-256 hash (Web Crypto).
- **PII Inspector View.** Highlights the detected entities in the note together with their placeholders.
- **Local storage.** Notes are saved in the browser's IndexedDB (database `VaultScribeDB`). There is no server-side copy. Three sample notes are seeded on first run: a clinical consultation, an acquisition term sheet and research lab notes.
- **Search.** Client-side cosine similarity over term-frequency vectors (`src/services/vectorSearch.ts`), shown as a match percentage. This is keyword-vector search, not embeddings.
- **Top bar counters.** Latency of the last action measured with `performance.now()`, tokens saved, and an estimated API bill reduction. The tokens-saved counter starts from a preset baseline of 4,280 and adds real savings on top.
- **Hardware Probe.** A dialog reporting Prompt API / Gemini Nano status, WebGPU, storage used, cores and memory, the cloud model and the network state.
- **Responsive layout.** Below 1024px the three columns become Vault / Note / Assistant tabs.

## Privacy model and its limits

What the masking step (`src/services/piiSanitizer.ts`) detects:

- SSNs, email addresses, phone numbers and dollar amounts
- Dates of birth labelled `DOB` or `Date of Birth`
- Labelled record numbers (MRN, Lic #, Policy, Account)
- A short list of known institutions from the sample notes
- Labelled names ("Patient Name: ...", "Managing Director: ...")
- Titled names ("Dr. Marcus Reynolds", "Ms. Roe")

A later short form of the same person ("Dr. Reynolds", "Marcus Reynolds") maps to the same placeholder. The placeholder-to-value map stays in the browser.

Limits:

- The masking is rule-based. A name with no title or label can be missed. Wire Diff exists so you can read the exact outgoing text before relying on it.
- With air-gap on, the raw note is given to Gemini Nano. That model runs inside Chrome on the same device and no network request is made.
- Notes live in one browser profile. Clearing site data deletes them.
- This is a hackathon project. It has not been audited and makes no regulatory compliance claims.

## Run it locally

Requirements: Node.js and npm, a Firebase project with Firebase AI Logic enabled, and Chrome.

```bash
npm install
cp .env.example .env.local   # Windows cmd: copy .env.example .env.local
npm run dev
```

Open http://localhost:3000 in Chrome.

To build for production:

```bash
npm run build
```

## Trying Gemini Nano

On-device inference needs a recent desktop Chrome with the built-in Gemini Nano model downloaded. Open the Hardware Probe dialog in the top bar to see the Prompt API / Gemini Nano status on your machine. If the model is not available, the app uses the local extractive engine instead and everything else works the same way.

## Tech stack

- React 19, TypeScript, Vite 6
- Tailwind CSS 3, lucide-react icons
- Firebase JS SDK 13 (`firebase/app`, `firebase/ai`, `firebase/app-check`)
- Geist fonts bundled locally (no font CDN)
- Firebase Hosting

## License

MIT. See [LICENSE](LICENSE).
