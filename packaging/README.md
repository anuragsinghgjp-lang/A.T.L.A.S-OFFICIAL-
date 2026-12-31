# A.T.L.A.S. Packaging & Release Guide

## Live Right Now: Installable Web App (PWA)
The Web App includes a valid Web App Manifest, 192x192 / 512x512 / maskable icons, Apple Touch Icon, and auto-updating service worker. Users on Android 10+ and Windows 10/11 can install it immediately from **Settings → Downloads & Updates** or from the browser install prompt.

## Building & Publishing Native Releases via GitHub Actions
This container does not include Android SDK/JDK or Windows NSIS/Electron build tools, so native binaries are built cleanly via `.github/workflows/release.yml`:

1. Sync this repository to GitHub.
2. Add these repository secrets (for a properly signed Android release APK):
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`
3. Set `ATLAS_GITHUB_REPO` (e.g., `your-username/atlas-ai`) in your server environment so **Settings → Downloads & Updates** and automatic update checks pull directly from GitHub Releases.
4. Push a version tag:
   ```bash
   git tag v2.0.0
   git push origin v2.0.0
   ```
5. The workflow builds and attaches:
   - `ATLAS-v2.0.0-android.apk` (+ `.sha256`) — Android 10+, microphone & voice permissions, icon & splash
   - `ATLAS-v2.0.0-windows-setup.exe` (+ `.sha256`) — Windows 10/11 NSIS installer with Desktop & Start Menu shortcuts; stores data in `%APPDATA%\ATLAS` so updates preserve chats, memory, and settings
   - `ATLAS-v2.0.0-windows-portable.zip` (+ `.sha256`) — Windows 10/11 portable build

## Local Hosting Alternative
If you build signed binaries elsewhere, placing them inside `./releases/` (`.apk`, `.exe`, `.zip`) makes them appear automatically in **Settings → Downloads & Updates** with verified SHA-256 checksums and streaming download progress.
