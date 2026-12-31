import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createId, hashToken } from './security.ts';
import type {
  ActionLogItem,
  AtlasSettings,
  ChatMessage,
  Citation,
  Conversation,
  ConversationMemoryItem,
  ConversationSummary,
  DeviceItem,
  MemoryItem,
  NoteItem,
  PendingAction,
  TaskItem,
  VoiceTranscriptItem,
} from './types.ts';

const configuredDbPath = process.env.ATLAS_DB_PATH?.trim();
const DEFAULT_DB_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = configuredDbPath
  ? path.resolve(process.cwd(), configuredDbPath)
  : path.join(DEFAULT_DB_DIR, 'atlas.sqlite');

const DB_DIR = path.dirname(DB_PATH);
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);

// Enable WAL mode and foreign keys for reliable relational integrity
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function hasColumn(table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

export function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS owner_auth (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_name TEXT NOT NULL DEFAULT 'Commander',
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'owner',
      owner_name TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT 'Web Browser',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'owner',
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'chat',
      title_auto INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      citations_json TEXT NOT NULL DEFAULT '[]',
      has_image INTEGER NOT NULL DEFAULT 0,
      image_preview TEXT,
      modality TEXT NOT NULL DEFAULT 'text',
      duration_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      summary_text TEXT NOT NULL,
      message_count_covered INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversation_memories (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      memory_key TEXT NOT NULL,
      memory_value TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS voice_transcripts (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      message_id TEXT,
      speaker TEXT NOT NULL CHECK (speaker IN ('user', 'assistant')),
      transcript TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'auto',
      latency_ms INTEGER,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL CHECK (category IN ('preference', 'fact', 'project', 'routine', 'note')),
      mem_key TEXT NOT NULL,
      mem_value TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      approved INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')) DEFAULT 'medium',
      status TEXT NOT NULL CHECK (status IN ('open', 'in_progress', 'done')) DEFAULT 'open',
      due_date TEXT,
      platform TEXT NOT NULL CHECK (platform IN ('all', 'web', 'windows', 'android')) DEFAULT 'all',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform TEXT NOT NULL CHECK (platform IN ('web', 'windows', 'android')),
      status TEXT NOT NULL CHECK (status IN ('online', 'offline')),
      last_seen_at TEXT NOT NULL,
      capabilities_json TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS pending_actions (
      id TEXT PRIMARY KEY,
      conversation_id TEXT,
      tool_name TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      arguments_json TEXT NOT NULL,
      risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'executed', 'failed')),
      result_text TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS action_logs (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      summary TEXT NOT NULL,
      status TEXT NOT NULL,
      risk_level TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe incremental column upgrades for existing databases created in v1
  if (!hasColumn('sessions', 'user_id')) {
    db.exec("ALTER TABLE sessions ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';");
  }
  if (!hasColumn('conversations', 'user_id')) {
    db.exec("ALTER TABLE conversations ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';");
  }
  if (!hasColumn('conversations', 'mode')) {
    db.exec("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat';");
  }
  if (!hasColumn('conversations', 'title_auto')) {
    db.exec('ALTER TABLE conversations ADD COLUMN title_auto INTEGER NOT NULL DEFAULT 1;');
  }
  if (!hasColumn('messages', 'modality')) {
    db.exec("ALTER TABLE messages ADD COLUMN modality TEXT NOT NULL DEFAULT 'text';");
  }
  if (!hasColumn('messages', 'duration_ms')) {
    db.exec('ALTER TABLE messages ADD COLUMN duration_ms INTEGER;');
  }

  // Indexes for fast paginated reads and strict conversation scoping
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_conv_memories_conversation ON conversation_memories(conversation_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_voice_transcripts_conversation ON voice_transcripts(conversation_id, created_at ASC);
  `);

  // Ensure owner user row exists
  const ownerRow = getOwnerRecord();
  const existingUser = db.prepare('SELECT id FROM users WHERE id = ?').get('owner');
  if (!existingUser) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO users (id, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      'owner',
      ownerRow?.ownerName || 'Commander',
      'owner',
      now,
      now
    );
  }

  // Track one-time data migrations safely
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  // Ensure default settings row exists
  const existingSettings = db.prepare('SELECT id, payload_json FROM settings WHERE id = 1').get() as
    | { id: number; payload_json: string }
    | undefined;
  if (!existingSettings) {
    const defaults = getDefaultSettings();
    db.prepare('INSERT INTO settings (id, payload_json, updated_at) VALUES (1, ?, ?)').run(
      JSON.stringify(defaults),
      defaults.updatedAt
    );
  }

  // One-time migration: switch legacy slow v1 default (gemini-helium) to ultra-fast gemini-3.5-flash-lite
  const fastModelMigration = db
    .prepare('SELECT id FROM schema_migrations WHERE id = ?')
    .get('v2_fast_model_default');
  if (!fastModelMigration && existingSettings) {
    try {
      const parsed = JSON.parse(existingSettings.payload_json) as Partial<AtlasSettings>;
      if (parsed.aiModel === 'gemini-helium' || !parsed.aiModel) {
        const updated: AtlasSettings = {
          ...getDefaultSettings(),
          ...parsed,
          aiModel: 'gemini-3.5-flash-lite',
          thinkingLevel: 'minimal',
          updatedAt: new Date().toISOString(),
        };
        db.prepare('UPDATE settings SET payload_json = ?, updated_at = ? WHERE id = 1').run(
          JSON.stringify(updated),
          updated.updatedAt
        );
      }
    } catch {
      // Keep existing settings if unparseable
    }
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(
      'v2_fast_model_default',
      new Date().toISOString()
    );
  }

  // Register device slots if empty
  const deviceCount = db.prepare('SELECT COUNT(*) as count FROM devices').get() as { count: number };
  if (deviceCount.count === 0) {
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO devices (id, name, platform, status, last_seen_at, capabilities_json) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      'dev_web_primary',
      'A.T.L.A.S. Web Console',
      'web',
      'online',
      now,
      JSON.stringify(['Chat', 'Streaming SSE', 'Real-Time Voice', 'Vision Upload', 'Search Grounding'])
    );
    db.prepare(
      'INSERT INTO devices (id, name, platform, status, last_seen_at, capabilities_json) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      'dev_windows_slot',
      'Windows Desktop Client',
      'windows',
      'offline',
      now,
      JSON.stringify(['Pending Companion Pairing'])
    );
    db.prepare(
      'INSERT INTO devices (id, name, platform, status, last_seen_at, capabilities_json) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      'dev_android_slot',
      'Android Mobile Client',
      'android',
      'offline',
      now,
      JSON.stringify(['Pending Companion Pairing'])
    );
  }
}

export function getDefaultSettings(): AtlasSettings {
  return {
    aiProvider: 'gemini',
    aiModel: 'gemini-3.5-flash-lite',
    thinkingLevel: 'minimal',
    languageMode: 'auto',
    voiceName: 'Charon',
    speakingRate: 1.0,
    autoSpeakReplies: false,
    wakePhraseEnabled: false,
    wakePhrase: 'Hey ATLAS',
    enableWebSearch: true,
    enableMemoryContext: true,
    requireActionConfirmation: true,
    micPermissionGranted: false,
    cameraPermissionGranted: false,
    notificationsEnabled: false,
    localAiModel: 'llama3.2',
    updatedAt: new Date().toISOString(),
  };
}

export function getDatabasePath(): string {
  return DB_PATH;
}

// ---------- Owner Auth, Users & Sessions ----------

export function getOwnerRecord(): { ownerName: string; passwordHash: string } | null {
  const row = db
    .prepare('SELECT owner_name, password_hash FROM owner_auth WHERE id = 1')
    .get() as { owner_name: string; password_hash: string } | undefined;
  if (!row) return null;
  return { ownerName: row.owner_name, passwordHash: row.password_hash };
}

export function saveOwnerRecord(ownerName: string, passwordHash: string): void {
  const now = new Date().toISOString();
  const existing = getOwnerRecord();
  if (existing) {
    db.prepare('UPDATE owner_auth SET owner_name = ?, password_hash = ?, updated_at = ? WHERE id = 1').run(
      ownerName,
      passwordHash,
      now
    );
  } else {
    db.prepare(
      'INSERT INTO owner_auth (id, owner_name, password_hash, created_at, updated_at) VALUES (1, ?, ?, ?, ?)'
    ).run(ownerName, passwordHash, now, now);
  }
  const userExists = db.prepare('SELECT id FROM users WHERE id = ?').get('owner');
  if (userExists) {
    db.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?').run(ownerName, now, 'owner');
  } else {
    db.prepare('INSERT INTO users (id, display_name, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      'owner',
      ownerName,
      'owner',
      now,
      now
    );
  }
}

export function createSession(rawToken: string, ownerName: string, deviceLabel: string, userId = 'owner'): void {
  const now = Date.now();
  const expiresAt = new Date(now + 1000 * 60 * 60 * 24 * 14).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, owner_name, device_label, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(hashToken(rawToken), userId, ownerName, deviceLabel.slice(0, 80), new Date(now).toISOString(), expiresAt);

  db.prepare('UPDATE devices SET status = ?, last_seen_at = ? WHERE id = ?').run(
    'online',
    new Date(now).toISOString(),
    'dev_web_primary'
  );
}

export function verifySession(rawToken: string): { userId: string; ownerName: string } | null {
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare('SELECT user_id, owner_name, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; owner_name: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return { userId: row.user_id || 'owner', ownerName: row.owner_name };
}

export function deleteSession(rawToken: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

export function clearExpiredSessions(): void {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

// ---------- Settings (Cached In-Memory with Instant Invalidation) ----------

let cachedSettings: AtlasSettings | null = null;
let cachedApprovedGlobalMemories: MemoryItem[] | null = null;

function invalidateGlobalMemoryCache(): void {
  cachedApprovedGlobalMemories = null;
}

export function getSettings(): AtlasSettings {
  if (cachedSettings) return cachedSettings;
  const row = db.prepare('SELECT payload_json, updated_at FROM settings WHERE id = 1').get() as
    | { payload_json: string; updated_at: string }
    | undefined;
  if (!row) {
    cachedSettings = getDefaultSettings();
    return cachedSettings;
  }
  try {
    const parsed = JSON.parse(row.payload_json) as Partial<AtlasSettings>;
    cachedSettings = { ...getDefaultSettings(), ...parsed, updatedAt: row.updated_at };
    return cachedSettings;
  } catch {
    cachedSettings = getDefaultSettings();
    return cachedSettings;
  }
}

export function updateSettings(patch: Partial<AtlasSettings>): AtlasSettings {
  const current = getSettings();
  const next: AtlasSettings = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  db.prepare('UPDATE settings SET payload_json = ?, updated_at = ? WHERE id = 1').run(
    JSON.stringify(next),
    next.updatedAt
  );
  cachedSettings = next;
  return next;
}

// ---------- Conversations (Scoped per User + Paginated) ----------

export function listConversations(search = '', userId = 'owner', limit = 100, offset = 0): Conversation[] {
  return listConversationsPaginated({ search, userId, limit, offset }).conversations;
}

export function listConversationsPaginated(params: {
  search?: string;
  userId?: string;
  limit?: number;
  offset?: number;
}): { conversations: Conversation[]; total: number; hasMore: boolean } {
  const userId = params.userId || 'owner';
  const q = (params.search || '').trim();
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 30)));
  const offset = Math.max(0, Math.floor(params.offset ?? 0));

  let where = 'WHERE c.user_id = ?';
  const sqlParams: Array<string | number> = [userId];

  if (q) {
    const like = `%${q}%`;
    where +=
      ' AND (c.title LIKE ? OR EXISTS (SELECT 1 FROM messages mx WHERE mx.conversation_id = c.id AND mx.content LIKE ?))';
    sqlParams.push(like, like);
  }

  const totalRow = db
    .prepare(`SELECT COUNT(*) as total FROM conversations c ${where}`)
    .get(...sqlParams) as { total: number };
  const total = Number(totalRow.total || 0);

  const rows = db
    .prepare(
      `SELECT
        c.id,
        c.user_id,
        c.title,
        c.mode,
        c.title_auto,
        c.created_at,
        c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT content FROM messages m2 WHERE m2.conversation_id = c.id ORDER BY m2.created_at DESC LIMIT 1) AS last_preview,
        (SELECT COUNT(*) FROM conversation_summaries s WHERE s.conversation_id = c.id) AS has_summary,
        (SELECT COUNT(*) FROM conversation_memories cm WHERE cm.conversation_id = c.id) AS memory_count
      FROM conversations c
      ${where}
      ORDER BY c.updated_at DESC
      LIMIT ? OFFSET ?`
    )
    .all(...sqlParams, limit, offset) as Array<{
    id: string;
    user_id: string;
    title: string;
    mode: 'chat' | 'voice';
    title_auto: number;
    created_at: string;
    updated_at: string;
    message_count: number;
    last_preview: string | null;
    has_summary: number;
    memory_count: number;
  }>;

  const conversations: Conversation[] = rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    title: r.title,
    mode: r.mode === 'voice' ? 'voice' : 'chat',
    titleAuto: Boolean(r.title_auto),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: Number(r.message_count || 0),
    lastMessagePreview: r.last_preview ? r.last_preview.slice(0, 120) : undefined,
    hasSummary: Number(r.has_summary || 0) > 0,
    memoryCount: Number(r.memory_count || 0),
  }));

  return {
    conversations,
    total,
    hasMore: offset + conversations.length < total,
  };
}

export function getConversation(id: string, userId = 'owner'): Conversation | null {
  const row = db
    .prepare(
      `SELECT
        c.id,
        c.user_id,
        c.title,
        c.mode,
        c.title_auto,
        c.created_at,
        c.updated_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT COUNT(*) FROM conversation_summaries s WHERE s.conversation_id = c.id) AS has_summary,
        (SELECT COUNT(*) FROM conversation_memories cm WHERE cm.conversation_id = c.id) AS memory_count
       FROM conversations c
       WHERE c.id = ? AND c.user_id = ?`
    )
    .get(id, userId) as
    | {
        id: string;
        user_id: string;
        title: string;
        mode: 'chat' | 'voice';
        title_auto: number;
        created_at: string;
        updated_at: string;
        message_count: number;
        has_summary: number;
        memory_count: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    mode: row.mode === 'voice' ? 'voice' : 'chat',
    titleAuto: Boolean(row.title_auto),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: Number(row.message_count || 0),
    hasSummary: Number(row.has_summary || 0) > 0,
    memoryCount: Number(row.memory_count || 0),
  };
}

export function createConversation(title: string, mode: 'chat' | 'voice' = 'chat', userId = 'owner'): Conversation {
  const id = createId('conv');
  const now = new Date().toISOString();
  const safeTitle = title.trim().slice(0, 100) || 'New Chat';
  db.prepare(
    'INSERT INTO conversations (id, user_id, title, mode, title_auto, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)'
  ).run(id, userId, safeTitle, mode, now, now);
  return {
    id,
    userId,
    title: safeTitle,
    mode,
    titleAuto: true,
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
    hasSummary: false,
    memoryCount: 0,
  };
}

export function updateConversationTitle(id: string, title: string, isAuto = false, userId = 'owner'): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE conversations SET title = ?, title_auto = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    title.trim().slice(0, 100) || 'Conversation',
    isAuto ? 1 : 0,
    now,
    id,
    userId
  );
}

export function touchConversationMode(id: string, mode: 'chat' | 'voice'): void {
  db.prepare('UPDATE conversations SET mode = ? WHERE id = ?').run(mode, id);
}

export function deleteConversation(id: string, userId = 'owner'): boolean {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db.prepare('DELETE FROM conversations WHERE id = ? AND user_id = ?').run(id, userId);
    db.exec('COMMIT');
    return Number(res.changes) > 0;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function clearConversationMessages(
  id: string,
  userId = 'owner'
): { clearedMessages: number; conversation: Conversation | null } | null {
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db
      .prepare('SELECT id FROM conversations WHERE id = ? AND user_id = ?')
      .get(id, userId) as { id: string } | undefined;
    if (!existing) {
      db.exec('ROLLBACK');
      return null;
    }

    const msgRes = db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM voice_transcripts WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversation_memories WHERE conversation_id = ?').run(id);

    const now = new Date().toISOString();
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?').run(now, id, userId);
    db.exec('COMMIT');

    return {
      clearedMessages: Number(msgRes.changes || 0),
      conversation: getConversation(id, userId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function clearAllConversations(userId = 'owner'): number {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = db.prepare('DELETE FROM conversations WHERE user_id = ?').run(userId);
    db.exec('COMMIT');
    return Number(res.changes || 0);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------- Messages ----------

export function getMessages(conversationId: string, limit?: number): ChatMessage[] {
  const sql = limit
    ? `SELECT * FROM (
         SELECT id, conversation_id, role, content, provider, model, citations_json, has_image, image_preview, modality, duration_ms, created_at
         FROM messages
         WHERE conversation_id = ?
         ORDER BY created_at DESC
         LIMIT ?
       ) sub ORDER BY created_at ASC`
    : `SELECT id, conversation_id, role, content, provider, model, citations_json, has_image, image_preview, modality, duration_ms, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`;

  const rows = (limit
    ? db.prepare(sql).all(conversationId, limit)
    : db.prepare(sql).all(conversationId)) as Array<{
    id: string;
    conversation_id: string;
    role: 'user' | 'assistant' | 'system';
    content: string;
    provider: string | null;
    model: string | null;
    citations_json: string;
    has_image: number;
    image_preview: string | null;
    modality: 'text' | 'voice';
    duration_ms: number | null;
    created_at: string;
  }>;

  return rows.map((r) => {
    let citations: Citation[] = [];
    try {
      citations = JSON.parse(r.citations_json) as Citation[];
    } catch {
      citations = [];
    }
    return {
      id: r.id,
      conversationId: r.conversation_id,
      role: r.role,
      content: r.content,
      provider: r.provider,
      model: r.model,
      citations,
      hasImage: Boolean(r.has_image),
      imagePreview: r.image_preview,
      modality: r.modality === 'voice' ? 'voice' : 'text',
      durationMs: r.duration_ms,
      createdAt: r.created_at,
    };
  });
}

export function addMessage(params: {
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  provider?: string | null;
  model?: string | null;
  citations?: Citation[];
  hasImage?: boolean;
  imagePreview?: string | null;
  modality?: 'text' | 'voice';
  durationMs?: number | null;
}): ChatMessage {
  const id = createId('msg');
  const now = new Date().toISOString();
  const citations = params.citations ?? [];
  const modality = params.modality === 'voice' ? 'voice' : 'text';
  db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, provider, model, citations_json, has_image, image_preview, modality, duration_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.conversationId,
    params.role,
    params.content,
    params.provider ?? null,
    params.model ?? null,
    JSON.stringify(citations),
    params.hasImage ? 1 : 0,
    params.imagePreview ?? null,
    modality,
    params.durationMs ?? null,
    now
  );
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, params.conversationId);
  return {
    id,
    conversationId: params.conversationId,
    role: params.role,
    content: params.content,
    provider: params.provider ?? null,
    model: params.model ?? null,
    citations,
    hasImage: Boolean(params.hasImage),
    imagePreview: params.imagePreview ?? null,
    modality,
    durationMs: params.durationMs ?? null,
    createdAt: now,
  };
}

export function deleteLastAssistantMessage(conversationId: string): ChatMessage | null {
  const last = db
    .prepare(
      `SELECT id, role FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1`
    )
    .get(conversationId) as { id: string; role: string } | undefined;
  if (!last || last.role !== 'assistant') return null;
  db.prepare('DELETE FROM messages WHERE id = ?').run(last.id);
  const all = getMessages(conversationId);
  return all[all.length - 1] ?? null;
}

export function countMessages(conversationId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM messages WHERE conversation_id = ?')
    .get(conversationId) as { c: number };
  return Number(row.c || 0);
}

export function searchMessages(query: string, userId = 'owner'): Array<{ conversationId: string; conversationTitle: string; snippet: string; createdAt: string; role: string }> {
  const q = `%${query.trim()}%`;
  const rows = db
    .prepare(
      `SELECT m.conversation_id, c.title, m.content, m.created_at, m.role
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE c.user_id = ? AND (m.content LIKE ? OR c.title LIKE ?)
       ORDER BY m.created_at DESC
       LIMIT 30`
    )
    .all(userId, q, q) as Array<{
    conversation_id: string;
    title: string;
    content: string;
    created_at: string;
    role: string;
  }>;
  return rows.map((r) => ({
    conversationId: r.conversation_id,
    conversationTitle: r.title,
    snippet: r.content.slice(0, 180),
    createdAt: r.created_at,
    role: r.role,
  }));
}

// ---------- Per-Conversation Summaries & Isolated Memory ----------

export function getConversationSummary(conversationId: string): ConversationSummary | null {
  const row = db
    .prepare(
      'SELECT conversation_id, summary_text, message_count_covered, updated_at FROM conversation_summaries WHERE conversation_id = ?'
    )
    .get(conversationId) as
    | { conversation_id: string; summary_text: string; message_count_covered: number; updated_at: string }
    | undefined;
  if (!row) return null;
  return {
    conversationId: row.conversation_id,
    summaryText: row.summary_text,
    messageCountCovered: Number(row.message_count_covered || 0),
    updatedAt: row.updated_at,
  };
}

export function upsertConversationSummary(
  conversationId: string,
  summaryText: string,
  messageCountCovered: number
): void {
  const now = new Date().toISOString();
  const clean = summaryText.trim().slice(0, 2500);
  if (!clean) return;
  const existing = getConversationSummary(conversationId);
  if (existing) {
    db.prepare(
      'UPDATE conversation_summaries SET summary_text = ?, message_count_covered = ?, updated_at = ? WHERE conversation_id = ?'
    ).run(clean, messageCountCovered, now, conversationId);
  } else {
    db.prepare(
      'INSERT INTO conversation_summaries (conversation_id, summary_text, message_count_covered, updated_at) VALUES (?, ?, ?, ?)'
    ).run(conversationId, clean, messageCountCovered, now);
  }
}

export function getConversationMemories(conversationId: string): ConversationMemoryItem[] {
  const rows = db
    .prepare(
      'SELECT id, conversation_id, memory_key, memory_value, created_at, updated_at FROM conversation_memories WHERE conversation_id = ? ORDER BY updated_at DESC LIMIT 40'
    )
    .all(conversationId) as Array<{
    id: string;
    conversation_id: string;
    memory_key: string;
    memory_value: string;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    key: r.memory_key,
    value: r.memory_value,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function upsertConversationMemory(conversationId: string, key: string, value: string): ConversationMemoryItem {
  const cleanKey = key.trim().slice(0, 100);
  const cleanValue = value.trim().slice(0, 1000);
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, created_at FROM conversation_memories WHERE conversation_id = ? AND LOWER(memory_key) = LOWER(?)')
    .get(conversationId, cleanKey) as { id: string; created_at: string } | undefined;

  if (existing) {
    db.prepare('UPDATE conversation_memories SET memory_value = ?, updated_at = ? WHERE id = ?').run(
      cleanValue,
      now,
      existing.id
    );
    return {
      id: existing.id,
      conversationId,
      key: cleanKey,
      value: cleanValue,
      createdAt: existing.created_at,
      updatedAt: now,
    };
  }

  const id = createId('cmem');
  db.prepare(
    'INSERT INTO conversation_memories (id, conversation_id, memory_key, memory_value, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, conversationId, cleanKey, cleanValue, now, now);
  return { id, conversationId, key: cleanKey, value: cleanValue, createdAt: now, updatedAt: now };
}

export function updateConversationMemory(
  conversationId: string,
  memoryId: string,
  key: string,
  value: string
): ConversationMemoryItem | null {
  const cleanKey = key.trim().slice(0, 100);
  const cleanValue = value.trim().slice(0, 1000);
  if (!cleanKey || !cleanValue) return null;
  const existing = db
    .prepare('SELECT id, created_at FROM conversation_memories WHERE id = ? AND conversation_id = ?')
    .get(memoryId, conversationId) as { id: string; created_at: string } | undefined;
  if (!existing) return null;
  const now = new Date().toISOString();
  db.prepare('UPDATE conversation_memories SET memory_key = ?, memory_value = ?, updated_at = ? WHERE id = ? AND conversation_id = ?').run(
    cleanKey,
    cleanValue,
    now,
    memoryId,
    conversationId
  );
  return {
    id: existing.id,
    conversationId,
    key: cleanKey,
    value: cleanValue,
    createdAt: existing.created_at,
    updatedAt: now,
  };
}

export function deleteConversationMemory(conversationId: string, memoryId: string): boolean {
  const res = db
    .prepare('DELETE FROM conversation_memories WHERE id = ? AND conversation_id = ?')
    .run(memoryId, conversationId);
  return Number(res.changes) > 0;
}

// Fast zero-latency two-layer memory relevance scoring (global approved + strictly isolated conversation)
const STOP_WORDS = new Set([
  'the', 'is', 'am', 'are', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'my', 'me', 'i',
  'you', 'your', 'this', 'that', 'it', 'with', 'about', 'what', 'how', 'can', 'will', 'please', 'tell',
  'kya', 'hai', 'ka', 'ki', 'ke', 'mein', 'ko', 'se', 'aur', 'mera', 'meri', 'mere', 'mujhe',
]);

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function scoreRelevance(queryTokens: string[], fullQuery: string, key: string, value: string, boost = 0): number {
  const hay = `${key} ${value}`.toLowerCase();
  const keyLower = key.toLowerCase();
  let score = boost;
  if (fullQuery && hay.includes(fullQuery)) score += 6;
  for (const tok of queryTokens) {
    if (keyLower === tok) score += 5;
    else if (keyLower.includes(tok)) score += 3;
    else if (hay.includes(tok)) score += 2;
    else if (tok.length >= 4 && hay.includes(tok.slice(0, 4))) score += 0.8;
  }
  return score;
}

export function retrieveRelevantMemories(params: {
  query: string;
  conversationId: string;
  includeGlobal: boolean;
  globalLimit?: number;
  conversationLimit?: number;
}): { global: MemoryItem[]; conversation: ConversationMemoryItem[] } {
  const queryTokens = tokenizeQuery(params.query);
  const fullQuery = params.query.trim().toLowerCase().slice(0, 80);
  const globalLimit = params.globalLimit ?? 8;
  const conversationLimit = params.conversationLimit ?? 14;

  let global: MemoryItem[] = [];
  if (params.includeGlobal) {
    const approved = listMemories(undefined, true);
    if (approved.length <= globalLimit) {
      global = approved;
    } else {
      global = approved
        .map((m, idx) => ({
          m,
          score:
            scoreRelevance(
              queryTokens,
              fullQuery,
              m.key,
              m.value,
              m.category === 'preference' ? 2.5 : m.category === 'project' ? 1.0 : 0.4
            ) +
            Math.max(0, (approved.length - idx) / Math.max(1, approved.length)) * 0.5,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, globalLimit)
        .map((x) => x.m);
    }
  }

  // Strictly scoped to params.conversationId ONLY
  const convAll = getConversationMemories(params.conversationId);
  let conversation: ConversationMemoryItem[];
  if (convAll.length <= conversationLimit) {
    conversation = convAll;
  } else {
    conversation = convAll
      .map((m, idx) => ({
        m,
        score:
          scoreRelevance(queryTokens, fullQuery, m.key, m.value, 0.5) +
          Math.max(0, (convAll.length - idx) / Math.max(1, convAll.length)) * 0.6,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, conversationLimit)
      .map((x) => x.m);
  }

  return { global, conversation };
}

// ---------- Voice Transcripts (Unified with Conversations) ----------

export function addVoiceTranscript(params: {
  conversationId: string;
  messageId?: string | null;
  speaker: 'user' | 'assistant';
  transcript: string;
  language?: string;
  latencyMs?: number | null;
}): VoiceTranscriptItem {
  const id = createId('vt');
  const now = new Date().toISOString();
  const language = (params.language || 'auto').slice(0, 16);
  const cleanText = params.transcript.trim().slice(0, 6000);
  db.prepare(
    `INSERT INTO voice_transcripts (id, conversation_id, message_id, speaker, transcript, language, latency_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, params.conversationId, params.messageId ?? null, params.speaker, cleanText, language, params.latencyMs ?? null, now);
  return {
    id,
    conversationId: params.conversationId,
    messageId: params.messageId ?? null,
    speaker: params.speaker,
    transcript: cleanText,
    language,
    latencyMs: params.latencyMs ?? null,
    createdAt: now,
  };
}

export function getVoiceTranscripts(conversationId: string): VoiceTranscriptItem[] {
  const rows = db
    .prepare(
      'SELECT id, conversation_id, message_id, speaker, transcript, language, latency_ms, created_at FROM voice_transcripts WHERE conversation_id = ? ORDER BY created_at ASC'
    )
    .all(conversationId) as Array<{
    id: string;
    conversation_id: string;
    message_id: string | null;
    speaker: 'user' | 'assistant';
    transcript: string;
    language: string;
    latency_ms: number | null;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    messageId: r.message_id,
    speaker: r.speaker,
    transcript: r.transcript,
    language: r.language,
    latencyMs: r.latency_ms,
    createdAt: r.created_at,
  }));
}

