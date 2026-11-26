# Second Chair: Build Brief

Heads Up hackathon (Even Realities G2) · AI Assistants & Work track

## 1. The idea
Second Chair is a live in-meeting copilot for the Even G2 glasses. While you are in a meeting, the glasses listen. When someone asks you something, you tap once and a three-line answer from your own Notion notes appears on the lens, with its source. Quietly in the background it catches commitments ("I'll send the deck Friday"). When the meeting ends you review them one by one with a tap each: approved items become Notion tasks and a follow-up email is saved as a Gmail draft. Nothing is ever sent automatically.

## 2. Competition facts
- Track: AI Assistants & Work. Core integrations on Claude, Notion, and Google Workspace (Gmail).
- Judging: usefulness on G2 30%, read and write 25%, technical execution 20%, UX for display and voice 15%, business potential and safety 10%.
- Submission: public GitHub repo with README, demo video up to 3 minutes, short description, `.ehpk` build.
- Privacy & safety: audio processed in memory only and never stored; raw transcripts wiped on finalize; Gmail drafts only (never auto-sent); explicit tap for every task; "Not in your notes." beats guessing.

## 3. Product behaviour (576x288 monochrome green G2 display)
1. IDLE: `Second Chair` / `Tap to start`
2. LISTENING: elapsed meeting timer and captured promises count, nothing else.
3. ANSWER (tap while listening): up to 3 lines of <= 42 chars each + source line. If notes do not cover it, show `Not in your notes.` Never guess. Tap or swipe returns to LISTENING.
4. REVIEW (swipe down while listening to end meeting): one commitment per screen, `Tap to save` and `Swipe to skip`.
5. DONE: summary of Notion tasks created and Gmail draft saved. Nothing sent.
6. PAIR (optional Google pairing on glasses): displays 6-character pairing code while phone completes sign in at `/pair`.

## 4. Verified Even Hub SDK 0.0.16 hardware facts
- Display: 576 x 288 px, 4-bit greyscale (16 shades of green), LVGL 27px line height (`@evenrealities/pretext`).
- Mic: `bridge.audioControl(true)` streams 16 kHz, 16-bit s16le mono PCM via `event.audioEvent.audioPcm` (`Uint8Array`).
- Input protobuf rule: `OsEventTypeList.CLICK_EVENT` is `0` and omitted on the wire; always resolve `envelope ? (envelope.eventType ?? OsEventTypeList.CLICK_EVENT) : null` and check `DOUBLE_CLICK_EVENT`, `SCROLL_TOP_EVENT`, `SCROLL_BOTTOM_EVENT` before `CLICK_EVENT`.
- Double-tap exits cleanly via `bridge.shutDownPageContainer(1)`.
- `app.json` declares `g2-microphone` and `network` permission with non-empty `whitelist`.

## 5. Architecture & Tech Stack
- Client (`client/`): React, TypeScript, Vite, Tailwind CSS, Hugeicons, Three.js 3D G2 glasses HUD viewer, `@evenrealities/even_hub_sdk`, `@evenrealities/pretext`.
- Server (`server/`): Node, TypeScript, Hono, SSE event stream, Supabase (`@supabase/supabase-js`) primary store (with local `node:sqlite` fallback when Supabase credentials are unset), Groq Whisper (`whisper-large-v3-turbo`) + OpenAI fallback, Anthropic Claude (`claude-sonnet-5-5` Answerer, `claude-haiku-5-5` Scribe & Drafter), MiniSearch notes index, Notion API, Google OAuth (`gmail.compose` only).
- Contracts (`contracts/`): Shared frozen TypeScript types.
- Eval (`eval/`): Automated 5-meeting evaluation suite for Brain accuracy & zero-hallucination verification.
