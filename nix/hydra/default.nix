# nix/hydra/default.nix
# Dev shell for Hydra — browser-based live coding visuals.
# https://hydra.ojack.xyz | https://github.com/hydra-synth/hydra
#
# Auto-clones the Hydra editor and launches it for local live coding.
# Can be used alongside TidalCycles for audio-reactive visuals.
{ pkgs, shared }:

pkgs.mkShell {
  name = "hydra";

  packages = with pkgs; [
    nodejs_22
    pnpm
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export HYDRA_DIR="''${HYDRA_DIR:-$PWD/hydra}"

    echo "🌈 Hydra live visuals shell"
    echo "   Node $(node --version)"
    echo ""

    # Auto-clone if not present
    if [ ! -d "$HYDRA_DIR/.git" ]; then
      echo "   📦 Cloning Hydra editor..."
      git clone --depth 1 https://github.com/hydra-synth/hydra.git "$HYDRA_DIR"
    fi

    # Auto-install deps
    if [ -d "$HYDRA_DIR" ] && [ ! -d "$HYDRA_DIR/node_modules" ]; then
      echo "   📦 Installing dependencies..."
      (cd "$HYDRA_DIR" && npm install 2>&1 | tail -1)
    fi

    echo "   Ready — run 'npm run dev' in hydra/ to launch"
    echo "   🌐 Open http://localhost:5173"
    echo ""
    echo "   💡 Tip: Use with Tidal — send OSC from Tidal to control Hydra visuals"
    echo ""
    cd "$HYDRA_DIR"
  '';
}
