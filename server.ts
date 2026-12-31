import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  addMessage,
  addVoiceTranscript,
  clearAllConversations,
  clearConversationMessages,
  clearExpiredSessions,
  createConversation,
  createMemory,
  createNote,
  createSession,
  createTask,
  deleteConversation,
  deleteConversationMemory,
  deleteLastAssistantMessage,
  deleteMemory,
  deleteNote,
  deleteSession,
  deleteTask,
  getConversation,
  getConversationMemories,
  getConversationSummary,
  getDatabaseStats,
  getMessages,
  getOwnerRecord,
  getSettings,
  getVoiceTranscripts,
  listActionLogs,
  listConversations,
  listConversationsPaginated,
  listDevices,
  listMemories,
  listNotes,
  listPendingActions,
  listTasks,
  logAction,
  saveOwnerRecord,
  searchMessages,
  touchConversationMode,
  updateConversationMemory,
  updateConversationTitle,
  updateMemory,
  updateNote,
  updateSettings,
  updateTask,
  upsertConversationMemory,
  verifySession,
} from './server/db.ts';
import {
  analyzeVisionImage,
  autoTitleConversationInBackground,
  generateAtlasReply,
  refreshConversationMemoryInBackground,
  resolveSafeModel,
  streamAtlasReply,
  streamSpeechPcm,
  summarizeUrlWithGemini,
  synthesizeSpeech,
  transcribeAudioClip,
  webSearchWithGemini,
} from './server/gemini.ts';
import {
  createRateLimiter,
  extractBearerToken,
  formatSafeError,
  generateSessionToken,
  hashSecret,
  safeCompareStrings,
  sanitizeText,
  verifySecret,
} from './server/security.ts';
import { getReleasesPayload, resolveLocalDownloadFile } from './server/releases.ts';
import { collectSystemInfo, resolvePendingAction } from './server/tools.ts';
import type { AtlasSettings, MemoryItem, TaskItem } from './server/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '15mb' }));

clearExpiredSessions();
setInterval(clearExpiredSessions, 1000 * 60 * 60).unref();

const authLimiter = createRateLimiter({ windowMs: 60_000, max: 25, keyPrefix: 'auth' });
const aiLimiter = createRateLimiter({ windowMs: 60_000, max: 50, keyPrefix: 'ai' });

interface AuthenticatedRequest extends Request {
  userId?: string;
  ownerName?: string;
}

function getEnvPasscode(): string {
  return process.env.ATLAS_OWNER_PASSCODE?.trim() || '';
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  const session = verifySession(token);
  if (!session) return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
  req.userId = session.userId;
  req.ownerName = session.ownerName;
  return next();
}

// ---------- Public Health ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'A.T.L.A.S.', timestamp: new Date().toISOString() });
});

// ---------- Owner Auth Routes ----------
app.get('/api/auth/status', (req: AuthenticatedRequest, res) => {
  const envPasscode = getEnvPasscode();
  const owner = getOwnerRecord();
  const setupRequired = !envPasscode && !owner;
  const token = extractBearerToken(req);
  const session = token ? verifySession(token) : null;

  res.json({
    authenticated: Boolean(session),
    setupRequired,
    usingEnvPasscode: Boolean(envPasscode),
    ownerName: session?.ownerName || owner?.ownerName || 'Commander',
  });
});

app.post('/api/auth/setup', authLimiter, (req, res) => {
  const envPasscode = getEnvPasscode();
  if (envPasscode) {
    return res.status(409).json({
      error: 'Owner passcode is already configured via ATLAS_OWNER_PASSCODE environment variable.',
    });
  }
  const existing = getOwnerRecord();
  if (existing) {
    return res.status(409).json({ error: 'Owner account has already been initialized. Please sign in.' });
  }

  const ownerName = sanitizeText(req.body?.ownerName, 60) || 'Commander';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 6 || password.length > 128) {
    return res.status(400).json({ error: 'Passcode must be between 6 and 128 characters.' });
  }

  saveOwnerRecord(ownerName, hashSecret(password));
  const token = generateSessionToken();
  createSession(token, ownerName, sanitizeText(req.body?.deviceLabel, 80) || 'Web Console', 'owner');
  logAction('owner_setup', `Initialized owner account for ${ownerName}.`, 'executed', 'high');
  res.status(201).json({ token, ownerName });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) return res.status(400).json({ error: 'Passcode is required.' });

  const envPasscode = getEnvPasscode();
  const owner = getOwnerRecord();
  let verified = false;
  const ownerName = owner?.ownerName || 'Commander';

  if (envPasscode) {
    verified = safeCompareStrings(password, envPasscode);
  } else if (owner) {
    verified = verifySecret(password, owner.passwordHash);
  } else {
    return res.status(400).json({ error: 'First-run setup required. Create your owner passcode first.' });
  }

  if (!verified) {
    logAction('owner_login', 'Failed owner login attempt.', 'rejected', 'high');
    return res.status(401).json({ error: 'Invalid passcode.' });
  }

  const token = generateSessionToken();
  createSession(token, ownerName, sanitizeText(req.body?.deviceLabel, 80) || 'Web Console', 'owner');
  logAction('owner_login', `Owner session opened for ${ownerName}.`, 'executed', 'low');
  res.json({ token, ownerName });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) deleteSession(token);
  res.json({ ok: true });
});

