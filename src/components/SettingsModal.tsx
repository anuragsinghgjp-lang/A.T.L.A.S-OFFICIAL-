import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Settings, Trash2, X } from 'lucide-react';
import type { AtlasSettings } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { DownloadCenter } from './DownloadCenter';

interface SettingsModalProps {
  open: boolean;
  initialTab?: 'preferences' | 'downloads';
  onClose: () => void;
  settings: AtlasSettings | null;
  conversationCount: number;
  onUpdateSettings: (patch: Partial<AtlasSettings>) => Promise<void>;
  onDeleteAllConversations: () => Promise<{ deletedCount: number }>;
}

const VOICES: Array<AtlasSettings['voiceName']> = ['Charon', 'Fenrir', 'Puck', 'Kore', 'Zephyr'];

export function SettingsModal({
  open,
  initialTab = 'preferences',
  onClose,
  settings,
  conversationCount,
  onUpdateSettings,
  onDeleteAllConversations,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'preferences' | 'downloads'>(initialTab);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    } else {
      setConfirmDeleteAll(false);
      setDeleteError(null);
      setSaveError(null);
      setFeedback(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmDeleteAll && !deletingAll) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, initialTab, confirmDeleteAll, deletingAll, onClose]);

  if (!open) return null;

  const patchSetting = async (patch: Partial<AtlasSettings>) => {
    setSaveError(null);
    try {
      await onUpdateSettings(patch);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save setting.');
    }
  };

  const handleConfirmDeleteAll = async () => {
    setDeletingAll(true);
    setDeleteError(null);
    setFeedback(null);
    try {
      const res = await onDeleteAllConversations();
      setConfirmDeleteAll(false);
      setFeedback(
        res.deletedCount > 0
          ? `Deleted ${res.deletedCount} ${res.deletedCount === 1 ? 'conversation' : 'conversations'}. Global Memory and settings were kept untouched.`
          : 'No conversations to delete. Global Memory and settings were kept untouched.'
      );
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete all conversations.');
    } finally {
      setDeletingAll(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4">
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="atlas-settings-title"
          className="hud-panel relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 pt-5 pb-3">
            <div className="flex items-center gap-2.5">
              <Settings className="h-4.5 w-4.5 text-[#E32636]" />
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#E32636]">
                  System Control
                </div>
                <h2 id="atlas-settings-title" className="text-base font-semibold text-white">
                  A.T.L.A.S. Settings
                </h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Tab Switcher */}
          <div className="px-5 pb-3">
            <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#08090c] p-1">
              <button
                type="button"
                onClick={() => setTab('preferences')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === 'preferences' ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
                }`}
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Preferences &amp; Data</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('downloads')}
                className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  tab === 'downloads' ? 'bg-[#B91C28] text-white' : 'text-[#9A9EA8] hover:text-white'
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                <span>Downloads &amp; Updates</span>
              </button>
            </div>
          </div>

          <div className="hud-neon-divider mx-5" />

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
            {tab === 'downloads' ? (
              <DownloadCenter />
            ) : (
              <>
                {saveError && (
                  <div className="rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-3.5 py-2.5 text-xs text-white">
                    {saveError}
                  </div>
                )}

                {feedback && (
                  <div className="flex items-start gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>{feedback}</span>
                  </div>
                )}

                {/* Assistant Preferences */}
                <section className="space-y-3">
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#9A9EA8]">
                    Assistant Preferences
                  </h3>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-xs text-[#C6CAD2]">Active Model</span>
                      <select
                        value={settings?.aiModel || 'gemini-3.5-flash-lite'}
                        onChange={(e) => patchSetting({ aiModel: e.target.value, aiProvider: 'gemini' })}
                        className="w-full rounded-lg border border-white/[0.1] bg-[#08090c] px-3 py-2 font-mono text-xs text-white focus:border-[#E32636] focus:outline-none"
                      >
                        <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast)</option>
                        <option value="gemini-helium">gemini-helium (Deep)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-xs text-[#C6CAD2]">Language Mode</span>
                      <select
                        value={settings?.languageMode || 'auto'}
                        onChange={(e) =>
                          patchSetting({ languageMode: e.target.value as AtlasSettings['languageMode'] })
                        }
                        className="w-full rounded-lg border border-white/[0.1] bg-[#08090c] px-3 py-2 text-xs text-white focus:border-[#E32636] focus:outline-none"
                      >
                        <option value="auto">Auto (English / Hindi)</option>
                        <option value="en">English</option>
                        <option value="hi">Hindi</option>
                      </select>
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#C6CAD2]">Voice Profile</span>
                    <select
                      value={settings?.voiceName || 'Charon'}
                      onChange={(e) => patchSetting({ voiceName: e.target.value as AtlasSettings['voiceName'] })}
                      className="w-full rounded-lg border border-white/[0.1] bg-[#08090c] px-3 py-2 text-xs text-white focus:border-[#E32636] focus:outline-none"
                    >
                      {VOICES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 text-xs text-[#C6CAD2] cursor-pointer">
                      <span>Auto-speak chat replies</span>
                      <input
                        type="checkbox"
                        checked={Boolean(settings?.autoSpeakReplies)}
                        onChange={(e) => patchSetting({ autoSpeakReplies: e.target.checked })}
                        className="h-4 w-4 accent-[#E32636]"
                      />
                    </label>

                    <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 text-xs text-[#C6CAD2] cursor-pointer">
                      <span>Include Global Memory in replies</span>
                      <input
                        type="checkbox"
                        checked={settings?.enableMemoryContext !== false}
                        onChange={(e) => patchSetting({ enableMemoryContext: e.target.checked })}
                        className="h-4 w-4 accent-[#E32636]"
                      />
                    </label>
                  </div>
                </section>

                {/* Danger Zone: Delete All Chats */}
                <section className="rounded-xl border border-[#E32636]/30 bg-[#B91C28]/[0.07] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#FF4757]">
                      Chat Data Management
                    </h3>
                    <span className="font-mono text-[10px] text-[#9A9EA8]">
                      {conversationCount} saved {conversationCount === 1 ? 'chat' : 'chats'}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed text-[#C6CAD2]">
                    Permanently delete every saved conversation and all associated messages from the database.{' '}
                    <strong className="text-white">
                      Global Memory, approved preferences, notes, tasks, and user settings are never deleted.
                    </strong>
                  </p>

                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setConfirmDeleteAll(true);
                    }}
                    disabled={conversationCount === 0}
                    className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-[#E32636]/55 bg-[#B91C28]/25 px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#B91C28] disabled:opacity-40 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete All Chats</span>
                  </button>
                </section>
              </>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteAll}
        title="Delete All Chats?"
        description={`This will permanently remove all ${conversationCount} saved ${
          conversationCount === 1 ? 'conversation' : 'conversations'
        } and their messages from the database. Your Global Memory, approved preferences, notes, tasks, and user settings will remain completely untouched.`}
        confirmLabel="Delete All Chats"
        requireAcknowledgementLabel="I understand all chat history will be permanently deleted and cannot be recovered."
        loading={deletingAll}
        error={deleteError}
        onConfirm={handleConfirmDeleteAll}
        onCancel={() => {
          if (!deletingAll) {
            setDeleteError(null);
            setConfirmDeleteAll(false);
          }
        }}
      />
    </>
  );
}
