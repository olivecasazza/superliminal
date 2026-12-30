# nix/shared/supercollider-mac.nix
# Fetches the official SuperCollider macOS universal binary from GitHub releases.
# Creates a wrapper script for sclang that uses a writable local config file,
# so quarks/samples can be installed without trying to write to the Nix store.
{ pkgs }:

let
  version = "3.14.1";
  src = pkgs.fetchurl {
    url = "https://github.com/supercollider/supercollider/releases/download/Version-${version}/SuperCollider-${version}-macOS-universal.dmg";
    sha256 = "sha256-7SZLMnUtJ/yG5QbdCn6zbefBnrznPD/fLtVRT4xz8C4=";
  };
in
pkgs.stdenv.mkDerivation {
  pname = "supercollider";
  inherit version src;

  nativeBuildInputs = [ pkgs.undmg ];

  sourceRoot = ".";

  installPhase = ''
    mkdir -p $out/Applications
    cp -r SuperCollider.app $out/Applications/

    mkdir -p $out/bin $out/share/supercollider

    # Store the template config alongside the derivation
    cat > $out/share/supercollider/sclang_conf_template.yaml << EOF
includePaths:
  - $out/Applications/SuperCollider.app/Contents/Resources/SCClassLibrary
  - $out/Applications/SuperCollider.app/Contents/Resources/HelpSource
  - ~/Library/Application Support/SuperCollider/downloaded-quarks
  - ~/Library/Application Support/SuperCollider/Extensions
excludePaths: []
postInlineWarnings: false
EOF

    # sclang wrapper — copies config to writable location on first run
    cat > $out/bin/sclang << 'WRAPPER'
#!/usr/bin/env bash
SCLANG_CONF="$HOME/.config/SuperCollider/sclang_conf.yaml"
SCLANG_CONF_DIR="$(dirname "$SCLANG_CONF")"
TEMPLATE="__OUT__/share/supercollider/sclang_conf_template.yaml"

# Quarks.install writes to this file; a plain cp keeps the store's read-only mode.
if [ ! -w "$SCLANG_CONF" ]; then
    mkdir -p "$SCLANG_CONF_DIR"
    install -m 644 "$TEMPLATE" "$SCLANG_CONF"
fi

exec __OUT__/Applications/SuperCollider.app/Contents/MacOS/sclang -l "$SCLANG_CONF" "$@"
WRAPPER
    substituteInPlace $out/bin/sclang --replace '__OUT__' "$out"
    chmod +x $out/bin/sclang

    # scsynth — direct symlink
    ln -s $out/Applications/SuperCollider.app/Contents/Resources/scsynth $out/bin/scsynth
  '';

  meta = with pkgs.lib; {
    description = "SuperCollider audio synthesis platform";
    homepage = "https://supercollider.github.io";
    license = licenses.gpl3Plus;
    platforms = [ "aarch64-darwin" "x86_64-darwin" ];
  };
}