// ---------- Protected API ----------
app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path.startsWith('/auth/')) return next();
  return requireAuth(req as AuthenticatedRequest, res, next);
});

app.get('/api/dashboard', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  res.json({
    ownerName: req.ownerName || 'Commander',
    greeting: 'Good to see you. A.T.L.A.S. systems are online. How may I assist you?',
    stats: getDatabaseStats(),
    recentConversations: listConversations('', userId, 10, 0),
    pendingActions: listPendingActions('pending'),
    recentTasks: listTasks().filter((t) => t.status !== 'done').slice(0, 5),
    devices: listDevices(),
    settings: getSettings(),
    aiStatus: {
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      localAiConfigured: Boolean(process.env.ATLAS_LOCAL_AI_URL?.trim()),
    },
  });
});

// ---------- Conversations (Paginated & Per-User Isolated) ----------
app.get('/api/conversations', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = Number(req.query.limit || 30);
  const offset = Number(req.query.offset || 0);
  const result = listConversationsPaginated({
    search: q,
    userId,
    limit: Number.isFinite(limit) ? limit : 30,
    offset: Number.isFinite(offset) ? offset : 0,
  });
  res.json(result);
});

app.post('/api/conversations', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const title = sanitizeText(req.body?.title, 100) || 'New Chat';
  const mode = req.body?.mode === 'voice' ? 'voice' : 'chat';
  const conversation = createConversation(title, mode, userId);
  res.status(201).json({ conversation });
});

app.get('/api/conversations/:id', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const msgLimit = Number(req.query.limit || 0);
  const messages = getMessages(conversation.id, msgLimit > 0 ? Math.min(200, msgLimit) : undefined);
  const summary = getConversationSummary(conversation.id);
  const memories = getConversationMemories(conversation.id);
  const voiceTranscripts = getVoiceTranscripts(conversation.id);
  const actions = listPendingActions().filter((a) => a.conversationId === conversation.id);
  res.json({ conversation, messages, summary, memories, voiceTranscripts, actions });
});

app.patch('/api/conversations/:id', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const title = sanitizeText(req.body?.title, 100);
  if (!title) return res.status(400).json({ error: 'Title is required.' });
  updateConversationTitle(conversation.id, title, false, userId);
  res.json({ conversation: getConversation(conversation.id, userId) });
});

app.delete('/api/conversations/:id/messages', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const result = clearConversationMessages(req.params.id, userId);
  if (!result) return res.status(404).json({ error: 'Conversation not found.' });
  logAction(
    'clear_chat',
    `Cleared ${result.clearedMessages} messages from conversation ${req.params.id}.`,
    'executed',
    'low'
  );
  res.json({ ok: true, clearedMessages: result.clearedMessages, conversation: result.conversation });
});

app.delete('/api/conversations/:id', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const deleted = deleteConversation(req.params.id, userId);
  if (!deleted) return res.status(404).json({ error: 'Conversation not found.' });
  logAction('delete_conversation', `Deleted conversation ${req.params.id}.`, 'executed', 'low');
  res.json({ ok: true });
});

app.delete('/api/conversations', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const deletedCount = clearAllConversations(userId);
  logAction('clear_history', `Deleted all conversations (${deletedCount}).`, 'executed', 'medium');
  res.json({ ok: true, deletedCount });
});

// Per-conversation memory inspection & control
app.post('/api/conversations/:id/memories', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const key = sanitizeText(req.body?.key, 100);
  const value = sanitizeText(req.body?.value, 1000);
  if (!key || !value) return res.status(400).json({ error: 'Key and value are required.' });
  const memory = upsertConversationMemory(conversation.id, key, value);
  res.status(201).json({ memory });
});

app.patch('/api/conversations/:id/memories/:memId', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const key = sanitizeText(req.body?.key, 100);
  const value = sanitizeText(req.body?.value, 1000);
  if (!key || !value) return res.status(400).json({ error: 'Key and value are required.' });
  const updated = updateConversationMemory(conversation.id, req.params.memId, key, value);
  if (!updated) return res.status(404).json({ error: 'Memory item not found.' });
  res.json({ memory: updated });
});

app.delete('/api/conversations/:id/memories/:memId', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });
  const ok = deleteConversationMemory(conversation.id, req.params.memId);
  if (!ok) return res.status(404).json({ error: 'Memory item not found.' });
  res.json({ ok: true });
});

