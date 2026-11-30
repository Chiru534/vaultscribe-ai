export type TargetEngine = 'ON_DEVICE_NANO' | 'CLIENT_OFFLINE_WASM' | 'CLOUD_FLASH_FIREBASE';

export interface VaultNote {
  id: string;
  title: string;
  category: 'Medical/HIPAA' | 'Corporate/M&A' | 'Academic/Research' | 'Personal';
  content: string;
  updatedAt: string;
  isAirGapped: boolean;
  sensitivityScore: number;
}

export interface RedactionToken {
  original: string;
  replacement: string;
  type: 'NAME' | 'EMAIL' | 'PHONE' | 'SSN' | 'ID' | 'MEDICAL' | 'FINANCIAL';
}

export interface TelemetryReport {
  engine: TargetEngine;
  modelLabel: string;
  isFallback?: boolean;
  latencyMs: number;
  tokensProcessed: number;
  tokensSaved: number;
  estimatedCostSavedUsd: number;
  isAirGapped: boolean;
  redactedEntitiesCount: number;
  sha256Proof: string;
  timestamp: string;
}

export interface RouterResult {
  output: string;
  telemetry: TelemetryReport;
  rawPayloadHash: string;
  wirePayloadHash: string;
  tokens: RedactionToken[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  engine?: TargetEngine;
  modelLabel?: string;
  isFallback?: boolean;
  redactedCount?: number;
  latencyMs?: number;
  timestamp: string;
}
