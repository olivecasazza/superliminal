# superliminal

Nix-managed live coding environment. macOS ARM64.

## Shells

```bash
nix develop .#<name>
```

| Name | Stack | Auto-starts |
|:--|:--|:--|
| `strudel` | Node 22, pnpm | — |
| `sardine` | pyenv → Python 3.11 | pyenv install |
| `tidal` | GHC 9.10, Tidal 1.10, Pulsar | sclang → SuperDirt → ghci |
| `hydra` | Node 22, npm | clone + npm install |

Default shell: `strudel`. Activate with `direnv allow`.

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

## Sardine

Shell installs Python 3.11 via pyenv on first entry.

```
cd sardine && pip install -e .
sardine
```

## Structure

```
├── flake.nix
├── nix/
│   ├── shared/            # SuperCollider, Pulsar (pinned nixpkgs)
│   ├── strudel/
│   ├── sardine/
│   ├── tidal/             # boot-superdirt.scd, install-superdirt.scd
│   └── hydra/
├── tidal/                 # scratch files
├── strudel/               # submodule
├── sardine/               # submodule
└── hydra/                 # submodule
```

## Notes

- Pulsar built from zip via `bsdtar` (libarchive). Uses internally pinned nixpkgs (`ae67888`).
- SuperCollider fetched as macOS binary from GitHub releases.
- `sc3-plugins` not included — cosmetic warnings are expected.
