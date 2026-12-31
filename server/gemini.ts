import { GoogleGenAI } from '@google/genai';
import {
  countMessages,
  getConversation,
  getConversationMemories,
  getConversationSummary,
  getMessages,
  retrieveRelevantMemories,
  updateConversationTitle,
  upsertConversationMemory,
  upsertConversationSummary,
} from './db.ts';
import { validateSafeExternalUrl } from './security.ts';
import { ATLAS_TOOL_DECLARATIONS, executeToolDirect, queuePendingToolAction } from './tools.ts';
import type { AtlasSettings, ChatMessage, Citation, PendingAction } from './types.ts';

// Shared Gemini client (reuses HTTP keep-alive connections across requests, bounded timeout)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    timeout: 18_000,
  },
});

// Dedicated v1beta audio client for Gemini 3.5 Transcribe and Gemini 3.8 TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    timeout: 25_000,
  },
});

// Lightweight TTL cache for repeated non-personal stateless URL summaries (never caches personal chat)
const urlSummaryCache = new Map<string, { expiresAt: number; value: { text: string; model: string; url: string } }>();
const URL_CACHE_TTL_MS = 10 * 60 * 1000;

const SUPPORTED_GEMINI_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-helium']);

export function resolveSafeModel(requested: string): string {
  return SUPPORTED_GEMINI_MODELS.has(requested) ? requested : 'gemini-3.5-flash-lite';
}

function buildGenerationConfig(
  model: string,
  requested: string,
  fastVoiceMode = false
): { thinking_level?: 'minimal' | 'low' | 'medium' | 'high' } | undefined {
  // Benchmarked: omitting thinking_level on gemini-3.5-flash-lite uses its native zero-thinking fast path
  if (model === 'gemini-3.5-flash-lite') {
    if (fastVoiceMode || requested === 'minimal' || !requested) return undefined;
    if (requested === 'low' || requested === 'medium') return { thinking_level: requested };
    return undefined;
  }
  if (fastVoiceMode) return { thinking_level: 'minimal' };
  if (requested === 'minimal' || requested === 'low' || requested === 'medium' || requested === 'high') {
    return { thinking_level: requested };
  }
  return { thinking_level: 'minimal' };
}

function buildConversationSystemInstruction(
  settings: AtlasSettings,
  ownerName: string,
  conversationId: string,
  userQuery: string,
  fastVoiceMode = false
): string {
  const languageDirective =
    settings.languageMode === 'hi'
      ? 'Respond primarily in natural, respectful Hindi (Devanagari script), keeping technical terms clear in English.'
      : settings.languageMode === 'en'
        ? 'Respond primarily in clear, natural English.'
        : 'Match English, Hindi, or Hinglish naturally based on the user message.';

  // Two-Layer Memory:
  // Layer 1: Approved Global Memory (preferences/facts shared across chats)
  // Layer 2: Strictly isolated per-conversation memory & rolling summary
  const summary = getConversationSummary(conversationId);
  const relevant = retrieveRelevantMemories({
    query: userQuery,
    conversationId,
    includeGlobal: settings.enableMemoryContext !== false,
    globalLimit: fastVoiceMode ? 5 : 8,
    conversationLimit: fastVoiceMode ? 8 : 14,
  });

  let contextBlock = '';
  if (relevant.global.length > 0) {
    contextBlock +=
      '\n\nApproved User Profile & Preferences (Global Memory):\n' +
      relevant.global.map((m) => `- [${m.category}] ${m.key}: ${m.value}`).join('\n');
  }
  if (summary && summary.summaryText.trim()) {
    contextBlock += `\n\nSummary of Earlier Turns in THIS Conversation:\n${summary.summaryText.trim()}`;
  }
  if (relevant.conversation.length > 0) {
    contextBlock +=
      '\n\nFacts & Decisions Remembered ONLY for THIS Conversation:\n' +
      relevant.conversation.map((m) => `- ${m.key}: ${m.value}`).join('\n');
  }

  const voiceRule = fastVoiceMode
    ? '\nVoice mode: Respond naturally in 1–3 crisp spoken sentences unless detail is requested. No markdown tables or code blocks.'
    : '';

  return `You are A.T.L.A.S. (Advanced Tactical Learning & Assistance System), a fast, intelligent personal AI assistant.
Address the user respectfully as "${ownerName}".
Style: calm, sharp, confident, concise, and subtly witty. Skip filler and long intros.
${languageDirective}
Rules:
- Use Global Memory only for approved user preferences and profile facts.
- Use conversation memory strictly from THIS conversation. Never mix or claim facts from other conversations.
- Recall earlier names, choices, and details inside this conversation accurately.
- Never claim to run arbitrary OS commands or access private secrets.
- Use clean fenced markdown code blocks for code.${voiceRule}${contextBlock}`;
}

