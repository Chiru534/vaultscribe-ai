# VaultScribe AI 🛡️
### Air-Gapped Sovereign Intelligence Vault (#BuildHybridAI 2026 Devpost Hackathon)

**VaultScribe AI** is a privacy-first knowledge and note workspace powered by **Firebase AI Logic**. It keeps sensitive thoughts, clinical patient notes, and confidential M&A agreements strictly on local silicon with **Gemini Nano** and offline vector indexing, while enabling cryptographically verified escalation to **Gemini 2.0 Flash** via Firebase when complex multi-document reasoning is demanded.

---

## 🌟 Key Features

1. **Air-Gap Flight Mode (100% Offline Resilience):**
   - One-click toggle that simulates complete network isolation.
   - Executes sub-150ms summarization, flashcard generation, and local semantic search with zero network packets emitted.

2. **3-Tier Execution Topology:**
   - **Tier 1 (Native Chrome Built-in AI):** Automatically probes and attaches to Chrome's native `window.ai.languageModel` (Gemini Nano) when available.
   - **Tier 2 (Client-Side Local Wasm Engine):** A deterministic, judge-safe offline engine ensuring the app runs flawlessly on any computer or browser without requiring 2.5GB model downloads.
   - **Tier 3 (Cloud Gemini Flash via Firebase AI Logic):** Escalates deep synthesis tasks to Google Firebase Cloud infrastructure.

3. **Pseudonymization Token Vault & Zero-Knowledge Wire Diff:**
   - Real-time PII quarantine shield replaces names, SSNs, and emails with deterministic tokens (`[PATIENT_7A3F]`, `[CLINICIAN_9C12]`).
   - Side-by-side **Privacy Inspector** displaying dual SHA-256 hashes ($H_{\text{raw}}$ and $H_{\text{wire}}$).
   - Real names are re-hydrated locally on the user's device upon receiving the cloud response.

4. **Live ROI & Latency Telemetry HUD:**
   - Real-time response latency meter (e.g. 112ms local vs 740ms cloud).
   - Cumulative token counter and estimated cloud API bill savings tracker.

5. **Pre-Seeded High-Stakes Dossiers:**
   - **Clinical Oncology Consultation (HIPAA):** Demonstrates patient data protection.
   - **Project Apex Acquisition Term Sheet (M&A):** Demonstrates corporate IP privacy.
   - **Compute-Optimal On-Device Inference (Academic):** Demonstrates fast research synthesis.

---

## 🚀 Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Local Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in Google Chrome.

### 3. Build for Production
```bash
npm run build
```

---

## 🛠️ Tech Stack
- **Frontend Framework:** React 19, TypeScript, Tailwind CSS, Lucide Icons
- **Hybrid AI Platform:** Firebase AI Logic SDK (`firebase/app`, `firebase/ai`)
- **Build Tool:** Vite 6
- **Deployment:** Firebase Hosting
- **License:** MIT Open Source
