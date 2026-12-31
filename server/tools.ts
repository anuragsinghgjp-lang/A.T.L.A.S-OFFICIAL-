import os from 'node:os';
import {
  createMemory,
  createNote,
  createPendingAction,
  createTask,
  getDatabasePath,
  getDatabaseStats,
  getPendingAction,
  listMemories,
  logAction,
  updatePendingActionStatus,
} from './db.ts';
import { validateSafeExternalUrl } from './security.ts';
import type { PendingAction } from './types.ts';

export interface ToolDefinition {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  [key: string]: unknown;
}

export const ALLOWLISTED_TOOL_NAMES = new Set([
  'get_system_info',
  'search_approved_memory',
  'create_note',
  'create_task',
  'propose_memory',
  'open_safe_url',
]);

export const ATLAS_TOOL_DECLARATIONS: ToolDefinition[] = [
  {
    type: 'function',
    name: 'get_system_info',
    description: 'Read safe host system diagnostics (platform, uptime, memory usage, CPU count, database stats).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'search_approved_memory',
    description: 'Search user-approved persistent memories matching a keyword.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword to match against memory keys and values.' },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'create_note',
    description: 'Create a persistent note in the user A.T.L.A.S. notebook. Requires confirmation when enabled.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short descriptive title for the note.' },
        content: { type: 'string', description: 'Body text of the note.' },
        category: { type: 'string', description: 'Category such as Work, Personal, Research, or Ideas.' },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function',
    name: 'create_task',
    description: 'Create a task or reminder synchronized across devices. Requires confirmation when enabled.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Concise action title for the task.' },
        details: { type: 'string', description: 'Optional extra context or checklist notes.' },
        priority: { type: 'string', enum: ['low', 'medium', 'high'] },
        dueDate: { type: 'string', description: 'Optional due date or time description (ISO or short label).' },
        platform: { type: 'string', enum: ['all', 'web', 'windows', 'android'] },
      },
      required: ['title'],
    },
  },
  {
    type: 'function',
    name: 'propose_memory',
    description: 'Propose saving a non-sensitive user preference, fact, or project detail into long-term memory. Always asks user confirmation.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['preference', 'fact', 'project', 'routine', 'note'] },
        key: { type: 'string', description: 'Short label for this memory item.' },
        value: { type: 'string', description: 'The information to remember.' },
      },
      required: ['category', 'key', 'value'],
    },
  },
  {
    type: 'function',
    name: 'open_safe_url',
    description: 'Prepare an external http/https link for the user to open safely in their browser after confirmation.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full http:// or https:// URL requested by the user.' },
        label: { type: 'string', description: 'Human-readable label describing the destination.' },
      },
      required: ['url', 'label'],
    },
  },
];

export function collectSystemInfo() {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const cpuCores = Math.max(1, os.cpus().length);
  const loadAvg1m = os.loadavg()[0] || 0;
  const cpuUsedPercent = Math.max(0, Math.min(100, Math.round((loadAvg1m / cpuCores) * 100)));
  const dbStats = getDatabaseStats();
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    nodeVersion: process.version,
    cpuCores,
    cpuUsedPercent,
    loadAvg1m: Number(loadAvg1m.toFixed(2)),
    uptimeSeconds: Math.floor(os.uptime()),
    processUptimeSeconds: Math.floor(process.uptime()),
    memoryTotalMB: Math.round(totalMem / (1024 * 1024)),
    memoryFreeMB: Math.round(freeMem / (1024 * 1024)),
    memoryUsedPercent: Math.round(((totalMem - freeMem) / totalMem) * 100),
    databaseEngine: 'SQLite (WAL mode)',
    databaseLocation: getDatabasePath().split(/[/\\]/).slice(-2).join('/'),
    databaseStats: dbStats,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    localAiConfigured: Boolean(process.env.ATLAS_LOCAL_AI_URL && process.env.ATLAS_LOCAL_AI_URL.trim().length > 0),
    allowlistedTools: Array.from(ALLOWLISTED_TOOL_NAMES),
  };
}

