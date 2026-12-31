import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Square, RotateCcw } from 'lucide-react';
import { api } from '../api';
import type { AtlasSettings, ChatMessage, Conversation, VoiceState } from '../types';
import { AtlasOrb } from './AtlasOrb';
import { VoiceWaveform } from './VoiceWaveform';

interface MinimalVoiceViewProps {
  conversationId: string | null;
  messages: ChatMessage[];
  settings: AtlasSettings | null;
  voiceState: VoiceState;
  setVoiceState: (s: VoiceState) => void;
  micActive: boolean;
  audioLevel: number;
  transcript: string;
  errorMessage: string | null;
  startListening: (onFinal: (text: string) => void, opts?: { continuous?: boolean }) => Promise<void>;
  stopListening: () => void;
  stopSpeaking: () => number;
  primeAudio: () => void;
  startStreamingSpeechSession: () => void;
  enqueueSpeechChunk: (sentence: string) => void;
  onConversationUpdated: (conv: Conversation) => void;
  onMessagesChange: (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;
  onRefreshConversationMeta: (id: string) => void;
  onUpdateSettings: (patch: Partial<AtlasSettings>) => void;
  hideTranscript?: boolean;
}

export function MinimalVoiceView({
  conversationId,
  messages,
  settings,
  voiceState,
  setVoiceState,
  micActive,
  audioLevel,
  transcript,
  errorMessage,
  startListening,
  stopListening,
  stopSpeaking,
  primeAudio,
  startStreamingSpeechSession,
  enqueueSpeechChunk,
  onConversationUpdated,
  onMessagesChange,
  onRefreshConversationMeta,
  onUpdateSettings,
  hideTranscript = false,
}: MinimalVoiceViewProps) {
  const [continuous, setContinuous] = useState(false);
  const [liveReply, setLiveReply] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [pushHolding, setPushHolding] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const transcriptBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveReply, transcript]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleInterrupt = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    inFlightRef.current = false;
    stopSpeaking();
    stopListening();
    setPushHolding(false);
    setLiveReply('');
    setVoiceState('IDLE');
  }, [setVoiceState, stopListening, stopSpeaking]);

  const handleSpokenTurn = useCallback(
    async (spokenText: string) => {
      const clean = spokenText.trim();
      if (!clean || inFlightRef.current) return;

      inFlightRef.current = true;
      const wasNewConversation = !conversationId || messages.length === 0;
      setLocalError(null);
      setLiveReply('');

      const tempUserId = `tmp_vu_${Date.now()}`;
      onMessagesChange((prev) => [
        ...prev,
        {
          id: tempUserId,
          conversationId: conversationId || 'new',
          role: 'user',
          content: clean,
          provider: null,
          model: null,
          citations: [],
          hasImage: false,
          modality: 'voice',
          createdAt: new Date().toISOString(),
        },
      ]);

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setVoiceState('THINKING');
      startStreamingSpeechSession();

      let accumulated = '';
      let sentenceBuffer = '';
      let receivedDone = false;
      let receivedError = false;
      let activeConvId = conversationId;

      try {
        await api.sendChatStream(
          {
            conversationId,
            message: clean,
            modality: 'voice',
            fastVoiceMode: true,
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
              setLiveReply(accumulated);

              // Pipelined streaming TTS: begin speaking on first completed sentence/phrase
              sentenceBuffer += delta;
              const match = sentenceBuffer.match(/^([\s\S]*?[.!?।])(\s+|$)/);
              if (match && match[1].trim().length >= 5) {
                enqueueSpeechChunk(match[1].trim());
                sentenceBuffer = sentenceBuffer.slice(match[0].length);
              }
            },
            onDone: (data) => {
              receivedDone = true;
              if (sentenceBuffer.trim()) {
                enqueueSpeechChunk(sentenceBuffer.trim());
                sentenceBuffer = '';
              }
              setLiveReply('');
              inFlightRef.current = false;
              onConversationUpdated(data.conversation);
              const rawMsg = data.assistantMessage;
              const resolvedContent = String(rawMsg?.content ?? accumulated).trim();
              if (resolvedContent) {
                const committed: ChatMessage = {
                  ...rawMsg,
                  id: rawMsg?.id || `vasst_${Date.now()}`,
                  conversationId: rawMsg?.conversationId || data.conversation.id,
                  role: 'assistant',
                  content: resolvedContent,
                };
                onMessagesChange((prev) => (prev.some((m) => m.id === committed.id) ? prev : [...prev, committed]));
              } else {
                setLocalError('Received an empty voice reply. Please try again.');
                setVoiceState('ERROR');
              }
              if (wasNewConversation) {
                const idToRefresh = data.conversation.id;
                setTimeout(() => onRefreshConversationMeta(idToRefresh), 2400);
              }
            },
            onError: (msg) => {
              receivedError = true;
              setLocalError(msg || 'Voice request failed.');
              inFlightRef.current = false;
              setVoiceState('ERROR');
            },
          }
        );

        if (!receivedDone && !receivedError && !controller.signal.aborted) {
          if (accumulated.trim()) {
            onMessagesChange((prev) => [
              ...prev,
              {
                id: `vstream_${Date.now()}`,
                conversationId: activeConvId || 'local',
                role: 'assistant',
                content: accumulated.trim(),
                provider: 'gemini',
                model: settings?.aiModel || 'gemini-3.5-flash-lite',
                citations: [],
                hasImage: false,
                modality: 'voice',
                createdAt: new Date().toISOString(),
              },
            ]);
          } else {
            setLocalError('Voice stream ended before returning a response. Please retry.');
            setVoiceState('ERROR');
          }
          setLiveReply('');
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setLocalError(err instanceof Error ? err.message : 'Voice request failed.');
          setVoiceState('ERROR');
        }
        setLiveReply('');
      } finally {
        inFlightRef.current = false;
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [
      conversationId,
      enqueueSpeechChunk,
      messages.length,
      onConversationUpdated,
      onMessagesChange,
      onRefreshConversationMeta,
      setVoiceState,
      settings?.aiModel,
      startStreamingSpeechSession,
    ]
  );

  const toggleMic = useCallback(() => {
    primeAudio();
    if (micActive) {
      stopListening();
    } else {
      startListening(handleSpokenTurn, { continuous });
    }
  }, [continuous, handleSpokenTurn, micActive, primeAudio, startListening, stopListening]);

  // Push-to-talk via Space key (hold to speak, release to send)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      if (!micActive) {
        primeAudio();
        setPushHolding(true);
        startListening(handleSpokenTurn, { continuous: false });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (pushHolding) {
        e.preventDefault();
        setPushHolding(false);
        stopListening();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleSpokenTurn, micActive, primeAudio, pushHolding, startListening, stopListening]);

  const activeError = localError || errorMessage;
  const recentMessages = messages.slice(-8);

  return (
    <div className="relative flex h-full flex-col atlas-stage-bg overflow-hidden">
      <div className="pointer-events-none absolute inset-0 atlas-grid-ambient opacity-60" />

      {/* Centerpiece Voice Command Stage */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-6 text-center overflow-y-auto">
        <AtlasOrb
          state={voiceState}
          audioLevel={audioLevel}
          size="lg"
          onClick={voiceState === 'SPEAKING' || voiceState === 'THINKING' ? handleInterrupt : toggleMic}
          ariaLabel={micActive ? 'Stop listening' : 'Start speaking'}
        />

        <div className="mt-4 flex w-full justify-center">
          <VoiceWaveform state={voiceState} audioLevel={audioLevel} />
        </div>

        {/* Live Caption */}
        {(micActive && transcript) || liveReply ? (
          <div className="mt-5 w-full max-w-xl rounded-2xl border border-white/[0.09] bg-[#111317]/90 px-5 py-3.5 text-sm leading-relaxed text-white backdrop-blur-md">
            {micActive ? transcript : liveReply}
          </div>
        ) : (
          <p className="mt-3 text-xs text-[#9A9EA8]">
            {micActive
              ? 'Listening — release or tap Stop when finished'
              : voiceState === 'SPEAKING'
                ? 'Tap orb or Stop to interrupt anytime'
                : 'Tap Speak or hold Space to talk'}
          </p>
        )}

        {activeError && (
          <div className="mt-4 max-w-md rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-4 py-2.5 text-xs text-white">
            {activeError}
          </div>
        )}

        {/* Primary Voice Controls */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={toggleMic}
            className={`flex items-center gap-2 rounded-full px-6 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              micActive
                ? 'bg-white text-[#060607] hover:bg-white/90'
                : 'bg-[#B91C28] text-white shadow-[0_0_24px_rgba(185,28,40,0.4)] hover:bg-[#E32636]'
            }`}
          >
            {micActive ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            <span>{micActive ? 'Stop Mic' : pushHolding ? 'Listening...' : 'Speak'}</span>
          </button>

          <button
            type="button"
            onClick={handleInterrupt}
            disabled={voiceState === 'IDLE' && !micActive}
            className="flex items-center gap-2 rounded-full border border-white/15 bg-[#111317]/80 px-5 py-3 text-sm text-white hover:border-[#E32636] disabled:opacity-35 transition-colors whitespace-nowrap shrink-0"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>Interrupt</span>
          </button>
        </div>

        {/* Minimal Language + Hands-Free Controls */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3 text-xs text-[#9A9EA8]">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-[#111317]/85 p-1">
            {(['auto', 'en', 'hi'] as const).map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => onUpdateSettings({ languageMode: lang })}
                className={`rounded-md px-2.5 py-1 text-xs transition-colors ${
                  settings?.languageMode === lang ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
                }`}
              >
                {lang === 'auto' ? 'Auto' : lang === 'en' ? 'EN' : 'HI'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setContinuous((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
              continuous
                ? 'border-[#C81E2B] bg-[#B91C28]/20 text-white'
                : 'border-white/[0.08] bg-[#111317]/85 text-[#9A9EA8] hover:text-white'
            }`}
          >
            <RotateCcw className="h-3 w-3" />
            <span>{continuous ? 'Hands-Free' : 'Push / Turn'}</span>
          </button>
        </div>
      </div>

      {/* Unified Persistent Transcript Strip (same conversationId as Chat) */}
      {!hideTranscript && recentMessages.length > 0 && (
        <div className="relative z-10 max-h-48 overflow-y-auto border-t border-white/[0.06] bg-[#090a0d]/90 px-4 sm:px-6 py-4 backdrop-blur-md">
          <div className="mx-auto max-w-2xl space-y-2.5">
            {recentMessages.map((m) => (
              <div key={m.id} className="text-xs leading-relaxed">
                <span className={`mr-2 font-medium ${m.role === 'user' ? 'text-[#FF4757]' : 'text-[#9A9EA8]'}`}>
                  {m.role === 'user' ? 'You' : 'A.T.L.A.S.'}
                </span>
                <span className="text-white/85">{m.content}</span>
              </div>
            ))}
            <div ref={transcriptBottomRef} />
          </div>
        </div>
      )}
    </div>
  );
}
