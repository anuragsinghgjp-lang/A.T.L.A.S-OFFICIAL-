import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  Download,
  Menu,
  MessageSquare,
  Mic,
  PanelLeft,
  PanelRightOpen,
  Plus,
  Settings,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { api, setSessionToken, setUnauthorizedHandler } from './api';
import { AuthScreen } from './components/AuthScreen';
import { ChatSidebar } from './components/ChatSidebar';
import { MemoryDrawer } from './components/MemoryDrawer';
import { MinimalChatView } from './components/MinimalChatView';
import { MinimalVoiceView } from './components/MinimalVoiceView';
import { SettingsModal } from './components/SettingsModal';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useVoiceEngine } from './hooks/useVoiceEngine';
import type {
  AtlasSettings,
  AuthStatus,
  ChatMessage,
  Conversation,
  ConversationMemoryItem,
  ConversationSummary,
  UpdateCheckResult,
} from './types';

const HudPanels = lazy(() => import('./components/HudPanels').then((m) => ({ default: m.HudPanels })));

type MobileTab = 'core' | 'chat' | 'hud';

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [ownerName, setOwnerName] = useState('Commander');

  const [mobileTab, setMobileTab] = useState<MobileTab>('core');
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );
  const [hudOpen, setHudOpen] = useState(true);
  const [chatOpen, setChatOpen] = useState(true);
  const [chatExpanded, setChatExpanded] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'preferences' | 'downloads'>('preferences');
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const isOnline = useOnlineStatus();
  const pwa = usePWAInstall();

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const [settings, setSettings] = useState<AtlasSettings | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [totalConversations, setTotalConversations] = useState(0);
  const [hasMoreConvs, setHasMoreConvs] = useState(false);
  const [loadingMoreConvs, setLoadingMoreConvs] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeConvTitle, setActiveConvTitle] = useState<string>('New Chat');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [summary, setSummary] = useState<ConversationSummary | null>(null);
  const [convMemories, setConvMemories] = useState<ConversationMemoryItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const voice = useVoiceEngine(settings);

  const checkAuth = useCallback(async () => {
    try {
      const status = await api.authStatus();
      setAuthStatus(status);
      setOwnerName(status.ownerName || 'Commander');
      setAuthenticated(status.authenticated);
    } catch {
      setAuthStatus({
        authenticated: false,
        setupRequired: false,
        usingEnvPasscode: false,
        ownerName: 'Commander',
      });
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthenticated(false);
      checkAuth();
    });
    checkAuth();
  }, [checkAuth]);

  const fetchConversations = useCallback(async (q: string, offset = 0, append = false) => {
    if (append) setLoadingMoreConvs(true);
    try {
      const res = await api.listConversations({ q, limit: 25, offset });
      setConversations((prev) => (append ? [...prev, ...res.conversations] : res.conversations));
      setTotalConversations(res.total);
      setHasMoreConvs(res.hasMore);
    } finally {
      if (append) setLoadingMoreConvs(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      setSettings(res.settings);
    } catch {
      // handled globally
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    loadSettings();
    fetchConversations('', 0, false);
    api
      .checkUpdate(false)
      .then((res) => {
        if (res.updateAvailable) setAvailableUpdate(res);
      })
      .catch(() => {
        // non-blocking background update check
      });
  }, [authenticated, loadSettings, fetchConversations]);

  // Debounced sidebar search
  useEffect(() => {
    if (!authenticated) return;
    const t = setTimeout(() => {
      fetchConversations(searchQuery, 0, false);
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, authenticated, fetchConversations]);

  const openConversation = useCallback(async (conv: Conversation) => {
    setActiveConvId(conv.id);
    setActiveConvTitle(conv.title);
    setLoadingMessages(true);
    setChatOpen(true);
    setMobileTab('chat');
    try {
      const res = await api.getConversation(conv.id);
      setMessages(res.messages);
      setSummary(res.summary);
      setConvMemories(res.memories);
      setActiveConvTitle(res.conversation.title);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const refreshConversationMeta = useCallback(async (id: string) => {
    try {
      const res = await api.getConversation(id);
      setSummary(res.summary);
      setConvMemories(res.memories);
      setActiveConvTitle((prev) => (prev !== res.conversation.title ? res.conversation.title : prev));
      setConversations((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? { ...c, ...res.conversation } : c))
      );
    } catch {
      // ignore background refresh error
    }
  }, []);

  const handleNewChat = useCallback(() => {
    voice.stopSpeaking();
    setActiveConvId(null);
    setActiveConvTitle('New Chat');
    setMessages([]);
    setSummary(null);
    setConvMemories([]);
  }, [voice]);

  const handleConversationUpdated = useCallback((conv: Conversation) => {
    setActiveConvId(conv.id);
    setActiveConvTitle(conv.title);
    setConversations((prev) => {
      const exists = prev.some((c) => c.id === conv.id);
      if (!exists) {
        setTotalConversations((n) => n + 1);
        return [conv, ...prev];
      }
      const next = prev.map((c) => (c.id === conv.id ? { ...c, ...conv } : c));
      return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, []);

  const handleRenameConversation = useCallback(
    async (id: string, title: string) => {
      const res = await api.renameConversation(id, title);
      setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title: res.conversation.title } : c)));
      if (activeConvId === id) setActiveConvTitle(res.conversation.title);
    },
    [activeConvId]
  );

  const handleClearConversation = useCallback(
    async (id: string) => {
      const res = await api.clearConversationMessages(id);
      if (activeConvId === id) {
        voice.stopSpeaking();
        setMessages([]);
        setSummary(null);
        setConvMemories([]);
      }
      setConversations((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                ...(res.conversation || {}),
                messageCount: 0,
                lastMessagePreview: undefined,
                hasSummary: false,
                memoryCount: 0,
              }
            : c
        )
      );
    },
    [activeConvId, voice]
  );

  const handleDeleteConversation = useCallback(
    async (id: string) => {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      setTotalConversations((n) => Math.max(0, n - 1));
      if (activeConvId === id) {
        handleNewChat();
      }
    },
    [activeConvId, handleNewChat]
  );

  const handleDeleteAllConversations = useCallback(async () => {
    const res = await api.deleteAllConversations();
    voice.stopSpeaking();
    setConversations([]);
    setTotalConversations(0);
    setHasMoreConvs(false);
    handleNewChat();
    return { deletedCount: res.deletedCount };
  }, [handleNewChat, voice]);

  const handleUpdateSettings = useCallback(async (patch: Partial<AtlasSettings>) => {
    const res = await api.updateSettings(patch);
    setSettings(res.settings);
  }, []);

  const handleLogout = async () => {
    voice.stopListening();
    voice.stopSpeaking();
    try {
      await api.logout();
    } catch {
      // clear locally
    }
    setSessionToken(null);
    setAuthenticated(false);
    setConversations([]);
    setTotalConversations(0);
    setMemoryOpen(false);
    setSettingsOpen(false);
    handleNewChat();
    checkAuth();
  };

  if (!authStatus) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#060607] font-mono text-xs uppercase tracking-[0.22em] text-[#9A9EA8]">
        Initializing A.T.L.A.S....
      </div>
    );
  }

  if (!authenticated) {
    return (
      <AuthScreen
        status={authStatus}
        onAuthenticated={(name) => {
          setOwnerName(name);
          setAuthenticated(true);
        }}
      />
    );
  }

  const hudFallback = (
    <div className="space-y-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="hud-panel h-24 animate-pulse rounded-xl p-3.5" />
      ))}
    </div>
  );

  const chatViewNode = (docked: boolean) => (
    <MinimalChatView
      conversationId={activeConvId}
      messages={messages}
      summary={summary}
      convMemories={convMemories}
      loadingMessages={loadingMessages}
      settings={settings}
      voiceState={voice.voiceState}
      micActive={voice.micActive}
      audioLevel={voice.audioLevel}
      startListening={voice.startListening}
      stopListening={voice.stopListening}
      primeAudio={voice.primeAudio}
      onConversationUpdated={handleConversationUpdated}
      onMessagesChange={setMessages}
      onRefreshConversationMeta={refreshConversationMeta}
      onSpeak={voice.speakText}
      onStopSpeaking={voice.stopSpeaking}
      onSwitchToVoice={() => {
        setChatExpanded(false);
        setMobileTab('core');
      }}
      onOpenMemory={() => {
        setMemoryOpen(true);
        if (activeConvId) refreshConversationMeta(activeConvId);
      }}
      onClearConversation={handleClearConversation}
      onDeleteConversation={handleDeleteConversation}
      docked={docked}
      expanded={chatExpanded}
      onToggleExpand={docked ? () => setChatExpanded((v) => !v) : undefined}
      onCollapse={
        docked
          ? () => {
              setChatExpanded(false);
              setChatOpen(false);
            }
          : undefined
      }
    />
  );

  const voiceViewNode = (hideTranscript: boolean) => (
    <MinimalVoiceView
      conversationId={activeConvId}
      messages={messages}
      settings={settings}
      voiceState={voice.voiceState}
      setVoiceState={voice.setVoiceState}
      micActive={voice.micActive}
      audioLevel={voice.audioLevel}
      transcript={voice.transcript}
      errorMessage={voice.errorMessage}
      startListening={voice.startListening}
      stopListening={voice.stopListening}
      stopSpeaking={voice.stopSpeaking}
      primeAudio={voice.primeAudio}
      startStreamingSpeechSession={voice.startStreamingSpeechSession}
      enqueueSpeechChunk={voice.enqueueSpeechChunk}
      onConversationUpdated={handleConversationUpdated}
      onMessagesChange={setMessages}
      onRefreshConversationMeta={refreshConversationMeta}
      onUpdateSettings={handleUpdateSettings}
      hideTranscript={hideTranscript}
    />
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#060607] text-white">
      <ChatSidebar
        conversations={conversations}
        activeId={activeConvId}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        hasMore={hasMoreConvs}
        loadingMore={loadingMoreConvs}
        onLoadMore={() => fetchConversations(searchQuery, conversations.length, true)}
        onNewChat={handleNewChat}
        onSelectConversation={openConversation}
        onRenameConversation={handleRenameConversation}
        onClearConversation={handleClearConversation}
        onDeleteConversation={handleDeleteConversation}
        onLogout={handleLogout}
        onOpenMemory={() => setMemoryOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        ownerName={ownerName}
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseDesktop={() => setDesktopSidebarOpen(false)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col h-full">
        {/* Futuristic 1-row Command Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E32636]/20 bg-[#08090d]/95 px-3 sm:px-4 backdrop-blur-xl">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open conversations"
              className="flex lg:hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/5 hover:text-white"
            >
              <Menu className="h-5 w-5" />
            </button>
            {!desktopSidebarOpen && (
              <button
                type="button"
                onClick={() => setDesktopSidebarOpen(true)}
                aria-label="Open history sidebar"
                title="Conversations"
                className="hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/5 hover:text-white transition-colors"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#E32636] shadow-[0_0_10px_#E32636]" />
              <span className="font-mono text-xs font-semibold tracking-[0.26em] text-white whitespace-nowrap">
                A.T.L.A.S.
              </span>
              <span className="hidden xl:inline text-white/20">/</span>
              <span className="hidden xl:inline truncate max-w-[200px] text-xs text-[#9A9EA8]">
                {activeConvTitle}
              </span>
            </div>
          </div>

          {/* Mobile / Tablet View Switcher (< lg) */}
          <div className="flex lg:hidden shrink-0 items-center gap-0.5 rounded-xl border border-white/[0.08] bg-[#111317] p-0.5">
            {(
              [
                { id: 'core', label: 'Core', icon: Mic },
                { id: 'chat', label: 'Chat', icon: MessageSquare },
                { id: 'hud', label: 'HUD', icon: Activity },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mobileTab === id ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {/* Desktop Center Status Pill (subtle, no clutter) */}
          <div className="hidden lg:flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[#9A9EA8]">
            <span className="text-[#E32636]">{voice.voiceState}</span>
            <span className="text-white/20">·</span>
            <span>{settings?.aiModel || 'gemini-3.5-flash-lite'}</span>
          </div>

          {/* Right Action Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHudOpen((v) => !v)}
              title={hudOpen ? 'Hide HUD rail' : 'Show HUD rail'}
              aria-label={hudOpen ? 'Hide HUD rail' : 'Show HUD rail'}
              className={`hidden lg:flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-mono uppercase tracking-wider transition-colors ${
                hudOpen
                  ? 'border-[#E32636]/45 bg-[#B91C28]/15 text-white'
                  : 'border-white/[0.09] text-[#9A9EA8] hover:border-[#C81E2B]/60 hover:text-white'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">HUD</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (chatOpen) {
                  setChatExpanded(false);
                  setChatOpen(false);
                } else {
                  setChatOpen(true);
                }
              }}
              title={chatOpen ? 'Collapse chat panel' : 'Open chat panel'}
              aria-label={chatOpen ? 'Collapse chat panel' : 'Open chat panel'}
              className={`hidden lg:flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-mono uppercase tracking-wider transition-colors ${
                chatOpen
                  ? 'border-[#E32636]/45 bg-[#B91C28]/15 text-white'
                  : 'border-white/[0.09] text-[#9A9EA8] hover:border-[#C81E2B]/60 hover:text-white'
              }`}
            >
              {chatOpen ? <MessageSquare className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
              <span className="hidden xl:inline">Chat</span>
            </button>

            {!pwa.isInstalled && pwa.isInstallable && (
              <button
                type="button"
                onClick={() => pwa.install()}
                title="Install A.T.L.A.S. App"
                className="hidden sm:flex h-9 items-center gap-1.5 rounded-lg border border-[#E32636]/55 bg-[#B91C28]/20 px-2.5 text-[11px] font-medium text-white hover:bg-[#B91C28] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Install</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMemoryOpen(true);
                if (activeConvId) refreshConversationMeta(activeConvId);
              }}
              aria-label="Open memory control"
              title="Memory"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.09] text-[#9A9EA8] hover:border-[#C81E2B]/60 hover:text-white transition-colors"
            >
              <Brain className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSettingsTab('preferences');
                setSettingsOpen(true);
              }}
              aria-label="Open settings"
              title="Settings & Downloads"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.09] text-[#9A9EA8] hover:border-[#C81E2B]/60 hover:text-white transition-colors"
            >
              <Settings className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              title="New chat"
              className="flex h-9 items-center gap-1.5 rounded-lg border border-white/[0.09] px-2.5 text-xs text-[#9A9EA8] hover:border-[#C81E2B]/60 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New</span>
            </button>
          </div>
        </header>

        {availableUpdate && !updateDismissed && (
          <div className="flex items-center justify-between gap-3 border-b border-[#E32636]/35 bg-[#B91C28]/20 px-4 py-2 text-xs text-white">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-3.5 w-3.5 text-[#FF5A68] shrink-0" />
              <span className="truncate">
                Update v{availableUpdate.latestVersion} available — safe upgrade preserves chats, memory &amp; settings.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSettingsTab('downloads');
                  setSettingsOpen(true);
                }}
                className="rounded-lg bg-[#B91C28] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#E32636]"
              >
                View Update
              </button>
              <button
                type="button"
                onClick={() => setUpdateDismissed(true)}
                aria-label="Dismiss update notification"
                className="p-1 text-white/70 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {isDesktop ? (
          /* Desktop Command Center Layout (lg+) */
          <main className="flex min-h-0 flex-1 overflow-hidden">
            {hudOpen && !chatExpanded && (
              <aside className="w-[272px] shrink-0 overflow-y-auto border-r border-white/[0.06] bg-[#07080b]/85 p-3">
                <Suspense fallback={hudFallback}>
                  <HudPanels settings={settings} onUpdateSettings={handleUpdateSettings} active={hudOpen && !chatExpanded} />
                </Suspense>
              </aside>
            )}

            {!chatExpanded && (
              <section className="min-w-0 flex-1 overflow-hidden">{voiceViewNode(chatOpen)}</section>
            )}

            {chatOpen && (
              <section
                className={`min-w-0 overflow-hidden transition-[width] duration-200 ${
                  chatExpanded ? 'flex-1' : 'w-[380px] xl:w-[430px] shrink-0'
                }`}
              >
                {chatViewNode(true)}
              </section>
            )}
          </main>
        ) : (
          /* Mobile / Tablet Single-Pane Layout (< lg) */
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {mobileTab === 'core' && (
              <section className="min-h-0 flex-1 overflow-hidden">{voiceViewNode(false)}</section>
            )}
            {mobileTab === 'chat' && (
              <section className="min-h-0 flex-1 overflow-hidden">{chatViewNode(false)}</section>
            )}
            {mobileTab === 'hud' && (
              <section className="min-h-0 flex-1 overflow-y-auto bg-[#07080b] p-3">
                <Suspense fallback={hudFallback}>
                  <HudPanels settings={settings} onUpdateSettings={handleUpdateSettings} active={mobileTab === 'hud'} />
                </Suspense>
              </section>
            )}
          </main>
        )}
      </div>

      <MemoryDrawer
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        conversationId={activeConvId}
        summary={summary}
        convMemories={convMemories}
        onRefreshConversationMeta={refreshConversationMeta}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        conversationCount={totalConversations}
        onUpdateSettings={handleUpdateSettings}
        onDeleteAllConversations={handleDeleteAllConversations}
      />

      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-400/40 bg-[#181207]/95 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg backdrop-blur-md">
          <WifiOff className="h-3.5 w-3.5 text-amber-400" />
          <span>Offline Mode — Cached interface active</span>
        </div>
      )}
    </div>
  );
}
