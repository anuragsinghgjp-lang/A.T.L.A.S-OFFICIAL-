import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const APP_VERSION = '2.0.0';
export const APP_RELEASE_DATE = '2026-12-30';

export type ReleasePlatformId = 'web' | 'android' | 'windows-installer' | 'windows-portable';

export interface ReleaseAssetInfo {
  id: ReleasePlatformId;
  label: string;
  fileType: string;
  compatibility: string;
  available: boolean;
  status: 'available' | 'not_built';
  version: string;
  releaseDate: string | null;
  fileName: string | null;
  fileSizeBytes: number | null;
  sha256: string | null;
  downloadUrl: string | null;
  source: 'pwa' | 'github' | 'local' | 'none';
  unavailableReason: string | null;
  instructions: string[];
}

export interface ReleasesPayload {
  currentVersion: string;
  latestVersion: string;
  releaseDate: string | null;
  releaseNotes: string | null;
  githubRepo: string | null;
  githubReleaseUrl: string | null;
  updateAvailable: boolean;
  checkedAt: string;
  platforms: ReleaseAssetInfo[];
}

interface CachedGitHubRelease {
  repo: string;
  fetchedAt: number;
  tagVersion: string;
  publishedAt: string | null;
  body: string | null;
  htmlUrl: string | null;
  assets: Array<{
    name: string;
    size: number;
    browser_download_url: string;
    updated_at?: string;
  }>;
}

const RELEASES_DIR = path.resolve(process.cwd(), 'releases');
const CACHE_TTL_MS = 10 * 60 * 1000;
let githubCache: CachedGitHubRelease | null = null;
const shaCache = new Map<string, { mtimeMs: number; size: number; sha256: string }>();

function normalizeVersion(v: string): string {
  return v.trim().replace(/^v/i, '');
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = normalizeVersion(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function getFileSha256(filePath: string, stat: fs.Stats): string {
  const cached = shaCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.sha256;
  }
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  const digest = hash.digest('hex');
  shaCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, sha256: digest });
  return digest;
}

function findLocalAsset(ext: string, nameHint?: RegExp): {
  fileName: string;
  filePath: string;
  size: number;
  mtimeIso: string;
  sha256: string;
} | null {
  if (!fs.existsSync(RELEASES_DIR)) return null;
  let entries: string[];
  try {
    entries = fs.readdirSync(RELEASES_DIR);
  } catch {
    return null;
  }
  const matches = entries.filter((f) => {
    const lower = f.toLowerCase();
    if (!lower.endsWith(ext)) return false;
    return nameHint ? nameHint.test(lower) : true;
  });
  if (matches.length === 0) return null;

  // Pick most recently modified matching binary
  const best = matches
    .map((fileName) => {
      const filePath = path.join(RELEASES_DIR, fileName);
      const stat = fs.statSync(filePath);
      return { fileName, filePath, stat };
    })
    .filter((item) => item.stat.isFile() && item.stat.size > 0)
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)[0];

  if (!best) return null;
  return {
    fileName: best.fileName,
    filePath: best.filePath,
    size: best.stat.size,
    mtimeIso: best.stat.mtime.toISOString(),
    sha256: getFileSha256(best.filePath, best.stat),
  };
}

export function resolveLocalDownloadFile(platformId: string): { filePath: string; fileName: string; size: number; sha256: string } | null {
  let found: ReturnType<typeof findLocalAsset> = null;
  if (platformId === 'android') found = findLocalAsset('.apk');
  else if (platformId === 'windows-installer') found = findLocalAsset('.exe');
  else if (platformId === 'windows-portable') found = findLocalAsset('.zip', /win|portable|atlas/);
  if (!found) return null;
  return {
    filePath: found.filePath,
    fileName: found.fileName,
    size: found.size,
    sha256: found.sha256,
  };
}

const DEFAULT_GITHUB_REPO = 'anuragsinghgjp-lang/A.T.L.A.S-OFFICIAL-';

