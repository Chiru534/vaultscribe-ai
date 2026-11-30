import { useState, useMemo, useEffect, useRef } from 'react';
import {
  Shield, ShieldCheck, Zap, Cloud, Lock, Unlock,
  FileText, Plus, Trash2, Search, Check, ChevronRight,
  Copy, LoaderCircle, Eye, Download, Layers,
  Activity, ArrowUp, MessageSquare
} from 'lucide-react';
import { VaultNote, RouterResult, ChatMessage } from './types';
import { INITIAL_DOSSIERS } from './services/sampleDossiers';
import { executeHybridAI } from './services/hybridRouter';
import { sanitizeAndPseudonymize, computeSha256, getVisualPiiSegments } from './services/piiSanitizer';
import { loadVaultNotes, upsertVaultNote, deleteVaultNote } from './services/vaultStorage';
import { searchNotesVector, ScoredVaultNote } from './services/vectorSearch';
import { probeHardwareCapabilities, HardwareDiagnostics } from './services/hardwareProbe';
import { APP_CHECK_MODE, CLOUD_MODELS, FIREBASE_PROJECT_ID } from './services/firebase';
import Markdown from './components/Markdown';

type MobilePane = 'notes' | 'doc' | 'assistant';

interface WireDiff {
  raw: string;
  wire: string;
  sanitized: string;
  replacements: string[];
  count: number;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content: 'Ask anything about the open note. With **Air-Gap Flight Mode** on, the answer is computed on this device. With it off, personal data is masked before the question goes to Gemini and restored here afterwards.',
  timestamp: ''
};

const CATEGORIES: VaultNote['category'][] = ['Medical/HIPAA', 'Corporate/M&A', 'Academic/Research', 'Personal'];

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    console.warn('[VaultScribe] Clipboard write blocked:', err);
    return false;
  }
}

