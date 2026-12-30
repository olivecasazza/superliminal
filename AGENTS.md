# superliminal

Nix-managed live-coding environment. Long-running components are
process-compose layers stacked into dev shells. Usage: [README.md](README.md).

## Layers and stacks

- A **layer** is one [process-compose-flake](https://github.com/Platonic-Systems/process-compose-flake)
  module in a file named `layer.nix`: `nix/<component>/layer.nix` here,
  `nix/layer.nix` in a plugin repository.
- A **stack** is `mkStack { name; layers; }` in `flake.nix` (`nix/compose`).
  It yields `packages.<name>-stack` and `devShells.<name>`.
- Add a component by writing a layer and listing it in a stack. Never start
  a process from a `shellHook`, with `&`, or behind a `trap`.
- A layer sets only `settings.processes.*`, `shell.packages`, and options
  under its own name (`options.<component>.*`).
- Module arguments: `pkgs` (the stack's nixpkgs), `rust`, `python`, `lib`,
  `config`.
- Build every package from the `pkgs` argument:
  `pkgs.callPackage ./package.nix { }`. Never import nixpkgs or read
  `self.packages.<system>` in a layer; either builds a second closure.
- A process `command` is a store path (`pkgs.writeShellApplication` with
  `runtimeInputs`, or a package), so the stack runs outside the dev shell.
- One-shot setup (clone, install) is its own process. Dependants declare
  `depends_on.<setup>.condition = "process_completed_successfully"`.
- A server declares `readiness_probe`. Ordering across layers is
  `depends_on.<process>.condition = "process_healthy"`.
- Every port is a layer option with a default, used by both the command and
  the probe.
- Every process has a one-line `description`; the dev shell prints it.
- Change a layer's behavior for one stack with an inline module in
  `layers` (`{ strudel-cave.port = 4174; }`, or `lib.mkForce` on a
  `command`), not by editing the layer.

## Plugins

- A plugin is its own flake repository and an input here with
  `inputs.nixpkgs.follows = "nixpkgs"`, plus `inputs.crane.follows = "crane"`
  when it builds Rust.
- Its `flake.nix` exports `packages.default` and
  `processComposeModules.default = ./nix/layer.nix`. Both build from the
  same `nix/package.nix`.
- A plugin never takes superliminal as an input.
- Work against a local checkout with
  `--override-input <plugin> path:../<plugin>`.
- Reference plugin: `strudel-cave`.

## Rust

- All layers share one toolchain and one crane: the `rust` argument
  (`rust.craneLib`, `rust.toolchain`). A layer never calls `crane.mkLib`,
  applies a Rust overlay, or pins a toolchain.
- A Rust component's `nix/package.nix` takes `craneLib`. The layer passes
  `rust.craneLib`; the plugin's own flake passes `crane.mkLib pkgs`. With
  the `follows` above both evaluate to the same derivation.
- One `craneLib.buildDepsOnly` per `Cargo.lock`. Package, clippy and tests
  take its `cargoArtifacts` and the same common arguments; a differing
  argument rebuilds the dependencies.
- Crates in this repository are members of one Cargo workspace at the
  repository root with one `Cargo.lock`, so every in-repo layer shares one
  dependency build. Nix shares no compiled dependencies across lockfiles.
- `src` is `craneLib.cleanCargoSource` or a `lib.fileset` of Cargo sources,
  so a change to an unrelated file rebuilds nothing.
- A Rust layer adds `rust.toolchain` to `shell.packages`.
- Uncommitted Rust is built with `cargo` or `rcargo` in the stack's shell,
  not with `nix build`.

## Python and Node

- A Python component has a `pyproject.toml` and `uv.lock`, built with the
  `python` argument (uv2nix). Refresh the lock with
  `nix run --inputs-from . nixpkgs#uv -- lock --project <dir>`.
- A Node component in this repository is `buildNpmPackage` with
  `importNpmLock`. Browsers come from `pkgs.playwright-driver`.
- A process never runs `uv`, `pip` or `npx` on this repository's own code.
- Reference component: `nix/music-agent`.

## Checks

- After a change to `flake.nix` or `nix/`: `nix flake check --no-build`.
- After a change to a layer, run its stack and read the process states:

  ```
  nix run .#<name>-stack -- up -t=false &
  nix run .#<name>-stack -- process list -o wide
  nix run .#<name>-stack -- down
  ```

  Servers must reach `Running` and `Ready`; setup processes `Completed`
  with exit code 0.
