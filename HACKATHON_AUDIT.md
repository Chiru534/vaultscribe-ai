# Implementation notes

These notes map the [#BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/) requirements to the code in this repository and list what the project does not do. See [README.md](README.md) for setup and a feature overview.

## Requirements and where they are implemented

| Requirement | Implementation | Files |
| --- | --- | --- |
| Firebase AI Logic used at runtime | Every generative call goes through `getAI` and `getGenerativeModel` from `firebase/ai`. There is no other path to a generative model. | `src/services/firebase.ts`, `src/services/hybridRouter.ts` |
| Hybrid on-device and cloud inference | Air-gap on: `InferenceMode.ONLY_ON_DEVICE` (Gemini Nano in Chrome, raw note, no network). Air-gap off: `InferenceMode.ONLY_IN_CLOUD` with `gemini-3.5-flash-lite` (15 s timeout), then `InferenceMode.PREFER_IN_CLOUD` with `gemini-3.8-flash`, which falls back to on-device Gemini Nano. Cloud requests carry masked text only. | `src/services/firebase.ts`, `src/services/piiSanitizer.ts` |
| App Check | `initializeAppCheck` runs when `VITE_FIREBASE_RECAPTCHA_KEY` (reCAPTCHA v3 site key) or `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN` (debug token registered in the Firebase console) is set. Without either it is skipped. | `src/services/firebase.ts`, `.env.example` |
| Public repository with an open-source license | MIT license. | `LICENSE` |
| Hosted app | Deployed on Firebase Hosting at https://vaultscribe-ai-8428c.web.app | `firebase.json`, `.firebaserc` |

## Supporting pieces

| Piece | What it does | Files |
| --- | --- | --- |
| Local extractive engine | Term-frequency sentence scoring with no model. Used when Gemini Nano is not ready, and as the last resort when the cloud attempts fail. | `src/services/localAiEngine.ts` |
| PII masking | Rule-based detection in the browser. Replaces detected values with placeholders and restores them in the answer locally. | `src/services/piiSanitizer.ts` |
| Storage | Notes are kept in IndexedDB (database `VaultScribeDB`). Three sample notes are seeded on first run. | `src/services/vaultStorage.ts`, `src/services/sampleDossiers.ts` |
| Search | Cosine similarity over term-frequency vectors, computed in the browser. | `src/services/vectorSearch.ts` |
| Hardware Probe | Reports Prompt API / Gemini Nano status, WebGPU, storage, cores, memory and network state. | `src/services/hardwareProbe.ts`, `src/services/chromeAi.ts` |
| UI | Three-column workspace, Wire Diff, PII Inspector View, top bar counters. | `src/App.tsx`, `src/components/` |

## Request flow

1. Summary, Flashcards and Audit PII always run on the device.
2. A chat question or "Escalate to Gemini Flash" with air-gap on runs on the device with the raw note.
3. With air-gap off, the note, the question and the last 4 chat turns are masked, then sent through the two cloud attempts described above.
4. If the browser is offline, the cloud attempts are skipped.
5. Placeholders in the answer are replaced with the real values in the browser.

## Known limitations

- The masking is rule-based. It detects SSNs, emails, phone numbers, dollar amounts, labelled dates of birth, labelled record numbers, a short list of institutions from the sample notes, labelled names and titled names. A name with no title or label can be missed. Wire Diff shows the exact outgoing text so this can be checked before sending.
- Gemini Nano needs a recent desktop Chrome with the built-in model downloaded. In other browsers the on-device path uses the local extractive engine, which selects sentences from the note and does not generate new text.
- The tokens-saved counter starts from a preset baseline of 4,280 and adds real savings on top. The bill reduction figure is an estimate.
- Search is keyword-vector search, not embeddings. It matches shared terms, not meaning.
- There are no automated tests.
- Notes live only in one browser profile. There is no sync or server-side backup, and clearing site data deletes them.
- The project has not had a security review and makes no regulatory compliance claims.
