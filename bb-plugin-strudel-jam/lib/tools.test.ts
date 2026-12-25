import { describe, expect, it } from "vitest";
import { initialState, type Outcome, type SessionState } from "./session";
import { createTools, type Macros, type ToolResult } from "./tools";

function harness(code = 'setcps(0.5)\ndrums: s("bd*4")\nbass: note("c2 e2")') {
  let state: SessionState = initialState(code);
  let macros: Macros = {};
  const tools = createTools({
    load: async () => state,
    listen: async () => ({ ok: false, message: "unexpected listen" }),
    macros: async () => macros,
    setMacro: async (name, value) => (macros = { ...macros, [name]: value }),
    change: async (step) => {
      const outcome = await step(state);
      if (outcome.ok) state = outcome.state;
      return outcome as Outcome;
    },
    playback: () => ({ version: null, playing: false, error: null }),
  });
  async function call(name: string, raw: unknown = {}): Promise<ToolResult> {
    const tool = tools.find((candidate) => candidate.name === name)!;
    return tool.execute(tool.parameters.parse(raw));
  }
  return { call, state: () => state };
}

const text = (result: ToolResult) => (typeof result === "string" ? result : result.content[0]!.text);
const isError = (result: ToolResult) => typeof result !== "string";

describe("propose / accept / reject", () => {
  it("applies nothing until accept", async () => {
    const h = harness();
    const staged = await h.call("strudel_propose", { track: "drums", code: 'drums: s("bd*8")', label: "busier" });
    expect(isError(staged)).toBe(false);
    expect(h.state().head).toBe("v1");
    await h.call("strudel_accept");
    expect(h.state().head).toBe("v2");
    expect(h.state().versions.at(-1)!.code).toContain('s("bd*8")');
  });

  it("reports the whole-buffer position for broken code and stages nothing", async () => {
    const h = harness();
    const out = await h.call("strudel_propose", { track: "drums", code: 'drums: s("bd*4', label: "typo" });
    expect(isError(out)).toBe(true);
    expect(text(out)).toBe("Unterminated string constant (line 2, col 9)");
    expect(h.state().pending).toBeNull();
  });

  it("auditions a proposal without moving the head, and reject ends it", async () => {
    const h = harness();
    expect(isError(await h.call("strudel_audition", { on: true }))).toBe(true);
    await h.call("strudel_propose", { code: '$: s("hh*8")', label: "x" });
    await h.call("strudel_audition", { on: true });
    expect(h.state().pending?.auditioning).toBe(true);
    expect(h.state().head).toBe("v1");
    await h.call("strudel_reject");
    expect(h.state().pending).toBeNull();
  });

  it("errors on accept with nothing pending", async () => {
    expect(isError(await harness().call("strudel_accept"))).toBe(true);
  });

  it("reject keeps the head", async () => {
    const h = harness();
    await h.call("strudel_propose", { code: '$: s("hh*8")', label: "x" });
    await h.call("strudel_reject");
    expect(h.state().pending).toBeNull();
    expect(h.state().head).toBe("v1");
  });
});

describe("hearing tools", () => {
  it("query defaults to head code", async () => {
    const out = JSON.parse(text(await harness().call("strudel_query")));
    expect(out.total).toBe(6);
  });

  it("query refuses ranges beyond the cycle cap", async () => {
    expect(isError(await harness().call("strudel_query", { from: 0, to: 100 }))).toBe(true);
  });

  it("analyze reports tempo from the buffer", async () => {
    const out = JSON.parse(text(await harness().call("strudel_analyze")));
    expect(out.cps).toBe(0.5);
  });

  it("output stays bounded for huge results", async () => {
    const out = await harness().call("strudel_query", { code: '$: s("bd*5000")', to: 1 });
    expect(text(out).length).toBeLessThanOrEqual(8_100);
  });
});

it("listen asks for audio instead of waiting when nothing plays", async () => {
  const out = await harness().call("strudel_listen");
  expect(isError(out)).toBe(true);
  expect(text(out)).toContain("Start audio");
});

describe("macros", () => {
  it("turns a knob without a new version and says whether the head uses it", async () => {
    const h = harness("$: s(\"saw\").lpf(macro('dark').range(200, 900))");
    expect(JSON.parse(text(await h.call("strudel_set_macro", { name: "dark", value: 0.2 })))).toEqual({
      macros: { dark: 0.2 },
      usedByHead: true,
    });
    expect(JSON.parse(text(await h.call("strudel_set_macro", { name: "drive", value: 1 }))).usedByHead).toBe(false);
    expect(h.state().head).toBe("v1");
    await expect(h.call("strudel_set_macro", { name: "dark", value: 1.5 })).rejects.toThrow();
  });
});

describe("key lock", () => {
  it("lint needs a key, then discriminates in-key from out-of-key", async () => {
    const h = harness('bass: note("c2 eb2")');
    expect(isError(await h.call("strudel_lint"))).toBe(true);
    await h.call("strudel_set_key", { key: { tonic: "c", mode: "minor" } });
    expect(JSON.parse(text(await h.call("strudel_lint"))).violations).toEqual([]);
    const bad = JSON.parse(text(await h.call("strudel_lint", { code: 'bass: note("c2 c#2")' })));
    expect(bad.violations.length).toBeGreaterThan(0);
    expect(h.state().key).toEqual({ tonic: "C", mode: "minor" });
  });

  it("rejects a malformed tonic at the schema boundary", async () => {
    const h = harness();
    await expect(h.call("strudel_set_key", { key: { tonic: "H", mode: "minor" } })).rejects.toThrow();
  });
});
