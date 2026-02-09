// nix/tidal/install-superdirt.scd
// One-time install script for SuperDirt quarks.
// Run automatically by the tidal shell if SuperDirt is not found.
(
Quarks.install("SuperDirt");
Quarks.install("Vowel");
"*** SuperDirt quarks installed. Restart sclang to use. ***".postln;
0.exit;
)
