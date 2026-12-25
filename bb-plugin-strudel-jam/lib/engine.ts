// Headless Strudel evaluation and symbolic analysis. Pattern code runs in a
// worker thread: it can loop forever, and evalScope adds hundreds of globals,
// neither of which the bb server process can tolerate. The worker bounds time
// and memory; it is not a security sandbox.
import { isMainThread, parentPort, Worker, workerData, type MessagePort } from "node:worker_threads";
import type * as StrudelCore from "@strudel/core";

export const MAX_CODE_CHARS = 20_000;
export const MAX_HAPS_RETURNED = 256;
/** Patterns denser than this per query are rejected after the query returns. */
export const MAX_HAPS_QUERIED = 20_000;
export const EVAL_TIMEOUT_MS = 3_000;
const STARTUP_TIMEOUT_MS = 10_000;
const WORKER_HEAP_MB = 512;
const WORKER_ROLE = "strudel-jam-engine";

export interface EngineError {
  message: string;
  line?: number;
  col?: number;
}

export type EngineFailure = { ok: false; error: EngineError };

export interface HapView {
  start: number;
  end: number;
  value: Record<string, unknown>;
}

export interface QueryResult {
  total: number;
  haps: HapView[];
  truncated: boolean;
}

type Hap = StrudelHap;
type StrudelPattern = { queryArc(begin: number, end: number): Hap[] };

type Evaluated =
  | { ok: true; pattern: StrudelPattern; cps: number }
  | { ok: false; error: EngineError };

let core: typeof StrudelCore;
let transpiler: unknown;

// The panel's audio build defines these; headless they only have to not throw.
const PANEL_FUNCTIONS = ["samples", "aliasBank"];
const PANEL_METHODS = [
  "pianoroll", "punchcard", "wordfall", "spiral", "pitchwheel", "scope", "tscope", "fscope", "spectrum",
];

// Dynamic imports: this module also loads in the bb server, which must not run Strudel's module code.
async function loadRuntime(): Promise<void> {
  core = await import("@strudel/core");
  ({ transpiler } = await import("@strudel/transpiler"));
  await core.evalScope(core, import("@strudel/mini"), import("@strudel/tonal"));
  const scope = globalThis as unknown as Record<string, unknown>;
  // The panel's macro() reads live knob values; headless analysis uses the midpoint.
  scope.macro = (name: unknown) => {
    if (typeof name !== "string") throw new Error("macro() takes a single-quoted name");
    return core.signal(() => 0.5);
  };
  for (const name of PANEL_FUNCTIONS) scope[name] = () => core.silence;
  for (const name of PANEL_METHODS) {
    core.Pattern.prototype[name] = function (this: unknown) {
      return this;
    };
  }
}

function toError(cause: unknown): EngineError {
  const err = cause as { message?: string; loc?: { line: number; column: number } };
  const message = String(err?.message ?? cause);
  if (err?.loc !== undefined) {
    return { message, line: err.loc.line, col: err.loc.column };
  }
  const at = /\((\d+):(\d+)\)/.exec(message);
  return at === null
    ? { message }
    : { message, line: Number(at[1]), col: Number(at[2]) };
}

async function evalPattern(code: string): Promise<Evaluated> {
  if (code.trim() === "") return { ok: false, error: { message: "Code is empty" } };
  if (code.length > MAX_CODE_CHARS) {
    return { ok: false, error: { message: `Code exceeds ${MAX_CODE_CHARS} characters` } };
  }
  let failure: unknown;
  // repl() injects `.p`, `setcps`, `hush` and stacks every `$:` / `name:` track,
  // matching the browser REPL. autostart=false keeps the scheduler idle.
  const session = core.repl({
    defaultOutput: () => undefined,
    getTime: () => 0,
    transpiler,
    onEvalError: (err: unknown) => {
      failure = err;
    },
    setInterval,
    clearInterval,
  });
  const pattern = await session.evaluate(code, false);
  if (failure !== undefined) return { ok: false, error: toError(failure) };
  if (typeof pattern?.queryArc !== "function") {
    return { ok: false, error: { message: "Code did not evaluate to a pattern" } };
  }
  return { ok: true, pattern, cps: session.scheduler.cps };
}

function plainValue(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object") return { value };
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "function") out[key] = entry;
  }
  return out;
}

function queryHaps(pattern: StrudelPattern, from: number, to: number): Hap[] | EngineError {
  const haps = pattern.queryArc(from, to);
  if (haps.length > MAX_HAPS_QUERIED) {
    return { message: `Pattern produced ${haps.length} events; limit is ${MAX_HAPS_QUERIED}` };
  }
  return haps;
}