// ---------- Unified Search ----------
app.get('/api/search', (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.json({ messages: [], memories: [], notes: [], tasks: [] });
  const lower = q.toLowerCase();
  res.json({
    messages: searchMessages(q, userId),
    memories: listMemories().filter(
      (m) => m.key.toLowerCase().includes(lower) || m.value.toLowerCase().includes(lower)
    ),
    notes: listNotes().filter(
      (n) => n.title.toLowerCase().includes(lower) || n.content.toLowerCase().includes(lower)
    ),
    tasks: listTasks().filter(
      (t) => t.title.toLowerCase().includes(lower) || t.details.toLowerCase().includes(lower)
    ),
  });
});

// ---------- Core AI Chat (Unary Fallback) ----------
app.post('/api/chat', aiLimiter, async (req: AuthenticatedRequest, res) => {
  try {
    const userId = req.userId || 'owner';
    const userText = sanitizeText(req.body?.message, 8000);
    if (!userText) return res.status(400).json({ error: 'Message text is required.' });

    let conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
    let conversation = conversationId ? getConversation(conversationId, userId) : null;
    if (!conversation) {
      conversation = createConversation(userText.slice(0, 52), 'chat', userId);
      conversationId = conversation.id;
    }

    const settings = getSettings();
    const history = getMessages(conversationId, 12);

    const userMsg = addMessage({ conversationId, role: 'user', content: userText, modality: 'text' });

    const reply = await generateAtlasReply({
      conversationId,
      history,
      userText,
      settings,
      ownerName: req.ownerName || 'Commander',
      useWebSearch: Boolean(req.body?.useWebSearch),
    });

    const assistantMsg = addMessage({
      conversationId,
      role: 'assistant',
      content: reply.text,
      provider: reply.provider,
      model: reply.model,
      citations: reply.citations,
      modality: 'text',
    });

    setImmediate(() => {
      if (history.length === 0) autoTitleConversationInBackground(conversationId, userText, userId).catch(() => {});
      refreshConversationMemoryInBackground(conversationId).catch(() => {});
    });

    res.json({
      conversation: getConversation(conversationId, userId),
      userMessage: userMsg,
      assistantMessage: { ...assistantMsg, pendingActions: reply.pendingActions },
      pendingActions: reply.pendingActions,
    });
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

// Short-window duplicate request guard to prevent accidental double-sends from calling Gemini twice
const recentStreamRequests = new Map<string, number>();

// ---------- Ultra-Fast Streaming Chat & Voice Turn (SSE) ----------
app.post('/api/chat/stream', aiLimiter, async (req: AuthenticatedRequest, res) => {
  const reqStartedAt = Date.now();
  const userId = req.userId || 'owner';
  const userText = sanitizeText(req.body?.message, 8000);
  if (!userText) return res.status(400).json({ error: 'Message text is required.' });

  const modality: 'text' | 'voice' = req.body?.modality === 'voice' || req.body?.fastVoiceMode ? 'voice' : 'text';
  const fastVoiceMode = Boolean(req.body?.fastVoiceMode || modality === 'voice');

  let conversationId = typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
  const dedupKey = `${userId}:${conversationId || 'new'}:${userText.slice(0, 120)}`;
  const lastSeen = recentStreamRequests.get(dedupKey) || 0;
  if (Date.now() - lastSeen < 900) {
    return res.status(429).json({ error: 'Duplicate request ignored.' });
  }
  recentStreamRequests.set(dedupKey, Date.now());
  if (recentStreamRequests.size > 200) {
    const cutoff = Date.now() - 5000;
    for (const [k, ts] of recentStreamRequests) {
      if (ts < cutoff) recentStreamRequests.delete(k);
    }
  }

  let conversation = conversationId ? getConversation(conversationId, userId) : null;
  const isNewConversation = !conversation;
  const isFirstTurn = isNewConversation || conversation!.messageCount === 0;

  if (!conversation) {
    const fallbackTitle = userText.length > 48 ? `${userText.slice(0, 48)}...` : userText;
    conversation = createConversation(fallbackTitle, modality === 'voice' ? 'voice' : 'chat', userId);
    conversationId = conversation.id;
  } else if (modality === 'voice') {
    touchConversationMode(conversationId, 'voice');
  }

  let imagePayload: { base64: string; mimeType: string } | null = null;
  let imagePreview: string | null = null;
  if (req.body?.image?.base64 && typeof req.body.image.base64 === 'string') {
    const mimeType = sanitizeText(req.body.image.mimeType, 50) || 'image/jpeg';
    const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedMimes.has(mimeType)) {
      return res.status(400).json({ error: 'Unsupported image format. Use JPEG, PNG, WEBP, or GIF.' });
    }
    imagePayload = { base64: req.body.image.base64, mimeType };
    if (req.body.image.base64.length < 300_000) {
      imagePreview = `data:${mimeType};base64,${req.body.image.base64}`;
    }
  }

  const settings = getSettings();
  // Skip redundant SQLite query when conversation was just created
  const history = isNewConversation ? [] : getMessages(conversationId, 12);
  const useWebSearch = typeof req.body?.useWebSearch === 'boolean' ? req.body.useWebSearch : false;
  const urlToSummarize = typeof req.body?.urlToSummarize === 'string' ? req.body.urlToSummarize.trim() : undefined;

  const userMsg = addMessage({
    conversationId,
    role: 'user',
    content: userText,
    hasImage: Boolean(imagePayload),
    imagePreview,
    modality,
  });

  if (modality === 'voice') {
    addVoiceTranscript({
      conversationId,
      messageId: userMsg.id,
      speaker: 'user',
      transcript: userText,
      language: settings.languageMode,
    });
  }

  const prepMs = Date.now() - reqStartedAt;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();
  let clientClosed = false;
  // Use res.on('close') with !res.writableEnded because Node 18+/Express fires req 'close' as soon as POST body finishes parsing
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort();
    }
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const convForStart = {
    ...conversation,
    updatedAt: userMsg.createdAt,
    messageCount: conversation.messageCount + 1,
    lastMessagePreview: userText.slice(0, 120),
    mode: modality === 'voice' ? ('voice' as const) : conversation.mode,
  };

  sendEvent('start', {
    conversation: convForStart,
    userMessage: userMsg,
    model: resolveSafeModel(settings.aiModel),
  });

  let streamedText = '';
  try {
    const result = await streamAtlasReply(
      {
        conversationId,
        history,
        userText,
        settings,
        ownerName: req.ownerName || 'Commander',
        image: imagePayload,
        useWebSearch,
        urlToSummarize,
        fastVoiceMode,
      },
      {
        signal: abortController.signal,
        onTextDelta: (delta) => {
          streamedText += delta;
          sendEvent('delta', { text: delta });
        },
        onToolActions: (actions) => {
          sendEvent('actions', { pendingActions: actions });
        },
      }
    );

    const finalText = result.text || streamedText.trim();
    if (finalText) {
      const assistantMsg = addMessage({
        conversationId,
        role: 'assistant',
        content: finalText,
        provider: result.provider,
        model: result.model,
        citations: result.citations,
        modality,
        durationMs: result.totalMs,
      });

      if (modality === 'voice') {
        addVoiceTranscript({
          conversationId,
          messageId: assistantMsg.id,
          speaker: 'assistant',
          transcript: finalText,
          language: settings.languageMode,
          latencyMs: result.ttftMs,
        });
      }

      sendEvent('done', {
        conversation: {
          ...convForStart,
          updatedAt: assistantMsg.createdAt,
          messageCount: convForStart.messageCount + 1,
          lastMessagePreview: finalText.slice(0, 120),
        },
        assistantMessage: { ...assistantMsg, pendingActions: result.pendingActions },
        pendingActions: result.pendingActions,
        metrics: {
          prepMs,
          ttftMs: result.ttftMs,
          totalMs: Date.now() - reqStartedAt,
          model: result.model,
          provider: result.provider,
          interrupted: abortController.signal.aborted,
        },
      });

      // Fire background title + isolated conversation memory/summary updates without blocking response
      if (!abortController.signal.aborted) {
        setImmediate(() => {
          if (isFirstTurn) {
            autoTitleConversationInBackground(conversationId, userText, userId).catch(() => {});
          }
          refreshConversationMemoryInBackground(conversationId).catch(() => {});
        });
      }
    } else {
      sendEvent('error', { error: 'Stream interrupted before any response text arrived.' });
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      if (streamedText.trim()) {
        const partial = addMessage({
          conversationId,
          role: 'assistant',
          content: `${streamedText.trim()}`,
          provider: settings.aiProvider,
          model: resolveSafeModel(settings.aiModel),
          modality,
        });
        if (modality === 'voice') {
          addVoiceTranscript({
            conversationId,
            messageId: partial.id,
            speaker: 'assistant',
            transcript: partial.content,
            language: settings.languageMode,
          });
        }
      }
      return;
    }
    const safe = formatSafeError(err);
    sendEvent('error', { error: safe.message });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

// ---------- Regenerate Last AI Response (SSE) ----------
app.post('/api/conversations/:id/regenerate', aiLimiter, async (req: AuthenticatedRequest, res) => {
  const userId = req.userId || 'owner';
  const conversation = getConversation(req.params.id, userId);
  if (!conversation) return res.status(404).json({ error: 'Conversation not found.' });

  deleteLastAssistantMessage(conversation.id);
  const history = getMessages(conversation.id, 12);
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  if (!lastUser) {
    return res.status(400).json({ error: 'No user prompt found to regenerate.' });
  }

  const priorHistory = history.slice(0, history.lastIndexOf(lastUser));
  const settings = getSettings();

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();
  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort();
    }
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('start', { conversation, model: resolveSafeModel(settings.aiModel) });

  let streamedText = '';
  try {
    const result = await streamAtlasReply(
      {
        conversationId: conversation.id,
        history: priorHistory,
        userText: lastUser.content,
        settings,
        ownerName: req.ownerName || 'Commander',
        useWebSearch: Boolean(req.body?.useWebSearch),
        fastVoiceMode: lastUser.modality === 'voice',
      },
      {
        signal: abortController.signal,
        onTextDelta: (delta) => {
          streamedText += delta;
          sendEvent('delta', { text: delta });
        },
      }
    );

    const finalText = result.text || streamedText.trim();
    if (finalText) {
      const assistantMsg = addMessage({
        conversationId: conversation.id,
        role: 'assistant',
        content: finalText,
        provider: result.provider,
        model: result.model,
        citations: result.citations,
        modality: lastUser.modality || 'text',
        durationMs: result.totalMs,
      });
      sendEvent('done', {
        conversation: getConversation(conversation.id, userId),
        assistantMessage: assistantMsg,
        metrics: { ttftMs: result.ttftMs, totalMs: result.totalMs, interrupted: abortController.signal.aborted },
      });
      setImmediate(() => {
        refreshConversationMemoryInBackground(conversation.id).catch(() => {});
      });
    } else {
      sendEvent('error', { error: 'Regeneration stopped before any response text arrived.' });
    }
  } catch (err) {
    if (!abortController.signal.aborted) {
      const safe = formatSafeError(err);
      sendEvent('error', { error: safe.message });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

// ---------- Vision Engine (Preserved) ----------
app.post('/api/vision/analyze', aiLimiter, async (req, res) => {
  try {
    const base64 = typeof req.body?.base64 === 'string' ? req.body.base64.trim() : '';
    const mimeType = sanitizeText(req.body?.mimeType, 40) || 'image/jpeg';
    const prompt = sanitizeText(req.body?.prompt, 2000);
    const rawMode = String(req.body?.mode ?? 'analyze');
    const mode = rawMode === 'ocr' || rawMode === 'summarize' || rawMode === 'qa' ? rawMode : 'analyze';
    const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!base64) return res.status(400).json({ error: 'Image data is required.' });
    if (!allowedMimes.has(mimeType)) {
      return res.status(400).json({ error: 'Unsupported image format. Use JPEG, PNG, WEBP, or GIF.' });
    }
    const result = await analyzeVisionImage({ base64, mimeType, prompt, mode, settings: getSettings() });
    logAction('vision_analyze', `Completed vision ${mode} request.`, 'executed', 'low');
    res.json(result);
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

// ---------- Voice Engine ----------
app.post('/api/voice/transcribe', aiLimiter, async (req, res) => {
  try {
    const base64Audio = typeof req.body?.base64 === 'string' ? req.body.base64.trim() : '';
    const mimeType = sanitizeText(req.body?.mimeType, 60) || 'audio/webm';
    const allowedAudio = new Set(['audio/webm', 'audio/mp3', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4']);
    const normalizedMime = mimeType.split(';')[0].trim();
    if (!base64Audio) return res.status(400).json({ error: 'Audio data is required.' });
    if (!allowedAudio.has(normalizedMime)) {
      return res.status(400).json({ error: `Unsupported audio format: ${normalizedMime}` });
    }
    res.json(await transcribeAudioClip(base64Audio, normalizedMime));
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

app.post('/api/voice/tts', aiLimiter, async (req, res) => {
  try {
    const text = sanitizeText(req.body?.text, 1500);
    if (!text) return res.status(400).json({ error: 'Text is required for speech synthesis.' });
    const settings = getSettings();
    const voice = sanitizeText(req.body?.voice, 24) || settings.voiceName;
    const language = sanitizeText(req.body?.language, 10) || (settings.languageMode === 'hi' ? 'hi' : 'en');
    res.json(await synthesizeSpeech({ text, voice, language }));
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

app.post('/api/voice/tts/stream', aiLimiter, async (req, res) => {
  const text = sanitizeText(req.body?.text, 1000);
  if (!text) return res.status(400).json({ error: 'Text is required for streaming speech synthesis.' });
  const settings = getSettings();
  const voice = sanitizeText(req.body?.voice, 24) || settings.voiceName;
  const language = sanitizeText(req.body?.language, 10) || (settings.languageMode === 'hi' ? 'hi' : 'en');

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();
  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort();
    }
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded || res.destroyed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const stats = await streamSpeechPcm(
      { text, voice, language, signal: abortController.signal },
      (base64Chunk) => sendEvent('audio', { pcmBase64: base64Chunk, sampleRate: 24000 })
    );
    sendEvent('done', stats);
  } catch (err) {
    if (!abortController.signal.aborted) {
      const safe = formatSafeError(err);
      sendEvent('error', { error: safe.message });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

// ---------- Web Search & URL Summarization (Preserved) ----------
app.post('/api/web/search', aiLimiter, async (req, res) => {
  try {
    const query = sanitizeText(req.body?.query, 500);
    if (!query) return res.status(400).json({ error: 'Search query is required.' });
    res.json(await webSearchWithGemini(query, getSettings()));
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

app.post('/api/web/summarize', aiLimiter, async (req, res) => {
  try {
    const url = sanitizeText(req.body?.url, 1000);
    if (!url) return res.status(400).json({ error: 'URL is required.' });
    res.json(await summarizeUrlWithGemini(url, getSettings()));
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

// ---------- Preserved Global Memories / Notes / Tasks / Actions / Settings ----------
app.get('/api/memories', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const onlyApproved = req.query.onlyApproved === 'true';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  res.json({ memories: listMemories(category, onlyApproved, q) });
});
app.get('/api/memories/export', (_req, res) => {
  const memories = listMemories();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="atlas-memory-export.json"');
  res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: memories.length, memories }, null, 2));
});
app.post('/api/memories', (req, res) => {
  const key = sanitizeText(req.body?.key, 120);
  const value = sanitizeText(req.body?.value, 2000);
  const validCats: MemoryItem['category'][] = ['preference', 'fact', 'project', 'routine', 'note'];
  const category = validCats.includes(req.body?.category) ? req.body.category : 'fact';
  if (!key || !value) return res.status(400).json({ error: 'Memory label and value are required.' });
  res.status(201).json({ memory: createMemory({ category, key, value, source: 'manual', approved: true }) });
});
app.patch('/api/memories/:id', (req, res) => {
  const validCats: MemoryItem['category'][] = ['preference', 'fact', 'project', 'routine', 'note'];
  const updated = updateMemory(req.params.id, {
    category: validCats.includes(req.body?.category) ? req.body.category : undefined,
    key: typeof req.body?.key === 'string' ? req.body.key : undefined,
    value: typeof req.body?.value === 'string' ? req.body.value : undefined,
    approved: typeof req.body?.approved === 'boolean' ? req.body.approved : undefined,
  });
  if (!updated) return res.status(404).json({ error: 'Memory item not found.' });
  res.json({ memory: updated });
});
app.delete('/api/memories/:id', (req, res) => {
  if (!deleteMemory(req.params.id)) return res.status(404).json({ error: 'Memory item not found.' });
  res.json({ ok: true });
});

app.get('/api/notes', (_req, res) => res.json({ notes: listNotes() }));
app.post('/api/notes', (req, res) => {
  const title = sanitizeText(req.body?.title, 160);
  const content = sanitizeText(req.body?.content, 10000);
  if (!title || !content) return res.status(400).json({ error: 'Note title and content are required.' });
  res.status(201).json({
    note: createNote({ title, content, category: sanitizeText(req.body?.category, 48) || 'General', pinned: Boolean(req.body?.pinned) }),
  });
});
app.patch('/api/notes/:id', (req, res) => {
  const updated = updateNote(req.params.id, {
    title: typeof req.body?.title === 'string' ? req.body.title : undefined,
    content: typeof req.body?.content === 'string' ? req.body.content : undefined,
    category: typeof req.body?.category === 'string' ? req.body.category : undefined,
    pinned: typeof req.body?.pinned === 'boolean' ? req.body.pinned : undefined,
  });
  if (!updated) return res.status(404).json({ error: 'Note not found.' });
  res.json({ note: updated });
});
app.delete('/api/notes/:id', (req, res) => {
  if (!deleteNote(req.params.id)) return res.status(404).json({ error: 'Note not found.' });
  res.json({ ok: true });
});

app.get('/api/tasks', (_req, res) => res.json({ tasks: listTasks() }));
app.post('/api/tasks', (req, res) => {
  const title = sanitizeText(req.body?.title, 180);
  if (!title) return res.status(400).json({ error: 'Task title is required.' });
  const validPrio: TaskItem['priority'][] = ['low', 'medium', 'high'];
  const validPlat: TaskItem['platform'][] = ['all', 'web', 'windows', 'android'];
  res.status(201).json({
    task: createTask({
      title,
      details: sanitizeText(req.body?.details, 2000),
      priority: validPrio.includes(req.body?.priority) ? req.body.priority : 'medium',
      dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate.trim() || null : null,
      platform: validPlat.includes(req.body?.platform) ? req.body.platform : 'all',
    }),
  });
});
app.patch('/api/tasks/:id', (req, res) => {
  const validPrio: TaskItem['priority'][] = ['low', 'medium', 'high'];
  const validStatus: TaskItem['status'][] = ['open', 'in_progress', 'done'];
  const validPlat: TaskItem['platform'][] = ['all', 'web', 'windows', 'android'];
  const updated = updateTask(req.params.id, {
    title: typeof req.body?.title === 'string' ? req.body.title : undefined,
    details: typeof req.body?.details === 'string' ? req.body.details : undefined,
    priority: validPrio.includes(req.body?.priority) ? req.body.priority : undefined,
    status: validStatus.includes(req.body?.status) ? req.body.status : undefined,
    dueDate: req.body?.dueDate !== undefined ? (typeof req.body.dueDate === 'string' ? req.body.dueDate : null) : undefined,
    platform: validPlat.includes(req.body?.platform) ? req.body.platform : undefined,
  });
  if (!updated) return res.status(404).json({ error: 'Task not found.' });
  res.json({ task: updated });
});
app.delete('/api/tasks/:id', (req, res) => {
  if (!deleteTask(req.params.id)) return res.status(404).json({ error: 'Task not found.' });
  res.json({ ok: true });
});

app.get('/api/actions', (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  res.json({ actions: listPendingActions(status), logs: listActionLogs(50) });
});
app.post('/api/actions/:id/resolve', (req, res) => {
  const decision = String(req.body?.decision ?? '');
  if (decision !== 'approve' && decision !== 'reject' && decision !== 'cancel') {
    return res.status(400).json({ error: 'Decision must be approve, reject, or cancel.' });
  }
  const updated = resolvePendingAction(req.params.id, decision);
  if (!updated) return res.status(404).json({ error: 'Action not found.' });
  res.json({ action: updated });
});
app.get('/api/actions/logs', (req, res) => {
  const limit = Number(req.query.limit || 50);
  res.json({ logs: listActionLogs(Number.isFinite(limit) ? limit : 50) });
});
app.get('/api/devices', (_req, res) => res.json({ devices: listDevices() }));
app.get('/api/settings', (_req, res) => {
  res.json({
    settings: getSettings(),
    capabilities: {
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      localAiConfigured: Boolean(process.env.ATLAS_LOCAL_AI_URL?.trim()),
    },
  });
});
app.patch('/api/settings', (req, res) => {
  const body = (req.body ?? {}) as Partial<AtlasSettings>;
  const patch: Partial<AtlasSettings> = {};
  if (body.aiProvider === 'gemini' || body.aiProvider === 'local') patch.aiProvider = body.aiProvider;
  if (typeof body.aiModel === 'string') patch.aiModel = resolveSafeModel(body.aiModel);
  if (body.thinkingLevel === 'minimal' || body.thinkingLevel === 'low' || body.thinkingLevel === 'medium' || body.thinkingLevel === 'high') {
    patch.thinkingLevel = body.thinkingLevel;
  }
  if (body.languageMode === 'auto' || body.languageMode === 'en' || body.languageMode === 'hi') patch.languageMode = body.languageMode;
  if (body.voiceName === 'Charon' || body.voiceName === 'Fenrir' || body.voiceName === 'Puck' || body.voiceName === 'Kore' || body.voiceName === 'Zephyr') {
    patch.voiceName = body.voiceName;
  }
  if (typeof body.speakingRate === 'number' && Number.isFinite(body.speakingRate)) {
    patch.speakingRate = Math.max(0.6, Math.min(1.8, Number(body.speakingRate.toFixed(2))));
  }
  if (typeof body.autoSpeakReplies === 'boolean') patch.autoSpeakReplies = body.autoSpeakReplies;
  if (typeof body.wakePhraseEnabled === 'boolean') patch.wakePhraseEnabled = body.wakePhraseEnabled;
  if (typeof body.wakePhrase === 'string') patch.wakePhrase = sanitizeText(body.wakePhrase, 40) || 'Hey ATLAS';
  if (typeof body.enableWebSearch === 'boolean') patch.enableWebSearch = body.enableWebSearch;
  if (typeof body.enableMemoryContext === 'boolean') patch.enableMemoryContext = body.enableMemoryContext;
  if (typeof body.requireActionConfirmation === 'boolean') patch.requireActionConfirmation = body.requireActionConfirmation;
  if (typeof body.micPermissionGranted === 'boolean') patch.micPermissionGranted = body.micPermissionGranted;
  if (typeof body.cameraPermissionGranted === 'boolean') patch.cameraPermissionGranted = body.cameraPermissionGranted;
  if (typeof body.notificationsEnabled === 'boolean') patch.notificationsEnabled = body.notificationsEnabled;
  if (typeof body.localAiModel === 'string') patch.localAiModel = sanitizeText(body.localAiModel, 80) || 'llama3.2';
  res.json({ settings: updateSettings(patch) });
});
app.get('/api/system', (_req, res) => res.json({ system: collectSystemInfo() }));

// Lightweight cached weather proxy using Open-Meteo (no API key required)
const weatherCache = new Map<string, { expiresAt: number; payload: unknown }>();
app.get('/api/weather', async (req, res) => {
  try {
    const latNum = Number(req.query.lat);
    const lonNum = Number(req.query.lon);
    const validCoords =
      Number.isFinite(latNum) &&
      Number.isFinite(lonNum) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lonNum >= -180 &&
      lonNum <= 180;
    const lat = validCoords ? Number(latNum.toFixed(2)) : 28.61;
    const lon = validCoords ? Number(lonNum.toFixed(2)) : 77.21;
    const label = validCoords ? 'Local Coordinates' : 'New Delhi';
    const cacheKey = `${lat},${lon}`;

    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json(cached.payload);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code&timezone=auto`;
      const upstream = await fetch(url, { signal: controller.signal });
      if (!upstream.ok) {
        return res.status(502).json({ error: `Weather service returned HTTP ${upstream.status}.` });
      }
      const data = (await upstream.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          wind_speed_10m?: number;
          weather_code?: number;
        };
        timezone?: string;
      };
      const code = Number(data.current?.weather_code ?? -1);
      const condition =
        code === 0
          ? 'Clear'
          : code >= 1 && code <= 3
            ? 'Partly Cloudy'
            : code === 45 || code === 48
              ? 'Fog'
              : code >= 51 && code <= 67
                ? 'Rain'
                : code >= 71 && code <= 77
                  ? 'Snow'
                  : code >= 80 && code <= 82
                    ? 'Showers'
                    : code >= 95
                      ? 'Thunderstorm'
                      : 'Unavailable';

      const payload = {
        location: label,
        temperatureC: data.current?.temperature_2m ?? null,
        humidity: data.current?.relative_humidity_2m ?? null,
        windKmh: data.current?.wind_speed_10m ?? null,
        condition,
        weatherCode: code,
        timezone: data.timezone || 'UTC',
        updatedAt: new Date().toISOString(),
      };
      weatherCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60 * 1000, payload });
      return res.json(payload);
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return res.status(502).json({ error: 'Weather service unavailable.' });
  }
});

// ---------- Releases, Downloads & Update Checks ----------
app.get('/api/releases', async (req: AuthenticatedRequest, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const clientVersion = typeof req.query.version === 'string' ? req.query.version : undefined;
    const payload = await getReleasesPayload({ forceRefresh, clientVersion });
    res.json(payload);
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

app.get('/api/releases/check-update', async (req: AuthenticatedRequest, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const clientVersion = typeof req.query.version === 'string' ? req.query.version : undefined;
    const payload = await getReleasesPayload({ forceRefresh, clientVersion });
    res.json({
      currentVersion: payload.currentVersion,
      latestVersion: payload.latestVersion,
      updateAvailable: payload.updateAvailable,
      releaseDate: payload.releaseDate,
      releaseNotes: payload.releaseNotes,
      releaseUrl: payload.githubReleaseUrl,
      checkedAt: payload.checkedAt,
    });
  } catch (err) {
    const safe = formatSafeError(err);
    res.status(safe.status).json({ error: safe.message });
  }
});

app.get('/api/releases/download/:assetId', (req: AuthenticatedRequest, res) => {
  const assetId = String(req.params.assetId || '').trim();
  const allowed = new Set(['android', 'windows-installer', 'windows-portable']);
  if (!allowed.has(assetId)) {
    return res.status(400).json({ error: 'Invalid release asset identifier.' });
  }
  const file = resolveLocalDownloadFile(assetId);
  if (!file) {
    return res.status(404).json({ error: 'No verified build has been uploaded for this platform yet.' });
  }
  const ext = path.extname(file.fileName).toLowerCase();
  const contentType =
    ext === '.apk'
      ? 'application/vnd.android.package-archive'
      : ext === '.exe'
        ? 'application/octet-stream'
        : 'application/zip';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(file.size));
  res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/["\\\r\n]/g, '')}"`);
  res.setHeader('X-Checksum-SHA256', file.sha256);

  const stream = fs.createReadStream(file.filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).json({ error: 'Failed to read release file.' });
    else res.end();
  });
  stream.pipe(res);
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
      plugins: [
        {
          name: 'atlas-disable-hmr-ws-client',
          transform(code, id) {
            if (id.includes('/vite/dist/client/client.mjs')) {
              return {
                code: code
                  .replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR WebSocket disabled in Express middleware mode */'
                  )
                  .replace(
                    'else throw new SendBeforeConnectError("send was called before connect");',
                    'else return;'
                  )
                  .replace(
                    'else throw new SendBeforeConnectError("invoke was called before connect");',
                    'else return;'
                  ),
                map: null,
              };
            }
            return null;
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`A.T.L.A.S. server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start A.T.L.A.S. server:', err);
  process.exit(1);
});
