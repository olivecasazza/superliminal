# superliminal

Nix-managed live coding environment. macOS ARM64.

## Shells

```bash
nix develop .#<name>
```

| Name | Stack | Auto-starts |
|:--|:--|:--|
| `strudel` | Node 22, pnpm | — (run `strudel-stack`) |
| `sardine` | pyenv → Python 3.11 | pyenv install |
| `tidal` | GHC 9.10, Tidal 1.10, Pulsar | sclang → SuperDirt → ghci |
| `hydra` | Node 22, npm | clone + npm install |
| `apfelstrudel` | Bun, make | clone + bun install |
| `strudel-tui` | Bun | clone + bun install |

Default shell: `strudel`. Activate with `direnv allow`.

## Stacks

A stack is a set of process-compose layers started by one command. Its dev shell puts the
command and every layer's tools on `PATH`.

| Stack | Layers | Processes |
|:--|:--|:--|
| `strudel` | `nix/strudel/layer.nix`, `strudel-cave` | `strudel-setup`, `strudel` (localhost:4321), `strudel-cave` (localhost:4173) |

```
strudel-stack                 # inside `nix develop .#strudel`: start, with a process dashboard
nix run .#strudel-stack       # the same, without entering the shell
strudel-stack down            # stop it from another terminal
strudel-stack process list -o wide    # states and readiness
```

`STRUDEL_DIR` moves the Strudel checkout (default `./strudel`). To add a component or a
stack, follow [AGENTS.md](AGENTS.md).

## Tidal

Shell auto-boots SuperDirt (port 57120) and drops into ghci.

```
pulsar .          # open editor (tidalcycles package pre-installed)
d1 $ s "bd hh"    # in ghci or .tidal file
hush              # silence
```

12 orbits available (d1–d12).

## Hydra

Shell drops into `hydra/` directory.

```
npm run dev       # vite → localhost:5173
```

## Agent chat

`apfelstrudel` and `strudel-tui` pair Strudel with an agent chat. Both default to the
local OpenAI-compatible endpoint set in `nix/shared` (`llm`).

```
make dev                               # apfelstrudel → localhost:3000
bun start --model $STRUDEL_TUI_MODEL   # strudel-tui
```

Override with `APFELSTRUDEL_LMSTUDIO_HOST` / `APFELSTRUDEL_MODEL`, or
`OPENAI_BASE_URL` / `STRUDEL_TUI_MODEL`.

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

Shell installs Python 3.11 via pyenv on first entry.

```
cd sardine && pip install -e .
sardine
```

## Structure

```
├── flake.nix
├── AGENTS.md              # layer, plugin and Rust build rules
├── nix/
│   ├── compose/           # mkStack: layers → command + dev shell
│   ├── shared/            # SuperCollider, Pulsar (pinned nixpkgs)
│   ├── strudel/           # layer.nix
│   ├── sardine/
│   ├── tidal/             # boot-superdirt.scd, install-superdirt.scd
│   ├── hydra/
│   ├── apfelstrudel/
│   └── strudel-tui/
├── tidal/                 # scratch files
├── strudel/               # submodule
├── sardine/               # submodule
├── hydra/                 # submodule
├── apfelstrudel/          # cloned by its shell
└── strudel-tui/           # cloned by its shell
```

## Notes

- Pulsar built from zip via `bsdtar` (libarchive). Uses internally pinned nixpkgs (`ae67888`).
- SuperCollider fetched as macOS binary from GitHub releases.
- `sc3-plugins` not included — cosmetic warnings are expected.
