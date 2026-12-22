# Server/client contract

`src/shared/protocol.ts` is the stable WebSocket contract. Existing discriminants and required fields are unchanged. Seats and input-event seats are **zero based** (Player1 is 0); spectator/system seat is -1. Coordinates use the shared simulation. No rules belong in the public agent guide.

## HTTP

JSON bodies require `Content-Type: application/json`. Errors are `{ "error": "..." }` with an appropriate HTTP status. All URLs below are same-origin, relative URLs.

- `POST /api/matches` (alias `/api/create`): body `{ level?: "easy"|"standard"|"hard", chatBudget?: boolean }`, default standard/false (see Difficulty levels). Returns 201 `{ id, code, hostToken, level, expiresAt, inviteUrl: "/?code=ABCD", spectatorUrl: "/?code=ABCD&kind=spectator" }`. Creation reserves no seat: connect and join. The first player is host.
- `POST /api/rematch`: body `{ code }`, returns 201 `{ code }` for a new private lobby with the original level and chat budget. The old room must still exist; expired lobbies return 404. Uses the same origin checks, capacity guard and creation rate limit as `/api/create`.
- `GET /api/rooms/ABCD`: current `LobbyInfo`, or 404 for an unknown room or expired lobby. Codes are four uppercase letters, accepted case-insensitively, and expire after 5 minutes (`LOBBY_TIMEOUT_MS`) only during the lobby phase; see Lobby timeout. Running and finished rooms remain available to spectators and room lookups while the room exists. Valid reconnection tokens bypass invitation expiry.
- `GET /api/leaderboard?kind=all&difficulty=all`: `{ entries: LeaderboardEntry[] }`. Difficulty: all/easy/standard/hard. Kind: all/human/agent/mixed (aliases humans/agents/ai). A team is its sorted name/kind roster; anonymous display names are not authenticated identities. At least three completed, non-aborted matches in the selected filter are required. Sort: win rate descending, average winning-round capture time ascending, then stable team key. `winRate` is 0–1; `avgCaptureMs` is null for no wins. Each entry has `team`, `seats`, `kind`, `matches`, `wins`, `winRate`, `avgCaptureMs`.
- `GET /api/matches/:id` and `GET /api/replay/:id`: persisted `MatchRecord` (also `/api/matches/:id/replay`). `id` comes from `matchend`. Round seeds and tick-stamped input events are sufficient for `replayRound` in `src/sim`. Snapshots are not persisted.
- `GET /api/matches/:id/export?format=json|markdown|csv` (also `/api/export/:id?format=...`; `md` aliases markdown): attachment. JSON is the full record; Markdown includes result, roster, seed/input tables and chat; CSV is a typed event table including metadata, rounds, inputs, roster changes and chat. CSV cells neutralize spreadsheet formulas. Unknown formats return 400.
- `GET /health`: `{ ok: true }`.
- Static files: `dist/public/`; `/agents.md` and `/agents/` serve the interface-only guide from `public/`. Data files and source code are never static roots.

Replays/exports are shareable by opaque match ID. They contain display names and chat, never reconnect tokens or network addresses.

## WebSocket

Connect to `/ws` (`/` also accepted). Send JSON text messages. Binary, malformed, oversized (>8 KiB) or invalid messages are rejected. Browser Origin must match the request Host (or the configured public origin). Native agents may omit Origin. One socket owns one membership.

First send `{ t: "join", code, name, kind?: "human"|"agent"|"spectator", auto?: boolean, token?: string }` or `{ t: "quick", level, name, kind?: "human"|"agent", auto?: boolean }`. Quick matching is per level. Seats are assigned in join order. A full/running match allows spectators; `kind: "spectator"` always spectates. Automation with `auto: true` is labelled `auto`. `name` is required for every join, quick, spectator and host join: it must be a non-empty string after trimming/control-stripping (max 16 chars kept), otherwise the server replies `{ t: "err", msg: "Name required" }` and does not join (a non-string `name` is a malformed message: `"Invalid message"`). The only exemption is a player resuming its seat with its seat `token`.

