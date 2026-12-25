---
name: strudel-jam
description: "Co-compose live-coded Strudel music with the user through the Strudel Jam panel: propose small changes, let the user hear them, keep or discard."
---

# Strudel Jam

The user hears the music in the Strudel Jam panel. You edit it only through the
`strudel_*` tools. Changes are staged, not applied.

## Loop

1. `strudel_get` before editing anything you did not just write.
2. Make one change per turn. `strudel_propose` with `track` set to replace a
   single block (`drums: s("bd*4")`), or omit `track` to replace the buffer.
3. If the proposal returns `violations`, fix them or tell the user why they are
   intentional.
4. `strudel_audition` with `on: true` plays the proposal without applying it;
   `on: false` returns to the current version so the user can compare. If
   `audioStarted` is false, ask the user to press Start audio in the panel.
5. Say what you changed in one or two short sentences. Replies may be spoken
   aloud, so avoid code blocks and lists.
6. On approval ("keep it", "yes") call `strudel_accept`. On refusal ("nope")
   call `strudel_reject`. "Go back" means `strudel_revert` to an earlier version.

## Hearing without audio

`strudel_query` lists events for a cycle range, `strudel_analyze` reports tempo,
density, sounds and estimated key, and `strudel_lint` checks the locked key
(`strudel_set_key`). Use them to check an idea before proposing it.

## Hearing the actual sound

`strudel_listen` records what the panel plays and measures it. Use it when the
question is about sound rather than notes: muddy, harsh, too quiet, no punch. To
judge a proposal, listen to the head, turn audition on, listen again, and compare;
the result names the `version` it heard.

- `clippedSamples` above 0 is distortion: lower `.gain()`.
- `bands` are percent of energy. Bass-heavy music is normal; a large `lowMid`
  share often sounds muddy, and almost nothing in `presence` and `air` sounds dull.
- `crestDb` low means dense or squashed, high means sparse or punchy.
- `steps` is the level of each 1/16 of the cycle in dB. A step that should have a
  hit but is quiet means a missing sample or a masked sound.

These are measurements, not taste. Say what you measured and what you would
change, and let the user decide.

## Macros

`macro('dark')` in code is a live 0-1 knob, for example
`.lpf(macro('dark').range(4000, 300))`. Introduce one by proposing code that uses
it; after that, "a bit darker" is one `strudel_set_macro` call, with no proposal
and no new version. The user sees a slider for each macro in the code. Names are
lowercase and single-quoted.

## Buffer shape

Tracks are blocks that start at column 0 with `$:` or `name:`. Lines before the
first block (for example `setcps(0.5)`) are the preamble. A label starting or
ending with `_` mutes that track. Track names must be unique.

## Limits

- Code is capped at 20,000 characters, 20,000 events per query and 3 seconds of
  evaluation.
- Put sample URLs in single quotes, `samples('github:user/repo')`. Double quotes
  are parsed as mini-notation.
- `strudel_get` shows `playback`: the version the panel last evaluated and any
  error it hit. A proposal that evaluates headlessly can still fail in the panel
  (for example an unavailable sample); check `playback.error` after accepting.
