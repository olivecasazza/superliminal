# Records the Strudel Jam plugin demo video: bundles the real panel and backend,
# plays them in headless Chromium against a scripted agent, and writes an MP4.
# Usage: nix run .#strudel-jam-demo [-- OUTPUT.mp4]
{ pkgs }:

pkgs.writeShellApplication {
  name = "strudel-jam-demo";
  runtimeInputs = with pkgs; [
    nodejs_22
    esbuild
    ffmpeg-headless
  ];
  text = ''
    # The driver package and the browsers come from one nixpkgs, so their versions match.
    export PLAYWRIGHT_CORE=${pkgs.playwright-driver}/index.mjs
    export PLAYWRIGHT_BROWSERS_PATH=${pkgs.playwright-driver.browsers}
    export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
    export DEMO_OUT="''${1:-$PWD/strudel-jam-demo.mp4}"
    cd "''${DEMO_PLUGIN_DIR:-$PWD/bb-plugin-strudel-jam}"
    [ -d node_modules ] || npm ci --no-audit --no-fund
    bash demo/build.sh
    node demo/record.mjs
  '';
}
