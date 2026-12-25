// Agent tool definitions, independent of transport: server.ts registers them as
// native bb tools, and the same list can back an MCP adapter.
import { z } from "zod";
import type { AudioFeatures } from "./audio";
import { analyze, lint, query, type EngineError, type KeyLock } from "./engine";
import {
  accept,
  audition,
  headVersion,
  propose,
  reject,
  revert,
  setKey,
  type Outcome,
  type SessionState,
} from "./session";

const MAX_TEXT_CHARS = 8_000;
const MAX_CYCLES = 16;
const MAX_LISTEN_CYCLES = 8;

export interface Playback {
  /** Version the panel last reported evaluating, or null before the first report. */
  version: string | null;
  playing: boolean;
  error: string | null;
}

export const macroSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
  value: z.number().min(0).max(1),
});
export type Macros = Record<string, number>;

export type Listened = { ok: true; version: string; features: AudioFeatures } | { ok: false; message: string };

export interface ToolDeps {
  /** Record whole cycles of the panel's output and analyze them. */
  listen(cycles: number): Promise<Listened>;
  macros(): Promise<Macros>;
  setMacro(name: string, value: number): Promise<Macros>;
  load(): Promise<SessionState>;
  change(step: (state: SessionState) => Promise<Outcome> | Outcome): Promise<Outcome>;
  playback(): Playback;
}

export type ToolResult = string | { content: Array<{ type: "text"; text: string }>; isError: true };

export interface ToolDefinition<Schema extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  parameters: Schema;
  execute(params: z.output<Schema>): Promise<ToolResult>;
}

// Erases the schema type so tools with different parameters share one list.
function tool<Schema extends z.ZodType>(definition: ToolDefinition<Schema>): ToolDefinition {
  return definition as unknown as ToolDefinition;
}

function failed(message: string): ToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function describe(error: EngineError): string {
  if (error.line === undefined) return error.message;
  const message = error.message.replace(/\s*\(\d+:\d+\)$/, "");
  return `${message} (line ${error.line}, col ${error.col ?? 0})`;
}

function json(value: unknown): string {
  const text = JSON.stringify(value);
  return text.length <= MAX_TEXT_CHARS ? text : `${text.slice(0, MAX_TEXT_CHARS)}…[truncated]`;
}

function pendingView(state: SessionState) {
  const pending = state.pending;
  if (pending === null) return null;
  return {
    id: pending.id,
    label: pending.label,
    track: pending.track,
    code: pending.code,
    violations: pending.violations.slice(0, 20),
    auditioning: pending.auditioning,
  };
}

