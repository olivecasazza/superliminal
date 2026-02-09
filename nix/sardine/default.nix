# nix/sardine/default.nix
# Dev shell for Sardine — Python live coding music library.
# https://sardine.raphaelforment.fr | https://github.com/Bubobubobubobubo/sardine
#
# Uses pyenv for Python version management. Auto-installs Python 3.11
# and Sardine on first entry.
{ pkgs, shared }:

let
  pythonVersion = "3.11.11";
in
pkgs.mkShell {
  name = "sardine";

  packages = with pkgs; [
    # Python version manager
    pyenv

    # Build deps pyenv needs to compile Python
    zlib
    readline
    bzip2
    openssl
    sqlite
    xz
    libffi
    ncurses
  ] ++ shared.packages;

  shellHook = ''
    ${shared.shellHook}
    export SARDINE_DIR="''${SARDINE_DIR:-$PWD/sardine}"

    # pyenv setup
    export PYENV_ROOT="''${PYENV_ROOT:-$HOME/.pyenv}"
    export PATH="$PYENV_ROOT/bin:$PYENV_ROOT/shims:$PATH"
    eval "$(pyenv init -)"

    echo "🐟 Sardine dev shell (pyenv)"
    echo ""

    # Auto-install Python if needed
    if ! pyenv versions --bare 2>/dev/null | grep -q '${pythonVersion}'; then
      echo "   📦 Installing Python ${pythonVersion} via pyenv (first time only)..."
      pyenv install ${pythonVersion}
    fi

    # Set local python version
    if [ ! -f "$PWD/.python-version" ]; then
      pyenv local ${pythonVersion}
    fi

    echo "   Python $(python3 --version 2>&1)"

    # Auto-install Sardine if the repo exists and sardine isn't installed
    if [ -d "$SARDINE_DIR" ] && ! python3 -c "import sardine" 2>/dev/null; then
      echo "   📦 Installing Sardine..."
      (cd "$SARDINE_DIR" && pip install -e . 2>&1 | tail -1)
    fi

    echo ""
    echo "   Ready — run: sardine"
    echo ""
  '';
}
