export interface HardwareDiagnostics {
  webGpuSupported: boolean;
  chromePromptApiAvailable: boolean;
  chromePromptApiStatus: string;
  storageEstimateMb: number;
  navigatorOnline: boolean;
  cores: number;
  memoryGb: number;
}

export async function probeHardwareCapabilities(): Promise<HardwareDiagnostics> {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 8 : 8;
  const memoryGb = typeof navigator !== 'undefined' && 'deviceMemory' in navigator 
    ? (navigator as unknown as { deviceMemory: number }).deviceMemory 
    : 16;

  // 1. WebGPU Probe
  let webGpuSupported = false;
  if (typeof navigator !== 'undefined' && 'gpu' in navigator) {
    try {
      const adapter = await (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }).gpu.requestAdapter();
      webGpuSupported = Boolean(adapter);
    } catch {
      webGpuSupported = false;
    }
  }

  // 2. Chrome Prompt API Probe
  let chromePromptApiAvailable = false;
  let chromePromptApiStatus = 'Unavailable in this browser build (requires Chrome Dev/Canary)';
  
  if (typeof window !== 'undefined') {
    const win = window as unknown as { ai?: { languageModel?: { capabilities?: () => Promise<{ available: string }> } } };
    if (win.ai?.languageModel) {
      chromePromptApiAvailable = true;
      try {
        if (win.ai.languageModel.capabilities) {
          const cap = await win.ai.languageModel.capabilities();
          chromePromptApiStatus = `Detected (Status: ${cap.available})`;
        } else {
          chromePromptApiStatus = 'Detected (API present)';
        }
      } catch {
        chromePromptApiStatus = 'Detected (Capabilities probe failed)';
      }
    }
  }

  // 3. Storage Quota
  let storageEstimateMb = 0;
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      storageEstimateMb = Math.round((estimate.usage || 0) / (1024 * 1024));
    } catch {
      storageEstimateMb = 0;
    }
  }

  return {
    webGpuSupported,
    chromePromptApiAvailable,
    chromePromptApiStatus,
    storageEstimateMb,
    navigatorOnline: isOnline,
    cores,
    memoryGb
  };
}
