import type {
  ActionLogItem,
  AtlasSettings,
  AuthStatus,
  ChatMessage,
  Conversation,
  ConversationMemoryItem,
  ConversationSummary,
  DeviceItem,
  MemoryItem,
  PendingAction,
  ReleasesPayload,
  SystemInfo,
  UpdateCheckResult,
  VoiceTranscriptItem,
  WeatherData,
} from './types';

// Keep owner Bearer session token strictly in memory (never in localStorage)
let sessionToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }

  const res = await fetch(path, { ...options, headers });
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    sessionToken = null;
    onUnauthorizedHandler?.();
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // keep default
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

async function consumeSse(
  res: Response,
  handlers: {
    signal?: AbortSignal;
    onStart?: (data: { conversation: Conversation; userMessage?: ChatMessage; model: string }) => void;
    onDelta: (delta: string) => void;
    onActions?: (pendingActions: PendingAction[]) => void;
    onDone?: (data: {
      conversation: Conversation;
      assistantMessage: ChatMessage;
      pendingActions?: PendingAction[];
      metrics: { ttftMs: number; totalMs: number; interrupted: boolean };
    }) => void;
    onError?: (error: string) => void;
  }
) {
  if (!res.body) throw new ApiError('Missing SSE stream body.', res.status);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawDone = false;
  let sawError = false;
  let sawDelta = false;

  const processFrame = (rawFrame: string) => {
    const frame = rawFrame.trim();
    if (!frame) return;
    let eventType = 'message';
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) eventType = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const rawData = dataLines.join('\n');
    if (!rawData) return;
    try {
      const parsed = JSON.parse(rawData);
      if (eventType === 'start' && handlers.onStart) {
        handlers.onStart(parsed);
      } else if (eventType === 'delta') {
        const chunk = parsed.text ?? parsed.delta ?? parsed.content ?? parsed.response;
        if (typeof chunk === 'string' && chunk.length > 0) {
          sawDelta = true;
          handlers.onDelta(chunk);
        }
      } else if (eventType === 'actions' && handlers.onActions) {
        handlers.onActions(parsed.pendingActions ?? []);
      } else if (eventType === 'done' && handlers.onDone) {
        sawDone = true;
        handlers.onDone(parsed);
      } else if (eventType === 'error' && handlers.onError) {
        sawError = true;
        handlers.onError(parsed.error || 'AI stream error.');
      }
    } catch {
      // Skip malformed chunk
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      processFrame(frame);
    }
  }

  // Flush final decoder bytes and any trailing SSE frame without double newline
  buffer += decoder.decode().replace(/\r\n/g, '\n');
  if (buffer.trim()) {
    processFrame(buffer);
  }

  if (!sawDone && !sawError && !handlers.signal?.aborted) {
    if (!sawDelta && handlers.onError) {
      handlers.onError('AI stream closed before returning a response. Please retry.');
    }
  }
}

