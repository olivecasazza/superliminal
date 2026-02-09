# nix/shared/pulsar-mac.nix
# Fetches the official Pulsar editor from GitHub releases.
# Uses a pinned nixpkgs revision to ensure valid build tools (7zz).
{ system }:

let
  # Pin nixpkgs to a revision where _7zz works reliably for APFS/DMG extraction
  pinnedPkgs = import (builtins.fetchTarball {
    url = "https://github.com/NixOS/nixpkgs/archive/ae67888ff7ef9dff69b3cf0cc0fbfbcd3a722abe.tar.gz";
    sha256 = "0hbf69ki28s8ss18x4qj9kpcw5afy8qfmd3gw1k6wn2lfhq5ddrz";
  }) { inherit system; };

  version = "1.130.1";
  src = pinnedPkgs.fetchurl {
    url = "https://github.com/pulsar-edit/pulsar/releases/download/v${version}/Silicon.Mac.Pulsar-${version}-arm64-mac.zip";
    sha256 = "1664c3pf3m1dgk0847jbja9yyrqp79wvlwgi7363x82avp8r4xjy";
  };
in
pinnedPkgs.runCommand "pulsar" {
  inherit version;
  nativeBuildInputs = [ pinnedPkgs.libarchive ];
  meta = with pinnedPkgs.lib; {
    description = "Pulsar Editor";
    homepage = "https://pulsar-edit.dev";
    platforms = [ "aarch64-darwin" ];
  };
} ''
  # Set locale for bsdtar
  export LANG=en_US.UTF-8

  # Unpack
  bsdtar -xf ${src}

  # Install App
  mkdir -p $out/Applications
  cp -r Pulsar.app $out/Applications/

  # Install Binaries
  mkdir -p $out/bin

  # Wrapper for pulsar CLI
  cat > $out/bin/pulsar << 'WRAPPER'
#!/usr/bin/env bash
exec "__OUT__/Applications/Pulsar.app/Contents/MacOS/Pulsar" "$@"
WRAPPER
  sed -i "s|__OUT__|$out|g" $out/bin/pulsar
  chmod +x $out/bin/pulsar

  # Wrapper for ppm
  cat > $out/bin/ppm << 'WRAPPER'
#!/usr/bin/env bash
exec "__OUT__/Applications/Pulsar.app/Contents/Resources/app/ppm/bin/ppm" "$@"
WRAPPER
  sed -i "s|__OUT__|$out|g" $out/bin/ppm
  chmod +x $out/bin/ppm
''
