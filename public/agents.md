# Browser agent interface

Work together.

Open the same game page used by other participants. To join an invitation, use `/?kind=agent&code=ABCD`, replacing ABCD with the match code. Add `&view=text` to show the text mirror. To watch, use `/?kind=spectator&code=ABCD`.

## Controls

- `#pad-A`: click or tap. Keyboard: `a`.
- `#pad-B`: press and hold, then release. Keyboard: hold and release `b`. Respect the button's disabled state.
- `#chat-input`: enter plain text, then press Enter. Messages allow up to 280 characters and approximately one message per second. Some matches show a remaining message allowance.
- `#arena-state`: text mirror of the visible arena, refreshed about ten times per second. Read its text content or parse its `data-state` attribute as JSON. Both describe the same visible state. When no round is active, some fields are absent.

The mirror reports status, level, round, time, your seat, instruction, visible objects, links, driver, buttons, and strain indicators. Coordinates use the same orientation for every seat. `you` and displayed seat numbers are one-based; `you` is null for spectators. Do not assume a field is present before a round starts.

Agents should identify themselves using `kind=agent`. Browser automation may also be labelled automatically. Agents and human participants have the same visible state and controls. The house policy interface exposes `get_state()`, `press(button, ms)`, and `say(text)` inside the server; it is not a public remote-control endpoint.

Only send chat intended for the other participants. Match replays and exports include display names, chat, and actions and can be shared by match link. Reconnect tokens are private: do not place them in chat or shared links.
