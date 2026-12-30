# nix/hydra/layer.nix
# Layer for the Hydra editor — browser-based live coding visuals.
# https://hydra.ojack.xyz | https://github.com/hydra-synth/hydra
{
  pkgs,
  lib,
  config,
  ...
}:

let
  cfg = config.hydra;
  dir = ''"''${HYDRA_DIR:-$PWD/hydra}"'';

  setup = pkgs.writeShellApplication {
    name = "hydra-setup";
    runtimeInputs = [
      pkgs.nodejs_22
      pkgs.git
    ];
    text = ''
      dir=${dir}
      [ -e "$dir/.git" ] || git clone --depth 1 https://github.com/hydra-synth/hydra.git "$dir"
      [ -d "$dir/node_modules" ] || (cd "$dir" && npm install)
    '';
  };

  editor = pkgs.writeShellApplication {
    name = "hydra-editor";
    runtimeInputs = [ pkgs.nodejs_22 ];
    text = ''
      cd ${dir}
      exec npx vite . --host 127.0.0.1 --port ${toString cfg.port} --strictPort
    '';
  };
in
{
  options.hydra.port = lib.mkOption {
    type = lib.types.port;
    default = 5173;
    description = "Port of the Hydra editor dev server.";
  };

  config = {
    shell.packages = [ pkgs.nodejs_22 ];

    settings.processes = {
      hydra-setup = {
        description = "clone and install into $HYDRA_DIR (default ./hydra)";
        command = setup;
      };
      hydra = {
        description = "editor on http://localhost:${toString cfg.port}";
        command = editor;
        depends_on.hydra-setup.condition = "process_completed_successfully";
        readiness_probe.http_get = {
          host = "127.0.0.1";
          inherit (cfg) port;
          # Vite 4 answers "/" with 404 when the request has no Accept header.
          path = "/index.html";
        };
      };
    };
  };
}
