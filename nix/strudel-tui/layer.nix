# nix/strudel-tui/layer.nix
# Layer for strudel-tui — terminal Strudel live coding with an agent chat.
# https://github.com/thedavidweng/strudel-tui
{
  pkgs,
  lib,
  config,
  ...
}:

let
  dir = ''"''${STRUDEL_TUI_DIR:-$PWD/strudel-tui}"'';

  setup = pkgs.writeShellApplication {
    name = "strudel-tui-setup";
    runtimeInputs = [
      pkgs.bun
      pkgs.git
    ];
    text = ''
      dir=${dir}
      [ -e "$dir/.git" ] || git clone --depth 1 https://github.com/thedavidweng/strudel-tui.git "$dir"
      [ -d "$dir/node_modules" ] || (cd "$dir" && bun install)
    '';
  };

  tui = pkgs.writeShellApplication {
    name = "strudel-tui";
    runtimeInputs = [ pkgs.bun ];
    text = ''
      ${lib.getExe setup}
      cd ${dir}
      # The agent stays in keyword mode unless a key is set; the local endpoint ignores its value.
      export OPENAI_BASE_URL="''${OPENAI_BASE_URL:-${config.llm.url}}"
      export OPENAI_API_KEY="''${OPENAI_API_KEY:-local}"
      # Upstream reads the model from a flag only.
      exec bun start --model "''${STRUDEL_TUI_MODEL:-${config.llm.model}}" "$@"
    '';
  };
in
{
  shell.packages = [
    pkgs.bun
    tui
  ];

  settings.processes = {
    strudel-tui-setup = {
      description = "clone and install into $STRUDEL_TUI_DIR (default ./strudel-tui)";
      command = setup;
    };
    # process-compose exits once only is_foreground processes remain, and with
    # --keep-project "down" leaves the dashboard open.
    strudel-tui-idle = {
      description = "keeps the stack open for the terminal UI";
      command = "exec ${pkgs.coreutils}/bin/sleep infinity";
    };
    strudel-tui = {
      description = "terminal UI: F7 in the dashboard, or 'strudel-tui' in the shell";
      command = tui;
      is_foreground = true;
    };
  };
}