function getConfiguredGithubRepo(): string | null {
  const raw = process.env.ATLAS_GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;
  if (!raw) return null;
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(raw)) return null;
  return raw;
}

async function fetchLatestGitHubRelease(repo: string, force = false): Promise<CachedGitHubRelease | null> {
  if (!force && githubCache && githubCache.repo === repo && Date.now() - githubCache.fetchedAt < CACHE_TTL_MS) {
    return githubCache;
  }
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ATLAS-Release-Checker/2.0',
  };
  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return githubCache?.repo === repo ? githubCache : null;
    const data = (await res.json()) as {
      tag_name?: string;
      published_at?: string;
      body?: string;
      html_url?: string;
      assets?: Array<{ name: string; size: number; browser_download_url: string; updated_at?: string }>;
    };
    const cached: CachedGitHubRelease = {
      repo,
      fetchedAt: Date.now(),
      tagVersion: normalizeVersion(data.tag_name || APP_VERSION),
      publishedAt: data.published_at || null,
      body: data.body ? data.body.slice(0, 2000) : null,
      htmlUrl: data.html_url || null,
      assets: Array.isArray(data.assets) ? data.assets : [],
    };
    githubCache = cached;
    return cached;
  } catch {
    return githubCache?.repo === repo ? githubCache : null;
  }
}

