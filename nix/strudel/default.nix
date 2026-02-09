# nix/strudel/default.nix
# Dev shell for Strudel — browser-based live coding music environment.
# https://strudel.cc | https://codeberg.org/uzu/strudel
#
# Auto-clones the repo, installs deps, and launches the dev server.
{ pkgs, shared }:

pkgs.mkShell {
  name = "strudel";

  packages = with pkgs; [
    # Core build toolchain
    nodejs_22
    pnpm
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export STRUDEL_DIR="''${STRUDEL_DIR:-$PWD/strudel}"

    echo "🎹 Strudel dev shell"
    echo "   Node $(node --version) · pnpm $(pnpm --version)"
    echo ""

    # Auto-clone if not present
    if [ ! -d "$STRUDEL_DIR/.git" ]; then
      echo "   📦 Cloning Strudel..."
      git clone https://codeberg.org/uzu/strudel.git "$STRUDEL_DIR"
    fi

    # Auto-install deps if node_modules is missing
    if [ -d "$STRUDEL_DIR" ] && [ ! -d "$STRUDEL_DIR/node_modules" ]; then
      echo "   📦 Installing dependencies..."
      (cd "$STRUDEL_DIR" && pnpm install 2>&1 | tail -1)
    fi

    echo "   Ready — launching dev server..."
    echo ""
    cd "$STRUDEL_DIR" && pnpm dev
  '';
}
