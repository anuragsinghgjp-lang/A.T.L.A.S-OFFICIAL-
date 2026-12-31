import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Package,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api } from '../api';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { ReleaseAssetInfo, ReleasesPayload } from '../types';

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return iso;
  }
}

export function DownloadCenter() {
  const pwa = usePWAInstall();
  const [data, setData] = useState<ReleasesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>('web');
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [downloadBytes, setDownloadBytes] = useState<number>(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const fetchReleases = useCallback(async (refresh = false) => {
    if (refresh) setChecking(true);
    else setLoading(true);
    setError(null);
    try {
      const payload = await api.getReleases(refresh);
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check release status.');
    } finally {
      setLoading(false);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    fetchReleases(false);
  }, [fetchReleases]);

  const handleDownload = async (asset: ReleaseAssetInfo) => {
    if (!asset.available || !asset.downloadUrl || !asset.fileName) return;
    setDownloadError(null);
    setDownloadingId(asset.id);
    setDownloadPct(0);
    setDownloadBytes(0);
    try {
      await api.downloadReleaseWithProgress(asset.downloadUrl, asset.fileName, (pct, received) => {
        setDownloadPct(pct);
        setDownloadBytes(received);
      });
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingId(null);
      setDownloadPct(null);
    }
  };

  const getIcon = (id: ReleaseAssetInfo['id']) => {
    if (id === 'android') return Smartphone;
    if (id === 'windows-installer') return Laptop;
    if (id === 'windows-portable') return Package;
    return Globe;
  };

  return (
    <div className="space-y-4">
      {/* Version & Update Checker Card */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#E32636]">
              Release Channel
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-sm font-semibold text-white">
              <span>A.T.L.A.S. v{data?.currentVersion || '2.0.0'}</span>
              {data?.updateAvailable ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#E32636]/50 bg-[#B91C28]/25 px-2 py-0.5 font-mono text-[10px] text-[#FF5A68]">
                  <Sparkles className="h-2.5 w-2.5" /> v{data.latestVersion} available
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  <CheckCircle2 className="h-2.5 w-2.5" /> Up to date
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => fetchReleases(true)}
            disabled={checking || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0a0b0e] px-3 py-1.5 text-[11px] font-medium text-white hover:border-[#E32636]/60 disabled:opacity-45 transition-colors"
          >
            <RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Checking...' : 'Check for Updates'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-[#9A9EA8]">
          <span>Latest: v{data?.latestVersion || '2.0.0'}</span>
          <span>Released: {formatDate(data?.releaseDate ?? null)}</span>
          {data?.githubRepo && (
            <a
              href={data.githubReleaseUrl || `https://github.com/${data.githubRepo}/releases`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#C6CAD2] hover:text-[#FF5A68] transition-colors"
            >
              <span>Source: {data.githubRepo}</span>
              <ExternalLink className="h-2.5 w-2.5" />
            </a>
          )}
        </div>

        {data?.updateAvailable && data.githubReleaseUrl && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E32636]/40 bg-[#B91C28]/15 px-3 py-2 text-xs text-white">
            <span>New version v{data.latestVersion} is ready — updates preserve chats, memory & settings.</span>
            <a
              href={data.githubReleaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-[#FF5A68] hover:underline"
            >
              <span>Release</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-3.5 py-2.5 text-xs text-white">
          {error}
        </div>
      )}

      {downloadError && (
        <div className="rounded-xl border border-[#E32636]/45 bg-[#B91C28]/15 px-3.5 py-2.5 text-xs text-white">
          {downloadError}
        </div>
      )}

      {loading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.02]" />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          {data?.platforms.map((asset) => {
            const Icon = getIcon(asset.id);
            const isExpanded = expandedId === asset.id;
            const isDownloading = downloadingId === asset.id;

            return (
              <div
                key={asset.id}
                className={`rounded-xl border p-3.5 transition-colors ${
                  asset.available
                    ? 'border-white/[0.1] bg-[#0b0d12]/80'
                    : 'border-white/[0.06] bg-white/[0.015]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                        asset.available
                          ? 'border-[#E32636]/40 bg-[#B91C28]/18 text-[#FF4757]'
                          : 'border-white/[0.08] bg-white/[0.03] text-[#9A9EA8]'
                      }`}
                    >
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">{asset.label}</span>
                        <span className="font-mono text-[10px] text-[#9A9EA8]">{asset.fileType}</span>
                        {asset.available ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
                            Available
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[#9A9EA8]">
                            Not Released Yet
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#9A9EA8]">{asset.compatibility}</div>
                      {asset.available && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#C6CAD2]">
                          <span>v{asset.version}</span>
                          {asset.fileSizeBytes && <span>{formatBytes(asset.fileSizeBytes)}</span>}
                          {asset.releaseDate && <span>{formatDate(asset.releaseDate)}</span>}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Unavailable explanation (honest, never fake download buttons) */}
                {!asset.available && asset.unavailableReason && (
                  <p className="mt-2.5 text-[11px] leading-relaxed text-[#9A9EA8]">
                    {asset.unavailableReason}
                  </p>
                )}

                {/* SHA-256 verification badge when available */}
                {asset.sha256 && (
                  <div className="mt-2 flex items-center gap-1.5 font-mono text-[10px] text-[#9A9EA8]">
                    <ShieldCheck className="h-3 w-3 text-emerald-400 shrink-0" />
                    <span className="truncate">SHA-256: {asset.sha256.slice(0, 20)}...</span>
                  </div>
                )}

                {/* Real download progress bar */}
                {isDownloading && (
                  <div className="mt-3 space-y-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full bg-[#E32636] transition-all duration-150"
                        style={{ width: downloadPct !== null ? `${downloadPct}%` : '45%' }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#C6CAD2]">
                      <span>Downloading {asset.fileName}...</span>
                      <span>
                        {downloadPct !== null ? `${downloadPct}%` : formatBytes(downloadBytes)}
                      </span>
                    </div>
                  </div>
                )}

                {/* Action Row */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {asset.id === 'web' && (
                      <>
                        {pwa.isInstalled ? (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Installed on Device</span>
                          </span>
                        ) : pwa.isInstallable ? (
                          <button
                            type="button"
                            onClick={() => pwa.install()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E32636] transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Install App</span>
                          </button>
                        ) : pwa.isIOS ? (
                          <button
                            type="button"
                            onClick={() => setShowIOSGuide((v) => !v)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E32636] transition-colors"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Install on iOS</span>
                          </button>
                        ) : null}

                        <a
                          href="/"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-white hover:border-[#E32636]/55 transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Open in Browser</span>
                        </a>
                      </>
                    )}

                    {asset.id !== 'web' && asset.available && asset.downloadUrl && asset.source === 'github' && (
                      <a
                        href={asset.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E32636] transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {asset.id === 'android'
                            ? 'Download APK'
                            : asset.id === 'windows-installer'
                              ? 'Download Installer (.exe)'
                              : 'Download Portable (.zip)'}
                        </span>
                      </a>
                    )}

                    {asset.id !== 'web' && asset.available && asset.downloadUrl && asset.source !== 'github' && (
                      <button
                        type="button"
                        onClick={() => handleDownload(asset)}
                        disabled={Boolean(downloadingId)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C28] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E32636] disabled:opacity-45 transition-colors"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>
                          {isDownloading
                            ? 'Downloading...'
                            : asset.id === 'android'
                              ? 'Download APK'
                              : asset.id === 'windows-installer'
                                ? 'Download Installer (.exe)'
                                : 'Download Portable (.zip)'}
                        </span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : asset.id)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#9A9EA8] hover:text-white transition-colors"
                  >
                    <span>{asset.available ? 'Install Guide' : 'Build Info'}</span>
                    {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {asset.id === 'web' && showIOSGuide && (
                  <div className="mt-2.5 rounded-lg border border-white/[0.08] bg-[#060607] p-3 text-xs text-[#C6CAD2]">
                    1. Tap the <strong className="text-white">Share</strong> button in Safari.
                    <br />
                    2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                  </div>
                )}

                {isExpanded && (
                  <ol className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-2.5 text-[11px] leading-relaxed text-[#C6CAD2] list-decimal list-inside">
                    {asset.instructions.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
