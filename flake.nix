{
  description = "Live coding music & art — Strudel, Sardine, TidalCycles";

  nixConfig = {
    # Extra binary caches to avoid building from source
    extra-substituters = [
      "https://nix-community.cachix.org"
    ];
    extra-trusted-public-keys = [
      "nix-community.cachix.org-1:mB9FSh9qf2dCimDSUo8Zy7bkq5CX+/rkCWyvRCYg3Fs="
    ];
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    process-compose-flake.url = "github:Platonic-Systems/process-compose-flake";
    crane.url = "github:ipetkov/crane";
    strudel-cave = {
      url = "github:ocasazza/strudel-cave";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
      process-compose-flake,
      crane,
      strudel-cave,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        # Import shared audio layer
        shared = import ./nix/shared { inherit pkgs; };

        strudelCave = strudel-cave.packages.${system}.default;

        # The one toolchain and crane every layer builds Rust with.
        rust = {
          craneLib = crane.mkLib pkgs;
          toolchain = with pkgs; [
            cargo
            rustc
            clippy
            rustfmt
            rust-analyzer
          ];
        };

        mkStack = import ./nix/compose {
          inherit
            pkgs
            shared
            rust
            process-compose-flake
            ;
        };

        # Stack name -> process-compose layers; each yields devShells.<name>
        # and packages.<name>-stack.
        stacks =
          pkgs.lib.mapAttrs
            (
              name: layers:
              mkStack {
                inherit name layers;
              }
            )
            {
              strudel = [
                ./nix/strudel/layer.nix
                strudel-cave.processComposeModules.default
              ];
              tidal = [ ./nix/tidal/layer.nix ];
              sardine = [ ./nix/sardine/layer.nix ];
              hydra = [ ./nix/hydra/layer.nix ];
              apfelstrudel = [ ./nix/apfelstrudel/layer.nix ];
              strudel-tui = [ ./nix/strudel-tui/layer.nix ];
            };
      in
      {
        devShells = pkgs.lib.mapAttrs (_: stack: stack.shell) stacks // {
          default = stacks.strudel.shell;
        };
        packages =
          pkgs.lib.mapAttrs' (name: stack: pkgs.lib.nameValuePair "${name}-stack" stack.package) stacks
          // {
            strudel-cave = strudelCave;
            pulsar = import ./nix/shared/pulsar-mac.nix { system = pkgs.stdenv.hostPlatform.system; };
          };
      }
    );
}