function extractCitations(interaction: {
  steps?: Array<{
    type?: string;
    content?: Array<{ type?: string; annotations?: Array<{ type?: string; url?: string; title?: string }> }>;
  }>;
}): Citation[] {
  const seen = new Set<string>();
  const citations: Citation[] = [];
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !seen.has(ann.url)) {
              const checked = validateSafeExternalUrl(ann.url);
              if (checked.ok) {
                seen.add(checked.url);
                citations.push({ url: checked.url, title: ann.title });
              }
            }
          }
        }
      }
    }
  }
  return citations;
}

function isRetryableError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('timeout') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('fetch failed')
  );
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runLocalFallback(
  prompt: string,
  settings: AtlasSettings,
  ownerName: string,
  conversationId: string
): Promise<{ text: string; model: string; provider: string }> {
  const baseUrl = process.env.ATLAS_LOCAL_AI_URL?.trim();
  if (!baseUrl) {
    throw new Error('Local AI provider URL is not configured (set ATLAS_LOCAL_AI_URL on the server).');
  }
  const checked = new URL(baseUrl);
  const endpoint = new URL('/v1/chat/completions', checked.origin).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.localAiModel || 'llama3.2',
        messages: [
          { role: 'system', content: buildConversationSystemInstruction(settings, ownerName, conversationId, prompt) },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`Local AI provider returned HTTP ${res.status}.`);
    }
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('Local AI provider returned an empty response.');
    return { text, model: settings.localAiModel || 'llama3.2', provider: 'local' };
  } finally {
    clearTimeout(timer);
  }
}

function shouldAttachTools(userText: string): boolean {
  const lower = userText.toLowerCase();
  return (
    /\b(note|task|remind|reminder|memory|remember that|system info|diagnostics|open link|open url)\b/.test(lower) ||
    /(नोट|टास्क|याद दिला|याद रख|सिस्टम)/.test(userText)
  );
}

// Fast unary fallback (kept for legacy /api/chat callers)
export async function generateAtlasReply(params: {
  conversationId: string;
  history: ChatMessage[];
  userText: string;
  settings: AtlasSettings;
  ownerName: string;
  image?: { base64: string; mimeType: string } | null;
  useWebSearch?: boolean;
  urlToSummarize?: string;
}): Promise<{
  text: string;
  provider: string;
  model: string;
  citations: Citation[];
  pendingActions: PendingAction[];
}> {
  let collected = '';
  const result = await streamAtlasReply(params, {
    onTextDelta: (delta) => {
      collected += delta;
    },
  });
  return {
    text: result.text || collected.trim(),
    provider: result.provider,
    model: result.model,
    citations: result.citations,
    pendingActions: result.pendingActions,
  };
}

export interface StreamCallbacks {
  signal?: AbortSignal;
  onTextDelta: (delta: string) => void;
  onToolActions?: (actions: PendingAction[]) => void;
}

