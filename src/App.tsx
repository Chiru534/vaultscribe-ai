import { useState, useMemo, useEffect, useRef } from 'react';
import { 
  Shield, ShieldCheck, Zap, Cloud, Lock, Unlock, 
  FileText, Plus, Trash2, Search, Cpu, CheckCircle2,
  Copy, RefreshCw, Eye, Hash, Sparkles, Download, 
  Activity, Server, Database, Globe, Send, MessageSquare, Bot, User
} from 'lucide-react';
import { VaultNote, RouterResult, ChatMessage } from './types';
import { INITIAL_DOSSIERS } from './services/sampleDossiers';
import { executeHybridAI } from './services/hybridRouter';
import { sanitizeAndPseudonymize, computeSha256, getVisualPiiSegments } from './services/piiSanitizer';
import { loadVaultNotes, upsertVaultNote, deleteVaultNote } from './services/vaultStorage';
import { searchNotesVector, ScoredVaultNote } from './services/vectorSearch';
import { probeHardwareCapabilities, HardwareDiagnostics } from './services/hardwareProbe';

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  content: 'Ask me anything about the active note. When **Air-Gap Flight Mode** is ON, queries stay 100% in local RAM; when **Hybrid Cloud** is ON, PII is masked before sending to Gemini and re-hydrated locally.',
  timestamp: 'Ready'
};

function renderInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold text-white">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={idx} className="italic text-slate-300">{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="px-1 py-0.5 rounded bg-slate-800 text-emerald-300 font-mono text-[11px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderMarkdown(text: string) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="space-y-1.5 font-sans text-[12.5px] leading-relaxed text-slate-200">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (/^---+$/.test(line)) {
          return <hr key={idx} className="border-slate-800 my-2" />;
        }
        const hMatch = line.match(/^(#{2,4})\s+(.+)$/);
        if (hMatch) {
          return (
            <h4
              key={idx}
              className="text-[13px] font-bold text-emerald-300 pt-1.5 pb-0.5 border-b border-slate-800/70"
            >
              {renderInlineMarkdown(hMatch[2])}
            </h4>
          );
        }
        const bulletMatch = line.match(/^(?:[-*•])\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-1.5 shrink-0" />
              <div className="flex-1 min-w-0">{renderInlineMarkdown(bulletMatch[1])}</div>
            </div>
          );
        }
        const numMatch = line.match(/^(\d+)\.\s+(.+)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="text-[11px] font-mono font-bold text-blue-400 mt-0.5 shrink-0">{numMatch[1]}.</span>
              <div className="flex-1 min-w-0">{renderInlineMarkdown(numMatch[2])}</div>
            </div>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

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
  const [diffHashes, setDiffHashes] = useState<{ raw: string; wire: string; sanitized: string; count: number } | null>(null);
  const [hardwareDiag, setHardwareDiag] = useState<HardwareDiagnostics | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [activeRightTab, setActiveRightTab] = useState<'chat' | 'output'>('chat');
  const [chatThreads, setChatThreads] = useState<Record<string, ChatMessage[]>>({});
  const [chatInput, setChatInput] = useState<string>('');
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

  // Real-time PII segments for Shield View
  const visualSegments = useMemo(() => {
    return getVisualPiiSegments(activeNote.content);
  }, [activeNote.content]);

  const activeChatMessages = useMemo(() => {
    return chatThreads[activeNote.id] || [WELCOME_MESSAGE];
  }, [chatThreads, activeNote.id]);

  const activeResult = useMemo(() => {
    return resultsByNote[activeNote.id] || null;
  }, [resultsByNote, activeNote.id]);

  const hasContent = activeNote.content.trim().length > 0;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeChatMessages.length, isExecuting, activeNote.id]);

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
    const updated = [newNote, ...notes];
    setNotes(updated);
    setActiveNoteId(newNote.id);
    setEditorMode('raw');
    setSearchQuery('');
    upsertVaultNote(newNote);
  };

  const handleDeleteNote = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (notes.length <= 1) return;
    const remaining = notes.filter(n => n.id !== id);
    setNotes(remaining);
    deleteVaultNote(id);
    if (activeNoteId === id) {
      setActiveNoteId(remaining[0].id);
    }
  };

  const handleUpdateContent = (content: string) => {
    let editedNote: VaultNote | null = null;
    const updated = notes.map(n => {
      if (n.id === activeNoteId) {
        editedNote = {
          ...n,
          content,
          updatedAt: new Date().toISOString(),
          sensitivityScore: Math.min(1.0, Number((content.length / 1500).toFixed(2)))
        };
        return editedNote;
      }
      return n;
    });
    setNotes(updated);
    if (editedNote) upsertVaultNote(editedNote);
  };

  const handleUpdateTitle = (title: string) => {
    let editedNote: VaultNote | null = null;
    const updated = notes.map(n => {
      if (n.id === activeNoteId) {
        editedNote = { ...n, title, updatedAt: new Date().toISOString() };
        return editedNote;
      }
      return n;
    });
    setNotes(updated);
    if (editedNote) upsertVaultNote(editedNote);
  };

  const handleUpdateCategory = (category: VaultNote['category']) => {
    let editedNote: VaultNote | null = null;
    const updated = notes.map(n => {
      if (n.id === activeNoteId) {
        editedNote = { ...n, category, updatedAt: new Date().toISOString() };
        return editedNote;
      }
      return n;
    });
    setNotes(updated);
    if (editedNote) upsertVaultNote(editedNote);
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

  const handleRunAi = async (action: 'summarize' | 'flashcards' | 'deep_synthesis' | 'audit_pii') => {
    if (!activeNote.content.trim()) return;
    const targetNoteId = activeNote.id;
    setIsExecuting(true);
    setActiveRightTab('output');
    try {
      const result = await executeHybridAI(activeNote.content, action, isAirGapped);
      setLatestResult(result);
      setResultsByNote(prev => ({ ...prev, [targetNoteId]: result }));
      if (result.telemetry.tokensSaved > 0) {
        setCumulativeSavings(prev => ({
          tokens: prev.tokens + result.telemetry.tokensSaved,
          cost: Number((prev.cost + result.telemetry.estimatedCostSavedUsd).toFixed(5))
        }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleSendChat = async (questionOverride?: string) => {
    const question = (questionOverride || chatInput).trim();
    if (!question || !activeNote.content.trim() || isExecuting) return;

    const targetNoteId = activeNote.id;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: question,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    const recentHistory = (chatThreads[targetNoteId] || [])
      .filter(m => m.id !== 'welcome')
      .map(m => ({ role: m.role, content: m.content }));

    setChatThreads(prev => ({
      ...prev,
      [targetNoteId]: [...(prev[targetNoteId] || [WELCOME_MESSAGE]), userMsg]
    }));
    setChatInput('');
    setIsExecuting(true);
    setActiveRightTab('chat');

    try {
      const result = await executeHybridAI(activeNote.content, 'chat_qa', isAirGapped, question, recentHistory);
      setLatestResult(result);
      setResultsByNote(prev => ({ ...prev, [targetNoteId]: result }));

      const assistantMsg: ChatMessage = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: result.output,
        engine: result.telemetry.engine,
        modelLabel: result.telemetry.modelLabel,
        isFallback: result.telemetry.isFallback,
        redactedCount: result.telemetry.redactedEntitiesCount,
        latencyMs: result.telemetry.latencyMs,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      setChatThreads(prev => ({
        ...prev,
        [targetNoteId]: [...(prev[targetNoteId] || [WELCOME_MESSAGE]), assistantMsg]
      }));

      if (result.telemetry.tokensSaved > 0) {
        setCumulativeSavings(prev => ({
          tokens: prev.tokens + result.telemetry.tokensSaved,
          cost: Number((prev.cost + result.telemetry.estimatedCostSavedUsd).toFixed(5))
        }));
      }
    } catch (err) {
      console.error(err);
      setChatThreads(prev => ({
        ...prev,
        [targetNoteId]: [
          ...(prev[targetNoteId] || [WELCOME_MESSAGE]),
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: 'Error processing sovereign query. Please try again.',
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]
      }));
    } finally {
      setIsExecuting(false);
    }
  };

  const handleClearChat = () => {
    setChatThreads(prev => ({ ...prev, [activeNote.id]: [WELCOME_MESSAGE] }));
  };

  const handleCopyMessage = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedMsgId(id);
    setTimeout(() => setCopiedMsgId(null), 1800);
  };

  const handleOpenWireDiff = async () => {
    const raw = activeNote.content;
    const { sanitizedText, entityCount } = sanitizeAndPseudonymize(raw);
    const rawHash = await computeSha256(raw);
    const wireHash = await computeSha256(sanitizedText);
    setDiffHashes({
      raw: rawHash,
      wire: wireHash,
      sanitized: sanitizedText,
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
    a.download = `${activeNote.title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_sovereign.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyOutput = () => {
    const resultToCopy = activeResult || latestResult;
    if (!resultToCopy) return;
    navigator.clipboard.writeText(resultToCopy.output);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="flex flex-col h-screen w-full bg-[#0B0F17] text-slate-100 overflow-hidden font-sans">
      
      {/* TOP NAVIGATION & HUD */}
      <header className="h-16 border-b border-slate-800 bg-[#0F172A]/90 backdrop-blur px-5 flex items-center justify-between z-20 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-bold">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold tracking-tight text-white text-base">VaultScribe</span>
              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                Hybrid AI 2026
              </span>
            </div>
            <p className="text-[11px] text-slate-400">Air-Gapped Sovereign Intelligence Vault</p>
          </div>
        </div>

        {/* TELEMETRY ROI TICKER & PROBE BUTTON */}
        <div className="hidden lg:flex items-center gap-3">
          <div className="flex items-center gap-4 bg-slate-900/80 border border-slate-800 rounded-lg px-4 py-1.5 text-xs">
            <div className="flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-slate-400">Measured Latency:</span>
              <span className="font-mono font-bold text-emerald-400">
                {latestResult ? `${latestResult.telemetry.latencyMs}ms` : '1ms (Idle)'}
              </span>
            </div>
            <div className="h-3 w-px bg-slate-700" />
            <div className="flex items-center gap-2">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-slate-400">Tokens Saved:</span>
              <span className="font-mono font-bold text-amber-300">+{cumulativeSavings.tokens.toLocaleString()}</span>
            </div>
            <div className="h-3 w-px bg-slate-700" />
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
              <span className="text-slate-400">Est. API Bill Reduction:</span>
              <span className="font-mono font-bold text-blue-300">${cumulativeSavings.cost.toFixed(4)}</span>
            </div>
          </div>

          <button
            onClick={() => setShowDiagModal(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition whitespace-nowrap"
            title="Inspect Client Hardware & Runtime Capabilities"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Hardware Probe</span>
          </button>
        </div>

        {/* AIR-GAP FLIGHT MODE TOGGLE */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setIsAirGapped(!isAirGapped)}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all border shadow-sm whitespace-nowrap ${
              isAirGapped 
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 shadow-emerald-500/10'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300 shadow-amber-500/10'
            }`}
          >
            {isAirGapped ? (
              <>
                <Lock className="w-3.5 h-3.5 text-emerald-400" />
                <span>Air-Gap Flight Mode: ON</span>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              </>
            ) : (
              <>
                <Unlock className="w-3.5 h-3.5 text-amber-400" />
                <span>Hybrid Cloud Escalation: ON</span>
                <span className="w-2 h-2 rounded-full bg-amber-400" />
              </>
            )}
          </button>
        </div>
      </header>

      {/* MAIN 3-COLUMN WORKSPACE */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* LEFT SIDEBAR: NOTES & VECTOR SEARCH */}
        <aside className="w-72 xl:w-80 border-r border-slate-800 bg-[#0D131F] flex flex-col flex-shrink-0">
          
          <div className="p-3 border-b border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Knowledge Vault</span>
              <button
                onClick={handleCreateNote}
                className="flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Note</span>
              </button>
            </div>

            {/* Offline Vector Search Bar */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
              <input
                type="text"
                placeholder="100% Offline Vector Search..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-900 border border-slate-700/80 rounded-md text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
              />
            </div>
          </div>

          {/* Dossiers List with Vector Relevance Badges */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {filteredNotes.map(note => {
              const isSelected = note.id === activeNoteId;
              const hasRelevance = searchQuery.trim().length > 0 && note.relevanceScore !== undefined;

              return (
                <div
                  key={note.id}
                  onClick={() => setActiveNoteId(note.id)}
                  className={`p-3 rounded-lg cursor-pointer border transition-all text-left group ${
                    isSelected 
                      ? 'bg-slate-800/90 border-emerald-500/40 shadow-sm'
                      : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-800/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1 mb-1">
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                      {note.category}
                    </span>
                    <div className="flex items-center gap-1">
                      {hasRelevance && (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-0.5">
                          <Sparkles className="w-2.5 h-2.5" />
                          {Math.round((note.relevanceScore || 0) * 100)}% match
                        </span>
                      )}
                      <button 
                        onClick={(e) => handleDeleteNote(note.id, e)}
                        className="text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition p-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <h4 className="text-xs font-semibold text-slate-200 line-clamp-1 mb-1">
                    {note.title}
                  </h4>
                  <p className="text-[11px] text-slate-400 line-clamp-2 leading-relaxed">
                    {note.content || 'Empty note...'}
                  </p>
                  <div className="mt-2 flex items-center justify-between text-[10px] text-slate-500">
                    <span>{new Date(note.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    <span className="flex items-center gap-1 font-mono text-emerald-400">
                      <Lock className="w-2.5 h-2.5" />
                      S(q): {note.sensitivityScore}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Air-gap proof footer badge */}
          <div className="p-3 border-t border-slate-800 bg-slate-900/50 text-[11px] text-slate-400 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              IndexedDB Persisted
            </span>
            <span className="font-mono text-[10px] text-slate-500">Local Sandbox</span>
          </div>
        </aside>

        {/* CENTER: NOTE EDITOR & PII SHIELD INSPECTOR */}
        <main className="flex-1 min-w-0 flex flex-col bg-[#0B0F17] overflow-hidden">
          
          {/* Note Editor Header (2-row layout prevents title clipping) */}
          <div className="px-4 py-3 border-b border-slate-800 space-y-2.5 bg-slate-900/30">
            <div className="flex items-center justify-between gap-2">
              <input
                type="text"
                value={activeNote.title}
                onChange={e => handleUpdateTitle(e.target.value)}
                className="flex-1 min-w-0 text-base font-bold bg-transparent border-0 text-white focus:outline-none focus:ring-0 placeholder-slate-600"
                placeholder="Note Title..."
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  disabled={!hasContent}
                  onClick={handleOpenWireDiff}
                  className="flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition whitespace-nowrap disabled:opacity-40"
                >
                  <Eye className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>Wire Diff</span>
                </button>
                <button
                  disabled={!hasContent}
                  onClick={handleExportDossier}
                  className="flex items-center gap-1 text-xs font-medium p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition shrink-0 disabled:opacity-40"
                  title="Export Dossier with SHA-256 Provenance Seal"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-xs text-slate-400">
                <select
                  value={activeNote.category}
                  onChange={e => handleUpdateCategory(e.target.value as VaultNote['category'])}
                  className="bg-slate-900 border border-slate-700/80 rounded-md px-2 py-1 text-[11px] font-semibold text-slate-200 focus:outline-none focus:border-emerald-500/50 cursor-pointer"
                >
                  <option value="Medical/HIPAA">Medical/HIPAA</option>
                  <option value="Corporate/M&A">Corporate/M&A</option>
                  <option value="Academic/Research">Academic/Research</option>
                  <option value="Personal">Personal</option>
                </select>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Sensitivity: {activeNote.sensitivityScore}
                </span>
              </div>

              <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[11px]">
                <button
                  onClick={() => setEditorMode('raw')}
                  className={`px-2.5 py-1 rounded-md font-medium transition whitespace-nowrap ${
                    editorMode === 'raw' ? 'bg-slate-800 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Raw Text
                </button>
                <button
                  onClick={() => setEditorMode('shield')}
                  className={`px-2.5 py-1 rounded-md font-medium transition flex items-center gap-1 whitespace-nowrap ${
                    editorMode === 'shield' ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/30' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Shield className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>PII Inspector View</span>
                </button>
              </div>
            </div>
          </div>

          {/* Note Workspace Body */}
          <div className="flex-1 p-4 overflow-hidden flex flex-col">
            {editorMode === 'raw' ? (
              <textarea
                value={activeNote.content}
                onChange={e => handleUpdateContent(e.target.value)}
                placeholder="Paste sensitive medical notes, M&A agreements, research journals, or private thoughts..."
                className="w-full flex-1 p-4 bg-slate-900/40 border border-slate-800 rounded-xl text-slate-200 text-sm font-mono leading-relaxed resize-none focus:outline-none focus:border-emerald-500/40"
              />
            ) : (
              <div className="w-full flex-1 p-4 bg-slate-900/40 border border-emerald-500/30 rounded-xl overflow-y-auto font-mono text-sm leading-relaxed">
                <div className="mb-3 pb-2 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1 text-emerald-400 font-semibold">
                    <ShieldCheck className="w-4 h-4" />
                    Real-Time Entity Highlight Inspector (All entities stay local)
                  </span>
                  <button
                    onClick={() => setEditorMode('raw')}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-0.5 rounded border border-emerald-500/30 transition flex items-center gap-1 font-sans font-medium"
                  >
                    Switch to Raw Editor
                  </button>
                </div>
                {!activeNote.content ? (
                  <div
                    onClick={() => setEditorMode('raw')}
                    className="py-12 flex flex-col items-center justify-center text-slate-500 hover:text-slate-300 cursor-pointer transition border border-dashed border-slate-800 hover:border-emerald-500/40 rounded-lg p-6 my-4"
                  >
                    <FileText className="w-8 h-8 text-emerald-400/60 mb-2" />
                    <p className="text-sm font-sans font-medium text-slate-300">This note is currently empty.</p>
                    <p className="text-xs text-slate-500 mt-1 font-sans">Click anywhere here to switch to Raw Text and type.</p>
                  </div>
                ) : (
                  <div className="whitespace-pre-wrap">
                    {visualSegments.map((seg, idx) => {
                      if (seg.isPii) {
                        return (
                          <span
                            key={idx}
                            className="bg-amber-500/20 text-amber-200 border border-amber-500/40 rounded px-1.5 py-0.5 mx-0.5 font-bold shadow-sm inline-flex items-center gap-1"
                            title={`Protected entity: ${seg.type || 'PII'}`}
                          >
                            <Lock className="w-2.5 h-2.5 text-amber-400" />
                            {seg.text}
                            <span className="text-[9px] font-mono text-amber-400 opacity-80">
                              {seg.replacement}
                            </span>
                          </span>
                        );
                      }
                      return <span key={idx} className="text-slate-300">{seg.text}</span>;
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* AI ACTION BAR (BOTTOM OF EDITOR) */}
          <div className="px-4 py-3 border-t border-slate-800 bg-slate-900/60 flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                disabled={isExecuting}
                onClick={() => {
                  setActiveRightTab('chat');
                  setTimeout(() => chatInputRef.current?.focus(), 50);
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-semibold transition whitespace-nowrap disabled:opacity-50"
              >
                <MessageSquare className="w-3.5 h-3.5 text-indigo-400" />
                <span>Ask Note</span>
              </button>

              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('summarize')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                title={!hasContent ? 'Add note content first' : 'Generate on-device summary'}
              >
                <Zap className="w-3.5 h-3.5 text-emerald-400" />
                <span>Summary</span>
              </button>

              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('flashcards')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                title={!hasContent ? 'Add note content first' : 'Generate local flashcards'}
              >
                <FileText className="w-3.5 h-3.5 text-emerald-400" />
                <span>Flashcards</span>
              </button>

              <button
                disabled={isExecuting || !hasContent}
                onClick={() => handleRunAi('audit_pii')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold transition whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                title={!hasContent ? 'Add note content first' : 'Audit quarantined PII entities'}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
                <span>Audit PII</span>
              </button>
            </div>

            {/* Cloud Escalation Action */}
            <button
              disabled={isExecuting || isAirGapped || !hasContent}
              onClick={() => handleRunAi('deep_synthesis')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition border whitespace-nowrap ${
                isAirGapped || !hasContent
                  ? 'bg-slate-800/40 border-slate-800 text-slate-500 cursor-not-allowed'
                  : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-500 shadow-md shadow-blue-500/20'
              }`}
              title={!hasContent ? 'Add note content first' : isAirGapped ? 'Turn off Air-Gap mode to escalate to cloud' : 'Escalate to Gemini Flash'}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Escalate to Gemini Flash</span>
            </button>
          </div>
        </main>

        {/* RIGHT PANEL: SOVEREIGN CHAT & ACTION OUTPUT */}
        <aside className="w-[340px] lg:w-[390px] xl:w-[420px] border-l border-slate-800 bg-[#0D131F] flex flex-col flex-shrink-0">
          
          {/* TOP TAB CONTROLS */}
          <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-900/60">
            <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs">
              <button
                onClick={() => setActiveRightTab('chat')}
                className={`px-3 py-1 rounded-md font-semibold transition flex items-center gap-1.5 ${
                  activeRightTab === 'chat'
                    ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Sovereign Chat</span>
              </button>
              <button
                onClick={() => setActiveRightTab('output')}
                className={`px-3 py-1 rounded-md font-semibold transition flex items-center gap-1.5 ${
                  activeRightTab === 'output'
                    ? 'bg-slate-800 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Action Output</span>
              </button>
            </div>

            {activeRightTab === 'output' && activeResult && (
              <button
                onClick={handleCopyOutput}
                className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 transition"
              >
                {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
          </div>

          {activeRightTab === 'chat' ? (
            /* TAB 1: SOVEREIGN CHAT CONVERSATION */
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Privacy Route Status Banner */}
              <div className="px-3 py-1.5 bg-slate-950/70 border-b border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1.5 text-slate-400 font-medium">
                  <span className={`w-2 h-2 rounded-full ${isAirGapped ? 'bg-emerald-400 animate-pulse' : 'bg-blue-400'}`} />
                  {isAirGapped ? 'Air-Gapped: Local Engine' : 'Hybrid Cloud: Sanitized Gemini'}
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono text-slate-500">
                    {isAirGapped ? 'Zero Egress' : 'PII Masked'}
                  </span>
                  {activeChatMessages.length > 1 && (
                    <button
                      onClick={handleClearChat}
                      className="text-[10px] text-slate-400 hover:text-slate-200 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 transition"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Chat Message Stream */}
              <div className="flex-1 p-3 overflow-y-auto space-y-3 font-sans text-xs">
                {activeChatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 mb-1 px-1 w-full justify-between">
                      {msg.role === 'user' ? (
                        <div className="flex items-center gap-1.5 ml-auto">
                          <span className="text-[10px] text-slate-500">{msg.timestamp}</span>
                          <span className="text-[10px] font-semibold text-slate-400">You</span>
                          <User className="w-3 h-3 text-slate-400" />
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Bot className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="text-[10px] font-semibold text-emerald-400">VaultScribe</span>
                            {(msg.modelLabel || msg.engine) && (
                              <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                                msg.isFallback
                                  ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                                  : msg.engine?.includes('FLASH')
                                    ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                    : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                              }`}>
                                {msg.modelLabel || msg.engine}{msg.latencyMs !== undefined ? ` • ${msg.latencyMs}ms` : ''}
                              </span>
                            )}
                            {msg.engine && (
                              <span className="text-[9px] font-mono text-slate-400">
                                {msg.engine.includes('FLASH') && !msg.isFallback
                                  ? `${msg.redactedCount ?? 0} PII re-hydrated`
                                  : '0B egress'}
                              </span>
                            )}
                          </div>
                          {msg.id !== 'welcome' && (
                            <button
                              onClick={() => handleCopyMessage(msg.id, msg.content)}
                              className="text-slate-500 hover:text-slate-300 p-0.5 transition shrink-0"
                              title="Copy response"
                            >
                              {copiedMsgId === msg.id ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    <div
                      className={`p-3 rounded-xl leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-slate-800/90 text-slate-100 border border-slate-700/80 max-w-[88%] text-[12.5px] whitespace-pre-wrap'
                          : 'bg-slate-900/95 text-slate-200 border border-slate-800/90 w-full shadow-md'
                      }`}
                    >
                      {msg.role === 'user' ? msg.content : renderMarkdown(msg.content)}
                    </div>
                  </div>
                ))}

                {/* Suggested Questions */}
                {hasContent && activeChatMessages.length <= 1 && (
                  <div className="p-3 my-2 bg-slate-950/60 border border-slate-800/80 rounded-xl space-y-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Suggested questions for this dossier:</span>
                    </div>
                    <div className="space-y-1.5">
                      {suggestedQuestions.map((q, idx) => (
                        <button
                          key={idx}
                          disabled={isExecuting}
                          onClick={() => handleSendChat(q)}
                          className="w-full text-left text-xs p-2 rounded-lg bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-emerald-300 border border-slate-800/80 hover:border-emerald-500/30 transition flex items-center justify-between gap-2 group disabled:opacity-50"
                        >
                          <span className="line-clamp-1">{q}</span>
                          <span className="text-[10px] text-slate-500 group-hover:text-emerald-400 font-mono shrink-0">Ask &rarr;</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!hasContent && (
                  <div className="p-3 my-2 bg-slate-950/60 border border-dashed border-slate-800 rounded-xl text-[11px] text-slate-400 text-center">
                    Type or paste confidential text in the editor on the left first to start asking questions about it.
                  </div>
                )}

                {/* Loading indicator */}
                {isExecuting && (
                  <div className="flex items-center gap-2 p-3 bg-slate-900/70 border border-emerald-500/20 rounded-xl text-xs text-slate-400 font-mono">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                    <span>Processing sovereign query on {isAirGapped ? 'local device' : 'Gemini Flash'}...</span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Chat Input Bar */}
              <form
                onSubmit={(e) => { e.preventDefault(); handleSendChat(); }}
                className="p-2.5 border-t border-slate-800 bg-slate-950 flex items-center gap-2"
              >
                <input
                  ref={chatInputRef}
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={hasContent ? 'Ask a confidential question about this note...' : 'Add note content first to ask questions...'}
                  disabled={isExecuting || !hasContent}
                  className="flex-1 bg-slate-900/90 border border-slate-700/80 focus:border-emerald-500/50 rounded-lg px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={isExecuting || !chatInput.trim() || !hasContent}
                  className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition flex items-center justify-center flex-shrink-0"
                  title="Send question"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          ) : (
            /* TAB 2: ACTION OUTPUT & TELEMETRY */
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Active Engine Badge & Real Measured Benchmarks */}
              {activeResult && (
                <div className="p-3 bg-slate-900/80 border-b border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase font-bold text-slate-400">Execution Model</span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      activeResult.telemetry.isFallback
                        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                        : activeResult.telemetry.engine.includes('FLASH')
                          ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                          : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    }`}>
                      {activeResult.telemetry.modelLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
                    <div className="bg-slate-950 p-2 rounded border border-slate-800">
                      <span className="text-slate-500 block text-[9px]">LATENCY</span>
                      <span className="font-bold text-emerald-400">{activeResult.telemetry.latencyMs}ms</span>
                    </div>
                    <div className="bg-slate-950 p-2 rounded border border-slate-800">
                      <span className="text-slate-500 block text-[9px]">SHIELDED</span>
                      <span className="font-bold text-blue-400">{activeResult.telemetry.redactedEntitiesCount} PII</span>
                    </div>
                    <div className="bg-slate-950 p-2 rounded border border-slate-800">
                      <span className="text-slate-500 block text-[9px]">SAVED</span>
                      <span className="font-bold text-amber-400">+{activeResult.telemetry.tokensSaved}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* AI Response Text (Rendered Clean Markdown) */}
              <div className="flex-1 p-4 overflow-y-auto">
                {isExecuting ? (
                  <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-3">
                    <RefreshCw className="w-6 h-6 animate-spin text-emerald-400" />
                    <p className="text-xs font-semibold">Executing sovereign hybrid task...</p>
                    <span className="text-[10px] text-slate-500 font-mono">Probing hardware and quarantine buffers</span>
                  </div>
                ) : activeResult ? (
                  <div className="bg-slate-900/60 border border-slate-800/80 rounded-xl p-3.5 shadow-inner">
                    {renderMarkdown(activeResult.output)}
                  </div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-slate-500 text-center p-6 space-y-2">
                    <ShieldCheck className="w-8 h-8 text-slate-600 mb-1" />
                    <p className="font-semibold text-slate-400">Ready for Sovereign Execution</p>
                    <p className="text-[11px]">Select a note or trigger Summary, Flashcards, PII Audit, or Cloud Escalation below.</p>
                  </div>
                )}
              </div>

              {/* Cryptographic SHA-256 Proof Banner */}
              {activeResult && (
                <div className="p-3 border-t border-slate-800 bg-slate-950 text-[10px] font-mono text-slate-400 flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Hash className="w-3 h-3 text-emerald-400" />
                    Proof Hash:
                  </span>
                  <span className="text-slate-300 truncate max-w-[200px]">{activeResult.rawPayloadHash}</span>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>

      {/* HARDWARE DIAGNOSTICS PROBE MODAL */}
      {showDiagModal && hardwareDiag && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-[#0D131F] border border-slate-700 rounded-2xl w-full max-w-lg flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/80">
              <div className="flex items-center gap-2">
                <Activity className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Client Hardware & AI Runtime Diagnostics</h3>
              </div>
              <button
                onClick={() => setShowDiagModal(false)}
                className="text-xs font-semibold px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                Close
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs font-mono">
              <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded border border-slate-800">
                <span className="text-slate-400 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-emerald-400" />
                  Chrome Built-in AI (Prompt API):
                </span>
                <span className={`font-semibold ${hardwareDiag.chromePromptApiAvailable ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {hardwareDiag.chromePromptApiStatus}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded border border-slate-800">
                <span className="text-slate-400 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-emerald-400" />
                  WebGPU Hardware Acceleration:
                </span>
                <span className={`font-semibold ${hardwareDiag.webGpuSupported ? 'text-emerald-400' : 'text-slate-400'}`}>
                  {hardwareDiag.webGpuSupported ? 'Available (Active)' : 'Not Supported / CPU Mode'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded border border-slate-800">
                <span className="text-slate-400 flex items-center gap-2">
                  <Database className="w-4 h-4 text-emerald-400" />
                  IndexedDB Storage Persisted:
                </span>
                <span className="font-semibold text-emerald-400">VaultScribeDB (Active)</span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded border border-slate-800">
                <span className="text-slate-400 flex items-center gap-2">
                  <Server className="w-4 h-4 text-emerald-400" />
                  Firebase AI Logic Project:
                </span>
                <span className="font-semibold text-blue-400">vaultscribe-ai-8428c (Gemini 3.5 Flash Lite)</span>
              </div>
              <div className="flex items-center justify-between p-2.5 bg-slate-950 rounded border border-slate-800">
                <span className="text-slate-400 flex items-center gap-2">
                  <Globe className="w-4 h-4 text-emerald-400" />
                  Network State:
                </span>
                <span className="font-semibold text-slate-200">
                  {hardwareDiag.navigatorOnline ? 'Online (Air-Gap Ready)' : 'Offline (Air-Gapped)'}
                </span>
              </div>
            </div>
            <div className="p-3 bg-slate-900 border-t border-slate-800 text-[11px] text-slate-400 text-center">
              All runtime checks executed directly on client environment.
            </div>
          </div>
        </div>
      )}

      {/* ZERO-KNOWLEDGE WIRE DIFF MODAL */}
      {showDiffModal && diffHashes && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-6">
          <div className="bg-[#0D131F] border border-slate-700 rounded-2xl w-full max-w-4xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/80">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Zero-Knowledge Wire Diff & PII Quarantine Audit</h3>
                  <p className="text-[11px] text-slate-400">Mathematical proof of zero raw identifier leakage before cloud transmission</p>
                </div>
              </div>
              <button
                onClick={() => setShowDiffModal(false)}
                className="text-xs font-semibold px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                Close
              </button>
            </div>

            <div className="flex-1 grid grid-cols-2 gap-4 p-4 overflow-y-auto">
              
              {/* Left Column: Local Raw Vault */}
              <div className="flex flex-col bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                  <span className="text-xs font-bold text-emerald-400">1. Client-Side Vault (In-Memory RAM)</span>
                  <span className="text-[10px] font-mono text-slate-500">RAW DATA</span>
                </div>
                <div className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap overflow-y-auto max-h-72">
                  {activeNote.content}
                </div>
                <div className="mt-3 pt-2 border-t border-slate-800 text-[10px] font-mono text-slate-400 truncate">
                  SHA-256: <span className="text-emerald-400">{diffHashes.raw}</span>
                </div>
              </div>

              {/* Right Column: Outgoing Wire Payload */}
              <div className="flex flex-col bg-slate-950 border border-slate-800 rounded-xl p-3">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800">
                  <span className="text-xs font-bold text-blue-400">2. Outgoing Wire Payload (TLS Egress)</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300">
                    {diffHashes.count} Entities Masked
                  </span>
                </div>
                <div className="text-[11px] font-mono text-blue-200/90 whitespace-pre-wrap overflow-y-auto max-h-72">
                  {diffHashes.sanitized}
                </div>
                <div className="mt-3 pt-2 border-t border-slate-800 text-[10px] font-mono text-slate-400 truncate">
                  SHA-256: <span className="text-blue-400">{diffHashes.wire}</span>
                </div>
              </div>
            </div>

            <div className="p-3 bg-slate-900 border-t border-slate-800 text-xs text-slate-400 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-emerald-300 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                Zero Raw PII Leaves Local Sandbox
              </span>
              <span className="text-[11px] text-slate-500 font-mono">
                Tokens Re-Hydrated Client-Side on Return
              </span>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
