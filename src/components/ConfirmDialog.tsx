import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning';
  requireAcknowledgementLabel?: string;
  loading?: boolean;
  error?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  requireAcknowledgementLabel,
  loading = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    if (!open) {
      setAcknowledged(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  const canConfirm = !loading && (!requireAcknowledgementLabel || acknowledged);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-sm"
        onClick={() => !loading && onCancel()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="atlas-confirm-title"
        className="hud-panel relative z-10 w-full max-w-md rounded-2xl p-5 sm:p-6 shadow-[0_24px_80px_rgba(0,0,0,0.85)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                tone === 'danger'
                  ? 'border-[#E32636]/45 bg-[#B91C28]/20 text-[#FF4757]'
                  : 'border-amber-400/35 bg-amber-500/15 text-amber-300'
              }`}
            >
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#E32636]">
                Confirmation Required
              </div>
              <h3 id="atlas-confirm-title" className="text-base font-semibold text-white">
                {title}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            aria-label="Close dialog"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#9A9EA8] hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="hud-neon-divider my-3.5" />

        <p className="text-sm leading-relaxed text-[#C6CAD2]">{description}</p>

        {requireAcknowledgementLabel && (
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-white/90 select-none">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
              disabled={loading}
              className="mt-0.5 h-4 w-4 accent-[#E32636] shrink-0"
            />
            <span>{requireAcknowledgementLabel}</span>
          </label>
        )}

        {error && (
          <div className="mt-4 rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-3.5 py-2.5 text-xs text-white">
            {error}
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="rounded-xl border border-white/12 bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-[#C6CAD2] hover:bg-white/10 hover:text-white disabled:opacity-40 transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!canConfirm}
            className="rounded-xl bg-[#B91C28] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_0_20px_rgba(185,28,40,0.35)] hover:bg-[#E32636] disabled:opacity-40 transition-colors"
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
