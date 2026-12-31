import { memo, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Search,
  MessageSquare,
  Mic,
  Pencil,
  Trash2,
  Check,
  X,
  LogOut,
  PanelLeftClose,
  Brain,
  MoreVertical,
  Eraser,
  Settings,
} from 'lucide-react';
import type { Conversation } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface ChatSidebarProps {
  conversations: Conversation[];
  activeId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onNewChat: () => void;
  onSelectConversation: (conv: Conversation) => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onClearConversation: (id: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onLogout: () => void;
  onOpenMemory: () => void;
  onOpenSettings: () => void;
  ownerName: string;
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseDesktop: () => void;
  onCloseMobile: () => void;
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  try {
    return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export const ChatSidebar = memo(function ChatSidebar({
  conversations,
  activeId,
  searchQuery,
  onSearchChange,
  hasMore,
  loadingMore,
  onLoadMore,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onClearConversation,
  onDeleteConversation,
  onLogout,
  onOpenMemory,
  onOpenSettings,
  ownerName,
  desktopOpen,
  mobileOpen,
  onCloseDesktop,
  onCloseMobile,
}: ChatSidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<{
    type: 'delete' | 'clear';
    conv: Conversation;
  } | null>(null);
  const [dialogLoading, setDialogLoading] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpenId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpenId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpenId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpenId]);

  const commitRename = async (id: string) => {
    const clean = editTitle.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setActionError(null);
    try {
      await onRenameConversation(id, clean);
      setEditingId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to rename conversation.');
    }
  };

  const handleConfirmPending = async () => {
    if (!pendingAction) return;
    setDialogLoading(true);
    setDialogError(null);
    try {
      if (pendingAction.type === 'delete') {
        await onDeleteConversation(pendingAction.conv.id);
      } else {
        await onClearConversation(pendingAction.conv.id);
      }
      setPendingAction(null);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : pendingAction.type === 'delete'
            ? 'Failed to delete conversation.'
            : 'Failed to clear messages.'
      );
    } finally {
      setDialogLoading(false);
    }
  };

  const sidebarBody = (
    <div className="flex h-full w-72 flex-col bg-[#0a0b0e] border-r border-white/[0.07]">
      {/* Brand Header */}
      <div className="flex h-14 items-center justify-between px-4 border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[#E32636] shadow-[0_0_10px_#E32636]" />
          <span className="font-mono text-sm font-semibold tracking-[0.26em] text-white whitespace-nowrap">
            A.T.L.A.S.
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCloseDesktop}
            aria-label="Collapse sidebar"
            className="hidden lg:flex h-8 w-8 items-center justify-center rounded-lg text-[#A0A0A0] hover:bg-white/5 hover:text-white transition-colors"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="flex lg:hidden h-8 w-8 items-center justify-center rounded-lg text-[#A0A0A0] hover:bg-white/5 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* New Chat Button & Search */}
      <div className="p-3 space-y-2.5">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#C81E2B] px-3.5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#E32636]"
        >
          <Plus className="h-4 w-4" />
          <span>New Chat</span>
        </button>

        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#A0A0A0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search conversations..."
            className="w-full rounded-lg border border-white/[0.08] bg-[#080808] pl-9 pr-3 py-2 text-xs text-white placeholder:text-white/35 focus:border-[#C81E2B] focus:outline-none"
          />
        </div>

        {actionError && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E32636]/40 bg-[#B91C28]/15 px-2.5 py-1.5 text-[11px] text-white">
            <span className="truncate">{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="text-white/70 hover:text-white shrink-0"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Conversation List */}
      <div ref={menuContainerRef} className="flex-1 overflow-y-auto px-2 py-1 space-y-1">
        {conversations.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-[#A0A0A0]">
            {searchQuery ? 'No matching chats.' : 'Your conversations will appear here.'}
          </div>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeId;
            const isEditing = editingId === conv.id;
            const isMenuOpen = menuOpenId === conv.id;

            return (
              <div
                key={conv.id}
                className={`group relative rounded-xl transition-colors ${
                  isActive
                    ? 'border border-[#E32636]/30 bg-[#C81E2B]/15 text-white'
                    : 'border border-transparent text-[#A0A0A0] hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {isEditing ? (
                  <div className="flex items-center gap-1 p-1.5">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(conv.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                      className="flex-1 min-w-0 rounded-lg border border-white/20 bg-[#080808] px-2.5 py-1.5 text-xs text-white focus:border-[#E32636] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => commitRename(conv.id)}
                      aria-label="Save title"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-white hover:bg-white/10 hover:text-[#E32636]"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel rename"
                      className="flex h-7 w-7 items-center justify-center rounded-lg text-[#A0A0A0] hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 pr-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        onSelectConversation(conv);
                        onCloseMobile();
                      }}
                      className="flex flex-1 min-w-0 items-start gap-2.5 px-2.5 py-2.5 text-left"
                    >
                      {conv.mode === 'voice' ? (
                        <Mic
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${isActive ? 'text-[#E32636]' : 'text-[#A0A0A0]/70'}`}
                        />
                      ) : (
                        <MessageSquare
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${isActive ? 'text-[#E32636]' : 'text-[#A0A0A0]/70'}`}
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-inherit">{conv.title}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[10px] text-[#9A9EA8]/80">
                          <span>{formatRelativeTime(conv.updatedAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {conv.messageCount} {conv.messageCount === 1 ? 'msg' : 'msgs'}
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Three-dot action menu (always visible for Android touch & desktop clarity) */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMenuOpenId((prev) => (prev === conv.id ? null : conv.id));
                        }}
                        aria-label={`Chat options for ${conv.title}`}
                        aria-expanded={isMenuOpen}
                        className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                          isMenuOpen
                            ? 'bg-white/12 text-white'
                            : 'text-[#9A9EA8]/75 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>

                      {isMenuOpen && (
                        <div className="hud-panel absolute right-0 top-8 z-30 w-40 rounded-xl p-1 shadow-[0_14px_36px_rgba(0,0,0,0.8)]">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpenId(null);
                              setEditingId(conv.id);
                              setEditTitle(conv.title);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-white/90 hover:bg-white/10 transition-colors"
                          >
                            <Pencil className="h-3.5 w-3.5 text-[#9A9EA8]" />
                            <span>Rename</span>
                          </button>

                          <button
                            type="button"
                            disabled={conv.messageCount === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpenId(null);
                              setDialogError(null);
                              setPendingAction({ type: 'clear', conv });
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-white/90 hover:bg-white/10 disabled:opacity-35 transition-colors"
                          >
                            <Eraser className="h-3.5 w-3.5 text-[#9A9EA8]" />
                            <span>Clear Messages</span>
                          </button>

                          <div className="my-1 border-t border-white/[0.07]" />

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuOpenId(null);
                              setDialogError(null);
                              setPendingAction({ type: 'delete', conv });
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-[#FF5A68] hover:bg-[#B91C28]/25 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete Chat</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {hasMore && (
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="w-full py-2 text-xs text-[#A0A0A0] hover:text-white transition-colors disabled:opacity-50"
          >
            {loadingMore ? 'Loading...' : 'Load older chats'}
          </button>
        )}
      </div>

      {/* Two-Layer Memory, Settings & Owner Footer */}
      <div className="border-t border-white/[0.06] p-3 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              onOpenMemory();
              onCloseMobile();
            }}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#111317] px-2.5 py-2 text-xs text-[#9A9EA8] hover:border-[#C81E2B]/55 hover:text-white transition-colors"
          >
            <Brain className="h-3.5 w-3.5 text-[#E32636]" />
            <span>Memory</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onOpenSettings();
              onCloseMobile();
            }}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.07] bg-[#111317] px-2.5 py-2 text-xs text-[#9A9EA8] hover:border-[#C81E2B]/55 hover:text-white transition-colors"
          >
            <Settings className="h-3.5 w-3.5 text-[#E32636]" />
            <span>Settings</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-white">{ownerName}</div>
            <div className="text-[11px] text-[#9A9EA8]">Private session</div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Lock & Sign Out"
            aria-label="Sign out"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/5 hover:text-white transition-colors shrink-0"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop collapsible sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 overflow-hidden ${
          desktopOpen ? 'w-72' : 'w-0'
        }`}
      >
        {sidebarBody}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="fixed inset-0 bg-black/75" onClick={onCloseMobile} aria-hidden="true" />
          <div className="relative z-10 h-full">{sidebarBody}</div>
        </div>
      )}

      {/* Confirmation Dialog for Delete / Clear */}
      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={pendingAction?.type === 'delete' ? 'Delete Conversation?' : 'Clear Chat Messages?'}
        description={
          pendingAction?.type === 'delete'
            ? `Permanently delete "${pendingAction.conv.title}" and all of its messages from the database? Global Memory and other conversations will remain untouched.`
            : pendingAction
              ? `Remove all messages and thread memory from "${pendingAction.conv.title}"? Other conversations and your Global Memory will remain untouched.`
              : ''
        }
        confirmLabel={pendingAction?.type === 'delete' ? 'Delete Chat' : 'Clear Chat'}
        tone={pendingAction?.type === 'delete' ? 'danger' : 'warning'}
        loading={dialogLoading}
        error={dialogError}
        onConfirm={handleConfirmPending}
        onCancel={() => {
          if (!dialogLoading) {
            setDialogError(null);
            setPendingAction(null);
          }
        }}
      />
    </>
  );
});
