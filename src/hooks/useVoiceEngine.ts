import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { AtlasSettings, VoiceState } from '../types';

export interface VoiceLatencyMetrics {
  sttLatencyMs: number | null;
  ttftMs: number | null;
  ttfaMs: number | null;
  interruptMs: number | null;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  }
}

function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(len / 2));
}

export function useVoiceEngine(settings: AtlasSettings | null) {
  const [voiceState, setVoiceState] = useState<VoiceState>('IDLE');
  const [micActive, setMicActive] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [transcript, setTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<VoiceLatencyMetrics>({
    sttLatencyMs: null,
    ttftMs: null,
    ttfaMs: null,
    interruptMs: null,
  });

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  // Streaming PCM playback context & scheduler
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlayTimeRef = useRef<number>(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const sentenceQueueRef = useRef<string[]>([]);
  const processingQueueRef = useRef<boolean>(false);
  const firstAudioStartRef = useRef<number | null>(null);
  const firstAudioRecordedRef = useRef<boolean>(false);
  const currentAudioElRef = useRef<HTMLAudioElement | null>(null);
  const speechStartedAtRef = useRef<number | null>(null);

  const ensurePlaybackCtx = useCallback(() => {
    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      playbackCtxRef.current = new AudioCtx({ sampleRate: 24000 });
    }
    if (playbackCtxRef.current.state === 'suspended') {
      playbackCtxRef.current.resume().catch(() => {});
    }
    return playbackCtxRef.current;
  }, []);

  const cleanupAudioMeter = useCallback(() => {
    if (meterRafRef.current !== null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (meterCtxRef.current && meterCtxRef.current.state !== 'closed') {
      meterCtxRef.current.close().catch(() => {});
      meterCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopSpeaking = useCallback((): number => {
    const t0 = performance.now();
    sentenceQueueRef.current = [];
    processingQueueRef.current = false;

    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }

    activeSourcesRef.current.forEach((src) => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    });
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;

    if (currentAudioElRef.current) {
      currentAudioElRef.current.pause();
      currentAudioElRef.current.src = '';
      currentAudioElRef.current = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const elapsed = Math.max(1, Math.round(performance.now() - t0));
    setMetrics((prev) => ({ ...prev, interruptMs: elapsed }));
    setVoiceState((prev) => (prev === 'SPEAKING' ? 'IDLE' : prev));
    return elapsed;
  }, []);

  const stopListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setMicActive(false);
    cleanupAudioMeter();
    setVoiceState((prev) => (prev === 'LISTENING' ? 'IDLE' : prev));
  }, [cleanupAudioMeter]);

  const schedulePcmChunk = useCallback(
    (pcmBase64: string, sampleRate: number) => {
      const ctx = ensurePlaybackCtx();
      const int16 = base64ToInt16(pcmBase64);
      if (int16.length === 0) return;

      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768;
      }

      const buffer = ctx.createBuffer(1, float32.length, sampleRate);
      buffer.copyToChannel(float32, 0);

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = settings?.speakingRate ?? 1.0;
      src.connect(ctx.destination);

      const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
      src.start(startAt);
      nextPlayTimeRef.current = startAt + buffer.duration / (settings?.speakingRate ?? 1.0);

      activeSourcesRef.current.add(src);
      src.onended = () => {
        activeSourcesRef.current.delete(src);
        if (activeSourcesRef.current.size === 0 && sentenceQueueRef.current.length === 0 && !processingQueueRef.current) {
          setVoiceState((prev) => (prev === 'SPEAKING' ? 'IDLE' : prev));
        }
      };

      if (!firstAudioRecordedRef.current && firstAudioStartRef.current !== null) {
        firstAudioRecordedRef.current = true;
        const ttfa = Math.round(performance.now() - firstAudioStartRef.current);
        setMetrics((prev) => ({ ...prev, ttfaMs: ttfa }));
      }
    },
    [ensurePlaybackCtx, settings?.speakingRate]
  );

  const drainSentenceQueue = useCallback(async () => {
    if (processingQueueRef.current) return;
    processingQueueRef.current = true;
    setVoiceState('SPEAKING');

    while (sentenceQueueRef.current.length > 0) {
      const chunkText = sentenceQueueRef.current.shift()!;
      const cleaned = chunkText.replace(/[*_`#>\[\]]/g, '').trim();
      if (!cleaned) continue;

      const abortController = new AbortController();
      ttsAbortRef.current = abortController;

      const lang = settings?.languageMode === 'hi' || /[\u0900-\u097F]/.test(cleaned) ? 'hi' : 'en';
      const voice = settings?.voiceName ?? 'Charon';

      try {
        await api.streamTtsPcm(
          { text: cleaned, voice, language: lang },
          {
            signal: abortController.signal,
            onChunk: (pcmBase64, sampleRate) => {
              if (!abortController.signal.aborted) {
                schedulePcmChunk(pcmBase64, sampleRate);
              }
            },
          }
        );
      } catch {
        if (abortController.signal.aborted) {
          processingQueueRef.current = false;
          return;
        }
        // Fallback to native browser speech synthesis for instant low-latency audio
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          await new Promise<void>((resolve) => {
            const utter = new SpeechSynthesisUtterance(cleaned);
            utter.lang = lang === 'hi' ? 'hi-IN' : 'en-US';
            utter.rate = settings?.speakingRate ?? 1.0;
            utter.pitch = 0.9;
            utter.onstart = () => {
              if (!firstAudioRecordedRef.current && firstAudioStartRef.current !== null) {
                firstAudioRecordedRef.current = true;
                setMetrics((prev) => ({
                  ...prev,
                  ttfaMs: Math.round(performance.now() - (firstAudioStartRef.current ?? performance.now())),
                }));
              }
            };
            utter.onend = () => resolve();
            utter.onerror = () => resolve();
            window.speechSynthesis.speak(utter);
          });
        }
      }
    }

    ttsAbortRef.current = null;
    processingQueueRef.current = false;
    if (activeSourcesRef.current.size === 0) {
      setVoiceState((prev) => (prev === 'SPEAKING' ? 'IDLE' : prev));
    }
  }, [schedulePcmChunk, settings?.languageMode, settings?.speakingRate, settings?.voiceName]);

  const primeAudio = useCallback(() => {
    try {
      ensurePlaybackCtx();
    } catch {
      // Ignore if AudioContext cannot start yet
    }
  }, [ensurePlaybackCtx]);

  const startStreamingSpeechSession = useCallback(() => {
    stopSpeaking();
    primeAudio();
    firstAudioStartRef.current = performance.now();
    firstAudioRecordedRef.current = false;
  }, [primeAudio, stopSpeaking]);

  const enqueueSpeechChunk = useCallback(
    (sentence: string) => {
      if (!sentence.trim()) return;
      sentenceQueueRef.current.push(sentence);
      drainSentenceQueue();
    },
    [drainSentenceQueue]
  );

  const speakText = useCallback(
    async (text: string) => {
      if (!text.trim()) return;
      startStreamingSpeechSession();
      // Split into short sentence chunks so chunk 1 begins playing right away
      const parts = text
        .split(/(?<=[.!?।])\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) {
        enqueueSpeechChunk(text);
      } else {
        for (const p of parts) enqueueSpeechChunk(p);
      }
    },
    [enqueueSpeechChunk, startStreamingSpeechSession]
  );

  const startAudioMeter = useCallback(
    async (onBargeIn?: () => void): Promise<MediaStream | null> => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        meterCtxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        let loudFrames = 0;
        const tick = () => {
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
          const avg = sum / dataArray.length / 255;
          const level = Math.min(1, avg * 2.4);
          setAudioLevel(level);

          if (onBargeIn && level > 0.42) {
            loudFrames += 1;
            if (loudFrames >= 4) {
              loudFrames = 0;
              onBargeIn();
            }
          } else {
            loudFrames = 0;
          }

          meterRafRef.current = requestAnimationFrame(tick);
        };
        meterRafRef.current = requestAnimationFrame(tick);
        return stream;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Microphone permission denied.';
        setErrorMessage(msg);
        setVoiceState('ERROR');
        return null;
      }
    },
    []
  );

  const startListening = useCallback(
    async (onFinalTranscript: (text: string) => void, options?: { continuous?: boolean }) => {
      setErrorMessage(null);
      stopSpeaking();
      setTranscript('');
      speechStartedAtRef.current = performance.now();

      const stream = await startAudioMeter();
      if (!stream) return;

      setMicActive(true);
      setVoiceState('LISTENING');

      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (SpeechRec) {
        const rec = new SpeechRec();
        rec.lang = settings?.languageMode === 'hi' ? 'hi-IN' : 'en-US';
        rec.continuous = Boolean(options?.continuous);
        rec.interimResults = true;

        let finalCollected = '';
        let firstSpeechTs: number | null = null;
        rec.onresult = (event) => {
          if (firstSpeechTs === null) firstSpeechTs = performance.now();
          let interim = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const chunk = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalCollected += chunk + ' ';
            } else {
              interim += chunk;
            }
          }
          setTranscript((finalCollected + interim).trim());

          // Check barge-in stop in continuous mode once a final chunk settles
          if (options?.continuous && finalCollected.trim().length > 0 && !interim.trim()) {
            const cleaned = finalCollected.trim();
            finalCollected = '';
            const sttMs = Math.round(performance.now() - (firstSpeechTs ?? performance.now()));
            firstSpeechTs = null;
            setMetrics((prev) => ({ ...prev, sttLatencyMs: sttMs }));
            onFinalTranscript(cleaned);
          }
        };
        rec.onerror = (event) => {
          if (event.error !== 'no-speech' && event.error !== 'aborted') {
            setErrorMessage(`Speech recognition error: ${event.error}`);
            setVoiceState('ERROR');
          }
        };
        rec.onend = () => {
          setMicActive(false);
          cleanupAudioMeter();
          const cleaned = finalCollected.trim();
          if (cleaned) {
            const sttMs = Math.round(performance.now() - (firstSpeechTs ?? speechStartedAtRef.current ?? performance.now()));
            setMetrics((prev) => ({ ...prev, sttLatencyMs: sttMs }));
            onFinalTranscript(cleaned);
          } else {
            setVoiceState((prev) => (prev === 'LISTENING' ? 'IDLE' : prev));
          }
        };
        recognitionRef.current = rec;
        try {
          rec.start();
          return;
        } catch {
          // Fall through to MediaRecorder
        }
      }

      if (typeof MediaRecorder !== 'undefined') {
        recordedChunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        const recStart = performance.now();
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          const blob = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          cleanupAudioMeter();
          setMicActive(false);
          if (blob.size < 400) {
            setVoiceState('IDLE');
            return;
          }
          setVoiceState('THINKING');
          try {
            const reader = new FileReader();
            const base64: string = await new Promise((resolve, reject) => {
              reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
              reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
              reader.readAsDataURL(blob);
            });
            const { text } = await api.transcribeAudio(base64, blob.type || 'audio/webm');
            setMetrics((prev) => ({ ...prev, sttLatencyMs: Math.round(performance.now() - recStart) }));
            if (text.trim()) {
              setTranscript(text.trim());
              onFinalTranscript(text.trim());
            } else {
              setVoiceState('IDLE');
            }
          } catch (err) {
            setErrorMessage(err instanceof Error ? err.message : 'Transcription failed.');
            setVoiceState('ERROR');
          }
        };
        recorder.start();
      } else {
        cleanupAudioMeter();
        setMicActive(false);
        setErrorMessage('Speech input is not supported in this browser.');
        setVoiceState('ERROR');
      }
    },
    [cleanupAudioMeter, settings?.languageMode, startAudioMeter, stopSpeaking]
  );

  const recordTtft = useCallback((ttftMs: number) => {
    setMetrics((prev) => ({ ...prev, ttftMs }));
  }, []);

  useEffect(() => {
    return () => {
      stopListening();
      stopSpeaking();
      if (playbackCtxRef.current && playbackCtxRef.current.state !== 'closed') {
        playbackCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopListening, stopSpeaking]);

  return {
    voiceState,
    setVoiceState,
    micActive,
    audioLevel,
    transcript,
    setTranscript,
    errorMessage,
    setErrorMessage,
    metrics,
    recordTtft,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
    primeAudio,
    startStreamingSpeechSession,
    enqueueSpeechChunk,
  };
}
