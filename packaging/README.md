# A.T.L.A.S. Packaging & Release Guide

## Live Right Now: Installable Web App (PWA)
The Web App includes a valid Web App Manifest, 192x192 / 512x512 / maskable icons, Apple Touch Icon, and auto-updating service worker. Users on Android 10+ and Windows 10/11 can install it immediately from **Settings → Downloads & Updates** or from the browser install prompt.

## Building & Publishing Native Releases via GitHub Actions
Repository: `anuragsinghgjp-lang/A.T.L.A.S-OFFICIAL-`

1. Add these **Repository Secrets** in **Settings → Secrets and variables → Actions → Secrets** (required to sign the Android release APK):
   - `ANDROID_KEYSTORE_BASE64` — base64-encoded `.jks` or `.keystore` file (`base64 -w 0 atlas-release.keystore`)
   - `ANDROID_KEYSTORE_PASSWORD` — keystore password
   - `ANDROID_KEY_ALIAS` — signing key alias inside the keystore
   - `ANDROID_KEY_PASSWORD` — signing key password
2. *(Optional, recommended for Android APK backend access)* Add a **Repository Variable** in **Settings → Secrets and variables → Actions → Variables**:
   - `ATLAS_SERVER_URL` — your live HTTPS A.T.L.A.S. URL (e.g., `https://your-app.run.app`) so the Capacitor Android app connects directly to `/api/*`.
3. Trigger the release workflow either by pushing a tag:
   ```bash
   git tag v2.0.0
   git push origin v2.0.0
   ```
   or via **Actions → A.T.L.A.S. Release Builds → Run workflow** with version **`v2.0.0`**.
4. The workflow builds, verifies, and publishes:
   - `ATLAS-v2.0.0-android.apk` (+ `.sha256`) — Signed Android 10+ APK (API 29+, target 35) with microphone permissions, icon, and splash screen
   - `ATLAS-v2.0.0-windows-setup.exe` (+ `.sha256`) — Windows 10/11 x64 NSIS installer with Desktop & Start Menu shortcuts; stores data in `%APPDATA%\ATLAS` so updates preserve chats, memory, and settings
   - `ATLAS-v2.0.0-windows-portable.zip` (+ `.sha256`) — Windows 10/11 x64 portable archive
5. Once GitHub Releases publishes those assets, **Settings → Downloads & Updates** automatically pulls the real release URLs, file sizes, and release date from `anuragsinghgjp-lang/A.T.L.A.S-OFFICIAL-` (override anytime via `ATLAS_GITHUB_REPO`).

## Local Hosting Alternative
If you build signed binaries elsewhere, placing them inside `./releases/` (`.apk`, `.exe`, `.zip`) makes them appear automatically in **Settings → Downloads & Updates** with verified SHA-256 checksums and streaming download progress.
