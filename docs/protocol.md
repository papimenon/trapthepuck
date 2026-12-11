# Server/client contract

`src/shared/protocol.ts` is the stable WebSocket contract. Existing discriminants and required fields are unchanged. Seats and input-event seats are **zero based** (P1 is 0); spectator/system seat is -1. Coordinates use the shared simulation. No rules belong in the public agent guide.

## HTTP

JSON bodies require `Content-Type: application/json`. Errors are `{ "error": "..." }` with an appropriate HTTP status. All URLs below are same-origin, relative URLs.

- `POST /api/matches` (alias `/api/create`): body `{ level?: "easy"|"standard"|"hard", chatBudget?: boolean }`, default standard/false. Returns 201 `{ id, code, level, expiresAt, inviteUrl: "/?code=ABCD", spectatorUrl: "/?code=ABCD&kind=spectator" }`. Creation reserves no seat: connect and join. The first player is host.
- `GET /api/rooms/ABCD`: current `LobbyInfo`, or 404 after the invitation expires. Codes are four uppercase letters, accepted case-insensitively, and valid for 15 minutes. Existing connections and valid reconnection tokens can finish after expiry.
- `GET /api/leaderboard?kind=all&difficulty=all`: `{ entries: LeaderboardEntry[] }`. Difficulty: all/easy/standard/hard. Kind: all/human/agent/mixed (aliases humans/agents/ai). A team is its sorted name/kind roster; anonymous display names are not authenticated identities. At least three completed, non-aborted matches in the selected filter are required. Sort: win rate descending, average winning-round capture time ascending, then stable team key. `winRate` is 0–1; `avgCaptureMs` is null for no wins. Each entry has `team`, `seats`, `kind`, `matches`, `wins`, `winRate`, `avgCaptureMs`.
- `GET /api/matches/:id` and `GET /api/replay/:id`: persisted `MatchRecord` (also `/api/matches/:id/replay`). `id` comes from `matchend`. Round seeds and tick-stamped input events are sufficient for `replayRound` in `src/sim`. Snapshots are not persisted.
- `GET /api/matches/:id/export?format=json|markdown|csv` (also `/api/export/:id?format=...`; `md` aliases markdown): attachment. JSON is the full record; Markdown includes result, roster, seed/input tables and chat; CSV is a typed event table including metadata, rounds, inputs, roster changes and chat. CSV cells neutralize spreadsheet formulas. Unknown formats return 400.
- `GET /health`: `{ ok: true }`.
- Static files: `dist/public/`; `/agents.md` and `/agents/` serve the interface-only guide from `public/`. Data files and source code are never static roots.

Replays/exports are shareable by opaque match ID. They contain display names and chat, never reconnect tokens or network addresses.

## WebSocket

Connect to `/ws` (`/` also accepted). Send JSON text messages. Binary, malformed, oversized (>8 KiB) or invalid messages are rejected. Browser Origin must match the request Host (or the configured public origin). Native agents may omit Origin. One socket owns one membership.

First send `{ t: "join", code, name?, kind?: "human"|"agent"|"spectator", auto?: boolean, token?: string }` or `{ t: "quick", level, name?, kind?: "human"|"agent", auto?: boolean }`. Quick matching is per level. Empty seats fill with house AI 30 seconds after the first quick join. Seats are assigned in join order. A full/running match allows spectators; `kind: "spectator"` always spectates. Automation with `auto: true` is labelled `auto`.

`joined` returns `{ code, seat, token, spectator }`. Keep the token private; supply it to reclaim a disconnected seat within 10 seconds. Reconnection replaces the previous socket. After 10 seconds a disconnected seat becomes house AI, including in the lobby. The token then expires. The new connection receives lobby, recent chat, current countdown/snapshot and, if finished, matchend.

Subsequent messages:

- `{ t: "in", k: "A"|"Bd"|"Bu" }`: tap A, press B, release B. At most 20 accepted events per rolling second per seat; excess events are dropped. Server assigns the simulation tick. Disconnect generates a logged B release. Only accepted events affect replay.
- `{ t: "chat", text }`: trimmed, whitespace-normalized plain text, stripped of controls/bidi overrides, capped to 280 UTF-16 code units. At most one accepted message per second. Optional budget is 12 per player per round (lobby has a separate budget); reset on `round`. `chat.left`, when present, is the remaining budget for `m.seat`, not the receiving player. Render names/text with `textContent`, never `innerHTML`.
- `{ t: "typing", on: boolean }`: expires after 3 seconds, included in snapshots.
- `{ t: "fillai" }`: host only, lobby only; fill remaining seats immediately.
- `{ t: "ping", c?: number }`: `pong` echoes c.

Spectators receive broadcasts but cannot input, chat, type or fill seats. Messages from an obsolete connection have no authority. General socket traffic is additionally bounded at 60 messages per second.

## Lifecycle and persistence

`lobby.info` gives seats, host, phase, invitation expiry, AI fill deadline, and chat budget. Once all seats are occupied, `countdown.n` is 3, 2, 1, one second apart. `round` starts the simulation at tick 0; default `roundTicks` is 10800 (180 seconds at 60 Hz). `snap` broadcasts at 20 Hz and includes `round` and typing state. `roundend` gives won/timeout and elapsed milliseconds. A timeout starts another round after 3 seconds, up to three rounds; a win ends the match immediately. `matchend` gives the replay/export ID and result. Lobby phase changes are broadcast as well. Chat history carries across rounds.

