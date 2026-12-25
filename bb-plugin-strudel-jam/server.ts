// bb-plugin-strudel-jam backend. One persisted session (buffer, version tree,
// pending proposal) shared by agent tools and the panel. The panel owns audio;
// this side validates code headlessly and tells the panel which version to play.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { AudioFeatures } from "./lib/audio";
import { stopEngine } from "./lib/engine";
import { createMcpHandler } from "./lib/mcp";
import type { Heard, PlayerTarget } from "./lib/player";
import {
  accept,
  applyHuman,
  audition,
  headVersion,
  initialState,
  prune,
  reject,
  revert,
  type Outcome,
  type SessionState,
} from "./lib/session";
import { createTools, macroSchema, type Listened, type Macros, type Playback } from "./lib/tools";

const STARTER = 'setcps(0.5)\ndrums: s("bd*4")';
const SESSION_KEY = "session";
const MACROS_KEY = "macros";
/** bb refuses key-value entries over 256 KB. */
const MAX_SESSION_BYTES = 240_000;
/** A player reports every second; silence this long means its window is gone. */
const PLAYER_TIMEOUT_MS = 10_000;
/** The longest capture (20 s) plus a cycle of waiting and the polling delay. */
const LISTEN_TIMEOUT_MS = 40_000;

/** Realtime channel; the payload is the new head version id. Panels refetch on it. */
export const SESSION_CHANGED = "session-changed";

const keySchema = z.object({ tonic: z.string(), mode: z.enum(["major", "minor"]) });
const violationSchema = z.object({ start: z.number(), pitchClass: z.string(), note: z.unknown() });

const playbackSchema = z.object({ version: z.string().nullable(), playing: z.boolean(), error: z.string().nullable() });

const percent = z.number().min(0).max(100);
const featuresSchema: z.ZodType<AudioFeatures> = z.object({
  seconds: z.number(),
  loudnessLufs: z.number().nullable(),
  peakDb: z.number(),
  clippedSamples: z.number(),
  crestDb: z.number(),
  bands: z.object({ sub: percent, bass: percent, lowMid: percent, mid: percent, presence: percent, air: percent }),
  centroidHz: z.number(),
  width: z.number(),
  steps: z.array(z.number()).length(16),
});
const heardSchema: z.ZodType<Heard> = z.discriminatedUnion("ok", [
  z.object({ id: z.string(), ok: z.literal(true), version: z.string(), features: featuresSchema }),
  z.object({ id: z.string(), ok: z.literal(false), message: z.string().max(500) }),
]);

const sessionViewSchema = z.object({
  head: z.string(),
  code: z.string(),
  versions: z.array(
    z.object({ id: z.string(), parent: z.string().nullable(), label: z.string(), author: z.enum(["agent", "human"]) }),
  ),
  pending: z
    .object({
      id: z.string(),
      label: z.string(),
      track: z.string().nullable(),
      code: z.string(),
      violations: z.array(violationSchema),
      auditioning: z.boolean(),
    })
    .nullable(),
  key: keySchema.nullable(),
  macros: z.record(z.string(), z.number()),
  playback: playbackSchema,
});
export type SessionView = z.infer<typeof sessionViewSchema>;

const outcomeSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), head: z.string() }),
  z.object({ ok: z.literal(false), message: z.string(), line: z.number().optional(), col: z.number().optional() }),
]);

export const rpcContract = defineRpcContract({
  session_get: { input: z.null(), output: sessionViewSchema },
  session_apply: {
    input: z.object({ code: z.string().min(1), label: z.string().max(120).default("manual edit") }),
    output: outcomeSchema,
  },
  session_audition: { input: z.object({ on: z.boolean() }), output: outcomeSchema },
  session_accept: { input: z.null(), output: outcomeSchema },
  session_reject: { input: z.null(), output: outcomeSchema },
  session_revert: { input: z.object({ version: z.string().regex(/^v\d+$/) }), output: outcomeSchema },
  macro_set: { input: macroSchema, output: z.record(z.string(), z.number()) },
});

