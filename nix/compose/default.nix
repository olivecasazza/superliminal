# nix/compose/default.nix
# Stacks process-compose layers into one command and its dev shell.
# Layer contract: AGENTS.md.
{
  pkgs,
  shared,
  rust,
  python,
  process-compose-flake,
}:

let
  inherit (pkgs) lib;
  pc = import process-compose-flake.lib { inherit pkgs; };

  contract =
    { name, ... }:
    {
      options.shell.packages = lib.mkOption {
        type = lib.types.listOf lib.types.package;
        default = [ ];
        description = "Packages the layer adds to the stack's dev shell.";
      };

      options.llm = {
        url = lib.mkOption {
          type = lib.types.str;
          default = "http://127.0.0.1:8100/v1";
          description = "Base URL of the OpenAI-compatible endpoint agent layers talk to.";
        };
        model = lib.mkOption {
          type = lib.types.str;
          default = "qwen4-35b-a3b";
          description = "Model agent layers request from llm.url.";
        };
      };

      config = {
        _module.args = { inherit rust python; };
        # One control socket per stack; the default TCP port 8080 collides between stacks.
        cli.options.unix-socket = lib.mkDefault "/tmp/superliminal-${name}.sock";
      };
    };
in
{ name, layers }:

let
  command = "${name}-stack";
  inherit
    (pc.evalModules {
      name = command;
      modules = [ contract ] ++ layers;
    })
    config
    ;
  package = config.outputs.package;
  say = line: "echo ${lib.escapeShellArg line}";
  describe =
    proc: settings:
    say "   ${proc}${lib.optionalString (settings.description != null) " — ${settings.description}"}";
in
{
  inherit package;

  shell = pkgs.mkShell {
    inherit name;
    packages = [ package ] ++ config.shell.packages ++ shared.packages;

    shellHook = ''
      ${shared.shellHook}
      ${say "🧱 ${name} stack — '${command}' starts it, '${command} down' stops it"}
      ${lib.concatStringsSep "\n" (lib.mapAttrsToList describe config.settings.processes)}
      echo ""
    '';
  };
}
