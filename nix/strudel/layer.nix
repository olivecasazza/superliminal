# nix/strudel/layer.nix
# Layer for the Strudel REPL dev server.
# https://strudel.cc | https://codeberg.org/uzu/strudel
{
  pkgs,
  lib,
  config,
  ...
}:

let
  cfg = config.strudel;
  toolchain = [
    pkgs.nodejs_22
    pkgs.pnpm
  ];
  dir = ''"''${STRUDEL_DIR:-$PWD/strudel}"'';

  setup = pkgs.writeShellApplication {
    name = "strudel-setup";
    runtimeInputs = toolchain ++ [ pkgs.git ];
    text = ''
      dir=${dir}
      [ -e "$dir/.git" ] || git clone https://codeberg.org/uzu/strudel.git "$dir"
      [ -d "$dir/node_modules" ] || (cd "$dir" && pnpm install)
    '';
  };

  repl = pkgs.writeShellApplication {
    name = "strudel-repl";
    runtimeInputs = toolchain;
    text = ''
      cd ${dir}
      pnpm run prestart
      cd website
      exec pnpm exec astro dev --host 127.0.0.1 --port ${toString cfg.port}
    '';
  };
in
{
  options.strudel.port = lib.mkOption {
    type = lib.types.port;
    default = 4321;
    description = "Port of the Strudel REPL dev server.";
  };

  config = {
    shell.packages = toolchain;

    settings.processes = {
      strudel-setup = {
        description = "clone and install into $STRUDEL_DIR (default ./strudel)";
        command = setup;
      };
      strudel = {
        description = "REPL on http://localhost:${toString cfg.port}";
        command = repl;
        depends_on.strudel-setup.condition = "process_completed_successfully";
        readiness_probe.http_get = {
          host = "127.0.0.1";
          inherit (cfg) port;
        };
      };
    };
  };
}