export async function getReleasesPayload(opts: { forceRefresh?: boolean; clientVersion?: string } = {}): Promise<ReleasesPayload> {
  const clientVersion = normalizeVersion(opts.clientVersion || APP_VERSION);
  const githubRepo = getConfiguredGithubRepo();
  const gh = githubRepo ? await fetchLatestGitHubRelease(githubRepo, opts.forceRefresh) : null;

  const latestVersion = gh && compareSemver(gh.tagVersion, APP_VERSION) > 0 ? gh.tagVersion : APP_VERSION;
  const updateAvailable = compareSemver(latestVersion, clientVersion) > 0;

  const findGhAsset = (ext: string, nameHint?: RegExp) =>
    gh?.assets.find((a) => {
      const lower = a.name.toLowerCase();
      if (!lower.endsWith(ext) || a.size <= 0) return false;
      return nameHint ? nameHint.test(lower) : true;
    }) ?? null;

  // Android APK
  const localApk = findLocalAsset('.apk');
  const ghApk = findGhAsset('.apk');
  const androidAsset: ReleaseAssetInfo = localApk
    ? {
        id: 'android',
        label: 'Android APK',
        fileType: 'Signed APK',
        compatibility: 'Android 10+ (API 29+)',
        available: true,
        status: 'available',
        version: APP_VERSION,
        releaseDate: localApk.mtimeIso,
        fileName: localApk.fileName,
        fileSizeBytes: localApk.size,
        sha256: localApk.sha256,
        downloadUrl: '/api/releases/download/android',
        source: 'local',
        unavailableReason: null,
        instructions: [
          'Download the signed APK to your Android 10+ device.',
          'Open the file and allow "Install unknown apps" for your browser if prompted.',
          'Launch A.T.L.A.S. and grant Microphone permission for real-time voice.',
          'Installing a newer APK updates in place without deleting chats, memory, or settings.',
        ],
      }
    : ghApk
      ? {
          id: 'android',
          label: 'Android APK',
          fileType: 'Signed APK',
          compatibility: 'Android 10+ (API 29+)',
          available: true,
          status: 'available',
          version: gh!.tagVersion,
          releaseDate: ghApk.updated_at || gh!.publishedAt,
          fileName: ghApk.name,
          fileSizeBytes: ghApk.size,
          sha256: null,
          downloadUrl: ghApk.browser_download_url,
          source: 'github',
          unavailableReason: null,
          instructions: [
            'Download the signed APK from GitHub Releases to your Android 10+ device.',
            'Open the downloaded APK and allow installation from your browser if prompted.',
            'Grant Microphone access when prompted to enable real-time voice conversations.',
            'Future signed APK releases upgrade safely without clearing your data.',
          ],
        }
      : {
          id: 'android',
          label: 'Android APK',
          fileType: 'Signed APK',
          compatibility: 'Android 10+ (API 29+)',
          available: false,
          status: 'not_built',
          version: APP_VERSION,
          releaseDate: null,
          fileName: null,
          fileSizeBytes: null,
          sha256: null,
          downloadUrl: null,
          source: 'none',
          unavailableReason: githubRepo
            ? 'No signed .apk asset has been uploaded to the latest GitHub Release yet.'
            : 'Not yet built — Android SDK/Gradle is not available in this server container. Push to GitHub to run .github/workflows/release.yml or install the Web App (PWA) below on Android now.',
          instructions: [
            'Sync this project to GitHub and configure ANDROID_KEYSTORE_* repository secrets.',
            'Push a version tag (e.g., v2.0.0) to build & upload the signed APK automatically.',
            'For immediate installation on Android 10+, use the live Web App (PWA) card below.',
          ],
        };

  // Windows Installer (.exe)
  const localExe = findLocalAsset('.exe');
  const ghExe = findGhAsset('.exe');
  const winInstaller: ReleaseAssetInfo = localExe
    ? {
        id: 'windows-installer',
        label: 'Windows Installer',
        fileType: '.exe Setup',
        compatibility: 'Windows 10 / 11 (64-bit)',
        available: true,
        status: 'available',
        version: APP_VERSION,
        releaseDate: localExe.mtimeIso,
        fileName: localExe.fileName,
        fileSizeBytes: localExe.size,
        sha256: localExe.sha256,
        downloadUrl: '/api/releases/download/windows-installer',
        source: 'local',
        unavailableReason: null,
        instructions: [
          'Run the downloaded .exe installer on Windows 10 or Windows 11 (64-bit).',
          'Desktop and Start Menu shortcuts are created automatically with the A.T.L.A.S. icon.',
          'The local backend service starts automatically when A.T.L.A.S. launches.',
          'User data lives in %APPDATA%\\ATLAS so upgrades preserve chats, memory, and settings.',
        ],
      }
    : ghExe
      ? {
          id: 'windows-installer',
          label: 'Windows Installer',
          fileType: '.exe Setup',
          compatibility: 'Windows 10 / 11 (64-bit)',
          available: true,
          status: 'available',
          version: gh!.tagVersion,
          releaseDate: ghExe.updated_at || gh!.publishedAt,
          fileName: ghExe.name,
          fileSizeBytes: ghExe.size,
          sha256: null,
          downloadUrl: ghExe.browser_download_url,
          source: 'github',
          unavailableReason: null,
          instructions: [
            'Download and run the Setup .exe from GitHub Releases.',
            'Creates Desktop and Start Menu shortcuts with the A.T.L.A.S. icon.',
            'Starts the backend service automatically on launch.',
            'Safe updates preserve %APPDATA%\\ATLAS chats, memory, and settings.',
          ],
        }
      : {
          id: 'windows-installer',
          label: 'Windows Installer',
          fileType: '.exe Setup',
          compatibility: 'Windows 10 / 11 (64-bit)',
          available: false,
          status: 'not_built',
          version: APP_VERSION,
          releaseDate: null,
          fileName: null,
          fileSizeBytes: null,
          sha256: null,
          downloadUrl: null,
          source: 'none',
          unavailableReason: githubRepo
            ? 'No .exe installer asset has been uploaded to the latest GitHub Release yet.'
            : 'Not yet built — Windows NSIS/Electron packager is not available in this Linux container. Push to GitHub to run .github/workflows/release.yml or install the Web App (PWA) below on Windows now.',
          instructions: [
            'Sync this project to GitHub and push a version tag (e.g., v2.0.0).',
            'The windows-latest workflow builds the .exe installer with Desktop & Start Menu shortcuts.',
            'For immediate installation on Windows 10/11, use the live Web App (PWA) card below.',
          ],
        };

  // Windows Portable (.zip)
  const localZip = findLocalAsset('.zip', /win|portable|atlas/);
  const ghZip = findGhAsset('.zip', /win|portable|atlas/);
  const winPortable: ReleaseAssetInfo = localZip
    ? {
        id: 'windows-portable',
        label: 'Windows Portable',
        fileType: '.zip Archive',
        compatibility: 'Windows 10 / 11 (64-bit)',
        available: true,
        status: 'available',
        version: APP_VERSION,
        releaseDate: localZip.mtimeIso,
        fileName: localZip.fileName,
        fileSizeBytes: localZip.size,
        sha256: localZip.sha256,
        downloadUrl: '/api/releases/download/windows-portable',
        source: 'local',
        unavailableReason: null,
        instructions: [
          'Extract the .zip archive to any folder (no administrator rights required).',
          'Launch ATLAS.exe to start the desktop shell and bundled backend.',
          'Chats, memory, and settings persist in %APPDATA%\\ATLAS across updates.',
        ],
      }
    : ghZip
      ? {
          id: 'windows-portable',
          label: 'Windows Portable',
          fileType: '.zip Archive',
          compatibility: 'Windows 10 / 11 (64-bit)',
          available: true,
          status: 'available',
          version: gh!.tagVersion,
          releaseDate: ghZip.updated_at || gh!.publishedAt,
          fileName: ghZip.name,
          fileSizeBytes: ghZip.size,
          sha256: null,
          downloadUrl: ghZip.browser_download_url,
          source: 'github',
          unavailableReason: null,
          instructions: [
            'Extract the downloaded .zip archive to any folder on Windows 10/11.',
            'Run ATLAS.exe — no installation wizard required.',
            'To update, extract the new version over the old folder; data in %APPDATA%\\ATLAS stays intact.',
          ],
        }
      : {
          id: 'windows-portable',
          label: 'Windows Portable',
          fileType: '.zip Archive',
          compatibility: 'Windows 10 / 11 (64-bit)',
          available: false,
          status: 'not_built',
          version: APP_VERSION,
          releaseDate: null,
          fileName: null,
          fileSizeBytes: null,
          sha256: null,
          downloadUrl: null,
          source: 'none',
          unavailableReason: githubRepo
            ? 'No portable .zip asset has been uploaded to the latest GitHub Release yet.'
            : 'Not yet built — generated alongside the Windows installer by .github/workflows/release.yml on Windows runners.',
          instructions: [
            'Sync to GitHub and push a release tag (e.g., v2.0.0) to generate the portable .zip.',
            'Set ATLAS_GITHUB_REPO in environment variables to surface releases here automatically.',
          ],
        };

  // Web App (Installable PWA) — genuinely live right now!
  const webApp: ReleaseAssetInfo = {
    id: 'web',
    label: 'Web App (PWA)',
    fileType: 'Installable Web App',
    compatibility: 'Android 10+, Windows 10+, Chrome, Edge, Safari',
    available: true,
    status: 'available',
    version: APP_VERSION,
    releaseDate: APP_RELEASE_DATE,
    fileName: 'manifest.webmanifest',
    fileSizeBytes: null,
    sha256: null,
    downloadUrl: '/',
    source: 'pwa',
    unavailableReason: null,
    instructions: [
      'Click "Install App" when available to add A.T.L.A.S. with its icon & splash screen to your home screen or desktop.',
      'Android Chrome: tap Menu (⋮) → "Install app" or "Add to Home screen".',
      'Windows Chrome / Edge: click the install icon in the address bar or use Settings → Install A.T.L.A.S.',
      'Updates install automatically via the service worker without losing chats, memory, or settings.',
    ],
  };

  return {
    currentVersion: APP_VERSION,
    latestVersion,
    releaseDate: gh?.publishedAt || APP_RELEASE_DATE,
    releaseNotes: gh?.body || 'A.T.L.A.S. 2.0 — JARVIS Command Center HUD, Chat Management, and installable PWA.',
    githubRepo,
    githubReleaseUrl: gh?.htmlUrl || null,
    updateAvailable,
    checkedAt: new Date().toISOString(),
    platforms: [androidAsset, winInstaller, winPortable, webApp],
  };
}
