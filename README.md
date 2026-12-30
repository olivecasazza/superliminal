# superliminal

Nix-managed live coding environment. macOS ARM64.

## Shells

```bash
nix develop .#<name>
```

| Name | Tools |
|:--|:--|
| `strudel` | Node 22, pnpm |
| `sardine` | Python 3.11, `sardine` |
| `tidal` | GHC with Tidal, `tidal-repl`, Pulsar |
| `hydra` | Node 22, npm |
| `apfelstrudel` | Bun, make |
| `strudel-tui` | Bun, `strudel-tui` |

Entering a shell starts nothing; run its `<name>-stack` command. Default shell: `strudel`.
Activate with `direnv allow`.

## Stacks

A stack is a set of process-compose layers started by one command. Its dev shell puts the
command and every layer's tools on `PATH`.

| Stack | Layers | Processes |
|:--|:--|:--|
| `strudel` | `nix/strudel/layer.nix`, `nix/music-agent/layer.nix`, `strudel-cave` | `strudel-setup`, `strudel` (localhost:4321), `music-agent` (localhost:4330), `strudel-cave` (localhost:4173) |
| `tidal` | `nix/tidal/layer.nix` | `tidal-setup`, `superdirt` (UDP 57120), `tidal` (interactive) |
| `sardine` | `nix/sardine/layer.nix` | `sardine-setup`, `sardine-idle`, `sardine` (interactive) |
| `hydra` | `nix/hydra/layer.nix` | `hydra-setup`, `hydra` (localhost:5173) |
| `apfelstrudel` | `nix/apfelstrudel/layer.nix` | `apfelstrudel-setup`, `apfelstrudel` (localhost:3000) |
| `strudel-tui` | `nix/strudel-tui/layer.nix` | `strudel-tui-setup`, `strudel-tui-idle`, `strudel-tui` (interactive) |

```
strudel-stack                 # inside `nix develop .#strudel`: start, with a process dashboard
nix run .#strudel-stack       # the same, without entering the shell
strudel-stack down            # stop it from another terminal
strudel-stack process list -o wide    # states and readiness
```

Start an interactive process with F7 in the dashboard, or run its command in the dev shell.

`STRUDEL_DIR` moves the Strudel checkout (default `./strudel`); `SARDINE_DIR`, `HYDRA_DIR`,
`APFELSTRUDEL_DIR` and `STRUDEL_TUI_DIR` do the same for theirs. To add a component or a
stack, follow [AGENTS.md](AGENTS.md).

## Tidal

```
tidal-stack       # installs and boots SuperDirt (port 57120)
tidal-repl        # ghci with Tidal, in another terminal
pulsar .          # open editor (tidalcycles package pre-installed)
d1 $ s "bd hh"    # in ghci or .tidal file
hush              # silence
```

12 orbits available (d1–d12).

## Hydra

```
hydra-stack       # editor → localhost:5173
```

## Agent chat

`apfelstrudel` and `strudel-tui` pair Strudel with an agent chat. Both default to the
local OpenAI-compatible endpoint set in `nix/compose` (`llm`).

```
apfelstrudel-stack    # editor and chat → localhost:3000
strudel-tui           # terminal UI, in the strudel-tui shell
```

Override with `APFELSTRUDEL_LMSTUDIO_HOST` / `APFELSTRUDEL_MODEL`, or
`OPENAI_BASE_URL` / `STRUDEL_TUI_MODEL`.

## Music agent

The `strudel` stack runs an [A2A](https://a2a-protocol.org) agent on localhost:4330. It edits
and plays patterns in its own browser window through a Strudel MCP server, using the same
`llm` endpoint. Its patterns and exports go to `.music-agent/` (`MUSIC_AGENT_DIR` moves it).
Override the endpoint with `MUSIC_AGENT_LLM_URL` and `MUSIC_AGENT_MODEL`.

## Cave reverb

The cave plugin (procedural 2D caves with a ray-traced reverb for Strudel) comes from
`github:ocasazza/strudel-cave`, a flake input of this repo. The `strudel` stack serves it on
localhost:4173.

```
nix run .#strudel-cave                 # serve it on its own
nix flake update strudel-cave          # update to the latest version
nix develop .#strudel --override-input strudel-cave path:../strudel-cave   # local checkout
```

```js
const { cave } = await import('http://localhost:4173/src/strudel.mjs')
const c = await cave({ seed: 7 })
s("bd*2, ~ cp").cave(c)
```

## Sardine

```
sardine           # in the sardine shell; the first run creates .venvs/sardine
```

`SARDINE_VENV` moves the virtual environment.

## Structure

```
├── flake.nix
├── AGENTS.md              # layer, plugin and Rust build rules
├── nix/
│   ├── compose/           # mkStack: layers → command + dev shell; llm endpoint
│   ├── shared/            # SuperCollider, Pulsar (pinned nixpkgs)
│   ├── strudel/           # layer.nix
│   ├── music-agent/       # layer.nix, package.nix (uv2nix, npm)
│   ├── sardine/           # layer.nix
│   ├── tidal/             # layer.nix, boot-superdirt.scd, install-superdirt.scd
│   ├── hydra/             # layer.nix
│   ├── apfelstrudel/      # layer.nix
│   └── strudel-tui/       # layer.nix
├── agent/                 # A2A music agent driving the Strudel REPL over MCP
├── tidal/                 # scratch files
├── strudel/               # submodule
├── sardine/               # submodule
├── hydra/                 # submodule
├── apfelstrudel/          # cloned by apfelstrudel-setup, ignored
└── strudel-tui/           # cloned by strudel-tui-setup, ignored
```

## Notes

- Pulsar built from zip via `bsdtar` (libarchive). Uses internally pinned nixpkgs (`ae67888`).
- SuperCollider fetched as macOS binary from GitHub releases.
- `sc3-plugins` not included — cosmetic warnings are expected.