async function runQuery(code: string, from: number, to: number): Promise<{ ok: true; result: QueryResult } | EngineFailure> {
  const evaluated = await evalPattern(code);
  if (!evaluated.ok) return evaluated;
  let haps: Hap[] | EngineError;
  try {
    haps = queryHaps(evaluated.pattern, from, to);
  } catch (cause) {
    return { ok: false, error: toError(cause) };
  }
  if (!Array.isArray(haps)) return { ok: false, error: haps };
  const views = haps.slice(0, MAX_HAPS_RETURNED).map((hap) => {
    const span = hap.whole ?? hap.part;
    return { start: Number(span.begin), end: Number(span.end), value: plainValue(hap.value) };
  });
  return {
    ok: true,
    result: { total: haps.length, haps: views, truncated: haps.length > views.length },
  };
}

export interface Analysis {
  cycles: number;
  /** Cycles per second; bpm = cps * 60 * 4 for a 4-beat cycle. */
  cps: number;
  eventsPerCycle: number;
  /** Onset positions within the cycle, rounded to 1/48, with counts. */
  onsetGrid: Record<string, number>;
  sounds: Record<string, number>;
  /** Duration-weighted pitch-class histogram, index 0 = C. */
  pitchClasses: number[] | null;
  key: { tonic: string; mode: "major" | "minor"; score: number } | null;
}

const PC_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function midiOf(value: Record<string, unknown>): number | undefined {
  const raw = value.note ?? value.n;
  if (typeof raw === "number") return raw;
  if (typeof raw === "string") {
    try {
      return core.noteToMidi(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  let cov = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    cov += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : cov / Math.sqrt(da * db);
}

function estimateKey(histogram: number[]): Analysis["key"] {
  if (histogram.filter((w) => w > 0).length < 3) return null;
  let best: Analysis["key"] = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    const rotated = histogram.map((_, i) => histogram[(i + tonic) % 12]!);
    for (const [mode, profile] of [["major", MAJOR_PROFILE], ["minor", MINOR_PROFILE]] as const) {
      const score = correlation(rotated, profile);
      if (best === null || score > best.score) {
        best = { tonic: PC_NAMES[tonic]!, mode, score: Math.round(score * 1000) / 1000 };
      }
    }
  }
  return best;
}

async function runAnalyze(code: string, cycles: number): Promise<{ ok: true; analysis: Analysis } | EngineFailure> {
  const evaluated = await evalPattern(code);
  if (!evaluated.ok) return evaluated;
  let haps: Hap[] | EngineError;
  try {
    haps = queryHaps(evaluated.pattern, 0, cycles);
  } catch (cause) {
    return { ok: false, error: toError(cause) };
  }
  if (!Array.isArray(haps)) return { ok: false, error: haps };

  const onsetGrid: Record<string, number> = {};
  const sounds: Record<string, number> = {};
  const histogram = new Array<number>(12).fill(0);
  let onsets = 0;
  for (const hap of haps) {
    const span = hap.whole ?? hap.part;
    const begin = Number(span.begin);
    const end = Number(span.end);
    if (hap.whole !== undefined) {
      onsets++;
      const phase = begin - Math.floor(begin);
      const slot = (Math.round(phase * 48) / 48).toFixed(4);
      onsetGrid[slot] = (onsetGrid[slot] ?? 0) + 1;
    }
    const value = plainValue(hap.value);
    if (typeof value.s === "string") sounds[value.s] = (sounds[value.s] ?? 0) + 1;
    const midi = midiOf(value);
    if (midi !== undefined) {
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      histogram[pc] = histogram[pc]! + (end - begin);
    }
  }
  const hasPitch = histogram.some((w) => w > 0);
  return {
    ok: true,
    analysis: {
      cycles,
      cps: evaluated.cps,
      eventsPerCycle: onsets / cycles,
      onsetGrid,
      sounds,
      pitchClasses: hasPitch ? histogram.map((w) => Math.round(w * 1000) / 1000) : null,
      key: hasPitch ? estimateKey(histogram) : null,
    },
  };
}

export interface KeyLock {
  tonic: string;
  mode: "major" | "minor";
}

export interface LintViolation {
  start: number;
  pitchClass: string;
  note: unknown;
}

const SCALE_STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] } as const;