export default async function plugin(bb: BbPluginApi) {
  bb.log.info("loaded");

  let reported: Playback = { version: null, playing: false, error: null };
  let reportedAt = 0;
  function playback(): Playback {
    return Date.now() - reportedAt > PLAYER_TIMEOUT_MS ? { ...reported, playing: false } : reported;
  }
  let queue: Promise<unknown> = Promise.resolve();

  async function load(): Promise<SessionState> {
    return (await bb.storage.kv.get<SessionState>(SESSION_KEY)) ?? initialState(STARTER);
  }

  async function macros(): Promise<Macros> {
    return (await bb.storage.kv.get<Macros>(MACROS_KEY)) ?? {};
  }

  function setMacro(name: string, value: number): Promise<Macros> {
    const run = queue.then(async () => {
      const next = { ...(await macros()), [name]: value };
      await bb.storage.kv.set(MACROS_KEY, next);
      bb.realtime.publish(SESSION_CHANGED, null);
      return next;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  // Load-modify-save runs one at a time so tool calls and panel RPCs cannot lose each other's writes.
  function change(step: (state: SessionState) => Promise<Outcome> | Outcome): Promise<Outcome> {
    const run = queue.then(async () => {
      const outcome = await step(await load());
      if (outcome.ok) {
        await bb.storage.kv.set(SESSION_KEY, prune(outcome.state, MAX_SESSION_BYTES));
        bb.realtime.publish(SESSION_CHANGED, outcome.state.head);
      }
      return outcome;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  function toWire(outcome: Outcome): z.infer<typeof outcomeSchema> {
    if (outcome.ok) return { ok: true, head: outcome.state.head };
    const { message, line, col } = outcome.error;
    // bb's RPC layer rejects `undefined` in results, so absent positions are omitted.
    return {
      ok: false,
      message,
      ...(line === undefined ? {} : { line }),
      ...(col === undefined ? {} : { col }),
    };
  }

  async function view(): Promise<SessionView> {
    const state = await load();
    const head = headVersion(state);
    return {
      head: head.id,
      code: head.code,
      versions: state.versions.slice(-50).map(({ id, parent, label, author }) => ({ id, parent, label, author })),
      pending:
        state.pending === null
          ? null
          : {
              id: state.pending.id,
              label: state.pending.label,
              track: state.pending.track,
              code: state.pending.code,
              violations: state.pending.violations.slice(0, 20),
              auditioning: state.pending.auditioning,
            },
      key: state.key,
      macros: await macros(),
      playback: playback(),
    };
  }

  bb.rpc.register(rpcContract, {
    session_get: () => view(),
    session_apply: async ({ code, label }) => toWire(await change((state) => applyHuman(state, code, label))),
    session_audition: async ({ on }) => toWire(await change((state) => audition(state, on))),
    session_accept: async () => toWire(await change((state) => accept(state))),
    session_reject: async () => toWire(await change((state) => reject(state))),
    session_revert: async ({ version }) => toWire(await change((state) => revert(state, version))),
    macro_set: ({ name, value }) => setMacro(name, value),
  });

  let listener: { id: string; cycles: number; settle: (heard: Listened) => void } | null = null;
  let listenCount = 0;

  async function listen(cycles: number): Promise<Listened> {
    if (listener !== null) return { ok: false, message: "Already listening; wait for that result" };
    const { promise, resolve } = Promise.withResolvers<Listened>();
    const timer = setTimeout(
      () => resolve({ ok: false, message: "The panel did not answer; its window may be closed" }),
      LISTEN_TIMEOUT_MS,
    );
    listener = { id: `l${++listenCount}`, cycles, settle: resolve };
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      listener = null;
    }
  }

  bb.http.route("POST", "/heard", async (c) => {
    const heard = heardSchema.safeParse(await c.req.json().catch(() => null));
    if (!heard.success) return c.json({ error: "Invalid capture" }, 400);
    if (heard.data.id === listener?.id) listener.settle(heard.data);
    return c.json({});
  });

  bb.http.route("POST", "/player", async (c) => {
    const report = playbackSchema.safeParse(await c.req.json().catch(() => null));
    if (!report.success) return c.json({ error: "Invalid playback report" }, 400);
    const before = JSON.stringify(playback());
    reported = report.data;
    reportedAt = Date.now();
    if (JSON.stringify(reported) !== before) bb.realtime.publish(SESSION_CHANGED, reported.version);
    const state = await load();
    const source = state.pending?.auditioning ? state.pending : headVersion(state);
    const target: PlayerTarget = {
      version: source.id,
      code: source.code,
      macros: await macros(),
      listen: listener === null ? null : { id: listener.id, cycles: listener.cycles },
    };
    return c.json(target);
  });

  const tools = createTools({ load, change, macros, setMacro, playback, listen });
  for (const tool of tools) bb.agents.registerTool(tool);

  const answer = createMcpHandler(tools, "0.1.0");
  bb.http.route("POST", "/mcp", async (c) => {
    const reply = await answer(await c.req.json().catch(() => null));
    return reply === null ? c.body(null, 202) : c.json(reply);
  });
  // MCP clients probe GET for a server-sent stream; 405 tells them there is none.
  bb.http.route("GET", "/mcp", (c) => c.body(null, 405));
  bb.agents.experimental_contributeMcpServers(() => [{ name: "strudel", route: "/mcp" }]);

  bb.cli.register({
    name: "strudel-jam",
    summary: "Inspect the Strudel Jam session",
    commands: [
      { name: "state", summary: "Print head code, versions and the pending proposal", usage: "bb strudel-jam state" },
      { name: "reset", summary: "Start a new session, deleting all versions", usage: "bb strudel-jam reset" },
    ],
    async run(argv) {
      switch (argv[0]) {
        case "state":
          return { exitCode: 0, stdout: JSON.stringify(await view(), null, 2) };
        case "reset":
          await change(() => ({ ok: true, state: initialState(STARTER) }));
          return { exitCode: 0, stdout: "Started a new session." };
        default:
          return { exitCode: 1, stderr: "Usage: bb strudel-jam state | reset" };
      }
    },
  });

  bb.onDispose(stopEngine);
}