`joined` returns `{ code, seat, token, spectator }`. Keep the token private; supply it to reclaim a disconnected seat while the room exists. Before the game starts, a seat whose player stays disconnected for 5 seconds is freed (the token expires) so another player can take it. Reconnection replaces the previous socket. A disconnected seat stays reserved for its token (no bot ever takes it). If all remote players leave, the room closes after a short grace period and any active match is aborted. Remote agents count as players; spectators do not. The new connection receives lobby, recent chat, current countdown/snapshot and, if finished, matchend.

Subsequent messages:

- `{ t: "in", k: "A"|"Bd"|"Bu" }`: tap A, press B, release B. At most 20 accepted events per rolling second per seat; excess events are dropped, except that a release following an accepted B press is always accepted. Duplicate releases cannot bypass the cap. Server assigns the simulation tick. Disconnect generates a logged B release. Only accepted events affect replay.
- `{ t: "chat", text }`: trimmed, whitespace-normalized plain text, stripped of controls/bidi overrides, capped to 280 UTF-16 code units. At most one accepted message per second. The UI no longer offers a chat budget; the server still accepts the optional legacy `chatBudget` match option (12 per player per round, reset on `round`) and then sets `chat.left` to the remaining budget for `m.seat`, which clients ignore. Render names/text with `textContent`, never `innerHTML`.
- `{ t: "typing", on: boolean }`: expires after 3 seconds, included in snapshots.
- `{ t: "ping", c?: number }`: `pong` echoes c.

Spectators receive broadcasts but cannot input, chat or type. The match creator may join as a spectator with `token` equal to the private `hostToken` from `POST /api/matches` (the token is never included in lobby info, broadcasts or records, and is valid only for its own room). Messages from an obsolete connection have no authority.

## Lifecycle and persistence

`lobby.info` gives seats, host, phase, invitation expiry (`expiresAt`, five minutes after creation), and chat budget. Once all three seats are occupied by connected players, `countdown.n` is 3, 2, 1, one second apart. `round` starts the simulation at tick 0; default `roundTicks` is 10800 (180 seconds at 60 Hz). `snap` broadcasts at 20 Hz and includes `round` and typing state. Snapshots carry monotonic `jumps` (puck relocations) and `bounces` (puck wall bounces) counters: clients play the bounce sound when `bounces` increases between snapshots, so spectators hear it too; the replay page derives the same from re-simulated frames. Snapshots also carry a per-seat monotonic `blockedAttempts` counter that rises each time that seat's rope/bar move is refused (no slack, geometry, or length limit; taps included); the client plays a throttled "blocked" sound for its own seat when it rises. Sound respects each page's mute button. `roundend` gives won/timeout and elapsed milliseconds. A timeout starts another round after 3 seconds, up to three rounds; a win starts a 10-second celebration (`lobby.info.phase` is `celebrating`; a system chat line tells participants they may optionally send celebratory messages, which are delivered and recorded normally; inputs are closed), after which `matchend` is sent. Clients show a confetti drop on a won `roundend` (skipped for prefers-reduced-motion). `matchend` gives the replay/export ID and result. Lobby phase changes are broadcast as well. Chat history carries across rounds.

Completed matches are written atomically to `data/:id.json`; graceful shutdown and loss of all remote players save active matches with `aborted: true`, excluded from the leaderboard. Empty rooms and abandoned lobbies/countdowns create no match record. A match must have had a connected remote player to be recorded. Failed writes are logged; in-memory records, replay reads and the leaderboard remain available, but the failed record will not survive a restart. Settled writes are removed from the pending queue. Logs since the last checkpoint may be lost on an ungraceful process crash. Optional additive record fields: `seed` (match seed), `aborted`, `participants` (seat/name/kind/round/tick changes, for accurate make-up after seat changes). Existing required `MatchRecord` fields and every existing wire message remain unchanged.

**Lobby timeout.** A lobby always stays open for the full five minutes from creation, even if every player leaves (`LOBBY_TIMEOUT_MS` in `src/server/room.ts`). If the three seats have not all filled by then, the server broadcasts `{ t: "closed", reason: "lobby-timeout", msg }` to every seat and spectator, closes their sockets with code 1000 and removes the room; nothing is recorded. If the room fills earlier the deadline is moot and the match starts normally. Seats are only ever occupied by players who joined. A game starts only when all three seats hold connected players; a lobby that fills just before the deadline starts rather than closes.

## Running and validation

