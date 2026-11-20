import { VaultNote } from '../types';

export const INITIAL_DOSSIERS: VaultNote[] = [
  {
    id: 'note-hipaa-001',
    title: 'Clinical Oncology Consultation — Patient #8841',
    category: 'Medical/HIPAA',
    updatedAt: new Date(Date.now() - 3600000 * 2).toISOString(),
    isAirGapped: true,
    sensitivityScore: 0.94,
    content: `PATIENT RECORD - RESTRICTED ACCESS (HIPAA TITLE II)
Patient Name: Eleanor Vance
DOB: 14-May-1978 (Age: 48) | SSN: 982-41-0921
Contact: eleanor.vance@pacifichealth.org | Mobile: +1 (415) 892-4190
Attending Physician: Dr. Marcus Reynolds, MD (Lic #CA-94021)
Hospital: Mount Zion Comprehensive Cancer Center, Room 402B

DIAGNOSTIC SUMMARY:
Patient presented with progressive cognitive fatigue and focal neurological symptoms.
MRI Brain with Gadolinium reveals a 3.2cm infiltrating mass in the left frontoparietal lobe, consistent with High-Grade Glioblastoma Multiforme (WHO Grade IV).
Pathology confirms IDH1 wild-type, MGMT promoter unmethylated.

TREATMENT PROTOCOL:
1. Temozolomide 150mg/m2 daily concurrent with 60 Gy localized radiotherapy.
2. Dexamethasone 4mg BID for cerebral edema reduction.
3. Levetiracetam 750mg BID for seizure prophylaxis.

CONFIDENTIAL NOTES:
Family history indicates early-onset Lynch syndrome. Patient requested second opinion review with Stanford Neurosurgical Oncology. Data must remain strictly on-premise under hospital air-gap compliance.`
  },
  {
    id: 'note-ma-002',
    title: 'Project Apex — Confidential Acquisition Term Sheet',
    category: 'Corporate/M&A',
    updatedAt: new Date(Date.now() - 3600000 * 5).toISOString(),
    isAirGapped: true,
    sensitivityScore: 0.88,
    content: `CONFIDENTIAL M&A PROPOSAL - STRICT NDA GOVERNED
Target Entity: Synthetix Neural Systems Ltd (UK Co. #09812451)
Lead Sponsor: Horizon Ventures Global | Managing Director: Sarah Jenkins
Contact: s.jenkins@horizonventures.vc | Direct Line: +1 (212) 555-0184
Lead Counsel: Sullivan & Sterling LLP | File Ref: APEX-2026-X

TRANSACTION STRUCTURE & VALUATION:
1. Aggregate Purchase Consideration: $142,000,000 USD via 70% cash and 30% Series C preferred equity.
2. IP Assets: 14 filed patents covering on-device neuromorphic edge models and quantized transformer execution.
3. Escrow & Indemnification: $14.2M (10%) held in escrow for 18 months post-closing at Barclays Private Bank.

CRITICAL CONTINGENCIES:
* Full retention agreement for Dr. Aris Thorne (Chief AI Scientist) with 4-year vesting schedule ($8M package).
* Department of Justice antitrust clearance required under Hart-Scott-Rodino filing.
* Any public leak of this memorandum voids the 60-day bilateral exclusivity period.`
  },
  {
    id: 'note-academic-003',
    title: 'Self-Supervised Multimodal Foundations — Lab Notes',
    category: 'Academic/Research',
    updatedAt: new Date(Date.now() - 3600000 * 24).toISOString(),
    isAirGapped: false,
    sensitivityScore: 0.35,
    content: `RESEARCH JOURNAL: COMPUTE-OPTIMAL ON-DEVICE INFERENCE
Lead Researcher: Alex Rivera (CS Theory Lab)
Affiliation: Institute for Advanced Intelligent Systems

HYPOTHESIS:
Sub-4-bit weight quantization combined with structured 2:4 sparsity allows a 3.2B parameter model (e.g. Gemini Nano architecture) to retain 96.4% MMLU reasoning benchmark parity while reducing KV-cache RAM requirements to under 1.2GB.

EMPIRICAL OBSERVATIONS:
- Latency across mobile NPU (Snapdragon 8 Gen 3) averages 42 tokens/sec.
- Browser execution via WebGPU FP16 kernels achieves 28 tokens/sec on Apple M-series chips.
- Scaling the context window beyond 4,096 tokens triggers thermal throttling on mobile test rigs.
- Hybrid handoff should be invoked whenever multi-document context exceeds 3,000 tokens.`
  }
];
