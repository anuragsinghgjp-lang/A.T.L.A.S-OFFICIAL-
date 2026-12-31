import { useCallback, useEffect, useState } from 'react';
import { Brain, Check, Globe, MessageSquare, Plus, Search, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { ConversationMemoryItem, ConversationSummary, MemoryItem } from '../types';

interface MemoryDrawerProps {
  open: boolean;
  onClose: () => void;
  conversationId: string | null;
  summary: ConversationSummary | null;
  convMemories: ConversationMemoryItem[];
  onRefreshConversationMeta: (id: string) => void;
}

const CATEGORIES: Array<{ value: MemoryItem['category']; label: string }> = [
  { value: 'preference', label: 'Preference' },
  { value: 'fact', label: 'Fact' },
  { value: 'project', label: 'Project' },
  { value: 'routine', label: 'Routine' },
  { value: 'note', label: 'Note' },
];

export function MemoryDrawer({
  open,
  onClose,
  conversationId,
  summary,
  convMemories,
  onRefreshConversationMeta,
}: MemoryDrawerProps) {
  const [tab, setTab] = useState<'conversation' | 'global'>(conversationId ? 'conversation' : 'global');
  const [globalItems, setGlobalItems] = useState<MemoryItem[]>([]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [loadingGlobal, setLoadingGlobal] = useState(false);

  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryItem['category']>('preference');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open && !conversationId) {
      setTab('global');
    }
  }, [open, conversationId]);

  const loadGlobal = useCallback(async (q = '') => {
    setLoadingGlobal(true);
    try {
      const res = await api.listGlobalMemories({ q });
      setGlobalItems(res.memories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load global memory.');
    } finally {
      setLoadingGlobal(false);
    }
  }, []);

  useEffect(() => {
    if (!open || tab !== 'global') return;
    const t = setTimeout(() => {
      loadGlobal(globalSearch);
    }, 150);
    return () => clearTimeout(t);
  }, [open, tab, globalSearch, loadGlobal]);

  if (!open) return null;

  const handleAddConversationMemory = async () => {
    if (!conversationId || !newKey.trim() || !newValue.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await api.addConversationMemory(conversationId, newKey.trim(), newValue.trim());
      setNewKey('');
      setNewValue('');
      onRefreshConversationMeta(conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConvMemory = async (memId: string) => {
    if (!conversationId) return;
    try {
      await api.deleteConversationMemory(conversationId, memId);
      onRefreshConversationMeta(conversationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove memory.');
    }
  };

  const handleAddGlobalMemory = async () => {
    if (!newKey.trim() || !newValue.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.createGlobalMemory({
        category: newCategory,
        key: newKey.trim(),
        value: newValue.trim(),
      });
      setGlobalItems((prev) => [res.memory, ...prev]);
      setNewKey('');
      setNewValue('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save global memory.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleApproved = async (item: MemoryItem) => {
    try {
      const res = await api.updateGlobalMemory(item.id, { approved: !item.approved });
      setGlobalItems((prev) => prev.map((m) => (m.id === item.id ? res.memory : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update approval.');
    }
  };

  const handleDeleteGlobal = async (id: string) => {
    try {
      await api.deleteGlobalMemory(id);
      setGlobalItems((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-label="A.T.L.A.S. Two-Layer Memory"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/[0.08] bg-[#0c0d10] shadow-2xl"
      >
        <div className="flex h-14 items-center justify-between border-b border-white/[0.07] px-4">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-[#E32636]" />
            <h2 className="font-display text-sm font-semibold tracking-wide text-white">Memory Control</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close memory panel"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/5 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Two-Layer Switch */}
        <div className="border-b border-white/[0.06] px-4 py-3">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-[#14161a] p-1">
            <button
              type="button"
              onClick={() => {
                setTab('conversation');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                tab === 'conversation' ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>This Chat</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('global');
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-colors ${
                tab === 'global' ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Global</span>
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-[#9A9EA8]">
            {tab === 'conversation'
              ? 'Strictly isolated to this conversation. Never shared with other chats.'
              : 'Approved preferences and facts shared across all of your conversations.'}
          </p>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-[#E32636]/40 bg-[#B91C28]/15 px-3 py-2 text-xs text-white">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {tab === 'conversation' ? (
            !conversationId ? (
              <div className="rounded-xl border border-white/[0.07] bg-[#14161a] p-4 text-xs text-[#9A9EA8]">
                Start a conversation to view or add isolated context for that thread.
              </div>
            ) : (
              <>
                {summary?.summaryText && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#14161a] p-3.5">
                    <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#E32636] mb-1.5">
                      Rolling Summary
                    </div>
                    <p className="text-xs leading-relaxed text-white/85">{summary.summaryText}</p>
                  </div>
                )}

                <div className="space-y-2">
                  <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#9A9EA8]">
                    Facts in this conversation ({convMemories.length})
                  </div>
                  {convMemories.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-white/[0.1] p-4 text-center text-xs text-[#9A9EA8]">
                      No conversation-specific facts saved yet.
                    </div>
                  ) : (
                    convMemories.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#14161a] p-3"
                      >
                        <div className="min-w-0 text-xs leading-relaxed">
                          <div className="font-medium text-white">{m.key}</div>
                          <div className="text-[#9A9EA8] break-words">{m.value}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteConvMemory(m.id)}
                          aria-label={`Delete ${m.key}`}
                          className="rounded p-1 text-[#9A9EA8] hover:bg-[#B91C28]/25 hover:text-[#ff6b78] shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Add conversation memory */}
                <div className="rounded-xl border border-white/[0.08] bg-[#111317] p-3.5 space-y-2.5">
                  <div className="text-xs font-medium text-white">Add fact for this chat</div>
                  <input
                    type="text"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value)}
                    placeholder="Label (e.g., Target deadline)"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#060607] px-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                  />
                  <textarea
                    rows={2}
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    placeholder="Value to remember only here..."
                    className="w-full resize-none rounded-lg border border-white/[0.08] bg-[#060607] px-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={saving || !newKey.trim() || !newValue.trim()}
                    onClick={handleAddConversationMemory}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#B91C28] py-2 text-xs font-medium text-white hover:bg-[#E32636] disabled:opacity-40 transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Save to This Chat</span>
                  </button>
                </div>
              </>
            )
          ) : (
            <>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-[#9A9EA8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Search global memory..."
                  className="w-full rounded-lg border border-white/[0.08] bg-[#060607] pl-9 pr-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                {loadingGlobal ? (
                  <div className="py-6 text-center text-xs text-[#9A9EA8]">Loading global memory...</div>
                ) : globalItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.1] p-4 text-center text-xs text-[#9A9EA8]">
                    {globalSearch ? 'No matching memories.' : 'No global preferences saved yet.'}
                  </div>
                ) : (
                  globalItems.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl border p-3 transition-colors ${
                        m.approved
                          ? 'border-white/[0.08] bg-[#14161a]'
                          : 'border-white/[0.05] bg-[#101115] opacity-70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-white truncate">{m.key}</span>
                            <span className="text-[10px] uppercase tracking-wider text-[#9A9EA8]">
                              {m.category}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-[#9A9EA8] break-words">{m.value}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleApproved(m)}
                            title={m.approved ? 'Active in prompts (click to pause)' : 'Paused (click to approve)'}
                            aria-label={m.approved ? `Pause ${m.key}` : `Approve ${m.key}`}
                            className={`rounded p-1 transition-colors ${
                              m.approved
                                ? 'bg-[#B91C28]/25 text-[#ff6b78] hover:bg-[#B91C28]/40'
                                : 'text-[#9A9EA8] hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGlobal(m.id)}
                            aria-label={`Delete ${m.key}`}
                            className="rounded p-1 text-[#9A9EA8] hover:bg-[#B91C28]/25 hover:text-[#ff6b78]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Add global memory */}
              <div className="rounded-xl border border-white/[0.08] bg-[#111317] p-3.5 space-y-2.5">
                <div className="text-xs font-medium text-white">Add approved global memory</div>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as MemoryItem['category'])}
                  className="w-full rounded-lg border border-white/[0.08] bg-[#060607] px-3 py-2 text-xs text-white focus:border-[#E32636] focus:outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="Label (e.g., Response tone)"
                  className="w-full rounded-lg border border-white/[0.08] bg-[#060607] px-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                />
                <textarea
                  rows={2}
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  placeholder="Preference or fact used across chats..."
                  className="w-full resize-none rounded-lg border border-white/[0.08] bg-[#060607] px-3 py-2 text-xs text-white placeholder:text-white/30 focus:border-[#E32636] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={saving || !newKey.trim() || !newValue.trim()}
                  onClick={handleAddGlobalMemory}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#B91C28] py-2 text-xs font-medium text-white hover:bg-[#E32636] disabled:opacity-40 transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Save Global Memory</span>
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
