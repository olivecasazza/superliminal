# nix/shared/default.nix
# Shared audio and utility packages used across all live-coding dev shells.
{ pkgs }:

let
  supercolliderMac = import ./supercollider-mac.nix { inherit pkgs; };
  pulsarMac = import ./pulsar-mac.nix { system = pkgs.stdenv.hostPlatform.system; };
in
{
  # Common packages available to all environments
  packages = with pkgs; [
    # Utilities
    git
    curl
    wget
  ] ++ pkgs.lib.optionals pkgs.stdenv.isLinux [
    # Audio infrastructure (Linux — nixpkgs has full SC support)
    supercollider-with-sc3-plugins
    jack2
    qjackctl
  ] ++ pkgs.lib.optionals pkgs.stdenv.isDarwin [
    # Audio infrastructure (macOS — fetched from GitHub releases)
    supercolliderMac
    # Pulsar editor (official TidalCycles editor with inline highlighting)
    pulsarMac
  ];

  # Local OpenAI-compatible endpoint for the agent-chat shells; each shell's
  # own environment variables override it.
  llm = {
    url = "http://127.0.0.1:8100/v1";
    model = "qwen4-35b-a3b";
  };

  # Shared shell hook fragments
  shellHook = ''
    echo ""
    echo "🎵 Audio tooling"
    if command -v sclang &>/dev/null || [ -d "/Applications/SuperCollider.app" ]; then
      echo "   ✅ SuperCollider available"
    else
      echo "   ⚠  sclang not in PATH — you may need to add it manually"
    fi
    echo ""
  '';
}