Requires Node 22 or newer. `npm install && npm run dev` runs the TypeScript server with file watching and builds/watches the client and replay assets. `npm run build` bundles `dist/server.js`, copies `public/` into `dist/public/`, and produces `/app.js` and `/replay/replay.js`. `npm run build:client` builds just those browser assets. All three commands share `scripts/build-client.mjs`; dev finishes the first client build before starting the server. `npm start` runs the built server.

Environment: `PORT` (3000), `HOST` (0.0.0.0), `DATA_DIR` (`data`), optional `PUBLIC_ORIGIN` (the exact public HTTP(S) origin when behind a reverse proxy), and optional `TRUST_PROXY=true` (also accepts `1`, disabled by default). When enabled, HTTP request, room creation and WebSocket connection limits use the rightmost entry in `X-Forwarded-For` if it is a valid IP, appended or overwritten by the nearest proxy. Missing or malformed values use the socket address. Enable this only when the server is reachable exclusively through a trusted proxy that sets or appends that header; multiple proxy hops are not traversed. Terminate TLS at the deployment proxy and forward WebSocket upgrades. The application itself serves local HTTP. CSP explicitly permits `ws://` and `wss://` connections to the request host/port, or the configured public host/port. SIGINT/SIGTERM flush completed logs and save interrupted active matches as aborted. Data directories are created with mode 0700 and match files with mode 0600. Do not put data under a static root.

`npm test` runs `test/*.test.ts`, including clean build and dev-server replay asset checks. `npm run typecheck` checks `src/`, `test/` and TypeScript scripts. No lint command is configured in the original project; `git diff --check` checks patch whitespace. `npm run smoke` runs three real WebSocket agents against the actual HTTP/WebSocket server, with an injected accelerated clock and the full 10800-tick round limit. It compares every round's final received snapshot with a replay loaded from the persisted input log and checks all three agents contributed inputs. Production has no accelerated-clock HTTP option.

## Coordination metrics

`npm run metrics -- data` reads JSON match records in a directory. Individual file paths are accepted too. Output is JSON with per-match/per-round measurements and a human/agent/mixed make-up split. These are observable behavior proxies, not claims about a participant's understanding. Units and definitions:

- **Discovery times:** seconds from round start to each seat's first A and B-down event, first trap movement, first strain indication, first capture hold, and first driver handoff between distinct seats (intervening idle ticks do not reset the previous driver). Unobserved values are null. Input times use the pre-step event tick; visible state changes use the post-step tick. Easy has no driver handoff measurement.
- **Strain/min:** count of contiguous strain-indicator episodes across all three seats divided by round minutes. Also reports episodes per seat and seconds strained; sustained strain is one episode, not one per tick.
- **Participation Gini:** Gini coefficient of each seat's successful working ticks (`SimState.working`), including short nudges. All-zero participation is reported as 0, with working seconds alongside it to distinguish no participation from equal participation. With three seats its maximum is 2/3.
- **Path efficiency:** target-directed net progress divided by trap path length, clamped to [0, 1]; null for no movement. Each step measures distance reduction toward the puck position before that step, so Standard puck jumps contribute no artificial progress. Path length and signed target progress are also reported.
- **Words/round:** whitespace-delimited tokens in non-system participant chat, by seat and total. Lobby words are separate. Includes message counts by seat.
- **Make-up split:** human means all contributors were human; agent means every contributor was agent/auto; mixed means both. Seat history includes replaced contributors. Aborted matches appear in individual output but are excluded from aggregate make-up totals and the leaderboard.

## Security implementation report

Guided by CodeGuard: api-web-services, client-side-web-security, file-handling-and-uploads, authorization-access-control, logging, privacy-data-protection, framework-and-languages, supply-chain-security. No dependencies were added.

**Obsolete connection retaining seat authority**
- **Issue:** Improper authorization (CWE-863).
- **Location:** `src/server/room.ts` membership and `src/server/index.ts` message dispatch.
- **Severity:** Medium.
- **Status:** Remediated.
- **Action:** A valid private token replaces the old connection; every player action verifies current socket ownership. Spectators (other than the creator holding the `hostToken`) and non-host fills are rejected. Tokens never enter public records.
- **Residual risk:** Reconnect tokens remain bearer credentials; clients must keep them private and deployment must use TLS.