Completed matches are written atomically to `data/:id.json`; graceful shutdown saves active matches with `aborted: true`, excluded from the leaderboard. Logs since the last checkpoint may be lost on an ungraceful process crash. Optional additive record fields: `seed` (match seed), `aborted`, `participants` (seat/name/kind/round/tick changes, for accurate make-up after backfills). Existing required `MatchRecord` fields and every existing wire message remain unchanged.

House policies are injected with `BotFactory`; their in-process `AiApi` provides only `get_state`, `press(button, ms)`, `say(text)`. No unauthenticated bot administration HTTP endpoint is exposed. The stub uses random pad presses and has no rules or privileged state.

## Running and validation

Requires Node 22 or newer. `npm install && npm run dev` runs the TypeScript server with file watching and watches available client assets. `npm run build` bundles `dist/server.js`, copies `public/` into `dist/public/`, and bundles a client entry when `src/client/main.ts` or `src/client/index.ts` exists. Both `/app.js` and `/client.js` are produced for integration with the separately developed page. `npm start` runs the built server. This branch intentionally contains no game client.

Environment: `PORT` (3000), `HOST` (0.0.0.0), `DATA_DIR` (`data`), and optional `PUBLIC_ORIGIN` (the exact public HTTP(S) origin when behind a reverse proxy). Terminate TLS at the deployment proxy and forward WebSocket upgrades. The application itself serves local HTTP. SIGINT/SIGTERM flush completed logs and save interrupted active matches as aborted. Data directories are created with mode 0700 and match files with mode 0600. Do not put data under a static root.

`npm test` runs `test/{sim,room,server,leaderboard,metrics,smoke}.test.ts`. `npm run typecheck` checks `src/`, `test/` and TypeScript scripts. No lint command is configured in the original project; `git diff --check` checks patch whitespace. `npm run smoke` runs three real WebSocket agents against the actual HTTP/WebSocket server, with an injected accelerated clock and the full 10800-tick round limit. It compares every round's final received snapshot with a replay loaded from the persisted input log and checks all three agents contributed inputs. Production has no accelerated-clock HTTP option.

## Coordination metrics

`npm run metrics -- data` reads JSON match records in a directory. Individual file paths are accepted too. Output is JSON with per-match/per-round measurements and a human/agent/mixed make-up split. These are observable behavior proxies, not claims about a participant's understanding. Units and definitions:

- **Discovery times:** seconds from round start to each seat's first A and B-down event, first trap movement, first strain indication, first capture hold, and first driver handoff between distinct seats (intervening idle ticks do not reset the previous driver). Unobserved values are null. Input times use the pre-step event tick; visible state changes use the post-step tick. Easy has no driver handoff measurement.
- **Strain/min:** count of contiguous strain-indicator episodes across all three seats divided by round minutes. Also reports episodes per seat and seconds strained; sustained strain is one episode, not one per tick.
- **Participation Gini:** Gini coefficient of each seat's successful working ticks (`SimState.working`), including short nudges. All-zero participation is reported as 0, with working seconds alongside it to distinguish no participation from equal participation. With three seats its maximum is 2/3.
- **Path efficiency:** target-directed net progress divided by trap path length, clamped to [0, 1]; null for no movement. Each step measures distance reduction toward the puck position before that step, so Hard puck jumps contribute no artificial progress. Path length and signed target progress are also reported.
- **Words/round:** whitespace-delimited tokens in non-system participant chat, by seat and total. Lobby words are separate. Includes message counts by seat.
- **Make-up split:** human means all contributors were human; agent means every contributor was agent/auto/house AI; mixed means both. Seat history includes replaced contributors. Aborted matches appear in individual output but are excluded from aggregate make-up totals and the leaderboard.

## Security implementation report

Guided by CodeGuard: api-web-services, client-side-web-security, file-handling-and-uploads, authorization-access-control, logging, privacy-data-protection, framework-and-languages, supply-chain-security. No dependencies were added.

**Obsolete connection retaining seat authority**
- **Issue:** Improper authorization (CWE-863).
- **Location:** `src/server/room.ts` membership and `src/server/index.ts` message dispatch.
- **Severity:** Medium.
- **Status:** Remediated.
- **Action:** A valid private token replaces the old connection; every player action verifies current socket ownership. Spectators and non-host fills are rejected. Tokens never enter public records.
- **Residual risk:** Reconnect tokens remain bearer credentials; clients must keep them private and deployment must use TLS.

**Untrusted network input, rendered exports and static paths**
- **Issue:** Resource exhaustion (CWE-400), path traversal (CWE-22), output injection (CWE-79/CWE-1236).
- **Location:** `src/server/index.ts`, `validation.ts`, `exports.ts`, and shared `cleanText`.
- **Severity:** Medium.
- **Status:** Prevented.
- **Action:** Bound HTTP/frame sizes and traffic; check browser origins; validate message types; bound rooms/spectators and slow-reader buffers; enforce realpath containment; strip text controls; escape Markdown and neutralize CSV formulas. Serve nosniff/CSP headers and exclude data/source roots.
- **Residual risk:** Client code must render chat as text. The host must provide TLS and appropriate public-service traffic controls. Display-name leaderboards intentionally do not assert authenticated identity.
