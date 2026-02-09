// nix/tidal/boot-superdirt.scd
// Auto-boot SuperDirt with enough memory for live coding.
// Samples should already be downloaded via the shell hook (git clone).
(
s.options.memSize = 65536;  // 64MB RT memory (default 8MB is too small)
s.options.numBuffers = 1024 * 256;
s.options.maxNodes = 1024 * 32;

s.waitForBoot {
    ~dirt = SuperDirt(2, s);

    // Load sound files — SuperDirt looks in downloaded-quarks/Dirt-Samples by default
    // Also explicitly add the path in case it's not auto-discovered
    ~samplesPath = Platform.userAppSupportDir +/+ "downloaded-quarks" +/+ "Dirt-Samples";
    if(File.exists(~samplesPath)) {
        ~dirt.loadSoundFiles(~samplesPath +/+ "*");
    } {
        ~dirt.loadSoundFiles;
    };

    s.sync;
    ~dirt.start(57120, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    "*** SuperDirt is running on port 57120 ***".postln;
};
)
