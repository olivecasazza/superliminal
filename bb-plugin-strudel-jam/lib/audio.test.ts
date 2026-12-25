import { describe, expect, it } from "vitest";
import { analyzeAudio, type Band } from "./audio";

const RATE = 48_000;
const dbfs = (db: number) => 10 ** (db / 20);

function signal(seconds: number, sample: (time: number) => number, rate = RATE): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => sample(i / rate));
}
const sine = (hz: number, db: number, seconds = 4, rate = RATE) =>
  signal(seconds, (t) => dbfs(db) * Math.sin(2 * Math.PI * hz * t), rate);

describe("loudness", () => {
  // BS.1770 calibration: a 997 Hz sine at X dBFS in both channels measures X LUFS.
  it.each([
    [-20, 48_000],
    [-6, 48_000],
    [-20, 44_100],
  ])("measures a stereo 997 Hz tone at %d dBFS (%d Hz) as the same LUFS", (db, rate) => {
    const tone = sine(997, db, 4, rate);
    expect(analyzeAudio(tone, tone, rate, 1).loudnessLufs).toBeCloseTo(db, 1);
  });

  it("weights deep bass as quieter than mids at equal level", () => {
    const low = sine(30, -12);
    const mid = sine(997, -12);
    expect(analyzeAudio(low, low, RATE, 1).loudnessLufs!).toBeLessThan(analyzeAudio(mid, mid, RATE, 1).loudnessLufs! - 5);
  });

  it("gates silence so a half-empty capture is not reported 3 dB quieter", () => {
    const half = signal(8, (t) => (t < 4 ? dbfs(-20) * Math.sin(2 * Math.PI * 997 * t) : 0));
    expect(analyzeAudio(half, half, RATE, 1).loudnessLufs).toBeCloseTo(-20, 0);
  });
});

describe("spectrum", () => {
  it.each<[number, Band]>([
    [45, "sub"],
    [120, "bass"],
    [350, "lowMid"],
    [1_000, "mid"],
    [3_500, "presence"],
    [10_000, "air"],
  ])("puts a %d Hz tone in %s", (hz, band) => {
    const tone = sine(hz, -12);
    const features = analyzeAudio(tone, tone, RATE, 1);
    expect(features.bands[band]).toBeGreaterThan(95);
    expect(Math.abs(features.centroidHz - hz)).toBeLessThan(15);
  });
});

describe("levels", () => {
  it("counts clipping only when samples reach full scale", () => {
    const hot = signal(1, (t) => Math.max(-1, Math.min(1, 2 * Math.sin(2 * Math.PI * 100 * t))));
    const safe = sine(100, -1, 1);
    expect(analyzeAudio(hot, hot, RATE, 1).clippedSamples).toBeGreaterThan(0);
    expect(analyzeAudio(safe, safe, RATE, 1)).toMatchObject({ clippedSamples: 0, peakDb: -1, crestDb: 3 });
  });

  it("separates mono from wide signals", () => {
    const left = sine(500, -12);
    const silent = new Float32Array(left.length);
    expect(analyzeAudio(left, left, RATE, 1).width).toBe(0);
    expect(analyzeAudio(left, silent, RATE, 1).width).toBe(1);
  });

  it("reports silence without NaN or a loudness", () => {
    const silent = new Float32Array(RATE);
    const features = analyzeAudio(silent, silent, RATE, 1);
    expect(features.loudnessLufs).toBeNull();
    expect(JSON.stringify(features)).not.toContain("NaN");
    expect(features.steps.every((step) => step === -90)).toBe(true);
  });
});

it("averages steps over cycles at their position in the cycle", () => {
  // Two 2 s cycles with a burst on steps 0 and 8 of each.
  const bursts = signal(4, (t) => {
    const step = Math.floor(((t % 2) / 2) * 16);
    return step === 0 || step === 8 ? 0.5 * Math.sin(2 * Math.PI * 200 * t) : 0;
  });
  const { steps } = analyzeAudio(bursts, bursts, RATE, 2);
  expect(steps.flatMap((level, step) => (level > -20 ? [step] : []))).toEqual([0, 8]);
});
