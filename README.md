# Strudel + Sardine + TidalCycles + Hydra (Nix)

Reproducible macOS (ARM64) environment for live coding audio/visuals.

## Usage

```bash
# Enter dev shell
nix develop .#<shell_name>
```

### Environments

| Shell | Description | Included Tools |
| :--- | :--- | :--- |
| `strudel` | JS/TS patterns | Node.js 22, pnpm, Chromium |
| `sardine` | Python patterns | Python 3.11, SuperCollider, SuperDirt |
| `tidal` | Haskell patterns | GHC 9.10, Tidal, `pulsar` (Editor) |
| `hydra` | Visual synth | Node.js 22, `hydra-synth`, `mpv` |

> **Note**: `direnv allow` auto-activates the `strudel` shell by default.

## Components

- **SuperCollider**: Shared audio backend (standard `sc3-plugins` + `SuperDirt`).
- **Pulsar**: Custom ARM64 build (patched for `bsdtar`/`libarchive` compatibility).
- **Submodules**:
  - `strudel/`: [uzu/strudel](https://codeberg.org/uzu/strudel)
  - `sardine/`: [Bubobubobubobubo/sardine](https://github.com/Bubobubobubobubo/sardine)

## Structure

```
.
├── flake.nix            # Entry point (inputs/outputs)
├── nix/
│   ├── shared/          # Shared pkgs (SC, Pulsar)
│   ├── strudel/         # Node.js env
│   ├── sardine/         # Python env
│   ├── tidal/           # Haskell env
│   └── hydra/           # Visuals env
└── (submodules)         # Vendor code
```

## Quick Start (Tidal)

1. `nix develop .#tidal`
2. `sclang` (boots SuperDirt on 57120)
3. `pulsar .` (edit `.tidal` files)

## Quick Start (Hydra)

1. `nix develop .#hydra`
2. `npm install` (first time)
3. `npm run dev` → localhost:5173
