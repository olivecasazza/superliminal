# nix/tidal/layer.nix
# Layer for TidalCycles — Haskell live coding patterns played by SuperDirt.
# https://tidalcycles.org | https://github.com/tidalcycles/Tidal
{ pkgs, lib, ... }:

let
  shared = import ../shared { inherit pkgs; };

  ghc = pkgs.haskellPackages.ghcWithPackages (ps: [ ps.tidal ]);

  quarks =
    if pkgs.stdenv.isDarwin then
      ''"$HOME/Library/Application Support/SuperCollider/downloaded-quarks"''
    else
      ''"''${XDG_DATA_HOME:-$HOME/.local/share}/SuperCollider/downloaded-quarks"'';

  setup = pkgs.writeShellApplication {
    name = "tidal-setup";
    runtimeInputs = [
      shared.supercollider
      pkgs.git
    ]
    ++ lib.optional (shared.pulsar != null) shared.pulsar;
    text = ''
      quarks=${quarks}
      mkdir -p "$quarks"
      # Shallow clone first: the SuperDirt quark depends on Dirt-Samples and would clone its full history.
      [ -d "$quarks/Dirt-Samples" ] || git clone --depth 1 https://github.com/tidalcycles/Dirt-Samples.git "$quarks/Dirt-Samples"
      [ -d "$quarks/SuperDirt" ] || sclang ${./install-superdirt.scd}
      if command -v ppm >/dev/null && ! ppm list 2>/dev/null | grep -q tidalcycles; then
        ppm install tidalcycles
      fi
    '';
  };

  superdirt = pkgs.writeShellApplication {
    name = "superdirt";
    runtimeInputs = [ shared.supercollider ];
    # -D: no stdin; without it sclang quits at end of input.
    text = ''
      exec sclang -D ${./boot-superdirt.scd}
    '';
  };

  repl = pkgs.writeShellApplication {
    name = "tidal-repl";
    runtimeInputs = [ ghc ];
    text = ''
      exec ghci -ghci-script "$(ghc-pkg field tidal data-dir --simple-output)/BootTidal.hs" "$@"
    '';
  };
in
{
  shell.packages = [
    ghc
    repl
  ];

  settings.processes = {
    tidal-setup = {
      description = "install the SuperDirt quarks, Dirt-Samples and the Pulsar package";
      command = setup;
    };
    superdirt = {
      description = "SuperDirt on UDP 57120, 12 orbits";
      command = superdirt;
      depends_on.tidal-setup.condition = "process_completed_successfully";
      ready_log_line = "SuperDirt is running on port 57120";
    };
    tidal = {
      description = "ghci with Tidal: F7 in the dashboard, or 'tidal-repl' in the shell";
      command = repl;
      is_foreground = true;
    };
  };
}