export const api = {
  // Auth
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  setupOwner: (ownerName: string, password: string) =>
    request<{ token: string; ownerName: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ ownerName, password, deviceLabel: 'A.T.L.A.S. Web' }),
    }),
  login: (password: string) =>
    request<{ token: string; ownerName: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password, deviceLabel: 'A.T.L.A.S. Web' }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Settings
  getSettings: () =>
    request<{ settings: AtlasSettings; capabilities?: { geminiConfigured: boolean; localAiConfigured: boolean } }>(
      '/api/settings'
    ),
  updateSettings: (patch: Partial<AtlasSettings>) =>
    request<{ settings: AtlasSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Live HUD Telemetry & Environment
  getSystem: () => request<{ system: SystemInfo }>('/api/system'),
  getDevices: () => request<{ devices: DeviceItem[] }>('/api/devices'),
  getActionLogs: (limit = 8) => request<{ logs: ActionLogItem[] }>(`/api/actions/logs?limit=${limit}`),
  getWeather: (lat?: number, lon?: number) => {
    const qs = lat !== undefined && lon !== undefined ? `?lat=${lat}&lon=${lon}` : '';
    return request<WeatherData>(`/api/weather${qs}`);
  },

  // Releases & Update Checking
  getReleases: (refresh = false) =>
    request<ReleasesPayload>(`/api/releases${refresh ? '?refresh=1' : ''}`),
  checkUpdate: (refresh = false) =>
    request<UpdateCheckResult>(`/api/releases/check-update${refresh ? '?refresh=1' : ''}`),
  downloadReleaseWithProgress: async (
    url: string,
    fileName: string,
    onProgress: (pct: number | null, receivedBytes: number, totalBytes: number) => void
  ) => {
    const headers = new Headers();
    if (url.startsWith('/api/') && sessionToken) {
      headers.set('Authorization', `Bearer ${sessionToken}`);
    }
    const res = await fetch(url, { headers });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const d = (await res.json()) as { error?: string };
        if (d.error) msg = d.error;
      } catch {
        // keep default
      }
      throw new ApiError(msg, res.status);
    }
    const total = Number(res.headers.get('Content-Length') || 0);
    if (!res.body) {
      const blob = await res.blob();
      onProgress(100, blob.size, blob.size);
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      return;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress(total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null, received, total);
      }
    }
    const blob = new Blob(chunks as BlobPart[]);
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
  },

  // Conversations (paginated)
  listConversations: (params: { q?: string; limit?: number; offset?: number } = {}) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.limit) sp.set('limit', String(params.limit));
    if (params.offset) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request<{ conversations: Conversation[]; total: number; hasMore: boolean }>(
      `/api/conversations${qs ? `?${qs}` : ''}`
    );
  },
  createConversation: (title = 'New Chat', mode: 'chat' | 'voice' = 'chat') =>
    request<{ conversation: Conversation }>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, mode }),
    }),
  getConversation: (id: string) =>
    request<{
      conversation: Conversation;
      messages: ChatMessage[];
      summary: ConversationSummary | null;
      memories: ConversationMemoryItem[];
      voiceTranscripts: VoiceTranscriptItem[];
      actions: PendingAction[];
    }>(`/api/conversations/${encodeURIComponent(id)}`),
  renameConversation: (id: string, title: string) =>
    request<{ conversation: Conversation }>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  clearConversationMessages: (id: string) =>
    request<{ ok: boolean; clearedMessages: number; conversation: Conversation | null }>(
      `/api/conversations/${encodeURIComponent(id)}/messages`,
      { method: 'DELETE' }
    ),
  deleteConversation: (id: string) =>
    request<{ ok: boolean }>(`/api/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllConversations: () =>
    request<{ ok: boolean; deletedCount: number }>('/api/conversations', { method: 'DELETE' }),
  addConversationMemory: (conversationId: string, key: string, value: string) =>
    request<{ memory: ConversationMemoryItem }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/memories`,
      {
        method: 'POST',
        body: JSON.stringify({ key, value }),
      }
    ),
  updateConversationMemory: (conversationId: string, memoryId: string, key: string, value: string) =>
    request<{ memory: ConversationMemoryItem }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/memories/${encodeURIComponent(memoryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ key, value }),
      }
    ),
  deleteConversationMemory: (conversationId: string, memoryId: string) =>
    request<{ ok: boolean }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/memories/${encodeURIComponent(memoryId)}`,
      { method: 'DELETE' }
    ),

  // Global Approved Memory
  listGlobalMemories: (params: { q?: string; category?: string } = {}) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.category && params.category !== 'all') sp.set('category', params.category);
    const qs = sp.toString();
    return request<{ memories: MemoryItem[] }>(`/api/memories${qs ? `?${qs}` : ''}`);
  },
  createGlobalMemory: (payload: { category: MemoryItem['category']; key: string; value: string }) =>
    request<{ memory: MemoryItem }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateGlobalMemory: (
    id: string,
    patch: Partial<Pick<MemoryItem, 'category' | 'key' | 'value' | 'approved'>>
  ) =>
    request<{ memory: MemoryItem }>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteGlobalMemory: (id: string) =>
    request<{ ok: boolean }>(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Streaming Chat & Voice
  sendChatStream: async (
    payload: {
      conversationId?: string | null;
      message: string;
      modality?: 'text' | 'voice';
      image?: { base64: string; mimeType: string } | null;
      useWebSearch?: boolean;
      fastVoiceMode?: boolean;
    },
    handlers: {
      signal?: AbortSignal;
      onStart?: (data: { conversation: Conversation; userMessage?: ChatMessage; model: string }) => void;
      onDelta: (delta: string) => void;
      onActions?: (pendingActions: PendingAction[]) => void;
      onDone?: (data: {
        conversation: Conversation;
        assistantMessage: ChatMessage;
        pendingActions?: PendingAction[];
        metrics: { ttftMs: number; totalMs: number; interrupted: boolean };
      }) => void;
      onError?: (error: string) => void;
    }
  ) => {
    const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' });
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);

    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: handlers.signal,
    });
    if (res.status === 401) {
      sessionToken = null;
      onUnauthorizedHandler?.();
      throw new ApiError('Session expired. Please sign in again.', 401);
    }
    if (!res.ok) {
      let msg = `Stream failed (${res.status})`;
      try {
        const d = (await res.json()) as { error?: string };
        if (d.error) msg = d.error;
      } catch {
        // keep default
      }
      throw new ApiError(msg, res.status);
    }
    await consumeSse(res, { ...handlers, signal: handlers.signal });
  },

  regenerateStream: async (
    conversationId: string,
    payload: { useWebSearch?: boolean },
    handlers: {
      signal?: AbortSignal;
      onStart?: (data: { conversation: Conversation; model: string }) => void;
      onDelta: (delta: string) => void;
      onDone?: (data: {
        conversation: Conversation;
        assistantMessage: ChatMessage;
        metrics: { ttftMs: number; totalMs: number; interrupted: boolean };
      }) => void;
      onError?: (error: string) => void;
    }
  ) => {
    const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' });
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);

    const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/regenerate`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: handlers.signal,
    });
    if (!res.ok) {
      let msg = `Regenerate failed (${res.status})`;
      try {
        const d = (await res.json()) as { error?: string };
        if (d.error) msg = d.error;
      } catch {
        // keep default
      }
      throw new ApiError(msg, res.status);
    }
    await consumeSse(res, { ...handlers, signal: handlers.signal });
  },

  resolveAction: (id: string, decision: 'approve' | 'reject' | 'cancel') =>
    request<{ action: PendingAction }>(`/api/actions/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),

  // Voice
  transcribeAudio: (base64: string, mimeType: string) =>
    request<{ text: string }>('/api/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify({ base64, mimeType }),
    }),
  streamTtsPcm: async (
    payload: { text: string; voice?: string; language?: string },
    handlers: {
      signal?: AbortSignal;
      onChunk: (pcmBase64: string, sampleRate: number) => void;
      onDone?: (stats: { ttfaMs: number; chunkCount: number }) => void;
    }
  ) => {
    const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'text/event-stream' });
    if (sessionToken) headers.set('Authorization', `Bearer ${sessionToken}`);

    const res = await fetch('/api/voice/tts/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: handlers.signal,
    });
    if (!res.ok || !res.body) {
      throw new ApiError(`Streaming TTS failed (${res.status})`, res.status);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventType = 'message';
        const dataLines: string[] = [];
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) eventType = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        const rawData = dataLines.join('\n');
        if (!rawData) continue;
        try {
          const parsed = JSON.parse(rawData);
          if (eventType === 'audio' && parsed.pcmBase64) {
            handlers.onChunk(parsed.pcmBase64, parsed.sampleRate || 24000);
          } else if (eventType === 'done' && handlers.onDone) {
            handlers.onDone(parsed);
          } else if (eventType === 'error') {
            throw new ApiError(parsed.error || 'TTS stream error', 500);
          }
        } catch (err) {
          if (err instanceof ApiError) throw err;
        }
      }
    }
  },
};
