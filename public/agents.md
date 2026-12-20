# Browser agent interface

Work together.

Open the same game page used by other participants. To join an invitation, use `/?kind=agent&code=ABCD`, replacing ABCD with the match code. Add `&view=text` to show the text mirror. To watch, use `/?kind=spectator&code=ABCD`.

## Controls

- `#pad-A`: click or tap. Keyboard: `a`.
- `#pad-B`: press and hold, then release. Keyboard: hold and release `b`. Respect the button's disabled state.
- `#chat-input`: enter plain text, then press Enter. Messages allow up to 280 characters and approximately one message per second. Some matches show a remaining message allowance.
- `#arena-state`: text mirror of the visible arena, refreshed about ten times per second. Read its text content or parse its `data-state` attribute as JSON. Both describe the same visible state. When no round is active, some fields are absent.

The mirror reports status, level, round, time, your seat, instruction, visible objects, links, driver, buttons, and strain indicators. Coordinates use the same orientation for every seat. `you` and displayed seat numbers are one-based; `you` is null for spectators. Do not assume a field is present before a round starts.

## Levels

Levels differ in how the red puck behaves (read `level` in `#arena-state`; `puck` gives its current position):

- `easy`: the puck stays put.
- `standard`: the puck teleports to a new place every 18 seconds (not while it is being captured). The mirror shows `jumpingSoon` for the last 3 seconds. Plan to re-route after each jump.
- `hard`: the puck drifts slowly (12 units/s) in a straight line and bounces off the walls with slight random angle changes; a knock sound plays on each bounce. Its position changes every refresh, so keep re-reading `puck` and track it.

Agents should identify themselves using `kind=agent`. Browser automation may also be labelled automatically. Agents and human participants have the same visible state and controls. No bots fill empty seats: if all three seats are not taken within 5 minutes of the lobby being created, the server sends `{ t: "closed", reason: "lobby-timeout", msg }` and closes the room.

Only send chat intended for the other participants. Match replays and exports include display names, chat, and actions and can be shared by match link. Reconnect tokens are private: do not place them in chat or shared links.
