# nix/tidal/default.nix
# Dev shell for TidalCycles — Haskell-based live coding pattern language.
# https://tidalcycles.org | https://github.com/tidalcycles/Tidal
#
# On shell entry: kills stale SC instances, installs SuperDirt quarks if needed,
# boots SuperDirt in the background, then drops into a tidal-ready ghci.
{ pkgs, shared }:

let
  ghcWithTidal = pkgs.haskellPackages.ghcWithPackages (ps: [
    ps.tidal
  ]);

  bootSuperDirt = ./boot-superdirt.scd;
  installSuperDirt = ./install-superdirt.scd;
in
pkgs.mkShell {
  name = "tidal";

  packages = [
    ghcWithTidal
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export TIDAL_DIR="''${TIDAL_DIR:-$PWD/tidal}"

    # Find BootTidal.hs via ghc-pkg
    TIDAL_DATA_DIR="$(ghc-pkg field tidal data-dir --simple-output 2>/dev/null)"
    if [ -n "$TIDAL_DATA_DIR" ] && [ -f "$TIDAL_DATA_DIR/BootTidal.hs" ]; then
      export TIDAL_BOOT_SCRIPT="$TIDAL_DATA_DIR/BootTidal.hs"
    else
      export TIDAL_BOOT_SCRIPT="$(find /nix/store -path '*tidal*/BootTidal.hs' 2>/dev/null | head -1)"
    fi

    echo "🌊 TidalCycles dev shell"
    echo "   GHC $(ghc --numeric-version)"

    # Auto-install Pulsar's TidalCycles package if Pulsar is available
    if command -v ppm &>/dev/null; then
      if ! ppm list 2>/dev/null | grep -q tidalcycles; then
        echo "   📦 Installing Pulsar TidalCycles package..."
        ppm install tidalcycles 2>&1 | tail -1
      fi
      echo "   ✨ Pulsar ready — run: pulsar ."
    fi
    echo ""

    # Kill any stale sclang/scsynth/ghci from previous sessions
    killall sclang scsynth 2>/dev/null || true
    # Free port 57120 (SuperDirt) and 6010 (Tidal OSC)
    lsof -ti :57120 2>/dev/null | xargs kill -9 2>/dev/null || true
    lsof -ti :6010 2>/dev/null | xargs kill 2>/dev/null || true
    sleep 1

    if [ -z "$TIDAL_BOOT_SCRIPT" ]; then
      echo "   ⚠  Could not find BootTidal.hs"
    else
      if command -v sclang &>/dev/null; then
        # Install SuperDirt quarks if not present
        SC_QUARKS="$HOME/Library/Application Support/SuperCollider/downloaded-quarks"
        if [ ! -d "$SC_QUARKS/SuperDirt" ]; then
          echo "   📦 Installing SuperDirt quark (first time, may take a minute)..."
          sclang "${installSuperDirt}" 2>&1
          echo ""
        fi

        # Download Dirt-Samples via git if not present
        if [ ! -d "$SC_QUARKS/Dirt-Samples" ]; then
          echo "   📦 Downloading Dirt-Samples (~170MB, first time only)..."
          git clone --depth 1 https://github.com/tidalcycles/Dirt-Samples.git "$SC_QUARKS/Dirt-Samples"
          echo ""
        fi

        # Boot SuperDirt
        echo "   🔊 Starting SuperDirt..."
        sclang "${bootSuperDirt}" 2>&1 &
        SCLANG_PID=$!

        # Wait for SuperDirt to load samples and start
        echo -n "   ⏳ Waiting for SuperDirt to load samples"
        for i in $(seq 1 15); do
          echo -n "."
          sleep 1
        done
        echo ""
        echo "   ✅ SuperDirt booting (pid $SCLANG_PID)"
        echo "   🎶 Launching Tidal..."
        echo ""
        ghci -ghci-script "$TIDAL_BOOT_SCRIPT"
        # Clean up on exit
        kill $SCLANG_PID 2>/dev/null
        killall scsynth 2>/dev/null || true
      else
        echo "   🎶 Launching Tidal (no SuperDirt)..."
        echo ""
        ghci -ghci-script "$TIDAL_BOOT_SCRIPT"
      fi
    fi
    echo ""
  '';
}
