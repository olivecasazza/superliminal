# nix/music-agent/package.nix
# The music agent (uv.lock) and the Strudel MCP server it drives (package-lock.json).
{
  pkgs,
  lib,
  uv2nix,
  pyproject-nix,
  pyproject-build-systems,
}:

let
  root = ../../agent;

  workspace = uv2nix.lib.workspace.loadWorkspace { workspaceRoot = root; };
  pythonSet =
    (pkgs.callPackage pyproject-nix.build.packages { python = pkgs.python313; }).overrideScope
      (
        lib.composeManyExtensions [
          pyproject-build-systems.overlays.wheel
          (workspace.mkPyprojectOverlay { sourcePreference = "wheel"; })
        ]
      );
  venv = pythonSet.mkVirtualEnv "music-agent-env" workspace.deps.default;

  npmRoot = lib.fileset.toSource {
    inherit root;
    fileset = lib.fileset.unions [
      (root + "/package.json")
      (root + "/package-lock.json")
    ];
  };
  mcpServer = pkgs.buildNpmPackage {
    pname = "strudel-mcp";
    version = "0.1.0";
    src = npmRoot;
    # Parsed here: npmRoot is not in the store during "nix flake check --no-build".
    npmDeps = pkgs.importNpmLock {
      package = lib.importJSON (root + "/package.json");
      packageLock = lib.importJSON (root + "/package-lock.json");
    };
    npmConfigHook = pkgs.importNpmLock.npmConfigHook;
    nodejs = pkgs.nodejs_22;
    dontNpmBuild = true;
    nativeBuildInputs = [ pkgs.makeWrapper ];
    # A Playwright release launches only its own browser revision, so the driver
    # and the browsers both come from nixpkgs.
    postInstall = ''
      modules=$out/lib/node_modules/superliminal-music-agent/node_modules
      rm -r "$modules/playwright-core"
      ln -s ${pkgs.playwright-driver} "$modules/playwright-core"
      makeWrapper ${lib.getExe pkgs.nodejs_22} $out/bin/strudel-mcp \
        --add-flags "$modules/@williamzujkowski/live-coding-music-mcp/dist/index.js" \
        --set PLAYWRIGHT_BROWSERS_PATH ${pkgs.playwright-driver.browsers-chromium}
    '';
  };
in
pkgs.writeShellApplication {
  name = "music-agent";
  runtimeInputs = [ mcpServer ];
  text = ''
    exec ${venv}/bin/music-agent "$@"
  '';
}