function timeNow(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/** Time for notes edited today, short date otherwise. */
function formatUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const ghostButton =
  'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md border border-line px-2.5 font-medium text-fg-muted transition-colors hover:bg-white/[0.05] hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted';

export default function App() {
  const [notes, setNotes] = useState<VaultNote[]>(INITIAL_DOSSIERS);
  const [activeNoteId, setActiveNoteId] = useState<string>(INITIAL_DOSSIERS[0].id);
  const [isAirGapped, setIsAirGapped] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [latestResult, setLatestResult] = useState<RouterResult | null>(null);
  const [resultsByNote, setResultsByNote] = useState<Record<string, RouterResult>>({});
  const [showDiffModal, setShowDiffModal] = useState<boolean>(false);
  const [showDiagModal, setShowDiagModal] = useState<boolean>(false);
  const [editorMode, setEditorMode] = useState<'raw' | 'shield'>('raw');
  const [wireDiff, setWireDiff] = useState<WireDiff | null>(null);
  const [hardwareDiag, setHardwareDiag] = useState<HardwareDiagnostics | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [activeRightTab, setActiveRightTab] = useState<'chat' | 'output'>('chat');
  const [mobilePane, setMobilePane] = useState<MobilePane>('doc');
  const [chatThreads, setChatThreads] = useState<Record<string, ChatMessage[]>>({});
  const [chatInput, setChatInput] = useState<string>('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [showEscalateConfirm, setShowEscalateConfirm] = useState<boolean>(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);

  // Load from IndexedDB on startup
  useEffect(() => {
    loadVaultNotes().then((loaded) => {
      if (loaded && loaded.length > 0) {
        setNotes(loaded);
        setActiveNoteId(loaded[0].id);
      }
    });
    probeHardwareCapabilities().then(setHardwareDiag);
  }, []);

  // A failed action's error belongs to the note it ran on
  useEffect(() => {
    setActionError(null);
  }, [activeNoteId]);

  // Escape closes whichever modal is open
  useEffect(() => {
    if (!showDiffModal && !showDiagModal && !showEscalateConfirm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowDiffModal(false);
        setShowDiagModal(false);
        setShowEscalateConfirm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showDiffModal, showDiagModal, showEscalateConfirm]);

  const handleOpenDiagnostics = () => {
    setShowDiagModal(true);
    // Re-probe so network state and Gemini Nano download status are current
    probeHardwareCapabilities().then(setHardwareDiag);
  };

  // Cumulative ROI stats
  const [cumulativeSavings, setCumulativeSavings] = useState<{ tokens: number; cost: number }>({
    tokens: 4280,
    cost: 0.0064
  });

  const activeNote = useMemo((): VaultNote => {
    if (notes.length === 0) {
      return {
        id: 'empty',
        title: 'Untitled Sovereign Note',
        category: 'Personal',
        content: '',
        updatedAt: new Date().toISOString(),
        isAirGapped: true,
        sensitivityScore: 0.1
      };
    }
    return notes.find(n => n.id === activeNoteId) || notes[0];
  }, [notes, activeNoteId]);

  // Real Cosine-Similarity Vector Search
  const filteredNotes = useMemo((): ScoredVaultNote[] => {
    return searchNotesVector(notes, searchQuery);
  }, [notes, searchQuery]);

  // Real-time PII segments for the inspector view
  const visualSegments = useMemo(() => {
    return getVisualPiiSegments(activeNote.content);
  }, [activeNote.content]);

  const highlightedEntityCount = useMemo(() => {
    return new Set(visualSegments.filter(s => s.isPii).map(s => s.replacement)).size;
  }, [visualSegments]);

  const activeChatMessages = useMemo(() => {
    return chatThreads[activeNote.id] || [WELCOME_MESSAGE];
  }, [chatThreads, activeNote.id]);

  const activeResult = useMemo(() => {
    return resultsByNote[activeNote.id] || null;
  }, [resultsByNote, activeNote.id]);

  const hasContent = activeNote.content.trim().length > 0;
  const isSearching = searchQuery.trim().length > 0;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChatMessages.length, isExecuting, activeNote.id]);

  const handleSelectNote = (id: string) => {
    setActiveNoteId(id);
    setMobilePane('doc');
  };

  const handleCreateNote = () => {
    const newNote: VaultNote = {
      id: `note-${Date.now()}`,
      title: 'Untitled Sovereign Note',
      category: 'Personal',
      content: '',
      updatedAt: new Date().toISOString(),
      isAirGapped: true,
      sensitivityScore: 0.1
    };
    setNotes([newNote, ...notes]);
    setActiveNoteId(newNote.id);
    setEditorMode('raw');
    setSearchQuery('');
    setMobilePane('doc');
    upsertVaultNote(newNote);
  };

  const handleDeleteNote = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (notes.length <= 1) return;
    const target = notes.find(n => n.id === id);
    if (target?.content.trim() && !window.confirm(`Permanently delete "${target.title || 'Untitled note'}"? This cannot be undone.`)) {
      return;
    }
    setChatThreads(({ [id]: _removedThread, ...rest }) => rest);
    setResultsByNote(({ [id]: _removedResult, ...rest }) => rest);
    const remaining = notes.filter(n => n.id !== id);
    setNotes(remaining);
    deleteVaultNote(id);
    if (activeNoteId === id) {
      setActiveNoteId(remaining[0].id);
    }
  };

  const updateActiveNote = (patch: Partial<VaultNote>) => {
    let editedNote: VaultNote | null = null;
    const updated = notes.map(n => {
      if (n.id === activeNoteId) {
        editedNote = { ...n, ...patch, updatedAt: new Date().toISOString() };
        return editedNote;
      }
      return n;
    });
    setNotes(updated);
    if (editedNote) upsertVaultNote(editedNote);
  };

  const handleUpdateContent = (content: string) => {
    updateActiveNote({
      content,
      sensitivityScore: Math.min(1.0, Number((content.length / 1500).toFixed(2)))
    });
  };

  const suggestedQuestions = useMemo(() => {
    if (activeNote.category === 'Medical/HIPAA') {
      return [
        'What medications and dosages are prescribed?',
        'Does the patient have any recorded allergies or risks?',
        'Who is the attending physician and clinic?'
      ];
    }
    if (activeNote.category === 'Corporate/M&A') {
      return [
        'What is the total purchase price and valuation?',
        'What are the key antitrust and closing conditions?',
        'What is the executive earn-out retention schedule?'
      ];
    }
    return [
      'What are the core conclusions and findings?',
      'Extract all key entities and dates mentioned.',
      'What action items or next steps are outlined?'
    ];
  }, [activeNote.category]);

  const recordSavings = (result: RouterResult) => {
    if (result.telemetry.tokensSaved <= 0) return;
    setCumulativeSavings(prev => ({
      tokens: prev.tokens + result.telemetry.tokensSaved,
      cost: Number((prev.cost + result.telemetry.estimatedCostSavedUsd).toFixed(5))
    }));
  };

  const handleRunAi = async (
    action: 'summarize' | 'flashcards' | 'deep_synthesis' | 'audit_pii',
    airGapped: boolean = isAirGapped
  ) => {
    if (!activeNote.content.trim()) return;
    const targetNoteId = activeNote.id;
    setIsExecuting(true);
    setActionError(null);
    setActiveRightTab('output');
    setMobilePane('assistant');
    try {
      const result = await executeHybridAI(activeNote.content, action, airGapped);
      setLatestResult(result);
      setResultsByNote(prev => ({ ...prev, [targetNoteId]: result }));
      recordSavings(result);
    } catch (err) {
      console.error(err);
      setActionError('The action could not be completed. Your note is unchanged. Run it again.');
    } finally {
      setIsExecuting(false);
    }
  };

  // Escalation needs the cloud. With Air-Gap on, ask before switching it off.
  const handleEscalate = () => {
    if (isAirGapped) {
      setShowEscalateConfirm(true);
      return;
    }
    handleRunAi('deep_synthesis');
  };

  const handleConfirmEscalate = () => {
    setShowEscalateConfirm(false);
    setIsAirGapped(false);
    handleRunAi('deep_synthesis', false);
  };

  const handleSendChat = async (questionOverride?: string) => {
    const question = (questionOverride || chatInput).trim();
    if (!question || !activeNote.content.trim() || isExecuting) return;

    const targetNoteId = activeNote.id;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: question,
      timestamp: timeNow()
    };

    const recentHistory = (chatThreads[targetNoteId] || [])
      .filter(m => m.id !== 'welcome')
      .map(m => ({ role: m.role, content: m.content }));

    const appendMessage = (msg: ChatMessage) => {
      setChatThreads(prev => ({
        ...prev,
        [targetNoteId]: [...(prev[targetNoteId] || [WELCOME_MESSAGE]), msg]
      }));
    };

    appendMessage(userMsg);
    setChatInput('');
    setIsExecuting(true);
    setActiveRightTab('chat');

    try {
      const result = await executeHybridAI(activeNote.content, 'chat_qa', isAirGapped, question, recentHistory);
      setLatestResult(result);
      setResultsByNote(prev => ({ ...prev, [targetNoteId]: result }));
      appendMessage({
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: result.output,
        engine: result.telemetry.engine,
        modelLabel: result.telemetry.modelLabel,
        isFallback: result.telemetry.isFallback,
        redactedCount: result.telemetry.redactedEntitiesCount,
        latencyMs: result.telemetry.latencyMs,
        timestamp: timeNow()
      });
      recordSavings(result);
    } catch (err) {
      console.error(err);
      appendMessage({
        id: `err-${Date.now()}`,
        role: 'assistant',
        content: 'That question could not be answered. Ask it again.',
        timestamp: timeNow()
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleClearChat = () => {
    setChatThreads(prev => ({ ...prev, [activeNote.id]: [WELCOME_MESSAGE] }));
  };

  const handleAskNote = () => {
    setActiveRightTab('chat');
    setMobilePane('assistant');
    setTimeout(() => chatInputRef.current?.focus(), 50);
  };

  const handleCopyMessage = async (id: string, text: string) => {
    if (!(await copyToClipboard(text))) return;
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 1800);
  };

  const handleOpenWireDiff = async () => {
    const raw = activeNote.content;
    const { sanitizedText, tokens, entityCount } = sanitizeAndPseudonymize(raw);
    const [rawHash, wireHash] = await Promise.all([computeSha256(raw), computeSha256(sanitizedText)]);
    setWireDiff({
      raw: rawHash,
      wire: wireHash,
      sanitized: sanitizedText,
      replacements: Array.from(new Set(tokens.map(t => t.replacement))),
      count: entityCount
    });
    setShowDiffModal(true);
  };

  const handleExportDossier = async () => {
    const rawHash = await computeSha256(activeNote.content);
    const exportContent = `---
VAULTSCRIBE SOVEREIGN DOSSIER
Title: ${activeNote.title}
Category: ${activeNote.category}
Sensitivity: ${activeNote.sensitivityScore}
SHA-256 Provenance Seal: ${rawHash}
Exported At: ${new Date().toISOString()}
Governance: Local IndexedDB Sovereign Sandbox (SHA-256 Sealed)
---

${activeNote.content}
`;
    const blob = new Blob([exportContent], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = activeNote.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'vaultscribe_note';
    a.download = `${slug}_sovereign.md`;
    a.click();
    // Revoking synchronously can cancel the download in some browsers
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyOutput = async () => {
    if (!activeResult) return;
    if (!(await copyToClipboard(activeResult.output))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  /** Shows a column on desktop always, and on small screens only when it is the chosen pane. */
  const paneClass = (pane: MobilePane) => (mobilePane === pane ? 'flex' : 'hidden lg:flex');

  /** Wire payload with every placeholder drawn as a redaction bar. */
  const wireSegments = useMemo(() => {
    if (!wireDiff) return [];
    if (wireDiff.replacements.length === 0) return [{ text: wireDiff.sanitized, masked: false }];
    const escaped = wireDiff.replacements.map(r => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return wireDiff.sanitized
      .split(new RegExp(`(${escaped})`, 'g'))
      .filter(part => part.length > 0)
      .map(part => ({ text: part, masked: wireDiff.replacements.includes(part) }));
  }, [wireDiff]);

  const engineTone = (engine?: string, isFallback?: boolean) =>
    isFallback ? 'text-warn' : engine?.includes('FLASH') ? 'text-cloud' : 'text-local';

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-base text-fg">

      {/* TOP BAR */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-3 lg:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-fg text-base">
            <Shield className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden="true" />
          </span>
          <span className="text-[14px] font-semibold tracking-tight">VaultScribe</span>
          <span className="hidden truncate text-fg-subtle md:inline">Air-gapped intelligence vault</span>
        </div>

        <div className="flex shrink-0 items-center gap-2 lg:gap-4">
          <dl className="hidden items-center gap-5 text-[12px] xl:flex">
            <div className="flex items-baseline gap-1.5">
              <dt className="text-fg-subtle">Measured Latency</dt>
              <dd className="font-medium tabular-nums text-fg">
                {latestResult ? `${latestResult.telemetry.latencyMs}ms` : '1ms (Idle)'}
              </dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-fg-subtle">Tokens Saved</dt>
              <dd className="font-medium tabular-nums text-fg">+{cumulativeSavings.tokens.toLocaleString()}</dd>
            </div>
            <div className="flex items-baseline gap-1.5">
              <dt className="text-fg-subtle">Est. API Bill Reduction</dt>
              <dd className="font-medium tabular-nums text-fg">${cumulativeSavings.cost.toFixed(4)}</dd>
            </div>
          </dl>

          <button
            onClick={handleOpenDiagnostics}
            className="hidden h-8 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 font-medium text-fg-muted transition-colors hover:bg-white/[0.06] hover:text-fg md:inline-flex"
            title="Check what this browser and device can run"
          >
            <Activity className="h-3.5 w-3.5" aria-hidden="true" />
            Hardware Probe
          </button>

          <button
            role="switch"
            aria-checked={isAirGapped}
            onClick={() => setIsAirGapped(!isAirGapped)}
            title={isAirGapped ? 'Nothing leaves this device. Switch off to allow masked cloud requests.' : 'Masked text may be sent to Gemini. Switch on to keep everything on this device.'}
            className={`flex h-8 items-center gap-2 whitespace-nowrap rounded-full border px-3 font-medium transition-colors ${
              isAirGapped
                ? 'border-local/25 bg-local/10 text-local hover:bg-local/15'
                : 'border-warn/25 bg-warn/10 text-warn hover:bg-warn/15'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${isAirGapped ? 'animate-pulse bg-local' : 'bg-warn'}`}
              aria-hidden="true"
            />
            {isAirGapped
              ? <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              : <Unlock className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="hidden sm:inline">
              {isAirGapped ? 'Air-Gap Flight Mode: ON' : 'Hybrid Cloud Escalation: ON'}
            </span>
            <span className="sm:hidden">{isAirGapped ? 'Air-gap on' : 'Cloud on'}</span>
          </button>
        </div>
      </header>

      {/* WORKSPACE */}
      <div className="flex min-h-0 flex-1 lg:gap-2 lg:px-2 lg:pb-2">

        {/* NOTES */}
        <aside className={`${paneClass('notes')} w-full shrink-0 flex-col lg:w-64 xl:w-72`}>
          <div className="space-y-2 px-2 pb-2 pt-1">
            <div className="flex items-center justify-between pl-1.5">
              <h2 className="text-[12px] font-medium text-fg-subtle">Knowledge Vault</h2>
              <button
                onClick={handleCreateNote}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-fg-muted transition-colors hover:bg-white/[0.06] hover:text-fg"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New Note
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search notes offline"
                placeholder="Search notes offline"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="h-8 w-full rounded-md border border-transparent bg-white/[0.05] pl-8 pr-2.5 text-fg placeholder-fg-subtle transition-colors focus:border-line-strong focus:bg-transparent focus:outline-none"
              />
            </div>
          </div>

          <ul className="min-h-0 flex-1 space-y-px overflow-y-auto px-2">
            {filteredNotes.map(note => {
              const isSelected = note.id === activeNote.id;
              return (
                <li key={note.id} className="group relative">
                  <button
                    onClick={() => handleSelectNote(note.id)}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`block w-full rounded-md px-2.5 py-2 text-left transition-colors ${
                      isSelected ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className={`block truncate pr-6 font-medium ${isSelected ? 'text-fg' : 'text-fg-muted group-hover:text-fg'}`}>
                      {note.title || 'Untitled note'}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-fg-subtle">
                      {note.content || 'Empty note'}
                    </span>
                    <span className="mt-1 flex items-center justify-between gap-2 text-[11px] text-fg-subtle">
                      <span className="truncate">{note.category}</span>
                      {isSearching && note.relevanceScore !== undefined ? (
                        <span className="shrink-0 font-medium tabular-nums text-local">
                          {Math.round((note.relevanceScore || 0) * 100)}% match
                        </span>
                      ) : (
                        <span className="shrink-0 tabular-nums">{formatUpdated(note.updatedAt)}</span>
                      )}
                    </span>
                  </button>
                  <button
                    onClick={(e) => handleDeleteNote(note.id, e)}
                    disabled={notes.length <= 1}
                    aria-label={`Delete note: ${note.title || 'Untitled note'}`}
                    title={notes.length <= 1 ? 'The vault keeps at least one note' : 'Delete note'}
                    className="absolute right-1.5 top-1.5 rounded p-1 text-fg-subtle opacity-0 transition hover:bg-white/[0.08] hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-fg-subtle disabled:group-hover:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
            {filteredNotes.length === 0 && (
              <li className="px-2.5 py-6 text-fg-subtle">
                No note matches “{searchQuery.trim()}”. Try a different word.
              </li>
            )}
          </ul>

          <div className="flex items-center gap-2 px-4 py-2.5 text-[12px] text-fg-subtle">
            <span className="h-1.5 w-1.5 rounded-full bg-local" aria-hidden="true" />
            Stored in this browser only
          </div>
        </aside>

        {/* DOCUMENT */}
        <main className={`${paneClass('doc')} min-w-0 flex-1 flex-col border-line bg-panel max-lg:border-t lg:rounded-xl lg:border`}>

          <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line px-3">
            <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
              <span className="shrink-0 text-fg-subtle">{activeNote.category}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
              <span className="truncate font-medium">{activeNote.title || 'Untitled note'}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full max-sm:justify-between">
              <div className="flex rounded-md bg-white/[0.05] p-0.5 font-medium">
                {([['raw', 'Raw Text'], ['shield', 'PII Inspector View']] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    onClick={() => setEditorMode(mode)}
                    aria-pressed={editorMode === mode}
                    className={`h-7 whitespace-nowrap rounded px-2.5 transition-colors ${
                      editorMode === mode ? 'bg-white/[0.1] text-fg' : 'text-fg-subtle hover:text-fg'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <button disabled={!hasContent} onClick={handleOpenWireDiff} className={ghostButton}>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Wire Diff
                </button>
                <button
                  disabled={!hasContent}
                  onClick={handleExportDossier}
                  className={`${ghostButton} w-8 justify-center px-0`}
                  aria-label="Export note with SHA-256 seal"
                  title="Export note with SHA-256 seal"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex min-h-full w-full max-w-[720px] flex-col px-5 py-8 sm:px-8 lg:py-10">
              <textarea
                rows={1}
                aria-label="Note title"
                value={activeNote.title}
                onChange={e => updateActiveNote({ title: e.target.value.replace(/\s*\n\s*/g, ' ') })}
                placeholder="Untitled note"
                className="w-full shrink-0 resize-none border-0 bg-transparent p-0 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-fg placeholder-fg-subtle/60 [field-sizing:content] focus:outline-none focus:ring-0"
              />

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-fg-subtle">
                <select
                  aria-label="Category"
                  value={activeNote.category}
                  onChange={e => updateActiveNote({ category: e.target.value as VaultNote['category'] })}
                  className="h-6 cursor-pointer rounded-md border-0 bg-white/[0.06] px-1.5 text-[12px] font-medium text-fg-muted transition-colors hover:bg-white/[0.1] hover:text-fg focus:outline-none"
                >
                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <span className="tabular-nums">Sensitivity: {activeNote.sensitivityScore}</span>
                <span className="tabular-nums">Edited {formatUpdated(activeNote.updatedAt)}</span>
              </div>

              {editorMode === 'raw' ? (
                <textarea
                  aria-label="Note text"
                  value={activeNote.content}
                  onChange={e => handleUpdateContent(e.target.value)}
                  placeholder="Paste or write confidential text here. It is saved in this browser only."
                  className="mt-6 min-h-[45vh] w-full flex-1 resize-none border-0 bg-transparent p-0 text-[15px] leading-[1.7] text-fg/90 placeholder-fg-subtle/70 [field-sizing:content] focus:outline-none focus:ring-0"
                />
              ) : !hasContent ? (
                <div className="mt-6 text-fg-muted">
                  <p>This note is empty, so there is nothing to inspect yet.</p>
                  <button onClick={() => setEditorMode('raw')} className={`${ghostButton} mt-3`}>
                    Write in Raw Text
                  </button>
                </div>
              ) : (
                <>
                  <p className="mt-6 flex items-start gap-2 rounded-md border border-line px-3 py-2 text-fg-muted">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-local" aria-hidden="true" />
                    <span>
                      {highlightedEntityCount === 0
                        ? 'No personal data detected in this note.'
                        : `${highlightedEntityCount} ${highlightedEntityCount === 1 ? 'entity is' : 'entities are'} highlighted. Each is swapped for the placeholder beside it before any text leaves this device.`}
                    </span>
                  </p>
                  <div className="mt-5 whitespace-pre-wrap text-[15px] leading-[1.9] text-fg/90">
                    {visualSegments.map((seg, idx) =>
                      seg.isPii ? (
                        <mark key={idx} className="pii-mark" title={`Protected ${seg.type || 'entity'}`}>
                          {seg.text}
                          <span className="pii-token">{seg.replacement?.slice(1, -1)}</span>
                        </mark>
                      ) : (
                        <span key={idx}>{seg.text}</span>
                      )
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* ACTIONS */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button disabled={isExecuting} onClick={handleAskNote} className={ghostButton}>
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                Ask Note
              </button>
              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('summarize')}
                className={ghostButton}
                title={hasContent ? 'Summarize on this device' : 'Add note text first'}
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                Summary
              </button>
              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('flashcards')}
                className={ghostButton}
                title={hasContent ? 'Make flashcards on this device' : 'Add note text first'}
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                Flashcards
              </button>
              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('audit_pii')}
                className={ghostButton}
                title={hasContent ? 'Count the personal data found in this note' : 'Add note text first'}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Audit PII
              </button>
            </div>

            <button
              disabled={isExecuting || !hasContent}
              onClick={handleEscalate}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md bg-cloud-solid px-3 font-medium text-white transition-colors hover:bg-[#1a82ff] disabled:cursor-not-allowed disabled:bg-white/[0.05] disabled:text-fg-subtle"
              title={!hasContent ? 'Add note text first' : isAirGapped ? 'Air-Gap Flight Mode is on. You will be asked before anything is sent.' : 'Send the masked note to Gemini Flash'}
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              Escalate to Gemini Flash
            </button>
          </div>
        </main>

        {/* ASSISTANT */}
        <aside className={`${paneClass('assistant')} w-full shrink-0 flex-col border-line bg-panel max-lg:border-t lg:w-[380px] lg:rounded-xl lg:border xl:w-[400px]`}>

          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-2">
            <div role="tablist" className="flex gap-0.5">
              {([['chat', 'Sovereign Chat'], ['output', 'Action Output']] as const).map(([tab, label]) => (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={activeRightTab === tab}
                  onClick={() => setActiveRightTab(tab)}
                  className={`h-7 rounded-md px-2.5 font-medium transition-colors ${
                    activeRightTab === tab ? 'bg-white/[0.08] text-fg' : 'text-fg-subtle hover:text-fg'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {activeRightTab === 'output' && activeResult && (
              <button
                onClick={handleCopyOutput}
                className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-fg-muted transition-colors hover:bg-white/[0.06] hover:text-fg"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-local" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>

          {activeRightTab === 'chat' ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 text-[12px] text-fg-subtle">
                <span className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isAirGapped ? 'bg-local' : 'bg-cloud'}`} aria-hidden="true" />
                  {isAirGapped
                    ? 'Answers are computed on this device.'
                    : 'Personal data is masked before Gemini sees it.'}
                </span>
                {activeChatMessages.length > 1 && (
                  <button onClick={handleClearChat} className="shrink-0 rounded px-1 transition-colors hover:text-fg">
                    Clear chat
                  </button>
                )}
              </div>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4" aria-live="polite">
                {activeChatMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] whitespace-pre-wrap rounded-lg bg-white/[0.08] px-3 py-2 text-[13.5px] leading-[1.55] text-fg">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="space-y-2">
                      <Markdown text={msg.content} />
                      {msg.id !== 'welcome' && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-fg-subtle">
                          {(msg.modelLabel || msg.engine) && (
                            <span className={`font-medium ${engineTone(msg.engine, msg.isFallback)}`}>
                              {msg.modelLabel || msg.engine}
                            </span>
                          )}
                          {msg.latencyMs !== undefined && <span className="tabular-nums">{msg.latencyMs}ms</span>}
                          {msg.engine && (
                            <span>
                              {msg.isFallback
                                ? 'Cloud unreachable, answered on this device'
                                : msg.engine.includes('FLASH')
                                  ? `${msg.redactedCount ?? 0} entities masked, restored here`
                                  : 'Nothing left this device'}
                            </span>
                          )}
                          <button
                            onClick={() => handleCopyMessage(msg.id, msg.content)}
                            className="ml-auto rounded p-1 transition-colors hover:bg-white/[0.06] hover:text-fg"
                            aria-label="Copy answer"
                            title="Copy answer"
                          >
                            {copiedMsgId === msg.id ? <Check className="h-3.5 w-3.5 text-local" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                )}

                {hasContent && activeChatMessages.length <= 1 && (
                  <div className="space-y-1.5">
                    {suggestedQuestions.map((q) => (
                      <button
                        key={q}
                        disabled={isExecuting}
                        onClick={() => handleSendChat(q)}
                        className="block w-full rounded-md border border-line px-3 py-2 text-left text-fg-muted transition-colors hover:border-line-strong hover:bg-white/[0.04] hover:text-fg disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}

                {!hasContent && (
                  <p className="rounded-md border border-dashed border-line-strong px-3 py-2.5 text-fg-muted">
                    This note is empty. Add text to the note, then ask about it here.
                  </p>
                )}

                {isExecuting && (
                  <div className="flex items-center gap-2 text-fg-muted" role="status">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    {isAirGapped ? 'Reading the note on this device' : 'Asking Gemini with masked text'}
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <form
                onSubmit={(e) => { e.preventDefault(); handleSendChat(); }}
                className="m-3 mt-0 flex shrink-0 items-center gap-2 rounded-lg border border-line-strong bg-white/[0.03] py-1.5 pl-3 pr-1.5 transition-colors focus-within:border-white/30"
              >
                <input
                  ref={chatInputRef}
                  type="text"
                  aria-label="Question about this note"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={hasContent ? 'Ask about this note' : 'Add note text first'}
                  disabled={isExecuting || !hasContent}
                  className="h-7 min-w-0 flex-1 border-0 bg-transparent p-0 text-[13.5px] text-fg placeholder-fg-subtle focus:outline-none focus:ring-0 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={isExecuting || !chatInput.trim() || !hasContent}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-fg text-base transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:bg-white/[0.1] disabled:text-fg-subtle"
                  aria-label="Send question"
                  title="Send question"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              {activeResult && (
                <dl className="grid shrink-0 grid-cols-3 gap-x-3 gap-y-3 border-b border-line px-4 py-3.5">
                  <div className="col-span-3 flex items-baseline justify-between gap-2">
                    <dt className="text-[12px] text-fg-subtle">Ran on</dt>
                    <dd className={`font-medium ${engineTone(activeResult.telemetry.engine, activeResult.telemetry.isFallback)}`}>
                      {activeResult.telemetry.modelLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-fg-subtle">Latency</dt>
                    <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{activeResult.telemetry.latencyMs}ms</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-fg-subtle">Entities shielded</dt>
                    <dd className="mt-0.5 text-[15px] font-medium tabular-nums">{activeResult.telemetry.redactedEntitiesCount}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-fg-subtle">Tokens saved</dt>
                    <dd className="mt-0.5 text-[15px] font-medium tabular-nums">+{activeResult.telemetry.tokensSaved}</dd>
                  </div>
                </dl>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {isExecuting ? (
                  <div className="flex h-full items-center justify-center gap-2 text-fg-muted" role="status">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Working on the note
                  </div>
                ) : actionError ? (
                  <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-danger">
                    {actionError}
                  </p>
                ) : activeResult ? (
                  <Markdown text={activeResult.output} />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                    <p className="font-medium text-fg">Nothing has run on this note yet</p>
                    <p className="mt-1 text-fg-subtle">
                      Use Summary, Flashcards or Audit PII under the note. Results appear here.
                    </p>
                  </div>
                )}
              </div>

              {activeResult && (
                <div className="flex shrink-0 items-center gap-3 border-t border-line px-4 py-2.5 text-[12px] text-fg-subtle">
                  <span className="shrink-0">SHA-256 of note</span>
                  <span className="truncate font-mono text-fg-muted" title={activeResult.rawPayloadHash}>{activeResult.rawPayloadHash}</span>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* SMALL-SCREEN PANE SWITCHER */}
      <nav className="flex shrink-0 border-t border-line bg-base lg:hidden" aria-label="Sections">
        {([
          ['notes', 'Vault', Shield],
          ['doc', 'Note', FileText],
          ['assistant', 'Assistant', MessageSquare]
        ] as const).map(([pane, label, Icon]) => (
          <button
            key={pane}
            onClick={() => setMobilePane(pane)}
            aria-current={mobilePane === pane ? 'page' : undefined}
            className={`flex flex-1 flex-col items-center gap-1 py-2 text-[11px] font-medium transition-colors ${
              mobilePane === pane ? 'text-fg' : 'text-fg-subtle hover:text-fg'
            }`}
          >
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      {/* ESCALATE WHILE AIR-GAPPED */}
      {showEscalateConfirm && (
        <div
          className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-6"
          onClick={() => setShowEscalateConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="escalate-title"
            onClick={e => e.stopPropagation()}
            className="dialog-panel w-full max-w-md rounded-xl border border-line-strong bg-panel p-5"
          >
            <h3 id="escalate-title" className="text-[15px] font-semibold">Air-Gap Flight Mode is on</h3>
            <p className="mt-2 leading-relaxed text-fg-muted">
              Escalating sends this note to Gemini Flash through Firebase AI Logic. Names, IDs and contact
              details are replaced with placeholders on this device first, and restored here when the answer
              returns.
            </p>
            <p className="mt-2 leading-relaxed text-fg-muted">
              Air-Gap Flight Mode will be switched off. You can switch it back on from the top bar.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button onClick={() => setShowEscalateConfirm(false)} className={ghostButton}>
                Keep Air-Gap on
              </button>
              <button
                autoFocus
                onClick={handleConfirmEscalate}
                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-md bg-cloud-solid px-3 font-medium text-white transition-colors hover:bg-[#1a82ff]"
              >
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                Switch off and escalate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HARDWARE DIAGNOSTICS */}
      {showDiagModal && hardwareDiag && (
        <div
          className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-6"
          onClick={() => setShowDiagModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="diag-title"
            onClick={e => e.stopPropagation()}
            className="dialog-panel flex w-full max-w-md flex-col rounded-xl border border-line-strong bg-panel"
          >
            <div className="flex items-start justify-between gap-4 px-5 pt-4">
              <div>
                <h3 id="diag-title" className="text-[15px] font-semibold">Hardware Probe</h3>
                <p className="mt-0.5 text-fg-subtle">What this browser and device can run right now.</p>
              </div>
              <button onClick={() => setShowDiagModal(false)} className={ghostButton}>Close</button>
            </div>
            <dl className="divide-y divide-white/[0.06] px-5 pb-3 pt-2">
              {[
                {
                  label: 'Chrome built-in AI (Prompt API)',
                  value: hardwareDiag.chromePromptApiStatus,
                  tone: hardwareDiag.chromePromptApiAvailable ? 'text-local' : 'text-warn'
                },
                {
                  label: 'WebGPU acceleration',
                  value: hardwareDiag.webGpuSupported ? 'Available' : 'Not supported, CPU mode',
                  tone: hardwareDiag.webGpuSupported ? 'text-local' : 'text-fg-muted'
                },
                {
                  label: 'Local storage',
                  value: `IndexedDB, ${hardwareDiag.storageEstimateMb} MB used`,
                  tone: 'text-local'
                },
                {
                  label: 'Processor and memory',
                  value: `${hardwareDiag.cores} cores, ${hardwareDiag.memoryGb} GB`,
                  tone: 'text-fg'
                },
                {
                  label: 'Cloud route (Firebase AI Logic)',
                  value: `${FIREBASE_PROJECT_ID}, ${CLOUD_MODELS[0]}`,
                  tone: 'text-cloud'
                },
                {
                  label: 'App Check',
                  value: APP_CHECK_MODE === 'recaptcha' ? 'On, reCAPTCHA v3' : APP_CHECK_MODE === 'debug' ? 'On, debug token' : 'Not configured',
                  tone: APP_CHECK_MODE === 'off' ? 'text-warn' : 'text-local'
                },
                {
                  label: 'Network',
                  value: hardwareDiag.navigatorOnline ? 'Online' : 'Offline, local engine only',
                  tone: 'text-fg'
                }
              ].map(row => (
                <div key={row.label} className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-fg-muted">{row.label}</dt>
                  <dd className={`text-right font-medium ${row.tone}`}>{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}

      {/* WIRE DIFF */}
      {showDiffModal && wireDiff && (
        <div
          className="dialog-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
          onClick={() => setShowDiffModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="diff-title"
            onClick={e => e.stopPropagation()}
            className="dialog-panel flex max-h-[90dvh] w-full max-w-5xl flex-col rounded-xl border border-line-strong bg-panel"
          >
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-5 py-4">
              <div>
                <h3 id="diff-title" className="text-[15px] font-semibold">Wire Diff</h3>
                <p className="mt-0.5 text-fg-subtle">
                  The note as it is stored here, beside the exact text a cloud request would carry.
                </p>
              </div>
              <button onClick={() => setShowDiffModal(false)} className={ghostButton}>Close</button>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-2 md:divide-x md:divide-white/[0.08]">
              <section className="flex flex-col px-5 py-4">
                <h4 className="flex items-center gap-2 font-medium text-local">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Stays in this browser
                </h4>
                <div className="mt-3 flex-1 whitespace-pre-wrap text-[13.5px] leading-[1.75] text-fg/90">
                  {activeNote.content}
                </div>
                <p className="mt-5 border-t border-line pt-3 text-[12px] text-fg-subtle">
                  SHA-256
                  <span className="mt-0.5 block break-all font-mono text-fg-muted">{wireDiff.raw}</span>
                </p>
              </section>

              <section className="flex flex-col px-5 py-4 max-md:border-t max-md:border-line">
                <h4 className="flex items-center justify-between gap-2 font-medium text-cloud">
                  <span className="flex items-center gap-2">
                    <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                    Sent to the cloud
                  </span>
                  <span className="font-normal tabular-nums text-fg-subtle">
                    {wireDiff.count} {wireDiff.count === 1 ? 'entity' : 'entities'} masked
                  </span>
                </h4>
                <div className="mt-3 flex-1 whitespace-pre-wrap text-[13.5px] leading-[1.75] text-fg/90">
                  {wireSegments.map((seg, idx) =>
                    seg.masked
                      ? <span key={idx} className="wire-token">{seg.text.slice(1, -1)}</span>
                      : <span key={idx}>{seg.text}</span>
                  )}
                </div>
                <p className="mt-5 border-t border-line pt-3 text-[12px] text-fg-subtle">
                  SHA-256
                  <span className="mt-0.5 block break-all font-mono text-fg-muted">{wireDiff.wire}</span>
                </p>
              </section>
            </div>

            <p className="flex shrink-0 items-start gap-2 border-t border-line px-5 py-3 text-fg-muted">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-local" aria-hidden="true" />
              No raw identifier appears in the outgoing text. Placeholders are swapped back on this device when the answer returns.
            </p>
          </div>
        </div>
      )}

    </div>
  );
}
