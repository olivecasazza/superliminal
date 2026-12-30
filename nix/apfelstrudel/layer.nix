# nix/apfelstrudel/layer.nix
# Layer for Apfelstrudel — Strudel editor with an agent chat panel.
# https://github.com/rcarmo/apfelstrudel
{
  pkgs,
  lib,
  config,
  ...
}:

let
  cfg = config.apfelstrudel;
  dir = ''"''${APFELSTRUDEL_DIR:-$PWD/apfelstrudel}"'';

  setup = pkgs.writeShellApplication {
    name = "apfelstrudel-setup";
    runtimeInputs = [
      pkgs.bun
      pkgs.git
    ];
    text = ''
      dir=${dir}
      [ -e "$dir/.git" ] || git clone --depth 1 https://github.com/rcarmo/apfelstrudel.git "$dir"
      [ -d "$dir/node_modules" ] || (cd "$dir" && bun install)
    '';
  };

  server = pkgs.writeShellApplication {
    name = "apfelstrudel-server";
    runtimeInputs = [
      pkgs.bun
      pkgs.gnumake
    ];
    text = ''
      cd ${dir}
      # The lmstudio provider is plain OpenAI-compatible HTTP and needs no key.
      export APFELSTRUDEL_PROVIDER="''${APFELSTRUDEL_PROVIDER:-lmstudio}"
      export APFELSTRUDEL_LMSTUDIO_HOST="''${APFELSTRUDEL_LMSTUDIO_HOST:-${config.llm.url}}"
      export APFELSTRUDEL_MODEL="''${APFELSTRUDEL_MODEL:-${config.llm.model}}"
      export PORT=${toString cfg.port}
      exec make dev
    '';
  };
in
{
  options.apfelstrudel.port = lib.mkOption {
    type = lib.types.port;
    default = 3000;
    description = "Port of the Apfelstrudel server.";
  };

  config = {
    shell.packages = [
      pkgs.bun
      pkgs.gnumake
    ];

    settings.processes = {
      apfelstrudel-setup = {
        description = "clone and install into $APFELSTRUDEL_DIR (default ./apfelstrudel)";
        command = setup;
      };
      apfelstrudel = {
        description = "editor and agent chat on http://localhost:${toString cfg.port}";
        command = server;
        depends_on.apfelstrudel-setup.condition = "process_completed_successfully";
        readiness_probe.http_get = {
          host = "127.0.0.1";
          inherit (cfg) port;
        };
      };
    };
  };
}
