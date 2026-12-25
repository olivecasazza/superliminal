// Turns captured output into the few numbers an agent needs to judge a mix.

export const BANDS = {
  sub: [20, 60],
  bass: [60, 250],
  lowMid: [250, 500],
  mid: [500, 2_000],
  presence: [2_000, 6_000],
  air: [6_000, 20_000],
} as const;
export type Band = keyof typeof BANDS;

export const STEPS = 16;
const FFT_SIZE = 4_096;
const SILENCE_DB = -90;

export interface AudioFeatures {
  seconds: number;
  /** Integrated loudness (ITU-R BS.1770); null when the capture is silent. */
  loudnessLufs: number | null;
  peakDb: number;
  /** Samples at or beyond full scale; anything above 0 is audible distortion. */
  clippedSamples: number;
  /** Peak minus RMS: low is dense or squashed, high is sparse or punchy. */
  crestDb: number;
  /** Share of energy per frequency band, in percent. */
  bands: Record<Band, number>;
  centroidHz: number;
  /** 0 is mono, 1 is as much side as mid signal. */
  width: number;
  /** RMS level in dB of each 1/16 of the cycle, averaged over the captured cycles. */
  steps: number[];
}

function round(value: number, digits = 1): number {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function decibels(power: number): number {
  return power <= 0 ? SILENCE_DB : Math.max(SILENCE_DB, 10 * Math.log10(power));
}

type Biquad = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** BS.1770 K-weighting (high shelf, then high pass) for any sample rate. */
function kWeighting(sampleRate: number): Biquad[] {
  const shelfK = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  const shelfQ = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20);
  const vb = vh ** 0.4996667741545416;
  const shelfA0 = 1 + shelfK / shelfQ + shelfK ** 2;
  const passK = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  const passQ = 0.5003270373238773;
  const passA0 = 1 + passK / passQ + passK ** 2;
  return [
    [
      (vh + (vb * shelfK) / shelfQ + shelfK ** 2) / shelfA0,
      (2 * (shelfK ** 2 - vh)) / shelfA0,
      (vh - (vb * shelfK) / shelfQ + shelfK ** 2) / shelfA0,
      (2 * (shelfK ** 2 - 1)) / shelfA0,
      (1 - shelfK / shelfQ + shelfK ** 2) / shelfA0,
    ],
    [1, -2, 1, (2 * (passK ** 2 - 1)) / passA0, (1 - passK / passQ + passK ** 2) / passA0],
  ];
}

function applyBiquad(input: Float32Array, [b0, b1, b2, a1, a2]: Biquad): Float32Array {
  const output = new Float32Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i]!;
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    output[i] = y;
  }
  return output;
}

/** Integrated loudness: 400 ms blocks, 75% overlap, gated at -70 LUFS and 10 LU below the mean. */
function loudness(channels: Float32Array[], sampleRate: number): number | null {
  const filters = kWeighting(sampleRate);
  const weighted = channels.map((channel) => filters.reduce(applyBiquad, channel));
  const size = Math.round(sampleRate * 0.4);
  const powers: number[] = [];
  for (let start = 0; start + size <= weighted[0]!.length; start += Math.round(size / 4)) {
    let power = 0;
    for (const channel of weighted) {
      for (let i = start; i < start + size; i++) power += channel[i]! ** 2 / size;
    }
    powers.push(power);
  }
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const audible = powers.filter((power) => power > 0 && lufs(power) > -70);
  if (audible.length === 0) return null;
  const threshold = lufs(mean(audible)) - 10;
  return round(lufs(mean(audible.filter((power) => lufs(power) > threshold))));
}

/** In-place radix-2 FFT; both arrays must have the same power-of-two length. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    for (let k = 0; k < half; k++) {
      const angle = (-2 * Math.PI * k) / size;
      const wr = Math.cos(angle);
      const wi = Math.sin(angle);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const tr = re[b]! * wr - im[b]! * wi;
        const ti = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a] = re[a]! + tr;
        im[a] = im[a]! + ti;
      }
    }
  }
}

/** Mean power per FFT bin, Hann-windowed with 50% overlap. */
function spectrum(mono: Float32Array): Float64Array {
  const power = new Float64Array(FFT_SIZE / 2);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  for (let start = 0; start + FFT_SIZE <= mono.length; start += FFT_SIZE / 2) {
    im.fill(0);
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = mono[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
    }
    fft(re, im);
    for (let bin = 0; bin < power.length; bin++) power[bin]! += re[bin]! ** 2 + im[bin]! ** 2;
  }
  return power;
}

/** Analyze a stereo capture that starts on a cycle boundary and spans `cycles` whole cycles. */
export function analyzeAudio(left: Float32Array, right: Float32Array, sampleRate: number, cycles: number): AudioFeatures {
  const length = left.length;
  const mid = new Float32Array(length);
  const stepPower = new Array<number>(STEPS).fill(0);
  let peak = 0, clippedSamples = 0, midPower = 0, sidePower = 0, power = 0;
  for (let i = 0; i < length; i++) {
    const l = left[i]!;
    const r = right[i]!;
    const level = Math.max(Math.abs(l), Math.abs(r));
    if (level > peak) peak = level;
    if (level >= 1) clippedSamples++;
    mid[i] = (l + r) / 2;
    midPower += mid[i]! ** 2;
    sidePower += ((l - r) / 2) ** 2;
    const mean = (l * l + r * r) / 2;
    power += mean;
    stepPower[Math.floor((i / length) * cycles * STEPS) % STEPS]! += mean;
  }

  const bins = spectrum(mid);
  const hzPerBin = sampleRate / FFT_SIZE;
  const bands: Record<Band, number> = { sub: 0, bass: 0, lowMid: 0, mid: 0, presence: 0, air: 0 };
  let total = 0, weighted = 0;
  for (let bin = 1; bin < bins.length; bin++) {
    const hz = bin * hzPerBin;
    for (const band of Object.keys(BANDS) as Band[]) {
      const [low, high] = BANDS[band];
      if (hz >= low && hz < high) {
        bands[band] += bins[bin]!;
        total += bins[bin]!;
        weighted += bins[bin]! * hz;
      }
    }
  }
  for (const band of Object.keys(bands) as Band[]) bands[band] = total === 0 ? 0 : round((100 * bands[band]) / total);

  const peakDb = decibels(peak ** 2);
  return {
    seconds: round(length / sampleRate, 2),
    loudnessLufs: loudness([left, right], sampleRate),
    peakDb: round(peakDb),
    clippedSamples,
    crestDb: round(peakDb - decibels(power / length)),
    bands,
    centroidHz: total === 0 ? 0 : Math.round(weighted / total),
    width: midPower + sidePower === 0 ? 0 : round(Math.sqrt(sidePower / Math.max(midPower, 1e-12)), 2),
    steps: stepPower.map((sum) => Math.round(decibels((sum * STEPS) / length))),
  };
}