export async function streamAtlasReply(
  params: {
    conversationId: string;
    history: ChatMessage[];
    userText: string;
    settings: AtlasSettings;
    ownerName: string;
    image?: { base64: string; mimeType: string } | null;
    useWebSearch?: boolean;
    urlToSummarize?: string;
    fastVoiceMode?: boolean;
  },
  callbacks: StreamCallbacks
): Promise<{
  text: string;
  provider: string;
  model: string;
  citations: Citation[];
  pendingActions: PendingAction[];
  ttftMs: number;
  totalMs: number;
}> {
  const startedAt = Date.now();
  let ttftMs = 0;

  const { settings, ownerName, userText, history, conversationId, image, useWebSearch, urlToSummarize, fastVoiceMode } =
    params;

  if (settings.aiProvider === 'local' && !image) {
    const localRes = await runLocalFallback(userText, settings, ownerName, conversationId);
    if (!callbacks.signal?.aborted) {
      ttftMs = Date.now() - startedAt;
      callbacks.onTextDelta(localRes.text);
    }
    return {
      ...localRes,
      citations: [],
      pendingActions: [],
      ttftMs,
      totalMs: Date.now() - startedAt,
    };
  }

  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }

  const primaryModel = resolveSafeModel(settings.aiModel);
  // Prefer fast retry on primary model before falling back to slower model
  const candidateModels =
    primaryModel === 'gemini-3.5-flash-lite'
      ? ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-helium']
      : [primaryModel, 'gemini-3.5-flash-lite'];
  const systemInstruction = buildConversationSystemInstruction(settings, ownerName, conversationId, userText, fastVoiceMode);

  // Attach tools/search selectively to avoid unnecessary latency on normal chat turns
  const tools: Array<Record<string, unknown>> = [];
  if (!fastVoiceMode && shouldAttachTools(userText)) {
    tools.push(...ATLAS_TOOL_DECLARATIONS);
  }
  if (useWebSearch) {
    tools.push({ type: 'google_search' });
  }
  if (urlToSummarize) {
    const validated = validateSafeExternalUrl(urlToSummarize);
    if (validated.ok) tools.push({ type: 'url_context' });
  }

  // Keep context compact: last 10 turns from THIS conversation + summary/memory in system prompt
  const recentHistory = history.slice(-10).map((m) => ({
    type: m.role === 'user' ? ('user_input' as const) : ('model_output' as const),
    content: [{ type: 'text' as const, text: m.content }],
  }));

  const currentContent: Array<Record<string, unknown>> = [];
  if (image) {
    currentContent.push({ type: 'image', mime_type: image.mimeType, data: image.base64 });
  }
  currentContent.push({
    type: 'text',
    text: urlToSummarize ? `${userText}\n\nReference URL: ${urlToSummarize}` : userText,
  });

  const inputBlocks = [...recentHistory, { type: 'user_input', content: currentContent }];

  let lastError: unknown = null;

  for (let attempt = 0; attempt < candidateModels.length; attempt++) {
    if (callbacks.signal?.aborted) break;
    const model = candidateModels[attempt];
    const generationConfig = buildGenerationConfig(model, settings.thinkingLevel, fastVoiceMode);

    let fullText = '';
    const capturedSteps: Array<{
      type?: string;
      id?: string;
      name?: string;
      arguments?: Record<string, unknown>;
      content?: Array<{ type?: string; annotations?: Array<{ type?: string; url?: string; title?: string }> }>;
    }> = [];
    const functionCalls: Array<{ id?: string; name: string; arguments?: Record<string, unknown> }> = [];
    const citationsSeen = new Set<string>();
    const citations: Citation[] = [];

    try {
      const requestPayload: Record<string, unknown> = {
        model,
        input: inputBlocks,
        system_instruction: systemInstruction,
        stream: true,
        store: false,
      };
      if (generationConfig) requestPayload.generation_config = generationConfig;
      if (tools.length > 0) requestPayload.tools = tools;

      const stream = (await ai.interactions.create(requestPayload as never)) as unknown as AsyncIterable<unknown>;
      const iterator = stream[Symbol.asyncIterator]();

      try {
        while (true) {
          if (callbacks.signal?.aborted) {
            await iterator.return?.();
            break;
          }
          const { value: event, done } = await iterator.next();
          if (done) break;
          if (callbacks.signal?.aborted) {
            await iterator.return?.();
            break;
          }

          const ev = event as {
            event_type?: string;
            delta?: { type?: string; text?: string };
            step?: {
              type?: string;
              id?: string;
              name?: string;
              arguments?: Record<string, unknown>;
              content?: Array<{ type?: string; annotations?: Array<{ type?: string; url?: string; title?: string }> }>;
            };
          };

          if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
            if (ttftMs === 0) ttftMs = Date.now() - startedAt;
            fullText += ev.delta.text;
            callbacks.onTextDelta(ev.delta.text);
          } else if (ev.event_type === 'step.stop' && ev.step) {
            capturedSteps.push(ev.step);
            if (ev.step.type === 'function_call' && ev.step.name) {
              functionCalls.push({
                id: ev.step.id,
                name: ev.step.name,
                arguments: (ev.step.arguments ?? {}) as Record<string, unknown>,
              });
            } else if (ev.step.type === 'model_output') {
              for (const block of ev.step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url && !citationsSeen.has(ann.url)) {
                      const checked = validateSafeExternalUrl(ann.url);
                      if (checked.ok) {
                        citationsSeen.add(checked.url);
                        citations.push({ url: checked.url, title: ann.title });
                      }
                    }
                  }
                }
              }
            }
          }
        }
      } finally {
        if (callbacks.signal?.aborted) {
          iterator.return?.().catch(() => {});
        }
      }

      const pendingActions: PendingAction[] = [];

      if (!callbacks.signal?.aborted && functionCalls.length > 0) {
        const resultSteps = functionCalls.map((call) => {
          const args = call.arguments ?? {};
          const isReadOnly = call.name === 'get_system_info' || call.name === 'search_approved_memory';
          const needsConfirmation =
            call.name === 'propose_memory' ||
            call.name === 'open_safe_url' ||
            (settings.requireActionConfirmation && !isReadOnly);

          if (needsConfirmation) {
            const queued = queuePendingToolAction(conversationId, call.name, args);
            pendingActions.push(queued);
            return {
              type: 'function_result' as const,
              call_id: call.id,
              name: call.name,
              result: JSON.stringify({
                status: 'awaiting_owner_confirmation',
                actionId: queued.id,
                title: queued.title,
              }),
            };
          }
          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(executeToolDirect(call.name, args)),
          };
        });

        if (pendingActions.length > 0 && callbacks.onToolActions) {
          callbacks.onToolActions(pendingActions);
        }

        const followUpPayload: Record<string, unknown> = {
          model,
          input: [...inputBlocks, ...capturedSteps, ...resultSteps],
          system_instruction: systemInstruction,
          tools,
          stream: true,
          store: false,
        };
        if (generationConfig) followUpPayload.generation_config = generationConfig;
        const followUp = (await ai.interactions.create(followUpPayload as never)) as unknown as AsyncIterable<unknown>;

        for await (const event of followUp) {
          if (callbacks.signal?.aborted) break;
          const ev = event as { event_type?: string; delta?: { type?: string; text?: string } };
          if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
            if (ttftMs === 0) ttftMs = Date.now() - startedAt;
            fullText += ev.delta.text;
            callbacks.onTextDelta(ev.delta.text);
          }
        }
      }

      if (!fullText.trim() && pendingActions.length > 0) {
        const note = `I have prepared ${pendingActions.length} action(s) for your confirmation.`;
        fullText = note;
        callbacks.onTextDelta(note);
      }

      return {
        text: fullText.trim(),
        provider: 'gemini',
        model,
        citations,
        pendingActions,
        ttftMs: ttftMs || Date.now() - startedAt,
        totalMs: Date.now() - startedAt,
      };
    } catch (err) {
      lastError = err;
      // Only retry/fallback before any text tokens have been streamed to avoid duplicate partial text
      if (fullText.length === 0 && !callbacks.signal?.aborted && isRetryableError(err) && attempt < candidateModels.length - 1) {
        await sleep(150);
        continue;
      }
      throw err;
    }
  }

  if (callbacks.signal?.aborted) {
    return {
      text: '',
      provider: 'gemini',
      model: primaryModel,
      citations: [],
      pendingActions: [],
      ttftMs: 0,
      totalMs: Date.now() - startedAt,
    };
  }

  // Optional local fallback if Gemini is unreachable and local server is configured
  if (process.env.ATLAS_LOCAL_AI_URL?.trim() && !image && !callbacks.signal?.aborted) {
    const localRes = await runLocalFallback(userText, settings, ownerName, conversationId);
    ttftMs = Date.now() - startedAt;
    callbacks.onTextDelta(localRes.text);
    return {
      ...localRes,
      citations: [],
      pendingActions: [],
      ttftMs,
      totalMs: Date.now() - startedAt,
    };
  }

  throw lastError || new Error('Failed to generate a response.');
}

