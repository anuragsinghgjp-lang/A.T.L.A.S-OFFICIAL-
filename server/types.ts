export type VoiceState = 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING' | 'ERROR';

export interface AtlasSettings {
  aiProvider: 'gemini' | 'local';
  aiModel: string;
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  languageMode: 'auto' | 'en' | 'hi';
  voiceName: 'Charon' | 'Fenrir' | 'Puck' | 'Kore' | 'Zephyr';
  speakingRate: number;
  autoSpeakReplies: boolean;
  wakePhraseEnabled: boolean;
  wakePhrase: string;
  enableWebSearch: boolean;
  enableMemoryContext: boolean;
  requireActionConfirmation: boolean;
  micPermissionGranted: boolean;
  cameraPermissionGranted: boolean;
  notificationsEnabled: boolean;
  localAiModel: string;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  userId?: string;
  title: string;
  mode?: 'chat' | 'voice';
  titleAuto?: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview?: string;
  hasSummary?: boolean;
  memoryCount?: number;
}

export interface ConversationSummary {
  conversationId: string;
  summaryText: string;
  messageCountCovered: number;
  updatedAt: string;
}

export interface ConversationMemoryItem {
  id: string;
  conversationId: string;
  key: string;
  value: string;
  createdAt: string;
  updatedAt: string;
}

export interface VoiceTranscriptItem {
  id: string;
  conversationId: string;
  messageId: string | null;
  speaker: 'user' | 'assistant';
  transcript: string;
  language: string;
  latencyMs: number | null;
  createdAt: string;
}

export interface Citation {
  url: string;
  title?: string;
}

export interface PendingAction {
  id: string;
  conversationId: string | null;
  toolName: string;
  title: string;
  description: string;
  argumentsJson: string;
  riskLevel: 'low' | 'medium' | 'high';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'executed' | 'failed';
  resultText: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  provider: string | null;
  model: string | null;
  citations: Citation[];
  hasImage: boolean;
  imagePreview?: string | null;
  modality?: 'text' | 'voice';
  durationMs?: number | null;
  createdAt: string;
  pendingActions?: PendingAction[];
}

export interface MemoryItem {
  id: string;
  category: 'preference' | 'fact' | 'project' | 'routine' | 'note';
  key: string;
  value: string;
  source: 'manual' | 'approved_proposal';
  approved: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  category: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaskItem {
  id: string;
  title: string;
  details: string;
  priority: 'low' | 'medium' | 'high';
  status: 'open' | 'in_progress' | 'done';
  dueDate: string | null;
  platform: 'all' | 'web' | 'windows' | 'android';
  createdAt: string;
  updatedAt: string;
}

export interface DeviceItem {
  id: string;
  name: string;
  platform: 'web' | 'windows' | 'android';
  status: 'online' | 'offline';
  lastSeenAt: string;
  capabilities: string[];
}

export interface ActionLogItem {
  id: string;
  toolName: string;
  summary: string;
  status: string;
  riskLevel: string;
  createdAt: string;
}

export interface AuthStatus {
  authenticated: boolean;
  setupRequired: boolean;
  usingEnvPasscode: boolean;
  ownerName: string;
}
