// One audio player per window. It lives outside React so music continues when the
// Jam tab or page is hidden, and several open views share the same sound.

// The npm ESM build resolves its worklets through import.meta.url, which the
// plugin bundler does not copy, so the pinned UMD build is loaded with SRI.
const STRUDEL_SRC = "https://unpkg.com/@strudel/web@1.2.5";
const STRUDEL_SRI = "sha384-+ta8QlcEMbUi0Gycvj7KQKYP7Xt8JC3BwdhaojuF5Pez+WZEdIAbaZzAwawkRqc9";
const SAMPLES = "github:tidalcycles/dirt-samples";
const EXCHANGE_URL = "/api/v1/plugins/strudel-jam/http/player";
const EXCHANGE_MS = 1_000;
/** Swap this long before the cycle boundary so the new pattern is queried in time. */
const SWAP_LEAD_SECONDS = 0.05;

export const MACRO_DEFAULT = 0.5;

interface Repl {
  evaluate(code: string, autostart?: boolean): Promise<unknown>;
  stop(): void;
  scheduler: { now(): number; cps: number };
  state: { evalError?: { message: string } };
}
type StrudelWindow = Window & {
  initStrudel?: (options: { prebake: () => unknown }) => Promise<Repl>;
  samples?: (source: string) => Promise<unknown>;
  strudel?: { signal(read: () => number): unknown };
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
    target.initStrudel!({ prebake: () => target.samples!(SAMPLES) }).then(resolve, reject);
  };
  script.onerror = () => {
    replPromise = undefined;
    reject(new Error("Could not load the Strudel audio engine"));
  };
  document.head.append(script);
  return promise;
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
  } catch {
    return;
  }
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
    const now = repl.scheduler.now();
    const wait = ((Math.ceil(now) - now) / repl.scheduler.cps - SWAP_LEAD_SECONDS) * 1000;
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