async function runLint(code: string, key: KeyLock, cycles: number): Promise<{ ok: true; violations: LintViolation[] } | EngineFailure> {
  const tonic = PC_NAMES.indexOf(key.tonic.toUpperCase().replace("♯", "#"));
  if (tonic < 0) return { ok: false, error: { message: `Unknown tonic ${key.tonic}` } };
  const evaluated = await evalPattern(code);
  if (!evaluated.ok) return evaluated;
  let haps: Hap[] | EngineError;
  try {
    haps = queryHaps(evaluated.pattern, 0, cycles);
  } catch (cause) {
    return { ok: false, error: toError(cause) };
  }
  if (!Array.isArray(haps)) return { ok: false, error: haps };
  const allowed = new Set(SCALE_STEPS[key.mode].map((step) => (tonic + step) % 12));
  const violations: LintViolation[] = [];
  for (const hap of haps) {
    const value = plainValue(hap.value);
    const midi = midiOf(value);
    if (midi === undefined) continue;
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    if (!allowed.has(pc)) {
      violations.push({
        start: Number((hap.whole ?? hap.part).begin),
        pitchClass: PC_NAMES[pc]!,
        note: value.note ?? value.n,
      });
    }
  }
  return { ok: true, violations: violations.slice(0, MAX_HAPS_RETURNED) };
}

type Request =
  | { op: "check"; code: string }
  | { op: "query"; code: string; from: number; to: number }
  | { op: "analyze"; code: string; cycles: number }
  | { op: "lint"; code: string; key: KeyLock; cycles: number };

async function handle(request: Request): Promise<unknown> {
  switch (request.op) {
    case "check": {
      const evaluated = await evalPattern(request.code);
      return evaluated.ok ? { ok: true } : evaluated;
    }
    case "query":
      return runQuery(request.code, request.from, request.to);
    case "analyze":
      return runAnalyze(request.code, request.cycles);
    case "lint":
      return runLint(request.code, request.key, request.cycles);
  }
}

// Replies are JSON text: hap values can hold functions or BigInt fractions.
async function serve(port: MessagePort): Promise<void> {
  await loadRuntime();
  port.on("message", async (request: Request) => {
    let reply: unknown;
    try {
      reply = await handle(request);
    } catch (cause) {
      reply = { ok: false, error: toError(cause) };
    }
    port.postMessage(
      JSON.stringify(reply, (_key, value: unknown) => (typeof value === "bigint" ? Number(value) : value)),
    );
  });
  port.postMessage("ready");
}

// Not awaited: bb compiles path-installed plugins to CommonJS, which has no top-level await.
if (!isMainThread && workerData === WORKER_ROLE && parentPort !== null) void serve(parentPort);

let active: Worker | undefined;

function receive(worker: Worker, timeoutMs: number): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const onExit = () => reject(new Error("Evaluation stopped unexpectedly"));
  const timer = setTimeout(
    () => reject(new Error(`Evaluation took longer than ${timeoutMs / 1000}s and was stopped`)),
    timeoutMs,
  );
  worker.once("message", resolve);
  worker.once("error", reject);
  worker.once("exit", onExit);
  return promise.finally(() => {
    clearTimeout(timer);
    worker.off("message", resolve);
    worker.off("error", reject);
    worker.off("exit", onExit);
  });
}

export async function stopEngine(): Promise<void> {
  const worker = active;
  active = undefined;
  await worker?.terminate();
}

async function exchange(request: Request): Promise<unknown> {
  try {
    if (active === undefined) {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: WORKER_ROLE,
        env: {},
        execArgv: [],
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: WORKER_HEAP_MB },
      });
      active = worker;
      worker.unref();
      worker.stdout.resume();
      worker.stderr.resume();
      // An `error` event without a listener would crash the bb server.
      worker.on("error", () => undefined);
      worker.on("exit", () => {
        if (active === worker) active = undefined;
      });
      await receive(worker, STARTUP_TIMEOUT_MS);
    }
    const reply = receive(active, EVAL_TIMEOUT_MS);
    active.postMessage(request);
    return JSON.parse(await reply);
  } catch (cause) {
    await stopEngine();
    return { ok: false, error: toError(cause) };
  }
}

// One request at a time: replies carry no id, and repl() rebinds Pattern.prototype.p globally.
let queue: Promise<unknown> = Promise.resolve();
function send<Reply>(request: Request): Promise<Reply | EngineFailure> {
  const run = queue.then(() => exchange(request));
  queue = run;
  return run as Promise<Reply | EngineFailure>;
}

export function check(code: string) {
  return send<{ ok: true }>({ op: "check", code });
}

export function query(code: string, from = 0, to = 1) {
  return send<{ ok: true; result: QueryResult }>({ op: "query", code, from, to });
}

export function analyze(code: string, cycles = 4) {
  return send<{ ok: true; analysis: Analysis }>({ op: "analyze", code, cycles });
}

export function lint(code: string, key: KeyLock, cycles = 4) {
  return send<{ ok: true; violations: LintViolation[] }>({ op: "lint", code, key, cycles });
}