export function executeToolDirect(toolName: string, args: Record<string, unknown>): { ok: boolean; output: unknown; summary: string } {
  if (!ALLOWLISTED_TOOL_NAMES.has(toolName)) {
    logAction(toolName, `Blocked disallowed tool request: ${toolName}`, 'blocked', 'high');
    return { ok: false, output: { error: 'Tool is not in the A.T.L.A.S. allowlist.' }, summary: 'Blocked disallowed tool' };
  }

  switch (toolName) {
    case 'get_system_info': {
      const info = collectSystemInfo();
      logAction(toolName, 'Read host system diagnostics and database statistics.', 'executed', 'low');
      return { ok: true, output: info, summary: 'Retrieved system diagnostics' };
    }
    case 'search_approved_memory': {
      const query = String(args.query ?? '').toLowerCase().trim();
      const all = listMemories('all', true);
      const matches = query
        ? all.filter((m) => m.key.toLowerCase().includes(query) || m.value.toLowerCase().includes(query))
        : all.slice(0, 10);
      logAction(toolName, `Searched approved memories for "${query || 'all'}" (${matches.length} matches).`, 'executed', 'low');
      return { ok: true, output: { matches }, summary: `Found ${matches.length} memory match(es)` };
    }
    case 'create_note': {
      const title = String(args.title ?? '').trim();
      const content = String(args.content ?? '').trim();
      const category = String(args.category ?? 'General').trim() || 'General';
      if (!title || !content) {
        return { ok: false, output: { error: 'Note title and content are required.' }, summary: 'Invalid note arguments' };
      }
      const note = createNote({ title, content, category });
      logAction(toolName, `Created note "${note.title}" in ${note.category}.`, 'executed', 'medium');
      return { ok: true, output: note, summary: `Created note "${note.title}"` };
    }
    case 'create_task': {
      const title = String(args.title ?? '').trim();
      if (!title) {
        return { ok: false, output: { error: 'Task title is required.' }, summary: 'Invalid task arguments' };
      }
      const rawPriority = String(args.priority ?? 'medium');
      const priority = rawPriority === 'low' || rawPriority === 'high' ? rawPriority : 'medium';
      const rawPlatform = String(args.platform ?? 'all');
      const platform =
        rawPlatform === 'web' || rawPlatform === 'windows' || rawPlatform === 'android' ? rawPlatform : 'all';
      const task = createTask({
        title,
        details: String(args.details ?? ''),
        priority,
        dueDate: args.dueDate ? String(args.dueDate) : null,
        platform,
      });
      logAction(toolName, `Created task "${task.title}" (${task.priority} priority).`, 'executed', 'medium');
      return { ok: true, output: task, summary: `Created task "${task.title}"` };
    }
    case 'propose_memory': {
      const key = String(args.key ?? '').trim();
      const value = String(args.value ?? '').trim();
      const rawCategory = String(args.category ?? 'fact');
      const category =
        rawCategory === 'preference' ||
        rawCategory === 'fact' ||
        rawCategory === 'project' ||
        rawCategory === 'routine' ||
        rawCategory === 'note'
          ? rawCategory
          : 'fact';
      if (!key || !value) {
        return { ok: false, output: { error: 'Memory key and value are required.' }, summary: 'Invalid memory arguments' };
      }
      const mem = createMemory({ category, key, value, source: 'approved_proposal', approved: true });
      logAction(toolName, `Saved approved memory "${mem.key}".`, 'executed', 'medium');
      return { ok: true, output: mem, summary: `Saved memory "${mem.key}"` };
    }
    case 'open_safe_url': {
      const rawUrl = String(args.url ?? '');
      const label = String(args.label ?? rawUrl).slice(0, 120);
      const checked = validateSafeExternalUrl(rawUrl);
      if (!checked.ok) {
        logAction(toolName, `Blocked unsafe URL: ${checked.error}`, 'blocked', 'high');
        return { ok: false, output: { error: checked.error }, summary: `Blocked URL (${checked.error})` };
      }
      logAction(toolName, `Approved link ready: ${label}`, 'executed', 'low');
      return { ok: true, output: { approvedUrl: checked.url, label }, summary: `Verified safe link: ${label}` };
    }
    default:
      return { ok: false, output: { error: 'Unhandled allowlisted tool.' }, summary: 'Unhandled tool' };
  }
}

export function queuePendingToolAction(
  conversationId: string | null,
  toolName: string,
  args: Record<string, unknown>
): PendingAction {
  let title = `Execute ${toolName}`;
  let description = 'Review and approve this operation before A.T.L.A.S. proceeds.';
  let riskLevel: PendingAction['riskLevel'] = 'medium';

  if (toolName === 'create_note') {
    title = `Create Note: ${String(args.title ?? 'Untitled')}`;
    description = `Save a new note under "${String(args.category ?? 'General')}": ${String(args.content ?? '').slice(0, 140)}`;
    riskLevel = 'low';
  } else if (toolName === 'create_task') {
    title = `Create Task: ${String(args.title ?? 'Untitled')}`;
    description = `Add a ${String(args.priority ?? 'medium')} priority task synced across devices.`;
    riskLevel = 'low';
  } else if (toolName === 'propose_memory') {
    title = `Save Memory: ${String(args.key ?? 'Preference')}`;
    description = `Store in persistent memory (${String(args.category ?? 'fact')}): ${String(args.value ?? '').slice(0, 160)}`;
    riskLevel = 'medium';
  } else if (toolName === 'open_safe_url') {
    title = `Open External Link: ${String(args.label ?? args.url ?? '')}`;
    description = `Confirm before opening external destination: ${String(args.url ?? '')}`;
    riskLevel = 'medium';
  }

  return createPendingAction({
    conversationId,
    toolName,
    title,
    description,
    argumentsObj: args,
    riskLevel,
  });
}

export function resolvePendingAction(actionId: string, decision: 'approve' | 'reject' | 'cancel'): PendingAction | null {
  const action = getPendingAction(actionId);
  if (!action) return null;
  if (action.status !== 'pending') return action;

  if (decision === 'reject') {
    updatePendingActionStatus(actionId, 'rejected', 'Rejected by owner.');
    logAction(action.toolName, `Owner rejected: ${action.title}`, 'rejected', action.riskLevel);
    return getPendingAction(actionId);
  }
  if (decision === 'cancel') {
    updatePendingActionStatus(actionId, 'cancelled', 'Cancelled by owner.');
    logAction(action.toolName, `Owner cancelled: ${action.title}`, 'cancelled', action.riskLevel);
    return getPendingAction(actionId);
  }

  let parsedArgs: Record<string, unknown> = {};
  try {
    parsedArgs = JSON.parse(action.argumentsJson) as Record<string, unknown>;
  } catch {
    updatePendingActionStatus(actionId, 'failed', 'Malformed action payload.');
    logAction(action.toolName, `Failed malformed payload: ${action.title}`, 'failed', action.riskLevel);
    return getPendingAction(actionId);
  }

  const result = executeToolDirect(action.toolName, parsedArgs);
  if (result.ok) {
    updatePendingActionStatus(actionId, 'executed', result.summary);
  } else {
    updatePendingActionStatus(actionId, 'failed', result.summary);
  }
  return getPendingAction(actionId);
}
