// One audio player per window. It lives outside React so music continues when the
// Jam tab or page is hidden, and several open views share the same sound.
import { analyzeAudio, type AudioFeatures } from "./audio";

// The npm ESM build resolves its worklets through import.meta.url, which the
// plugin bundler does not copy, so the pinned UMD build is loaded with SRI.
const STRUDEL_SRC = "https://unpkg.com/@strudel/web@1.2.5";
const STRUDEL_SRI = "sha384-+ta8QlcEMbUi0Gycvj7KQKYP7Xt8JC3BwdhaojuF5Pez+WZEdIAbaZzAwawkRqc9";
const SAMPLES = "github:tidalcycles/dirt-samples";
const EXCHANGE_URL = "/api/v1/plugins/strudel-jam/http/player";
const HEARD_URL = "/api/v1/plugins/strudel-jam/http/heard";
const MAX_CAPTURE_SECONDS = 20;
const EXCHANGE_MS = 1_000;
/** Evaluate this long before the scheduler queues the next cycle, so a tempo change lands close to the swap. */
const SWAP_LEAD_SECONDS = 0.15;

export const MACRO_DEFAULT = 0.5;

interface Pattern {
  filterHaps(keep: (hap: { whole?: { begin: unknown } }) => boolean): Pattern;
}
interface Repl {
  evaluate(code: string, autostart?: boolean): Promise<unknown>;
  stop(): void;
  /** Fields of Strudel's Cyclist, stable because the build is pinned. Events before cycle `lastEnd` are already queued. */
  scheduler: {
    cps: number;
    lastEnd: number;
    latency: number;
    num_cycles_at_cps_change: number;
    seconds_at_cps_change: number;
  };
  state: { evalError?: { message: string } };
}
type StrudelWindow = Window & {
  initStrudel?: (options: { prebake: () => unknown; editPattern: (next: Pattern) => Pattern }) => Promise<Repl>;
  samples?: (source: string) => Promise<unknown>;
  strudel?: {
    signal(read: () => number): unknown;
    stack(...patterns: Pattern[]): Pattern;
    getAudioContext(): AudioContext;
    initializeAudioOutput(): void;
  };
  macro?: (name: unknown) => unknown;
};

export interface PlaybackReport {
  version: string | null;
  playing: boolean;
  error: string | null;
}
/** What the server wants played: the head, or the proposal being auditioned. */
export interface PlayerTarget {
  version: string;
  code: string;
  macros: Record<string, number>;
  /** A pending request to record and analyze the output, repeated until answered. */
  listen: { id: string; cycles: number } | null;
}
export type Heard = { id: string } & (
  | { ok: true; version: string; features: AudioFeatures }
  | { ok: false; message: string }
);

/** Records stereo frames from an exact context time, then posts them once. */
const CAPTURE_PROCESSOR = `registerProcessor("strudel-jam-capture", class extends AudioWorkletProcessor {
  constructor({ processorOptions: { startTime, frames } }) {
    super();
    this.startFrame = Math.round(startTime * sampleRate);
    this.left = new Float32Array(frames);
    this.right = new Float32Array(frames);
  }
  process([input]) {
    const length = this.left.length;
    const offset = currentFrame - this.startFrame;
    for (let i = 0; i < 128 && input.length > 0; i++) {
      const at = offset + i;
      if (at < 0 || at >= length) continue;
      this.left[at] = input[0][i];
      this.right[at] = (input[1] ?? input[0])[i];
    }
    if (offset + 128 < length) return true;
    this.port.postMessage([this.left, this.right], [this.left.buffer, this.right.buffer]);
    return false;
  }
});`;

let output: AudioNode | undefined;

// Strudel keeps its output node private. Creating it is synchronous, so connect()
// is wrapped only for that call to see which node reaches the speakers.
async function prepareCapture(engine: NonNullable<StrudelWindow["strudel"]>): Promise<void> {
  const context = engine.getAudioContext();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    if (args[0] === context.destination) output = this;
    return Reflect.apply(connect, this, args);
  } as typeof connect;
  try {
    engine.initializeAudioOutput();
  } finally {
    AudioNode.prototype.connect = connect;
  }
  const url = URL.createObjectURL(new Blob([CAPTURE_PROCESSOR], { type: "text/javascript" }));
  await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
}

let macros: Readonly<Record<string, number>> = {};
let replPromise: Promise<Repl> | undefined;

function loadStrudel(): Promise<Repl> {
  if (replPromise !== undefined) return replPromise;
  const { promise, resolve, reject } = Promise.withResolvers<Repl>();
  replPromise = promise;
  const target = window as StrudelWindow;
  const script = document.createElement("script");
  script.src = STRUDEL_SRC;
  script.integrity = STRUDEL_SRI;
  script.crossOrigin = "anonymous";
  script.onload = () => {
    target.macro = (name) => {
      if (typeof name !== "string") throw new Error("macro() takes a single-quoted name");
      return target.strudel!.signal(() => macros[name] ?? MACRO_DEFAULT);
    };
    const prebake = () => Promise.all([target.samples!(SAMPLES), prepareCapture(target.strudel!)]);
    target.initStrudel!({ prebake, editPattern: spliceAtBoundary }).then(resolve, reject);
  };
  script.onerror = () => {
    replPromise = undefined;
    reject(new Error("Could not load the Strudel audio engine"));
  };
  document.head.append(script);
  return promise;
}

/** The pattern that sounds from cycle `from`; `scheduled` also holds its predecessor up to there. */
let live: { from: number; pattern: Pattern; scheduled: Pattern } | null = null;

