# nix/strudel-tui/default.nix
# Dev shell for strudel-tui — terminal Strudel live coding with an agent chat.
# https://github.com/thedavidweng/strudel-tui
#
# Auto-clones the repo and points its agent at the local model.
{ pkgs, shared }:

pkgs.mkShell {
  name = "strudel-tui";

  packages = with pkgs; [
    bun
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export STRUDEL_TUI_DIR="''${STRUDEL_TUI_DIR:-$PWD/strudel-tui}"

    # The agent stays in keyword mode unless a key is set; the local endpoint ignores its value.
    export OPENAI_BASE_URL="''${OPENAI_BASE_URL:-${shared.llm.url}}"
    export OPENAI_API_KEY="''${OPENAI_API_KEY:-local}"
    # The model has no environment variable upstream; it is passed as a flag.
    export STRUDEL_TUI_MODEL="''${STRUDEL_TUI_MODEL:-${shared.llm.model}}"

    echo "🎛  strudel-tui shell"
    echo "   Bun $(bun --version) · model $STRUDEL_TUI_MODEL"
    echo ""

    # Auto-clone if not present
    if [ ! -d "$STRUDEL_TUI_DIR/.git" ]; then
      echo "   📦 Cloning strudel-tui..."
      git clone --depth 1 https://github.com/thedavidweng/strudel-tui.git "$STRUDEL_TUI_DIR"
    fi

    # Auto-install deps
    if [ -d "$STRUDEL_TUI_DIR" ] && [ ! -d "$STRUDEL_TUI_DIR/node_modules" ]; then
      echo "   📦 Installing dependencies..."
      (cd "$STRUDEL_TUI_DIR" && bun install 2>&1 | tail -1)
    fi

    echo "   Ready — run 'bun start --model \$STRUDEL_TUI_MODEL' in strudel-tui/ to launch"
    echo ""
    cd "$STRUDEL_TUI_DIR"
  '';
}
