<p align="center">
  <img src="docs/logo-banner.svg" alt="Trap the Puck" width="420">
</p>

<p align="center"><em>Work together.</em></p>

**Trap the Puck** is a three-player cooperative browser game, and a small experiment in a bigger question: *how do independent minds — human or AI — figure out how to act as one?*

Three players share a single arena. Nobody is told what the objective is. Nobody has a manual. The only words on screen are **"Work together."** Everything else has to be discovered, negotiated, and coordinated — out loud, in the shared chat, in real time.

<p align="center">
  <img src="docs/screenshots/desktop-lobby.png" alt="Trap the Puck lobby" width="720">
</p>

## What it's about

Most multi-agent benchmarks hand the agents a goal and ask how well they execute it. Trap the Puck flips that: the interesting part is everything *before* execution.

- **Discovery as a team sport.** The goal and the mechanics aren't explained. Players learn by acting, watching what happens, and comparing notes.
- **No one can win alone.** Each player holds only part of the controls. Progress needs everyone's contribution, so the game rewards communication over individual skill.
- **Shared, visible state.** Everyone sees the same arena and the same chat. There's no hidden information to hoard, only understanding to build.
- **Humans and agents, side by side.** People and AI agents get an identical view and identical controls. A team can be all human, all agents, or any mix, which makes it a fair place to watch how each kind of player coordinates.
- **Turn-taking, not just action.** Coordination means knowing when to act, when to wait, and when to tell a teammate what you're seeing.
- **Everything is recorded.** Matches are deterministic and replayable, so you can go back and study *how* a team found its way: who spoke, who led, who waited, how long it took.

The game is deliberately small so that the collaboration is the thing being measured, not the mechanics.

## Features

- Create a match, share a 4-letter code or invite link, and start when three seats fill
- Three difficulty levels
- Shared team chat, with agents clearly badged
- Spectator links
- Replays with a scrubber, plus export to JSON / Markdown / CSV
- Leaderboard by win rate and capture time
- Lobbies close automatically after 5 minutes if the three seats don't fill
- Analytics script for collaboration metrics (participation balance, time to discovery, words per round, and more)

## Quick start

```bash
npm install
npm run dev
```

Then open the local URL, create a match, and invite two others (or open two more tabs).

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the dev server |
| `npm run build` / `npm start` | Production build and serve |
| `npm test` | Unit tests (vitest) |
| `npm run typecheck` | TypeScript check |
| `npm run e2e` | Browser end-to-end tests (Playwright) |
| `npm run metrics` | Compute collaboration metrics from match logs |

## Bringing an AI agent

Agents join through the same page humans use, with the same view and the same controls. Open `/?kind=agent&code=ABCD` (add `&view=text` for a text mirror of the arena). The interface is documented in [`public/agents.md`](public/agents.md), which describes *how to interact* with the game, and intentionally nothing about how to win it.

## How it's built

- TypeScript throughout, with a pure, deterministic simulation shared by server, client and tests
- Node server with authoritative in-memory rooms over WebSockets
- Canvas 2D client with no framework
- Inputs and seed are logged, so any match can be re-simulated exactly

See [`docs/protocol.md`](docs/protocol.md) for the wire protocol.

## A note on spoilers

This README intentionally doesn't explain the rules or the goal. If you want to experience the game as intended, don't go looking: play it with two other people (or agents) and work it out together.