/** Strudel hands over each evaluated pattern here. The old one plays up to the next unqueued cycle, the new one after. */
function spliceAtBoundary(next: Pattern): Pattern {
  if (live === null || repl === null) {
    live = { from: 0, pattern: next, scheduled: next };
    return next;
  }
  const { lastEnd } = repl.scheduler;
  const previous = lastEnd < live.from ? live.scheduled : live.pattern;
  const from = Math.ceil(lastEnd);
  const scheduled = (window as StrudelWindow).strudel!.stack(
    previous.filterHaps((hap) => hap.whole !== undefined && Number(hap.whole.begin) < from),
    next.filterHaps((hap) => hap.whole !== undefined && Number(hap.whole.begin) >= from),
  );
  live = { from, pattern: next, scheduled };
  return scheduled;
}

let repl: Repl | null = null;
let ticket = 0;
/** Version last asked for; null until something has played since the last start. */
let requested: string | null = null;
let lastGood: string | null = null;
let state: { playing: boolean; error: string | null } = { playing: false, error: null };
let playbackError: string | null = null;
let timer: number | undefined;
const listeners = new Set<() => void>();

function update(next: typeof state): void {
  state = next;
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function snapshot() {
  return state;
}

/** Report playback and follow the server's target. Failures keep the music going; the next tick retries. */
export async function exchange(): Promise<void> {
  const report: PlaybackReport = { version: lastGood, playing: state.playing, error: playbackError };
  try {
    const response = await fetch(EXCHANGE_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    });
    if (!response.ok) return;
    const target: PlayerTarget = await response.json();
    macros = target.macros;
    void sync(target.version, target.code);
    if (target.listen !== null) void listen(target.listen, target.version);
  } catch {
    return;
  }
}

let listening = false;

async function listen({ id, cycles }: { id: string; cycles: number }, version: string): Promise<void> {
  // A swap to this version may still be waiting for its cycle; the server repeats the request.
  const settled = lastGood === version || (requested === version && playbackError !== null);
  if (listening || !state.playing || repl === null || live === null || !settled) return;
  // Before the first query past the swap, the scheduler's clock still describes the old tempo.
  if (repl.scheduler.lastEnd <= live.from) return;
  listening = true;
  let heard: Heard;
  try {
    // The first cycle after a swap still holds the ring-out of the previous pattern.
    heard = { id, ok: true, ...(await capture(repl, cycles, live.from + 1)) };
  } catch (cause) {
    heard = { id, ok: false, message: cause instanceof Error ? cause.message : String(cause) };
  }
  listening = false;
  await fetch(HEARD_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(heard),
  }).catch(() => undefined);
}

async function capture(
  { scheduler }: Repl,
  cycles: number,
  earliestCycle: number,
): Promise<{ version: string; features: AudioFeatures }> {
  if (output === undefined || lastGood === null) throw new Error("Nothing is playing");
  const version = lastGood;
  const seconds = cycles / scheduler.cps;
  if (seconds > MAX_CAPTURE_SECONDS) {
    throw new Error(`${cycles} cycles last ${Math.round(seconds)}s; the limit is ${MAX_CAPTURE_SECONDS}s`);
  }
  const context = output.context;
  const firstCycle = Math.max(earliestCycle, Math.ceil(scheduler.lastEnd));
  const node = new AudioWorkletNode(context, "strudel-jam-capture", {
    numberOfOutputs: 0,
    channelCount: 2,
    channelCountMode: "explicit",
    processorOptions: {
      startTime:
        (firstCycle - scheduler.num_cycles_at_cps_change) / scheduler.cps +
        scheduler.seconds_at_cps_change +
        scheduler.latency,
      frames: Math.round(seconds * context.sampleRate),
    },
  });
  const { promise, resolve } = Promise.withResolvers<[Float32Array, Float32Array]>();
  node.port.onmessage = (event: MessageEvent<[Float32Array, Float32Array]>) => resolve(event.data);
  output.connect(node);
  const [left, right] = await promise;
  output.disconnect(node);
  if (!state.playing || lastGood !== version) throw new Error("Playback changed while listening; listen again");
  return { version, features: analyzeAudio(left, right, context.sampleRate, cycles) };
}

export async function start(): Promise<void> {
  try {
    repl = await loadStrudel();
    update({ playing: true, error: null });
    timer ??= window.setInterval(() => void exchange(), EXCHANGE_MS);
    void exchange();
  } catch (cause) {
    update({ playing: false, error: cause instanceof Error ? cause.message : String(cause) });
  }
}

export function stop(): void {
  if (!state.playing) return;
  clearInterval(timer);
  timer = undefined;
  ticket++;
  requested = null;
  playbackError = null;
  live = null;
  repl?.stop();
  update({ playing: false, error: null });
  void exchange();
}

/** Play `version` from the next cycle. Code that fails leaves the previous pattern playing. */
async function sync(version: string, code: string): Promise<void> {
  if (!state.playing || repl === null || requested === version) return;
  const quantize = requested !== null;
  requested = version;
  const mine = ++ticket;
  if (quantize) {
    const { lastEnd, cps } = repl.scheduler;
    const wait = ((Math.ceil(lastEnd) - lastEnd) / cps - SWAP_LEAD_SECONDS) * 1000;
    if (wait > 0) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, wait);
      await promise;
    }
    if (ticket !== mine) return;
  }
  await repl.evaluate(code, true);
  playbackError = repl.state.evalError?.message ?? null;
  if (playbackError === null) lastGood = version;
  void exchange();
}
