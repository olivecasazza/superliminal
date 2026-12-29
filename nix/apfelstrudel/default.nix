# nix/apfelstrudel/default.nix
# Dev shell for Apfelstrudel — Strudel editor with an agent chat panel.
# https://github.com/rcarmo/apfelstrudel
#
# Auto-clones the repo and points its LM Studio provider at the local model.
{ pkgs, shared }:

pkgs.mkShell {
  name = "apfelstrudel";

  packages = with pkgs; [
    bun
    gnumake
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export APFELSTRUDEL_DIR="''${APFELSTRUDEL_DIR:-$PWD/apfelstrudel}"

    # The lmstudio provider is plain OpenAI-compatible HTTP and needs no key.
    export APFELSTRUDEL_PROVIDER="''${APFELSTRUDEL_PROVIDER:-lmstudio}"
    export APFELSTRUDEL_LMSTUDIO_HOST="''${APFELSTRUDEL_LMSTUDIO_HOST:-${shared.llm.url}}"
    export APFELSTRUDEL_MODEL="''${APFELSTRUDEL_MODEL:-${shared.llm.model}}"

    echo "🥧 Apfelstrudel shell"
    echo "   Bun $(bun --version) · model $APFELSTRUDEL_MODEL"
    echo ""

    # Auto-clone if not present
    if [ ! -d "$APFELSTRUDEL_DIR/.git" ]; then
      echo "   📦 Cloning Apfelstrudel..."
      git clone --depth 1 https://github.com/rcarmo/apfelstrudel.git "$APFELSTRUDEL_DIR"
    fi

    # Auto-install deps
    if [ -d "$APFELSTRUDEL_DIR" ] && [ ! -d "$APFELSTRUDEL_DIR/node_modules" ]; then
      echo "   📦 Installing dependencies..."
      (cd "$APFELSTRUDEL_DIR" && bun install 2>&1 | tail -1)
    fi

    echo "   Ready — run 'make dev' in apfelstrudel/ to launch"
    echo "   🌐 Open http://localhost:''${PORT:-3000}"
    echo ""
    cd "$APFELSTRUDEL_DIR"
  '';
}