// ---------- Background Non-Blocking Tasks (Zero Latency Impact) ----------

export async function autoTitleConversationInBackground(conversationId: string, firstUserText: string, userId = 'owner'): Promise<string | null> {
  try {
    if (!process.env.GEMINI_API_KEY?.trim()) return null;
    const conv = getConversation(conversationId, userId);
    if (!conv || !conv.titleAuto) return null;

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Generate a concise 3 to 5 word title (no quotes, no trailing period) summarizing this conversation starter:\n\n"${firstUserText.slice(0, 300)}"`,
      generation_config: { thinking_level: 'minimal' } as never,
      store: false,
    });
    const title = (interaction.output_text || '').replace(/["'\n]/g, '').trim().slice(0, 64);
    if (title) {
      updateConversationTitle(conversationId, title, true, userId);
      return title;
    }
  } catch {
    // Non-critical background task
  }
  return null;
}

export async function refreshConversationMemoryInBackground(conversationId: string): Promise<void> {
  try {
    if (!process.env.GEMINI_API_KEY?.trim()) return;
    const total = countMessages(conversationId);
    const existingSummary = getConversationSummary(conversationId);
    const covered = existingSummary?.messageCountCovered ?? 0;

    // Extract facts/decisions early (from 2+ messages) and refresh rolling summary every 6 new messages
    const shouldSummarize = total >= 10 && total - covered >= 6;
    const shouldExtractMemory = total >= 2 && (total <= 6 || total % 4 === 0);
    if (!shouldSummarize && !shouldExtractMemory) return;

    const recentMsgs = getMessages(conversationId, 16);
    if (recentMsgs.length < 2) return;

    const transcript = recentMsgs
      .map((m) => `${m.role === 'user' ? 'User' : 'ATLAS'}: ${m.content.slice(0, 500)}`)
      .join('\n');

    const priorSummaryText = existingSummary?.summaryText || 'None yet.';
    const existingMemories = getConversationMemories(conversationId)
      .map((m) => `${m.key}: ${m.value}`)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `You maintain isolated memory strictly for ONE conversation.
Prior summary: ${priorSummaryText}
Existing facts for this conversation:
${existingMemories || 'None.'}

Recent turns in this conversation:
${transcript}

Return JSON with:
1. "summary": updated concise rolling summary (max 140 words) capturing decisions, topic, and goals in THIS conversation.
2. "facts": up to 5 NEW or UPDATED durable key-value facts/decisions/names/preferences explicitly stated by the user in THIS conversation (skip greetings, trivial banter, and never store passwords/secrets).`,
      generation_config: { thinking_level: 'minimal' } as never,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            facts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  key: { type: 'string' },
                  value: { type: 'string' },
                },
                required: ['key', 'value'],
              },
            },
          },
          required: ['summary', 'facts'],
        },
      } as never,
      store: false,
    });

    const raw = (interaction.output_text || '').trim();
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      summary?: string;
      facts?: Array<{ key?: string; value?: string }>;
    };

    if (shouldSummarize && parsed.summary && parsed.summary.trim().length > 10) {
      upsertConversationSummary(conversationId, parsed.summary.trim(), total);
    } else if (!existingSummary && total >= 6 && parsed.summary) {
      upsertConversationSummary(conversationId, parsed.summary.trim(), total);
    }

    if (Array.isArray(parsed.facts)) {
      for (const f of parsed.facts.slice(0, 5)) {
        if (f.key && f.value && f.key.trim().length >= 2 && f.value.trim().length >= 2) {
          upsertConversationMemory(conversationId, f.key.trim(), f.value.trim());
        }
      }
    }
  } catch {
    // Non-critical background memory refresh
  }
}

// ---------- Vision, Web Search, URL Summary, Transcribe & Streaming TTS (Preserved) ----------

export async function analyzeVisionImage(params: {
  base64: string;
  mimeType: string;
  prompt: string;
  mode: 'analyze' | 'ocr' | 'summarize' | 'qa';
  settings: AtlasSettings;
}): Promise<{ text: string; model: string }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }

  const model = resolveSafeModel(params.settings.aiModel);
  const modePrompt =
    params.mode === 'ocr'
      ? 'Extract all visible text accurately preserving layout and line breaks where helpful. Then add a brief summary.'
      : params.mode === 'summarize'
        ? 'Provide a concise structured summary of this image, key subjects, context, and notable details.'
        : params.mode === 'qa'
          ? params.prompt.trim() || 'Describe what is visible and answer any implied questions.'
          : params.prompt.trim() || 'Analyze this image thoroughly: identify key elements, text, structure, and actionable observations.';

  const interaction = await ai.interactions.create({
    model,
    input: [
      { type: 'image', mime_type: params.mimeType, data: params.base64 },
      { type: 'text', text: modePrompt },
    ],
    system_instruction: 'You are the Vision Engine of A.T.L.A.S. Be precise, objective, and clear.',
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Vision engine returned an empty analysis.');
  return { text, model };
}

export async function summarizeUrlWithGemini(
  url: string,
  settings: AtlasSettings
): Promise<{ text: string; model: string; url: string }> {
  const checked = validateSafeExternalUrl(url);
  if (!checked.ok) throw new Error(checked.error);
  const cached = urlSummaryCache.get(checked.url);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }
  const model = resolveSafeModel(settings.aiModel);
  const interaction = await ai.interactions.create({
    model,
    input: `Fetch and summarize the key points and takeaways from ${checked.url}.`,
    tools: [{ type: 'url_context' }] as never,
    store: false,
  });
  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Could not summarize the requested URL.');
  const value = { text, model, url: checked.url };
  if (urlSummaryCache.size >= 50) {
    const oldestKey = urlSummaryCache.keys().next().value;
    if (oldestKey) urlSummaryCache.delete(oldestKey);
  }
  urlSummaryCache.set(checked.url, { expiresAt: Date.now() + URL_CACHE_TTL_MS, value });
  return value;
}

export async function webSearchWithGemini(
  query: string,
  settings: AtlasSettings
): Promise<{ text: string; citations: Citation[]; model: string }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }
  const model = resolveSafeModel(settings.aiModel);
  const interaction = await ai.interactions.create({
    model,
    input: query,
    tools: [{ type: 'google_search' }],
    system_instruction: 'You are A.T.L.A.S. performing a live web search briefing. Provide crisp, cited findings.',
    store: false,
  });
  const text = interaction.output_text?.trim();
  if (!text) throw new Error('Web search returned an empty briefing.');
  return { text, citations: extractCitations(interaction as never), model };
}

export async function transcribeAudioClip(base64Audio: string, mimeType: string): Promise<{ text: string }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }
  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      { type: 'audio', data: base64Audio, mime_type: mimeType },
      { type: 'text', text: 'Transcribe this audio accurately. Support both English and Hindi naturally.' },
    ],
    store: false,
  });
  return { text: interaction.output_text?.trim() || '' };
}

export async function synthesizeSpeech(params: {
  text: string;
  voice: string;
  language: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }
  const allowedVoices = new Set(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']);
  const safeVoice = allowedVoices.has(params.voice) ? params.voice : 'Charon';
  const langCode = params.language === 'hi' ? 'hi-IN' : 'en-US';
  const cleanedText = params.text.replace(/[*_`#>\[\]]/g, '').slice(0, 1200);

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: cleanedText,
        annotations: [{ type: 'speech_metadata', style: 'Calm, confident, deep, natural personal assistant voice' }],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ language: langCode, voice: safeVoice }] },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) throw new Error('Speech synthesis did not return audio data.');
  return { audioBase64: audio.data, mimeType: audio.mime_type || 'audio/wav' };
}