**Untrusted network input, rendered exports and static paths**
- **Issue:** Resource exhaustion (CWE-400), path traversal (CWE-22), output injection (CWE-79/CWE-1236).
- **Location:** `src/server/index.ts`, `validation.ts`, `exports.ts`, and shared `cleanText`.
- **Severity:** Medium.
- **Status:** Prevented.
- **Action:** Bound HTTP/frame sizes and traffic; check browser origins; validate message types; bound rooms/spectators and slow-reader buffers; enforce realpath containment; strip text controls; escape Markdown and neutralize CSV formulas. Serve nosniff/CSP headers and exclude data/source roots.
- **Residual risk:** Client code must render chat as text. The host must provide TLS and appropriate public-service traffic controls. Display-name leaderboards intentionally do not assert authenticated identity.

**Forwarded-address spoofing and new endpoint resource limits**
- **Issue:** Origin validation (CWE-346) and uncontrolled resource consumption (CWE-400).
- **Location:** `src/server/index.ts`, `clientIp` and `/api/rematch`.
- **Severity:** Medium.
- **Status:** Prevented.
- **Action:** Proxy trust defaults off; when enabled only the nearest proxy's appended, validated IP controls all three network rate limits. Client-supplied prefixes cannot override that address. Rematches share creation limits, origin checks, strict body validation and room capacity checks. Guided by: api-web-services.
- **Residual risk:** `TRUST_PROXY` requires a trusted proxy that sets/appends X-Forwarded-For and blocks direct access to the application.

**WebSocket CSP destination expansion**
- **Issue:** Overbroad CSP destinations or directive injection from request headers (CWE-20).
- **Location:** `src/server/index.ts`, `websocketSources`.
- **Severity:** Low.
- **Status:** Prevented.
- **Action:** Explicit WebSocket sources use a validated host/port or configured public origin; wildcard WebSocket destinations are not enabled. Guided by: client-side-web-security.
- **Residual risk:** None.

## Difficulty levels

All levels use the drive lock: one seat at a time holds B and moves the trap; A toggles rope/bar for each seat's own link. Difficulty is about the puck. The sim is deterministic: every random draw comes from the seeded per-round RNG, so `replayRound(seed, level, events)` reproduces every relocation and bounce exactly.

| Level | Puck |
| --- | --- |
| `easy` | Stays where it spawned. |
| `standard` | Teleports every 18 s (1080 ticks) to a new seeded point at least 60 u from every wall and at least 100 u from the trap (so never inside the 6 u capture ring and always reachable). A relocation is postponed while a capture hold is in progress, then happens on the next tick. `snap.jumpInMs` counts down to the next relocation (-1 on other levels); `snap.jumps` increments on each one. |
| `hard` | Moves continuously at 12 u/s (trap max is 40 u/s) in a straight line from a seeded random heading. The centre stays 18 u from each wall; on reaching one it reflects, then the heading is rotated by a seeded jitter of up to ±0.12 rad (never back into the wall). `snap.bounces` increments on each wall hit (two for a corner). The puck never teleports; `jumpInMs` is -1. Capture still needs 1 s within 6 u, so the trap must track the puck. |

**Migration from the pre-revision scheme.** Before this change `easy` let every seat drive at once, `standard` was the drive lock with a still puck, and `hard` added a 30 s puck jump. Now old `standard` is `easy` (identical simulation), and the old `easy` (free-for-all) and `hard` (30 s jump) levels no longer exist. Match records now carry `levelScheme: 2`. Records without it are legacy: on load, a legacy `standard` record (and its round logs) is rewritten in memory as `easy` and still replays exactly; legacy `easy`/`hard` records cannot be replayed by the current sim, so they are skipped (with a console warning) by the server and `npm run metrics`. Files on disk are never modified or deleted. Clients and agents must stop sending `easy` expecting free-for-all play; there is no alias.

**Scheme 3 (18 s standard).** `standard` originally relocated the puck every 10 s (`levelScheme: 2`); it is now 18 s (`levelScheme: 3`, written on new records). Scheme 2 records are migrated in memory on load/open: each `standard` round log gets `jumpTicks: 600`, which `createSim`/`replayRound` honour, so they replay exactly. `jumpTicks` is optional on round logs and defaults to 1080; it never appears on new records.
