# Strudel Jam

A BB plugin for making [Strudel](https://strudel.cc) music together with an
agent. You talk or type in a thread; the agent proposes small changes to the
running pattern; you hear each one before deciding to keep it.

<video src="https://github.com/olivecasazza/superliminal/raw/demo-assets/strudel-jam-demo.mp4" controls muted width="720"></video>

[Demo video](https://github.com/olivecasazza/superliminal/raw/demo-assets/strudel-jam-demo.mp4),
recorded by CI on every change to this plugin.

## Use

1. `bb plugin install .` from this directory.
2. Open **Strudel Jam** from the sidebar, or as a tab beside a thread, and press
   **Start audio**. Browsers only allow sound after a click.
3. In a new thread, ask for a change: "add an off-beat hat, let me hear it".
   Answer "keep it", "nope", or "go back". BB's voice input works here.

`bb strudel-jam reset` starts a new song and deletes all versions. Without it the
session keeps about 240 KB of history and drops the oldest versions first.

Threads that were already running when the plugin was installed do not have its
tools.

## How it works

- `lib/engine.ts` evaluates code in a worker thread with a 3 second limit, so a
  runaway pattern cannot hang BB. It answers queries, analysis and key checks
  without audio. The worker limits time and memory; it is not a sandbox.
- `lib/session.ts` holds the tracks, version tree and pending proposal.
- `lib/tools.ts` defines the `strudel_*` tools once. `server.ts` registers them as
  native BB tools and serves the same list over MCP (`lib/mcp.ts`).
- `lib/player.ts` plays audio, one player per window. It joins the old and new
  pattern exactly at a cycle boundary and keeps the old one when new code fails.
- `lib/audio.ts` measures recorded output for `strudel_listen`: loudness, clipping,
  frequency balance and rhythm. Only Strudel's own output is recorded, never the
  microphone, and only the measurements leave the window.

Any MCP client on this machine can join the session at
`http://127.0.0.1:38886/api/v1/plugins/strudel-jam/http/mcp`.

## Network

Starting audio loads `@strudel/web` 1.2.5 from unpkg (pinned by hash) and
samples from the `tidalcycles/dirt-samples` GitHub repository.

## Demo video

`nix run .#strudel-jam-demo -- demo.mp4`, from the repository root, records a 1-minute
demo with sound: the real panel and backend run in headless Chromium while a scripted
agent calls the real tools. It needs network access (npm, unpkg, GitHub samples). The
`strudel-jam-demo` workflow runs it on every change to the plugin and publishes
the video to the `demo-assets` branch.

## Develop

`npm test`, `npx tsc --noEmit`, `bb plugin build`, then
`bb plugin reload strudel-jam`. BB compiles a path-installed plugin to CommonJS,
so server code cannot use top-level `await`.
