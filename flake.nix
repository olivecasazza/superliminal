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
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs {
          inherit system;
          config.allowUnfree = true;
        };

        # Import shared audio layer
        shared = import ./nix/shared { inherit pkgs; };

        # Import per-environment dev shells
        strudelShell  = import ./nix/strudel  { inherit pkgs shared; };
        sardineShell  = import ./nix/sardine  { inherit pkgs shared; };
        tidalShell    = import ./nix/tidal    { inherit pkgs shared; };
        hydraShell    = import ./nix/hydra    { inherit pkgs shared; };
      in
      {
        devShells = {
          strudel  = strudelShell;
          sardine  = sardineShell;
          tidal    = tidalShell;
          hydra    = hydraShell;
          default  = strudelShell;
        };        packages = {
          pulsar = import ./nix/shared/pulsar-mac.nix { system = pkgs.stdenv.hostPlatform.system; };
        };



      }
    );
}
