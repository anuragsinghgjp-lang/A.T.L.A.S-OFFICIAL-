import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';
import {
  Send,
  Square,
  Copy,
  Check,
  RotateCcw,
  Volume2,
  ImagePlus,
  Globe,
  ExternalLink,
  X,
  Brain,
  Mic,
  MicOff,
  Maximize2,
  Minimize2,
  PanelRightClose,
  MoreVertical,
  Eraser,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  AtlasSettings,
  ChatMessage,
  Conversation,
  ConversationMemoryItem,
  ConversationSummary,
  VoiceState,
} from '../types';
import { AtlasOrb } from './AtlasOrb';
import { ConfirmDialog } from './ConfirmDialog';
import { MarkdownMessage } from './MarkdownMessage';

interface MinimalChatViewProps {
  conversationId: string | null;
  messages: ChatMessage[];
  summary: ConversationSummary | null;
  convMemories: ConversationMemoryItem[];
  loadingMessages: boolean;
  settings: AtlasSettings | null;
  voiceState: VoiceState;
  micActive: boolean;
  audioLevel: number;
  startListening: (onFinal: (text: string) => void, opts?: { continuous?: boolean }) => Promise<void>;
  stopListening: () => void;
  primeAudio: () => void;
  onConversationUpdated: (conv: Conversation) => void;
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onRefreshConversationMeta: (id: string) => void;
  onSpeak: (text: string) => void;
  onStopSpeaking: () => void;
  onSwitchToVoice: () => void;
  onOpenMemory: () => void;
  onClearConversation: (id: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  docked?: boolean;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onCollapse?: () => void;
}

function formatMsgTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function MinimalChatView({
  conversationId,
  messages,
  summary,
  convMemories,
  loadingMessages,
  settings,
  voiceState,
  micActive,
  audioLevel,
  startListening,
  stopListening,
  primeAudio,
  onConversationUpdated,
  onMessagesChange,
  onRefreshConversationMeta,
  onSpeak,
  onStopSpeaking,
  onSwitchToVoice,
  onOpenMemory,
  onClearConversation,
  onDeleteConversation,
  docked = false,
  expanded = false,
  onToggleExpand,
  onCollapse,
}: MinimalChatViewProps) {
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [attachedImage, setAttachedImage] = useState<{ base64: string; mimeType: string; preview: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'clear' | 'delete' | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const chatMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!chatMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (chatMenuRef.current && !chatMenuRef.current.contains(e.target as Node)) {
        setChatMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setChatMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [chatMenuOpen]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth' });
  }, [messages.length, streamingText, streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const stopGeneration = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
    onStopSpeaking();
    setStreaming(false);
  };

  const handleConfirmChatAction = async () => {
    if (!confirmKind || !conversationId) return;
    setConfirmLoading(true);
    setConfirmError(null);
    try {
      stopGeneration();
      setStreamingText('');
      setError(null);
      if (confirmKind === 'clear') {
        await onClearConversation(conversationId);
      } else {
        await onDeleteConversation(conversationId);
      }
      setConfirmKind(null);
    } catch (err) {
      setConfirmError(
        err instanceof Error
          ? err.message
          : confirmKind === 'clear'
            ? 'Failed to clear chat.'
            : 'Failed to delete chat.'
      );
    } finally {
      setConfirmLoading(false);
    }
  };

  const sendMessage = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || inFlightRef.current) return;

    inFlightRef.current = true;
    primeAudio();
    if (micActive) stopListening();
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    onStopSpeaking();

    const wasNewConversation = !conversationId || messages.length === 0;
    setInput('');
    setError(null);
    setStreaming(true);
    setStreamingText('');

    const tempUserId = `tmp_u_${Date.now()}`;
    const imgPayload = attachedImage ? { base64: attachedImage.base64, mimeType: attachedImage.mimeType } : null;
    const optimisticUser: ChatMessage = {
      id: tempUserId,
      conversationId: conversationId || 'new',
      role: 'user',
      content: text,
      provider: null,
      model: null,
      citations: [],
      hasImage: Boolean(imgPayload),
      imagePreview: attachedImage?.preview ?? null,
      modality: 'text',
      createdAt: new Date().toISOString(),
    };
    onMessagesChange((prev) => [...prev, optimisticUser]);
    setAttachedImage(null);

    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = '';
    let activeConvId = conversationId;
    let receivedDone = false;
    let receivedError = false;

    try {
      await api.sendChatStream(
        {
          conversationId,
          message: text,
          modality: 'text',
          image: imgPayload,
          useWebSearch,
        },
        {
          signal: controller.signal,
          onStart: (data) => {
            activeConvId = data.conversation.id;
            onConversationUpdated(data.conversation);
            if (data.userMessage) {
              onMessagesChange((prev) => prev.map((m) => (m.id === tempUserId ? data.userMessage! : m)));
            }
          },
          onDelta: (delta) => {
            accumulated += delta;
            setStreamingText(accumulated);
          },
          onDone: (data) => {
            receivedDone = true;
            setStreaming(false);
            setStreamingText('');
            inFlightRef.current = false;
            onConversationUpdated(data.conversation);
            const rawMsg = data.assistantMessage;
            const resolvedContent = String(rawMsg?.content ?? accumulated).trim();
            if (resolvedContent) {
              const committed: ChatMessage = {
                ...rawMsg,
                id: rawMsg?.id || `asst_${Date.now()}`,
                conversationId: rawMsg?.conversationId || data.conversation.id,
                role: 'assistant',
                content: resolvedContent,
              };
              onMessagesChange((prev) => (prev.some((m) => m.id === committed.id) ? prev : [...prev, committed]));
              if (settings?.autoSpeakReplies) {
                onSpeak(resolvedContent);
              }
            } else {
              setError('Received an empty response from A.T.L.A.S. Please retry.');
            }
            if (wasNewConversation) {
              const idToRefresh = data.conversation.id;
              setTimeout(() => onRefreshConversationMeta(idToRefresh), 2400);
            }
          },
          onError: (msg) => {
            receivedError = true;
            setError(msg || 'AI request failed. Please retry.');
            if (accumulated.trim()) {
              onMessagesChange((prev) => [
                ...prev,
                {
                  id: `partial_${Date.now()}`,
                  conversationId: activeConvId || 'local',
                  role: 'assistant',
                  content: accumulated.trim(),
                  provider: 'gemini',
                  model: settings?.aiModel || 'gemini-3.5-flash-lite',
                  citations: [],
                  hasImage: false,
                  modality: 'text',
                  createdAt: new Date().toISOString(),
                },
              ]);
            }
            setStreamingText('');
            setStreaming(false);
            inFlightRef.current = false;
          },
        }
      );

      // Guard: if stream ended cleanly without emitting 'done' or 'error'
      if (!receivedDone && !receivedError && !controller.signal.aborted) {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: `stream_${Date.now()}`,
              conversationId: activeConvId || 'local',
              role: 'assistant',
              content: accumulated.trim(),
              provider: 'gemini',
              model: settings?.aiModel || 'gemini-3.5-flash-lite',
              citations: [],
              hasImage: false,
              modality: 'text',
              createdAt: new Date().toISOString(),
            },
          ]);
        } else {
          setError('No response received from A.T.L.A.S. Please retry.');
        }
        setStreamingText('');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Unable to reach A.T.L.A.S. Please retry.');
      } else if (accumulated.trim()) {
        onMessagesChange((prev) => [
          ...prev,
          {
            id: `stopped_${Date.now()}`,
            conversationId: activeConvId || 'local',
            role: 'assistant',
            content: accumulated.trim(),
            provider: 'gemini',
            model: settings?.aiModel || 'gemini-3.5-flash-lite',
            citations: [],
            hasImage: false,
            modality: 'text',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      setStreamingText('');
    } finally {
      setStreaming(false);
      inFlightRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleRegenerate = async () => {
    if (!conversationId || streaming || inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    setStreaming(true);
    setStreamingText('');
    onStopSpeaking();

    onMessagesChange((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].role === 'assistant') {
        return prev.slice(0, -1);
      }
      return prev;
    });

    const controller = new AbortController();
    abortRef.current = controller;
    let accumulated = '';
    let receivedDone = false;
    let receivedError = false;

    try {
      await api.regenerateStream(
        conversationId,
        { useWebSearch },
        {
          signal: controller.signal,
          onDelta: (delta) => {
            accumulated += delta;
            setStreamingText(accumulated);
          },
          onDone: (data) => {
            receivedDone = true;
            setStreaming(false);
            setStreamingText('');
            inFlightRef.current = false;
            onConversationUpdated(data.conversation);
            const rawMsg = data.assistantMessage;
            const resolvedContent = String(rawMsg?.content ?? accumulated).trim();
            if (resolvedContent) {
              const committed: ChatMessage = {
                ...rawMsg,
                id: rawMsg?.id || `regen_${Date.now()}`,
                conversationId: rawMsg?.conversationId || conversationId,
                role: 'assistant',
                content: resolvedContent,
              };
              onMessagesChange((prev) => (prev.some((m) => m.id === committed.id) ? prev : [...prev, committed]));
            } else {
              setError('Received an empty regenerated response. Please retry.');
            }
          },
          onError: (msg) => {
            receivedError = true;
            setError(msg || 'Regeneration failed.');
            setStreamingText('');
            setStreaming(false);
            inFlightRef.current = false;
          },
        }
      );
      if (!receivedDone && !receivedError && !controller.signal.aborted) {
        if (accumulated.trim()) {
          onMessagesChange((prev) => [
            ...prev,
            {
              id: `regen_${Date.now()}`,
              conversationId,
              role: 'assistant',
              content: accumulated.trim(),
              provider: 'gemini',
              model: settings?.aiModel || 'gemini-3.5-flash-lite',
              citations: [],
              hasImage: false,
              modality: 'text',
              createdAt: new Date().toISOString(),
            },
          ]);
        } else {
          setError('No regenerated response received. Please retry.');
        }
        setStreamingText('');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Regeneration failed.');
      } else if (accumulated.trim()) {
        onMessagesChange((prev) => [
          ...prev,
          {
            id: `regen_stop_${Date.now()}`,
            conversationId,
            role: 'assistant',
            content: accumulated.trim(),
            provider: 'gemini',
            model: settings?.aiModel || 'gemini-3.5-flash-lite',
            citations: [],
            hasImage: false,
            modality: 'text',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      setStreamingText('');
    } finally {
      setStreaming(false);
      inFlightRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleQuickDictate = () => {
    if (micActive) {
      stopListening();
    } else {
      primeAudio();
      startListening((spoken) => {
        if (spoken.trim()) sendMessage(spoken.trim());
      });
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!streaming) sendMessage();
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!streaming) sendMessage();
  };

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Attach an image file (JPEG, PNG, WEBP, GIF).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setAttachedImage({ base64: dataUrl.split(',')[1] || '', mimeType: file.type, preview: dataUrl });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const hasConvContext = Boolean(summary?.summaryText || convMemories.length > 0);
  const orbState: VoiceState = streaming ? 'THINKING' : micActive ? 'LISTENING' : voiceState;
  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return i;
    }
    return -1;
  })();

  return (
    <div
      className={`relative flex h-full flex-col ${
        docked ? 'border-l border-[#E32636]/20 bg-[#08090d]/92 backdrop-blur-xl' : 'atlas-chat-bg'
      }`}
    >
      {/* Futuristic Chat Header with Three-Dot Menu + Expand / Collapse Controls */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#0b0d12]/90 px-3.5">
        <div className="flex items-center gap-2">
          <span className={`h-1.5 w-1.5 rounded-full ${streaming ? 'bg-[#E32636] animate-ping' : 'bg-[#E32636]'}`} />
          <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/90">
            {streaming ? 'STREAMING' : 'COMMS LINK'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <div ref={chatMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setChatMenuOpen((v) => !v)}
              title="Chat actions"
              aria-label="Chat actions"
              aria-expanded={chatMenuOpen}
              className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
                chatMenuOpen ? 'bg-white/12 text-white' : 'text-[#9A9EA8] hover:bg-white/10 hover:text-white'
              }`}
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>

            {chatMenuOpen && (
              <div className="hud-panel absolute right-0 top-8 z-30 w-44 rounded-xl p-1 shadow-[0_14px_36px_rgba(0,0,0,0.85)]">
                <button
                  type="button"
                  onClick={() => {
                    setChatMenuOpen(false);
                    onOpenMemory();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-white/90 hover:bg-white/10 transition-colors"
                >
                  <Brain className="h-3.5 w-3.5 text-[#E32636]" />
                  <span>Chat Memory</span>
                </button>
                <button
                  type="button"
                  disabled={!conversationId || messages.length === 0}
                  onClick={() => {
                    setChatMenuOpen(false);
                    setConfirmError(null);
                    setConfirmKind('clear');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-white/90 hover:bg-white/10 disabled:opacity-35 transition-colors"
                >
                  <Eraser className="h-3.5 w-3.5 text-[#9A9EA8]" />
                  <span>Clear Chat</span>
                </button>
                <div className="my-1 border-t border-white/[0.07]" />
                <button
                  type="button"
                  disabled={!conversationId}
                  onClick={() => {
                    setChatMenuOpen(false);
                    setConfirmError(null);
                    setConfirmKind('delete');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#FF5A68] hover:bg-[#B91C28]/25 disabled:opacity-35 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Chat</span>
                </button>
              </div>
            )}
          </div>

          {docked && onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              title={expanded ? 'Restore HUD view' : 'Expand chat'}
              aria-label={expanded ? 'Restore HUD view' : 'Expand chat'}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#9A9EA8] hover:bg-white/10 hover:text-white transition-colors"
            >
              {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
          {docked && onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse chat panel"
              aria-label="Collapse chat panel"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#9A9EA8] hover:bg-white/10 hover:text-white transition-colors"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Subtle context memory strip only when this chat already has saved context */}
      {conversationId && hasConvContext && (
        <div className="border-b border-white/[0.06] bg-[#090a0d]/85 backdrop-blur-sm">
          <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-1.5">
            <button
              type="button"
              onClick={onOpenMemory}
              className="inline-flex items-center gap-1.5 text-[11px] text-[#9A9EA8] hover:text-white transition-colors"
            >
              <Brain className="h-3.5 w-3.5 text-[#E32636]" />
              <span>
                Context active · {convMemories.length} {convMemories.length === 1 ? 'fact' : 'facts'}
                {summary ? ' · summarized' : ''}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenMemory}
              className="text-[11px] text-[#9A9EA8] hover:text-white"
            >
              Manage
            </button>
          </div>
        </div>
      )}

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {loadingMessages ? (
            <div className="py-16 text-center text-sm text-[#9A9EA8]">Restoring conversation...</div>
          ) : messages.length === 0 && !streaming ? (
            <div className="relative flex flex-col items-center justify-center py-8 sm:py-16 text-center">
              <div className="pointer-events-none absolute inset-0 atlas-grid-ambient opacity-50" />
              <div className="relative z-10 flex flex-col items-center">
                <AtlasOrb
                  state={orbState}
                  audioLevel={audioLevel}
                  size="md"
                  onClick={onSwitchToVoice}
                  ariaLabel="Open Voice Assistant"
                  showCaption={false}
                />
                <h2 className="mt-7 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  A.T.L.A.S. online.
                </h2>
                <p className="mt-2 max-w-md text-sm text-[#9A9EA8]">
                  Ask anything, speak in English or Hindi, or tap the core for live voice conversation.
                </p>

                <div className="mt-8 grid w-full max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {[
                    'Plan a focused 2-hour coding sprint.',
                    'Mujhe ek clean backend architecture samjhao.',
                    'Write a TypeScript debounce hook with cleanup.',
                    'Remember for this chat: my codename is Vega.',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      className="rounded-xl border border-white/[0.08] bg-[#101216]/90 px-4 py-3 text-left text-xs text-[#9A9EA8] transition-colors hover:border-[#C81E2B]/65 hover:bg-[#14171d] hover:text-white"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={
                    msg.role === 'user'
                      ? 'max-w-[88%] sm:max-w-[78%] rounded-2xl bg-[#B91C28] px-4 py-3 text-sm leading-relaxed text-white shadow-[0_6px_24px_rgba(185,28,40,0.18)]'
                      : 'w-full max-w-[96%] rounded-2xl border border-white/[0.07] bg-[#111317] px-5 py-3.5 text-white'
                  }
                >
                  {msg.imagePreview && (
                    <img
                      src={msg.imagePreview}
                      alt="Attached image"
                      className="mb-2.5 max-h-60 rounded-lg border border-white/10 object-contain"
                    />
                  )}
                  {msg.role === 'user' ? (
                    <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                  ) : (
                    <MarkdownMessage content={msg.content} />
                  )}

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-white/10 pt-2.5">
                      {msg.citations.slice(0, 5).map((c) => (
                        <a
                          key={c.url}
                          href={c.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[#9A9EA8] underline underline-offset-2 hover:text-white"
                        >
                          <ExternalLink className="h-3 w-3 shrink-0" />
                          <span className="max-w-[200px] truncate">{c.title || new URL(c.url).hostname}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-1.5 flex items-center gap-3 px-1 text-[10px] text-[#9A9EA8]">
                  <span className="font-mono text-[#9A9EA8]/80">{formatMsgTime(msg.createdAt)}</span>
                  {msg.modality === 'voice' && (
                    <span className="inline-flex items-center gap-1">
                      <Mic className="h-3 w-3 text-[#E32636]" /> Voice
                    </span>
                  )}
                  {msg.role === 'assistant' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors"
                      >
                        {copiedId === msg.id ? <Check className="h-3 w-3 text-[#E32636]" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSpeak(msg.content)}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors"
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>Speak</span>
                      </button>
                      {idx === lastAssistantIdx && !streaming && conversationId && (
                        <button
                          type="button"
                          onClick={handleRegenerate}
                          className="inline-flex items-center gap-1 hover:text-white transition-colors"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Regenerate</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))
          )}

          {/* Live streaming bubble */}
          {streaming && (
            <div className="flex flex-col items-start">
              <div className="w-full max-w-[96%] rounded-2xl border border-[#C81E2B]/40 bg-[#111317] px-5 py-3.5 text-white">
                {streamingText ? (
                  <div>
                    <MarkdownMessage content={streamingText} />
                    <span className="ml-1 inline-block h-4 w-1.5 align-middle bg-[#E32636] animate-pulse" />
                  </div>
                ) : (
                  <div className="flex items-center gap-2.5 text-sm text-[#9A9EA8]">
                    <span className="h-2 w-2 rounded-full bg-[#E32636] animate-pulse" />
                    <span>Processing...</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-4 py-3 text-xs text-white">
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Minimal Command Composer */}
      <form onSubmit={handleSubmit} className="border-t border-white/[0.06] bg-[#090a0d]/95 px-4 sm:px-6 py-3.5">
        <div className="mx-auto max-w-3xl space-y-2">
          {attachedImage && (
            <div className="flex items-center gap-3 rounded-lg border border-white/10 bg-[#14161a] p-2">
              <img src={attachedImage.preview} alt="Attachment preview" className="h-11 w-11 rounded object-cover" />
              <span className="flex-1 truncate text-xs text-[#9A9EA8]">Image attached</span>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                aria-label="Remove image"
                className="p-1 text-[#9A9EA8] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-1.5 rounded-2xl border border-white/[0.1] bg-[#121418] px-2 py-2 focus-within:border-[#C81E2B]/80 transition-colors">
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              title="Attach image"
              aria-label="Attach image"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-[#9A9EA8] hover:bg-white/5 hover:text-white shrink-0"
            >
              <ImagePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setUseWebSearch((v) => !v)}
              title="Web search grounding"
              aria-label="Toggle web search"
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors shrink-0 ${
                useWebSearch ? 'bg-[#B91C28]/30 text-white' : 'text-[#9A9EA8] hover:bg-white/5 hover:text-white'
              }`}
            >
              <Globe className="h-4 w-4" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={micActive ? 'Listening...' : 'Message A.T.L.A.S....'}
              className="flex-1 min-w-0 max-h-40 resize-none bg-transparent px-1.5 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none"
            />

            <button
              type="button"
              onClick={handleQuickDictate}
              title={micActive ? 'Stop listening' : 'Speak message'}
              aria-label={micActive ? 'Stop listening' : 'Speak message'}
              className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors shrink-0 ${
                micActive
                  ? 'bg-white text-[#060607] hover:bg-white/90'
                  : 'text-[#9A9EA8] hover:bg-white/5 hover:text-white'
              }`}
            >
              {micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>

            {streaming ? (
              <button
                type="button"
                onClick={stopGeneration}
                aria-label="Stop generation"
                className="flex h-9 items-center gap-1.5 rounded-xl bg-white/12 px-3.5 text-xs font-medium text-white hover:bg-white/20 shrink-0"
              >
                <Square className="h-3 w-3 fill-current" />
                <span className="hidden sm:inline">Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send message"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#B91C28] text-white transition-colors hover:bg-[#E32636] disabled:opacity-35 shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={Boolean(confirmKind)}
        title={confirmKind === 'clear' ? 'Clear Current Chat?' : 'Delete Current Chat?'}
        description={
          confirmKind === 'clear'
            ? 'This will remove all messages and thread memory from the currently open conversation. Other conversations and your Global Memory will stay completely untouched.'
            : 'This will permanently delete the currently open conversation and all of its messages from the database. Other conversations and your Global Memory will stay completely untouched.'
        }
        confirmLabel={confirmKind === 'clear' ? 'Clear Chat' : 'Delete Chat'}
        tone={confirmKind === 'clear' ? 'warning' : 'danger'}
        loading={confirmLoading}
        error={confirmError}
        onConfirm={handleConfirmChatAction}
        onCancel={() => {
          if (!confirmLoading) {
            setConfirmError(null);
            setConfirmKind(null);
          }
        }}
      />
    </div>
  );
}
