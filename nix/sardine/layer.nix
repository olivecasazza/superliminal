# nix/sardine/layer.nix
# Layer for Sardine — Python live coding music library.
# https://sardine.raphaelforment.fr | https://github.com/Bubobubobubobubo/sardine
{ pkgs, lib, ... }:

let
  python = pkgs.python311;
  dir = ''"''${SARDINE_DIR:-$PWD/sardine}"'';
  venv = ''"''${SARDINE_VENV:-$PWD/.venvs/sardine}"'';

  setup = pkgs.writeShellApplication {
    name = "sardine-setup";
    runtimeInputs = [
      python
      pkgs.git
    ];
    text = ''
      dir=${dir}
      venv=${venv}
      [ -e "$dir/pyproject.toml" ] || git clone https://github.com/Bubobubobubobubo/sardine.git "$dir"
      # -x is false for a venv whose interpreter was garbage-collected from the store.
      [ -x "$venv/bin/python" ] || python3.11 -m venv "$venv"
      [ -x "$venv/bin/sardine" ] || "$venv/bin/pip" install -e "$dir"
    '';
  };

  repl = pkgs.writeShellApplication {
    name = "sardine";
    text = ''
      ${lib.getExe setup}
      exec ${venv}/bin/sardine "$@"
    '';
  };
in
{
  shell.packages = [
    python
    repl
  ];

  settings.processes = {
    sardine-setup = {
      description = "create $SARDINE_VENV (default ./.venvs/sardine) and install ./sardine into it";
      command = setup;
    };
    # process-compose exits once only is_foreground processes remain, and with
    # --keep-project "down" leaves the dashboard open.
    sardine-idle = {
      description = "keeps the stack open for the REPL";
      command = "exec ${pkgs.coreutils}/bin/sleep infinity";
    };
    sardine = {
      description = "Sardine REPL: F7 in the dashboard, or 'sardine' in the shell";
      command = repl;
      is_foreground = true;
    };
  };
}