// ---------- Existing Global Approved Memories (Preserved) ----------

export function listMemories(category?: string, onlyApproved = false, search = ''): MemoryItem[] {
  const trimmedSearch = search.trim().toLowerCase();
  if ((!category || category === 'all') && onlyApproved && !trimmedSearch && cachedApprovedGlobalMemories) {
    return cachedApprovedGlobalMemories;
  }

  let sql = 'SELECT id, category, mem_key, mem_value, source, approved, created_at, updated_at FROM memories';
  const params: Array<string | number> = [];
  const clauses: string[] = [];
  if (category && category !== 'all') {
    clauses.push('category = ?');
    params.push(category);
  }
  if (onlyApproved) {
    clauses.push('approved = 1');
  }
  if (trimmedSearch) {
    clauses.push('(LOWER(mem_key) LIKE ? OR LOWER(mem_value) LIKE ?)');
    const like = `%${trimmedSearch}%`;
    params.push(like, like);
  }
  if (clauses.length > 0) sql += ' WHERE ' + clauses.join(' AND ');
  sql += ' ORDER BY updated_at DESC';

  const rows = db.prepare(sql).all(...params) as Array<{
    id: string;
    category: MemoryItem['category'];
    mem_key: string;
    mem_value: string;
    source: MemoryItem['source'];
    approved: number;
    created_at: string;
    updated_at: string;
  }>;

  const items = rows.map((r) => ({
    id: r.id,
    category: r.category,
    key: r.mem_key,
    value: r.mem_value,
    source: r.source,
    approved: Boolean(r.approved),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  if ((!category || category === 'all') && onlyApproved && !trimmedSearch) {
    cachedApprovedGlobalMemories = items;
  }
  return items;
}

export function createMemory(params: {
  category: MemoryItem['category'];
  key: string;
  value: string;
  source?: MemoryItem['source'];
  approved?: boolean;
}): MemoryItem {
  const id = createId('mem');
  const now = new Date().toISOString();
  const approved = params.approved !== false;
  db.prepare(
    `INSERT INTO memories (id, category, mem_key, mem_value, source, approved, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.category,
    params.key.trim().slice(0, 120),
    params.value.trim().slice(0, 2000),
    params.source ?? 'manual',
    approved ? 1 : 0,
    now,
    now
  );
  invalidateGlobalMemoryCache();
  return {
    id,
    category: params.category,
    key: params.key.trim().slice(0, 120),
    value: params.value.trim().slice(0, 2000),
    source: params.source ?? 'manual',
    approved,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateMemory(
  id: string,
  patch: Partial<Pick<MemoryItem, 'category' | 'key' | 'value' | 'approved'>>
): MemoryItem | null {
  const row = db
    .prepare('SELECT id, category, mem_key, mem_value, source, approved, created_at FROM memories WHERE id = ?')
    .get(id) as
    | {
        id: string;
        category: MemoryItem['category'];
        mem_key: string;
        mem_value: string;
        source: MemoryItem['source'];
        approved: number;
        created_at: string;
      }
    | undefined;
  if (!row) return null;

  const category = patch.category ?? row.category;
  const key = (patch.key ?? row.mem_key).trim().slice(0, 120);
  const value = (patch.value ?? row.mem_value).trim().slice(0, 2000);
  const approved = patch.approved !== undefined ? patch.approved : Boolean(row.approved);
  const now = new Date().toISOString();

  db.prepare('UPDATE memories SET category = ?, mem_key = ?, mem_value = ?, approved = ?, updated_at = ? WHERE id = ?').run(
    category,
    key,
    value,
    approved ? 1 : 0,
    now,
    id
  );
  invalidateGlobalMemoryCache();
  return { id: row.id, category, key, value, source: row.source, approved, createdAt: row.created_at, updatedAt: now };
}

export function deleteMemory(id: string): boolean {
  const res = db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  if (Number(res.changes) > 0) {
    invalidateGlobalMemoryCache();
    return true;
  }
  return false;
}

// ---------- Notes (Preserved) ----------

export function listNotes(): NoteItem[] {
  const rows = db
    .prepare('SELECT id, title, content, category, pinned, created_at, updated_at FROM notes ORDER BY pinned DESC, updated_at DESC')
    .all() as Array<{
    id: string;
    title: string;
    content: string;
    category: string;
    pinned: number;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    content: r.content,
    category: r.category,
    pinned: Boolean(r.pinned),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createNote(params: { title: string; content: string; category?: string; pinned?: boolean }): NoteItem {
  const id = createId('note');
  const now = new Date().toISOString();
  const title = params.title.trim().slice(0, 160) || 'Untitled Note';
  const content = params.content.trim().slice(0, 10000);
  const category = (params.category ?? 'General').trim().slice(0, 48) || 'General';
  const pinned = Boolean(params.pinned);
  db.prepare(
    'INSERT INTO notes (id, title, content, category, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, title, content, category, pinned ? 1 : 0, now, now);
  return { id, title, content, category, pinned, createdAt: now, updatedAt: now };
}

export function updateNote(
  id: string,
  patch: Partial<Pick<NoteItem, 'title' | 'content' | 'category' | 'pinned'>>
): NoteItem | null {
  const row = db
    .prepare('SELECT id, title, content, category, pinned, created_at FROM notes WHERE id = ?')
    .get(id) as
    | { id: string; title: string; content: string; category: string; pinned: number; created_at: string }
    | undefined;
  if (!row) return null;
  const title = (patch.title ?? row.title).trim().slice(0, 160) || 'Untitled Note';
  const content = (patch.content ?? row.content).trim().slice(0, 10000);
  const category = (patch.category ?? row.category).trim().slice(0, 48) || 'General';
  const pinned = patch.pinned !== undefined ? patch.pinned : Boolean(row.pinned);
  const now = new Date().toISOString();
  db.prepare('UPDATE notes SET title = ?, content = ?, category = ?, pinned = ?, updated_at = ? WHERE id = ?').run(
    title,
    content,
    category,
    pinned ? 1 : 0,
    now,
    id
  );
  return { id, title, content, category, pinned, createdAt: row.created_at, updatedAt: now };
}

export function deleteNote(id: string): boolean {
  const res = db.prepare('DELETE FROM notes WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// ---------- Tasks (Preserved) ----------

export function listTasks(): TaskItem[] {
  const rows = db
    .prepare(
      `SELECT id, title, details, priority, status, due_date, platform, created_at, updated_at
       FROM tasks
       ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
                CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
                updated_at DESC`
    )
    .all() as Array<{
    id: string;
    title: string;
    details: string;
    priority: TaskItem['priority'];
    status: TaskItem['status'];
    due_date: string | null;
    platform: TaskItem['platform'];
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    details: r.details,
    priority: r.priority,
    status: r.status,
    dueDate: r.due_date,
    platform: r.platform,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createTask(params: {
  title: string;
  details?: string;
  priority?: TaskItem['priority'];
  status?: TaskItem['status'];
  dueDate?: string | null;
  platform?: TaskItem['platform'];
}): TaskItem {
  const id = createId('task');
  const now = new Date().toISOString();
  const title = params.title.trim().slice(0, 180) || 'Untitled Task';
  const details = (params.details ?? '').trim().slice(0, 2000);
  const priority = params.priority ?? 'medium';
  const status = params.status ?? 'open';
  const dueDate = params.dueDate ? params.dueDate.slice(0, 40) : null;
  const platform = params.platform ?? 'all';
  db.prepare(
    `INSERT INTO tasks (id, title, details, priority, status, due_date, platform, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, title, details, priority, status, dueDate, platform, now, now);
  return { id, title, details, priority, status, dueDate, platform, createdAt: now, updatedAt: now };
}

export function updateTask(
  id: string,
  patch: Partial<Pick<TaskItem, 'title' | 'details' | 'priority' | 'status' | 'dueDate' | 'platform'>>
): TaskItem | null {
  const row = db
    .prepare('SELECT id, title, details, priority, status, due_date, platform, created_at FROM tasks WHERE id = ?')
    .get(id) as
    | {
        id: string;
        title: string;
        details: string;
        priority: TaskItem['priority'];
        status: TaskItem['status'];
        due_date: string | null;
        platform: TaskItem['platform'];
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  const title = (patch.title ?? row.title).trim().slice(0, 180) || 'Untitled Task';
  const details = (patch.details ?? row.details).trim().slice(0, 2000);
  const priority = patch.priority ?? row.priority;
  const status = patch.status ?? row.status;
  const dueDate = patch.dueDate !== undefined ? (patch.dueDate ? patch.dueDate.slice(0, 40) : null) : row.due_date;
  const platform = patch.platform ?? row.platform;
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE tasks SET title = ?, details = ?, priority = ?, status = ?, due_date = ?, platform = ?, updated_at = ? WHERE id = ?'
  ).run(title, details, priority, status, dueDate, platform, now, id);
  return { id, title, details, priority, status, dueDate, platform, createdAt: row.created_at, updatedAt: now };
}

export function deleteTask(id: string): boolean {
  const res = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

// ---------- Devices (Preserved) ----------

export function listDevices(): DeviceItem[] {
  const rows = db
    .prepare('SELECT id, name, platform, status, last_seen_at, capabilities_json FROM devices ORDER BY platform ASC')
    .all() as Array<{
    id: string;
    name: string;
    platform: DeviceItem['platform'];
    status: DeviceItem['status'];
    last_seen_at: string;
    capabilities_json: string;
  }>;
  return rows.map((r) => {
    let capabilities: string[] = [];
    try {
      capabilities = JSON.parse(r.capabilities_json) as string[];
    } catch {
      capabilities = [];
    }
    return {
      id: r.id,
      name: r.name,
      platform: r.platform,
      status: r.status,
      lastSeenAt: r.last_seen_at,
      capabilities,
    };
  });
}

// ---------- Pending Actions & Audit Logs (Preserved) ----------

export function createPendingAction(params: {
  conversationId?: string | null;
  toolName: string;
  title: string;
  description: string;
  argumentsObj: Record<string, unknown>;
  riskLevel: PendingAction['riskLevel'];
}): PendingAction {
  const id = createId('act');
  const now = new Date().toISOString();
  const argumentsJson = JSON.stringify(params.argumentsObj);
  db.prepare(
    `INSERT INTO pending_actions (id, conversation_id, tool_name, title, description, arguments_json, risk_level, status, result_text, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, NULL)`
  ).run(
    id,
    params.conversationId ?? null,
    params.toolName,
    params.title,
    params.description,
    argumentsJson,
    params.riskLevel,
    now
  );
  return {
    id,
    conversationId: params.conversationId ?? null,
    toolName: params.toolName,
    title: params.title,
    description: params.description,
    argumentsJson,
    riskLevel: params.riskLevel,
    status: 'pending',
    resultText: null,
    createdAt: now,
    resolvedAt: null,
  };
}

export function listPendingActions(statusFilter?: string): PendingAction[] {
  let sql =
    'SELECT id, conversation_id, tool_name, title, description, arguments_json, risk_level, status, result_text, created_at, resolved_at FROM pending_actions';
  const params: string[] = [];
  if (statusFilter) {
    sql += ' WHERE status = ?';
    params.push(statusFilter);
  }
  sql += ' ORDER BY created_at DESC LIMIT 50';
  const rows = db.prepare(sql).all(...params) as Array<{
    id: string;
    conversation_id: string | null;
    tool_name: string;
    title: string;
    description: string;
    arguments_json: string;
    risk_level: PendingAction['riskLevel'];
    status: PendingAction['status'];
    result_text: string | null;
    created_at: string;
    resolved_at: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    toolName: r.tool_name,
    title: r.title,
    description: r.description,
    argumentsJson: r.arguments_json,
    riskLevel: r.risk_level,
    status: r.status,
    resultText: r.result_text,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  }));
}

export function getPendingAction(id: string): PendingAction | null {
  const row = db
    .prepare(
      'SELECT id, conversation_id, tool_name, title, description, arguments_json, risk_level, status, result_text, created_at, resolved_at FROM pending_actions WHERE id = ?'
    )
    .get(id) as
    | {
        id: string;
        conversation_id: string | null;
        tool_name: string;
        title: string;
        description: string;
        arguments_json: string;
        risk_level: PendingAction['riskLevel'];
        status: PendingAction['status'];
        result_text: string | null;
        created_at: string;
        resolved_at: string | null;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    toolName: row.tool_name,
    title: row.title,
    description: row.description,
    argumentsJson: row.arguments_json,
    riskLevel: row.risk_level,
    status: row.status,
    resultText: row.result_text,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export function updatePendingActionStatus(
  id: string,
  status: PendingAction['status'],
  resultText?: string | null
): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE pending_actions SET status = ?, result_text = ?, resolved_at = ? WHERE id = ?').run(
    status,
    resultText ?? null,
    now,
    id
  );
}

export function logAction(toolName: string, summary: string, status: string, riskLevel: string): ActionLogItem {
  const id = createId('log');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO action_logs (id, tool_name, summary, status, risk_level, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    toolName.slice(0, 80),
    summary.slice(0, 500),
    status.slice(0, 40),
    riskLevel.slice(0, 20),
    now
  );
  return { id, toolName, summary, status, riskLevel, createdAt: now };
}

export function listActionLogs(limit = 40): ActionLogItem[] {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const rows = db
    .prepare('SELECT id, tool_name, summary, status, risk_level, created_at FROM action_logs ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit) as Array<{
    id: string;
    tool_name: string;
    summary: string;
    status: string;
    risk_level: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    toolName: r.tool_name,
    summary: r.summary,
    status: r.status,
    riskLevel: r.risk_level,
    createdAt: r.created_at,
  }));
}

export function getDatabaseStats() {
  const conversations = (db.prepare('SELECT COUNT(*) as c FROM conversations').get() as { c: number }).c;
  const messages = (db.prepare('SELECT COUNT(*) as c FROM messages').get() as { c: number }).c;
  const memories = (db.prepare('SELECT COUNT(*) as c FROM memories').get() as { c: number }).c;
  const conversationMemories = (db.prepare('SELECT COUNT(*) as c FROM conversation_memories').get() as { c: number }).c;
  const summaries = (db.prepare('SELECT COUNT(*) as c FROM conversation_summaries').get() as { c: number }).c;
  const voiceTranscripts = (db.prepare('SELECT COUNT(*) as c FROM voice_transcripts').get() as { c: number }).c;
  const notes = (db.prepare('SELECT COUNT(*) as c FROM notes').get() as { c: number }).c;
  const tasks = (db.prepare('SELECT COUNT(*) as c FROM tasks').get() as { c: number }).c;
  const pendingActions = (
    db.prepare("SELECT COUNT(*) as c FROM pending_actions WHERE status = 'pending'").get() as { c: number }
  ).c;
  const actionLogs = (db.prepare('SELECT COUNT(*) as c FROM action_logs').get() as { c: number }).c;
  return {
    conversations,
    messages,
    memories,
    conversationMemories,
    summaries,
    voiceTranscripts,
    notes,
    tasks,
    pendingActions,
    actionLogs,
  };
}

runMigrations();