const cycleRange = z.number().min(0).max(10_000);
const keySchema = z.object({
  tonic: z.string().regex(/^[A-Ga-g][#b]?$/),
  mode: z.enum(["major", "minor"]),
});

export function createTools(deps: ToolDeps): ToolDefinition[] {
  return [
    tool({
      name: "strudel_get",
      description:
        "Current Strudel session: head code, recent versions, the pending proposal, key lock, and what the panel is playing.",
      parameters: z.object({}),
      async execute() {
        const state = await deps.load();
        const head = headVersion(state);
        return json({
          head: head.id,
          code: head.code,
          versions: state.versions.slice(-20).map(({ id, parent, label, author }) => ({ id, parent, label, author })),
          pending: pendingView(state),
          key: state.key,
          macros: await deps.macros(),
          playback: deps.playback(),
        });
      },
    }),
    tool({
      name: "strudel_propose",
      description:
        "Stage a change. The head and playback stay as they are until strudel_audition or strudel_accept. Pass `track` to replace one named block (code is that block, e.g. `drums: s(\"bd*4\")`); omit it to replace the whole buffer. Invalid code is refused with a line and column in the whole resulting buffer, not in the submitted block.",
      parameters: z.object({
        track: z.string().min(1).max(64).optional(),
        code: z.string().min(1),
        label: z.string().min(1).max(120),
      }),
      async execute(params) {
        const out = await deps.change((state) => propose(state, params));
        if (!out.ok) return failed(describe(out.error));
        return json({ pending: pendingView(out.state) });
      },
    }),
    tool({
      name: "strudel_audition",
      description:
        "Let the user hear the pending proposal in the panel without applying it (on: true), or switch back to the head (on: false) to compare. Swaps at the next cycle. Only audible while the user has audio started.",
      parameters: z.object({ on: z.boolean() }),
      async execute({ on }) {
        const out = await deps.change((state) => audition(state, on));
        if (!out.ok) return failed(describe(out.error));
        return json({ auditioning: on, audioStarted: deps.playback().playing });
      },
    }),
    tool({
      name: "strudel_accept",
      description: "Apply the pending proposal as a new version. Use after the user approves.",
      parameters: z.object({}),
      async execute() {
        const out = await deps.change((state) => accept(state));
        if (!out.ok) return failed(describe(out.error));
        return json({ head: out.state.head });
      },
    }),
    tool({
      name: "strudel_reject",
      description: "Discard the pending proposal. The head and what is playing stay unchanged.",
      parameters: z.object({}),
      async execute() {
        const out = await deps.change((state) => reject(state));
        return out.ok ? json({ head: out.state.head }) : failed(describe(out.error));
      },
    }),
    tool({
      name: "strudel_revert",
      description:
        "Move the head to an earlier version id. The next accepted change branches from it. Drops any pending proposal.",
      parameters: z.object({ version: z.string().regex(/^v\d+$/) }),
      async execute({ version }) {
        const out = await deps.change((state) => revert(state, version));
        return out.ok ? json({ head: out.state.head }) : failed(describe(out.error));
      },
    }),
    tool({
      name: "strudel_set_key",
      description:
        "Lock the key (for example tonic C, mode minor); later proposals report out-of-key notes as violations. Pass null to clear.",
      parameters: z.object({ key: keySchema.nullable() }),
      async execute({ key }) {
        const lock: KeyLock | null = key === null ? null : { tonic: key.tonic.toUpperCase(), mode: key.mode };
        const out = await deps.change((state) => ({ ok: true, state: setKey(state, lock) }));
        return out.ok ? json({ key: out.state.key }) : failed(describe(out.error));
      },
    }),
    tool({
      name: "strudel_set_macro",
      description:
        "Turn a named 0-1 knob while the music plays, without a new version. Code reads it as macro('dark').range(200, 4000), e.g. inside .lpf(...). Unset macros read 0.5.",
      parameters: macroSchema,
      async execute({ name, value }) {
        const macros = await deps.setMacro(name, value);
        const used = headVersion(await deps.load()).code.includes(`macro('${name}')`);
        return json({ macros, usedByHead: used });
      },
    }),
    tool({
      name: "strudel_listen",
      description:
        "Record what the panel is playing now (the head, or the proposal being auditioned) for whole cycles and measure the actual sound: loudness (LUFS), peak, clipping, crest, energy share per frequency band, brightness, stereo width, and level per 1/16 of the cycle. Takes about as long as the music it records.",
      parameters: z.object({ cycles: z.number().int().min(1).max(MAX_LISTEN_CYCLES).default(2) }),
      async execute({ cycles }) {
        if (!deps.playback().playing) return failed("Audio is off; ask the user to press Start audio in Strudel Jam");
        const heard = await deps.listen(cycles);
        return heard.ok ? json({ version: heard.version, ...heard.features }) : failed(heard.message);
      },
    }),
    tool({
      name: "strudel_query",
      description:
        "List the events a pattern produces between two cycles without playing it. Defaults to the head code and cycle 0 to 1; at most 256 events are returned.",
      parameters: z.object({ code: z.string().optional(), from: cycleRange.default(0), to: cycleRange.default(1) }),
      async execute({ code, from, to }) {
        if (to <= from || to - from > MAX_CYCLES) return failed(`Range must span 0 to ${MAX_CYCLES} cycles`);
        const out = await query(code ?? headVersion(await deps.load()).code, from, to);
        return out.ok ? json(out.result) : failed(describe(out.error));
      },
    }),
    tool({
      name: "strudel_analyze",
      description:
        "Symbolic analysis without audio: tempo (cps), events per cycle, onset grid, sounds used, pitch-class histogram, and estimated key. Defaults to the head code.",
      parameters: z.object({ code: z.string().optional(), cycles: z.number().int().min(1).max(MAX_CYCLES).default(4) }),
      async execute({ code, cycles }) {
        const out = await analyze(code ?? headVersion(await deps.load()).code, cycles);
        return out.ok ? json(out.analysis) : failed(describe(out.error));
      },
    }),
    tool({
      name: "strudel_lint",
      description: "Report notes outside the locked key for the given code (default: head). Requires strudel_set_key first.",
      parameters: z.object({ code: z.string().optional() }),
      async execute({ code }) {
        const state = await deps.load();
        if (state.key === null) return failed("No key lock set; call strudel_set_key first");
        const out = await lint(code ?? headVersion(state).code, state.key);
        return out.ok ? json({ key: state.key, violations: out.violations }) : failed(describe(out.error));
      },
    }),
  ];
}
