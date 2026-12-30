# nix/music-agent/layer.nix
# Layer for the music agent — an A2A server that edits and plays Strudel patterns.
# Needs the strudel layer in the same stack.
{
  pkgs,
  lib,
  config,
  python,
  ...
}:

let
  cfg = config.music-agent;
  package = pkgs.callPackage ./package.nix python;

  # The MCP server reads ./config.json and writes patterns and exports beside it.
  mcpConfig = (pkgs.formats.json { }).generate "strudel-mcp-config.json" {
    headless = false;
    strudel_url = "http://127.0.0.1:${toString config.strudel.port}/";
    patterns_dir = "./patterns";
    exports_dir = "./exports";
    viewport = null;
    block_resources = [ "media" ];
  };

  server = pkgs.writeShellApplication {
    name = "music-agent-server";
    runtimeInputs = [ pkgs.coreutils ];
    text = ''
      dir="''${MUSIC_AGENT_DIR:-$PWD/.music-agent}"
      mkdir -p "$dir"
      cd "$dir"
      install -m 644 ${mcpConfig} config.json
      export MUSIC_AGENT_PORT=${toString cfg.port}
      export MUSIC_AGENT_LLM_URL="''${MUSIC_AGENT_LLM_URL:-${config.llm.url}}"
      export MUSIC_AGENT_MODEL="''${MUSIC_AGENT_MODEL:-${config.llm.model}}"
      exec ${lib.getExe package}
    '';
  };
in
{
  options.music-agent.port = lib.mkOption {
    type = lib.types.port;
    default = 4330;
    description = "Port of the music agent's A2A server.";
  };

  config.settings.processes.music-agent = {
    description = "A2A music agent on http://localhost:${toString cfg.port}";
    command = server;
    depends_on.strudel.condition = "process_healthy";
    readiness_probe.http_get = {
      host = "127.0.0.1";
      inherit (cfg) port;
      path = "/.well-known/agent-card.json";
    };
  };
}
