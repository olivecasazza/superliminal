# nix/shared/default.nix
# Shared audio and utility packages used across all live-coding dev shells.
{ pkgs }:

let
  # nixpkgs builds SuperCollider on Linux only; macOS takes the upstream release binary.
  supercollider =
    if pkgs.stdenv.isDarwin then
      import ./supercollider-mac.nix { inherit pkgs; }
    else
      pkgs.supercollider-with-sc3-plugins;

  # Pulsar editor (official TidalCycles editor with inline highlighting), macOS only.
  pulsar =
    if pkgs.stdenv.isDarwin then
      import ./pulsar-mac.nix { system = pkgs.stdenv.hostPlatform.system; }
    else
      null;
in
{
  inherit supercollider pulsar;
  # Common packages available to all environments
  packages = with pkgs; [
    # Utilities
    claude-code
    git
    curl
    wget
    supercollider
  ] ++ pkgs.lib.optionals pkgs.stdenv.isLinux [
    jack2
    qjackctl
  ] ++ pkgs.lib.optional (pulsar != null) pulsar;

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
