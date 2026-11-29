# Second Chair

**Live meeting copilot for Even Realities G2 smart glasses.**

Live web companion: https://second-chair-app.pages.dev

Tap once during a meeting to pull a grounded three line answer directly from your Notion notes onto your lenses with its source. Quietly in the background, Second Chair catches spoken commitments. When the meeting ends, approve each promise with one tap to create Notion tasks and save a follow up draft in Gmail. Nothing is ever sent automatically.

Unlike Even AI on its own, Second Chair answers strictly from your private Notion workspace with source citations and turns spoken promises into approved Notion tasks and unsent Gmail drafts.

## Track

AI Assistants & Work (Heads Up: Even Realities Hackathon by TVM Ventures & Daos Hub)

Core integrations: **Gemini** (`gemini-3.5-flash-lite`) and **Groq** (`whisper-large-v3-turbo` STT + `openai/gpt-oss` fallback), **Notion**, and **Google Workspace (Gmail)**, backed by **Supabase**, **Cloudflare Pages & Workers**, and live **Even Hub SDK 0.0.16** hardware & simulator support.

## Demo and Launch Videos

- **Full End to End Demo (`1m 51s`, 1080p)**: [Watch on YouTube](https://youtu.be/0XAFBE5yVv0) or view [docs/second-chair-demo.mp4](docs/second-chair-demo.mp4) (step by step Gmail pairing, live Q3 Pricing Notes lens answers, zero guessing check, Scribe capture, and live Notion task creation)
- **Animated Product Launch Teaser (`36s`, 60 fps)**: [docs/second-chair-launch.mp4](docs/second-chair-launch.mp4)

## Visual Walkthrough & Verification Evidence

![Second Chair Desktop Overview with 3D Even G2 Glasses Viewer](docs/media/desktop-overview.png)

| Direct 576x288 G2 Lens Readout | Mobile Overview (`390x844`) | Mobile Drawer Navigation |
| :---: | :---: | :---: |
| ![Direct G2 Lens](docs/media/direct-lens.png) | ![Mobile Overview](docs/media/mobile-overview.png) | ![Mobile Navigation Drawer](docs/media/mobile-drawer.png) |

Recorded live verification sessions:
- [Desktop multi page walkthrough (`docs/media/walkthrough-desktop.mp4`)](docs/media/walkthrough-desktop.mp4)
- [Desktop floating bottom dock verification (`docs/media/walkthrough-desktop-dock.mp4`)](docs/media/walkthrough-desktop-dock.mp4)
- [Mobile responsive & hamburger drawer verification (`docs/media/walkthrough-mobile-nav.mp4`)](docs/media/walkthrough-mobile-nav.mp4)

## Why Second Chair

Most smart glasses tools focus on pre meeting briefs or after the fact note capture. Second Chair works **during the meeting**, using what was just said:

1. **Read at a glance**: Tap the glasses temple or R1 ring when asked a question. Within seconds, up to three short lines appear on the 576x288 monochrome green display, grounded strictly in your Notion notes with the exact source page title. If your notes do not cover it, the lens shows `Not in your notes.` Never guesses.
2. **Write with one tap**: While listening, a background worker extracts explicit commitments. At the end of the meeting, swipe to review each promise one by one: tap to save, swipe to skip.
3. **Real live OAuth pairing**: Because Google Sign In cannot run inside a glasses WebView, Second Chair pairs through a six character code on your glasses and a dedicated mobile `/pair` page. Tokens are encrypted with AES-256-GCM and scoped strictly to `gmail.compose` (drafts only, never send).
4. **3D G2 optical viewer**: The React companion app includes an interactive Three.js 3D model of the Even Realities G2 glasses with a live 576x288 green waveguide projection mirroring the active HUD in real time.

## Architecture

```text
Even G2 Glasses <-- BLE --> Even Realities App (WebView: client/)
                                   | HTTPS (whitelisted in client/app.json)
                                   v
                            server/ (Hono on Node or Cloudflare Workers)
      16 kHz PCM16 audio -> Groq Whisper (OpenAI fallback) -> RAM Transcript Buffer
                                   |                              |
                     Answerer (Gemini / Groq)          Scribe (Gemini / Groq)
                                   |                              |
                       MiniSearch on Notion pages      Supabase (or local SQLite)
                                   |                              |
                            (on finalize) Notion Tasks + Gmail Draft (never sent)
```

Three independent async workers share an in memory rolling transcript buffer:
- **Transcriber**: Buffers 16 kHz s16le mono PCM in RAM, skips silence with RMS voice activity detection, transcribes speech windows via Groq `whisper-large-v3-turbo` (with automatic OpenAI `whisper-1` fallback), and pushes `transcript` SSE events.
- **Answerer**: Runs on demand on `POST /api/ask`, searches the in process MiniSearch Notion index, prompts Gemini (`gemini-3.5-flash-lite`) with automatic Groq (`openai/gpt-oss-120b`) fallback, strict grounding, and Zod validation, and formats output to 3 lines x 42 chars with `@evenrealities/pretext`.
- **Scribe**: Scans new transcript segments asynchronously via Gemini with Groq (`openai/gpt-oss-20b`) fallback, deduplicates commitments, stores them in Supabase, and streams live count updates to the glasses.

## Privacy & Safety

- **Zero audio storage**: Microphone PCM audio is processed strictly in server RAM and never written to disk or database.
- **Ephemeral transcripts**: Raw meeting transcripts live only in RAM during the active session and are zeroed and wiped immediately on finalize.
- **Drafts only, never sent**: Google OAuth requests only `gmail.compose` and `userinfo.email`. Second Chair cannot send emails on your behalf.
- **Explicit approval**: Every Notion task requires an explicit user tap during post meeting review.
- **No hallucinated answers**: When notes do not contain the answer, Second Chair responds `Not in your notes.`
- **Notice to participants**: Always inform people in your meeting before enabling live audio capture.
- **No committed secrets**: All API keys remain strictly server side in `.env`.

## Repository Layout

```text
second-chair/
  contracts/        Frozen shared TypeScript types (@second-chair/contracts)
  supabase/         PostgreSQL schema migration (supabase/migrations/20261126000001_init.sql)
  server/src/
    audio/          PCM16 WAV wrapper, RMS VAD, Groq/OpenAI Whisper STT, RAM buffer, replay CLI
    brain/          Gemini & Groq Answerer, Scribe, Drafter, MiniSearch index, Zod schemas
    integrations/   AES-256-GCM crypto, Supabase + SQLite DataStore, Notion API, Google OAuth & Gmail
    runtime/        Concurrent session orchestrator
    routes/         Hono REST + SSE API & Google OAuth callback
  client/           React + TypeScript + Vite + Tailwind + Hugeicons + Three.js + Even Hub SDK
    app.json        Even Hub manifest (g2-microphone + network whitelist)
    src/glasses/    Even Hub SDK 0.0.16 bridge, pretext 576x288 formatter, 16 kHz Web Audio mic
    src/components/ Reusable Tesla minimal UI primitives, workspace panels, and 3D G2 viewer
    src/pages/      Mobile Google pairing page (/pair)
  eval/             Automated 5 meeting evaluation suite for Brain accuracy & zero hallucination
  docs/             3 minute demo script & shot list
```

## Setup

### Prerequisites

- Node.js 22+ (tested on Node 26)
- API keys for Gemini (`GEMINI_API_KEY`), Groq (`GROQ_API_KEY`) or OpenAI (`OPENAI_API_KEY`), and Notion (`NOTION_TOKEN`, `NOTION_NOTES_ROOT_ID`, `NOTION_TASKS_DB_ID`)
- Optional: Supabase project (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) and Google Cloud OAuth Web Client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` in the repository root and fill in your credentials:

```bash
cp .env.example .env
```

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default `8787`) |
| `PUBLIC_URL` | Public HTTPS URL of the server (used for Google OAuth callback) |
| `CLIENT_URL` | Public URL of the client app (used for `/pair` redirects) |
| `SESSION_SECRET` | 32+ char secret for AES-256-GCM token encryption and HMAC OAuth state |
| `SUPABASE_URL` | Supabase project URL (falls back to local Node SQLite if unset) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key (server only) |
| `GEMINI_API_KEY` | Google Gemini API key for live Answerer, Scribe, and follow up Drafter |
| `GROQ_API_KEY` | Groq API key for fast `whisper-large-v3-turbo` STT and automatic LLM fallback |
| `OPENAI_API_KEY` | Optional OpenAI fallback for `whisper-1` transcription |
| `NOTION_TOKEN` | Notion internal integration token shared with your demo workspace |
| `NOTION_NOTES_ROOT_ID` | Optional root page ID in Notion containing meeting notes |
| `NOTION_TASKS_DB_ID` | Notion database ID for created tasks (Name, Owner, Due, Source) |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth Web Client ID |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth Web Client Secret |
| `VITE_API_URL` | Optional API base URL for packaged `.ehpk` builds |

### 3. Apply Supabase schema (when using Supabase)

Run `supabase/migrations/20261126000001_init.sql` in the Supabase SQL Editor (or via `supabase db query --linked -f supabase/migrations/20261126000001_init.sql`). This creates `sessions`, `pairing_codes`, `oauth_tokens`, and `commitments` with Row Level Security enabled.

### 4. Configure Google OAuth (for Gmail drafts)

1. In Google Cloud Console, enable the **Gmail API**.
2. Set OAuth Consent Screen to **Testing** and add your demo Gmail address as a Test User.
3. Add only `https://www.googleapis.com/auth/gmail.compose` and `https://www.googleapis.com/auth/userinfo.email` scopes.
4. Add authorized redirect URI: `<PUBLIC_URL>/auth/google/callback`.

### 5. Run locally

Start the backend and frontend in separate terminals:

```bash
npm run dev:server
npm run dev:client
```

Open `http://localhost:5173` for the companion web app and 3D G2 viewer, or launch inside the official Even Hub simulator:

```bash
npm run simulate
```

### 6. Stream a recorded meeting audio file (optional simulator testing)

```bash
npx tsx server/src/audio/replay.ts path/to/meeting-16khz.wav <sessionId> http://localhost:8787
```

### 7. Build `.ehpk` package for Even Hub

Update `client/app.json` network whitelist with your deployed HTTPS backend domain, set `VITE_API_URL`, and pack:

```bash
npm run pack
```

### 8. Run tests & Brain evaluation

```bash
npm test
npm run eval
```

## What Existed Before November 23, 2026

All application code, contracts, 3D glasses viewer, Even Hub bridge, backend workers, Supabase migrations, and evaluation suite in this repository were written from scratch starting November 26, 2026.

External open source libraries and official SDKs used:
- `@evenrealities/even_hub_sdk`, `@evenrealities/pretext`, `@evenrealities/evenhub-cli`, `@evenrealities/evenhub-simulator`
- `react`, `react-dom`, `vite`, `tailwindcss`, `@hugeicons/react`, `@hugeicons/core-free-icons`, `three`
- `hono`, `@hono/node-server`, `@google/genai`, `@supabase/supabase-js`, `minisearch`, `zod`, `dotenv`

## Known Limits

- The demo Notion workspace connects via a server side internal integration token; multi tenant Notion OAuth is a straightforward next step for production rollout.
- Desktop `evenhub-simulator` does not stream hardware BLE microphone frames directly; Second Chair provides both live browser microphone capture (`getUserMedia` downsampled to 16 kHz s16le mono PCM) and `server/src/audio/replay.ts` feeding the identical server audio endpoint.
- Google OAuth runs in Testing mode for hackathon evaluation; production launch requires Google verification for the `gmail.compose` scope.

## Feature Requests for Used APIs

1. **Even Hub SDK**: Expose an optional simulated microphone input source inside `evenhub-simulator` (either local desktop mic passthrough or WAV file injection) that triggers `event.audioEvent.audioPcm` directly.
2. **Even Hub SDK**: Provide a typed helper for `OsEventTypeList` so zero valued `CLICK_EVENT` envelopes are decoded automatically instead of arriving with `eventType: undefined`.
3. **Even Hub WebView**: Support native OS system browser handoff (`ASWebAuthenticationSession` / Custom Tabs) for OAuth flows like Google Workspace so apps do not require a separate pairing code step.
4. **Notion API**: Add a single endpoint to retrieve a page's flattened markdown text alongside search results to eliminate recursive block pagination latency during cold session start.
5. **Groq Whisper API**: Support streaming WebSocket PCM input alongside REST multipart uploads to shave another 400 to 600 ms off live transcription latency.
