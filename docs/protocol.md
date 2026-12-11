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
