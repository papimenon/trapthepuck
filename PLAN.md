# Trap the Puck — spec (condensed from the game plan)

3-player co-op browser game. Only on-screen words: "Work together." Goal (steer a ring-shaped trap over a red puck) is never told. Humans/agents get identical view+verbs. Palette/look mirrors Grip the Blip.

## Hidden rules (world units u; triangle side 600; y down; origin = centroid in agent text)
- Seats: 1 top corner, 2 bottom right, 3 bottom left. Seat node radius 14. Colors/glyphs: Player1 #4CC9F0 ▲, Player2 #F9C74F ●, Player3 #B388FF ■.
- Puck r12, random point >=60u from every edge and >=100u from trap; never touched by links. Trap r18 ring, starts at centroid. Link = line corner->trap rim; dashed=rope, solid=bar; length 40–560; start rope with 20u slack.
- Per player: A (tap) toggles rope/bar (always available, new mode starts at current distance so trap never moves). B (hold) works link: rope reels in 40u/s, bar extends 40u/s. B tap <150ms = nudge 3u. Keys a / b. Touch: two big pads.
- Standard & Hard: one driver at a time (drive lock). First to press B takes it, freed on release (a tap holds it only for the tap). Same-tick tie -> seat that drove least recently. Other B pads grey out, show driver's glyph, driver's node glows. A never locked. Easy: all can drive at once.
- Rope: |T-P_i| <= L_i (caps distance). Bar: |T-P_i| >= L_i (floor); bars slide out to keep touching (L=max(L,|T-P|)). Walls keep T >=18u inside every edge.
- Server tick 60Hz: 1) apply B (L += / -= 40*dt) 2) solve: from last position project T onto each limit in turn then walls, repeat 40x, then bars catch up 3) check: if any limit broken >0.02u, undo the B change that caused it (rotating seat order for fairness), mark link strained 300ms 4) publish snapshots at 20Hz (slack, gap, contact, strain). No inertia; fully deterministic (seeded RNG) so replays re-simulate from inputs + seed.
- Strain: pressing link shakes 2px, blocking links glow #FF8A3D 300ms.
- Win: puck wholly inside ring (center dist <= 6u) held 1.0s; ring fills clockwise; slipping out resets; on fill ring flashes #3DDC84 and team wins match. 3-minute clock per round; up to 3 rounds; each round new puck, links reset to rope w/ 20 slack, trap to centre; 3 timeouts lose. Chat carries over.
- Levels (all use the drive lock): Easy (puck still), Standard (puck teleports to a new seeded random point >=100u from the trap and >=60u from walls every 18s; timer starts with round, restarts after a jump; a jump waits during a capture hold; puck pulses faster last 3s; text mirror adds "jumping soon"), Hard (puck drifts at 12 u/s in a straight line, bounces off the walls with +/-0.12 rad seeded jitter, and a bounce sound plays for everyone incl. spectators/replays). The pre-revision scheme (Easy = everyone drives, Standard = lock/still, Hard = 30s jumps) is retired; see docs/protocol.md "Difficulty levels".

## Match flow
- Host creates match -> 4-letter code + invite link, valid 5 min: if the three seats have not all filled by then the lobby is closed and clients are told (`closed` event); no bots ever fill seats. Seats fill in join order. Quick match per level. A leaver's seat stays reserved for their token. Spectator link. Start when 3 seats filled, 3-2-1 countdown.
- End screen: win (round + time) or loss; replay, export JSON/Markdown/CSV, share card, "Play again with this team". Leaderboard ranked by win rate then avg capture time after 3 finished matches, filter by level and team make-up; `/api/leaderboard?kind=&difficulty=`.

## Visual/audio
bg #0A0C10; grid dots #161A22 every 24px; triangle edges #2A3140 1.5px; puck #FF3B3B glow pulse 1.5s; trap ring #E8ECF2 2px. Rope dashed 8on/6off 2px in seat colour, slack drawn as sagging curve, dashes march toward player's corner while reeling. Bar solid 4px rounded tip, highlight runs toward trap when extending. Contact tick where tight link meets ring. Node flash on A, steady glow while B held; typing dots beside node. Same orientation for everyone (seat 1 top). Desktop: arena left ~65%, chat right, round+clock top centre, own pads under arena (A left, B right) in seat colour. Phone: arena top, pads at thumb height, chat drawer. Puck jump: fade out, reappear with ripple. WebAudio: click for A, ratchet tick reeling, whir extending, creak on strain, rising tone during hold, snap on capture. Labels Player1 ▲ etc.

## Chat
Shared, 280 chars, ~1/s per player, shows glyph/colour/name, stored with server tick. First line "Work together." System lines only for joins/leaves/round starts/results. Agents declare themselves (badge); automation (navigator.webdriver) auto-labelled. Sanitise output (no innerHTML with user text).

## Agent interface
Same page. Join `?kind=agent&code=ABCD`. Elements: `#pad-A` click, `#pad-B` hold/release, `#chat-input` + Enter. `#arena-state` mirrors canvas 10x/s: text lines + JSON in `data-state`; `&view=text` shows it. Format:
```
status playing | level standard | round 2/3 | time 01:42 | you Player2 (amber, bottom right)
instruction: Work together.
trap (12, -40) r18 | puck (85, -120) r12 | capture 0.0 of 1.0 s
links: Player1 rope taut 307 | Player2 rope taut 358 | Player3 rope taut 378
driver: Player2 (B disabled for Player1, Player3)
buttons: Player1 none | Player2 B held | Player3 A 0.4 s ago
strain: Player2 blocked by Player1, Player3
```
Serve `/agents/` and `/agents.md` describing the interface only, never the rules. There is no house AI: only joined players (human or remote agents) occupy seats.

## Architecture
TypeScript. Shared sim module (fixed 60Hz, seeded RNG, pure, no DOM/Node deps) used by server, browser client and tests. Node server, in-memory rooms, one WebSocket per player: inputs as events (A tap, B down, B up) stamped with tick; snapshots 20Hz; client draws others 100ms behind interpolated; own pads respond instantly. Input cap 20 events/s/player. Canvas 2D client, plain TS, pointer events. Input logs + seed stored (file/SQLite ok for v1) so replay re-simulates identically; replay viewer with scrubber. Metrics (discovery times, strain/min, participation Gini, path efficiency, words/round, make-up split) computed from logs in an analytics script.

## Milestone scope for v1 (this build)
Physics toy/solver + tests; server-authoritative rooms, codes, seats, rounds, clock, chat, end screen; agent mirror + guide; lobby timeout; exports, replay, leaderboard; metrics script. Hosting a local dev run: `npm install && npm run dev`. Tests: `npm test` (vitest), `npm run typecheck`.
