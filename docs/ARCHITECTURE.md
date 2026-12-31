# A.T.L.A.S. 2.0 — Architecture, Schema, API Contracts & Deployment Guide

**Advanced Tactical Learning & Assistance System**

## 1. Architecture Overview

This workspace implements the complete full-stack web console and shared backend for A.T.L.A.S. 2.0 using **React 19 + TypeScript + Tailwind CSS v4 + Express (`server.ts`) + SQLite (`node:sqlite` WAL mode) + `@google/genai` (server-side Interactions API)**.

- **Frontend (`src/`)**: Responsive single-page application implementing all 14 core screens (Splash, Owner Login/Setup, Dashboard, Streaming AI Chat, Real-Time Voice Assistant, Vision Assistant, Memory Manager, Conversation History, Task Manager, Notes, Connected Devices, AI Provider Settings, Voice Settings, Privacy & Actions, System & Docs, About).
- **Backend (`server.ts`, `server/`)**:
  - `server/db.ts` — SQLite WAL relational persistence with parameterized queries and automatic migrations.
  - `server/security.ts` — `scrypt` password hashing, `timingSafeEqual` verification, SHA-256 hashed Bearer session tokens, per-IP rate limiting, and SSRF URL guards.
  - `server/gemini.ts` — Server-side Gemini client (`gemini-helium` / `gemini-3.5-flash-lite`) with SSE token streaming, Google Search grounding, URL Context, multimodal Vision/OCR, `gemini-3.5-transcribe`, and streaming raw PCM `gemini-3.8-flash-lite-tts` (`v1beta`).
  - `server/tools.ts` — Allowlisted controlled action engine with confirmation queue and persistent audit logging.

## 2. Database Schema (SQLite / PostgreSQL-ready)

| Table | Purpose |
| --- | --- |
| `owner_auth` | Single-user owner profile & salted `scrypt` password hash |
| `sessions` | SHA-256 hashed Bearer tokens with expiration timestamps |
| `conversations` | Conversation threads synchronized across platforms |
| `messages` | Ordered messages with role, provider, model, citations, optional image preview |
| `memories` | User-approved persistent facts/preferences (isolated from chat context) |
| `notes` | Pinned/categorized notes |
| `tasks` | Tasks & reminders with priority, status, due date, platform target |
| `settings` | Synchronized AI, voice, language, and permission preferences |
| `devices` | Registered client platforms (Web online; Windows & Android standby) |
| `pending_actions` | Confirmation queue for controlled allowlisted actions |
| `action_logs` | Immutable audit trail of tool executions, approvals, rejections, and blocks |

To migrate to **PostgreSQL** in production, replace the `DatabaseSync` adapter in `server/db.ts` with `pg` parameterized queries (`$1, $2, ...`) using the exact same table definitions.

## 3. REST & SSE API Contracts

- `GET /api/health` — Public health check.
- `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout` — Owner mode authentication.
- `GET /api/dashboard` — Aggregated dashboard snapshot.
- `POST /api/chat/stream` — SSE streaming chat (`start` -> `delta` -> `actions` -> `done` / `error`). Aborts upstream cleanly on disconnect.
- `POST /api/chat` — Unary chat fallback.
- `POST /api/vision/analyze` — Multimodal analysis (`analyze`, `ocr`, `summarize`, `qa`).
- `POST /api/voice/transcribe` — Audio transcription (`gemini-3.5-transcribe`).
- `POST /api/voice/tts/stream` — SSE raw 24 kHz mono Int16 LE PCM audio streaming (`gemini-3.8-flash-lite-tts`).
- `POST /api/voice/tts` — Unary WAV TTS fallback.
- `POST /api/web/search` & `POST /api/web/summarize` — Cited search grounding & SSRF-protected URL summarization.
- `GET/POST/PATCH/DELETE /api/conversations`, `/api/memories` (+ `GET /api/memories/export`), `/api/notes`, `/api/tasks`.
- `GET /api/actions`, `POST /api/actions/:id/resolve`, `GET /api/actions/logs`.
- `GET /api/devices`, `GET/PATCH /api/settings`, `GET /api/system`.

## 4. Environment Variables

Configure via **Settings > Secrets** (never commit secrets):

- `GEMINI_API_KEY` — Required for server-side Gemini AI, Vision, Search, Transcribe, and TTS.
- `ATLAS_OWNER_PASSCODE` — Optional environment passcode override. When unset, first-run owner setup lets you claim and hash your passcode on the server.
- `ATLAS_DB_PATH` — Optional SQLite file location (defaults to `./data/atlas.sqlite`).
- `ATLAS_LOCAL_AI_URL` — Optional OpenAI-compatible local AI endpoint (e.g. Ollama) for fallback mode.

## 5. Cross-Platform Companion Roadmap (Android & Windows)

- **Web**: Ready to run immediately via `npm run build` and `node server.ts`.
- **Android / Windows (Flutter companion)**: Point a Flutter Material 3 client using the same `#080808` / `#111111` / `#E32636` palette at this server's HTTPS URL with Bearer token auth. Native OS actions (Android notifications, Windows allowlisted app launching) stay strictly behind companion-client allowlists and require user confirmation.

## 6. Security Checklist

- Server-only `GEMINI_API_KEY` (never shipped to browser or editable via UI).
- First-run owner setup locked immediately once claimed or when `ATLAS_OWNER_PASSCODE` is set.
- `scrypt` password hashing + `timingSafeEqual` comparison.
- Bearer session token held strictly in JS/React memory (never `localStorage`).
- Parameterized SQLite queries across all CRUD operations.
- Strict SSRF validation blocking private/loopback/link-local hosts and non-`http(s)` schemes.
- Tool allowlist (`get_system_info`, `search_approved_memory`, `create_note`, `create_task`, `propose_memory`, `open_safe_url`) with confirmation gate and audit logging.
- Explicit user action required before microphone or camera capture.

## 7. Troubleshooting

- **Missing or invalid Gemini key (403/400)**: Verify `GEMINI_API_KEY` in **Settings > Secrets**.
- **Microphone / Camera denied**: Click the lock/site-settings icon in your browser address bar, allow access, then retry in **Privacy & Actions**.
- **Slow voice start on constrained networks**: Switch **Reasoning Depth** to `Minimal` and model to `gemini-3.5-flash-lite` in **AI Provider Settings**.