export async function streamSpeechPcm(
  params: { text: string; voice: string; language: string; signal?: AbortSignal },
  onPcmChunk: (base64Chunk: string) => void
): Promise<{ ttfaMs: number; chunkCount: number }> {
  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error('API_KEY_INVALID: GEMINI_API_KEY is not configured on the server.');
  }
  const startedAt = Date.now();
  let ttfaMs = 0;
  let chunkCount = 0;

  const allowedVoices = new Set(['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr']);
  const safeVoice = allowedVoices.has(params.voice) ? params.voice : 'Charon';
  const langCode = params.language === 'hi' ? 'hi-IN' : 'en-US';
  const cleanedText = params.text.replace(/[*_`#>\[\]]/g, '').trim().slice(0, 900);
  if (!cleanedText) return { ttfaMs: 0, chunkCount: 0 };

  const stream = await audioAi.interactions.create({
    model: 'gemini-3.8-flash-lite-tts',
    input: [
      {
        type: 'text',
        text: cleanedText,
        annotations: [
          {
            type: 'speech_metadata',
            style: 'Natural, calm, confident, warm personal assistant voice with crisp conversational pacing',
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: { speech_config: [{ language: langCode, voice: safeVoice }] },
    stream: true,
    store: false,
  });

  const iterator = (stream as unknown as AsyncIterable<unknown>)[Symbol.asyncIterator]();
  try {
    while (true) {
      if (params.signal?.aborted) {
        await iterator.return?.();
        break;
      }
      const { value: event, done } = await iterator.next();
      if (done) break;
      if (params.signal?.aborted) {
        await iterator.return?.();
        break;
      }
      const ev = event as { event_type?: string; delta?: { type?: string; data?: string } };
      if (ev.event_type === 'step.delta' && ev.delta?.type === 'audio' && ev.delta.data) {
        if (ttfaMs === 0) ttfaMs = Date.now() - startedAt;
        chunkCount += 1;
        onPcmChunk(ev.delta.data);
      }
    }
  } finally {
    if (params.signal?.aborted) {
      iterator.return?.().catch(() => {});
    }
  }

  return { ttfaMs, chunkCount };
}
