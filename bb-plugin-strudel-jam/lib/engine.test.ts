import { describe, expect, it } from "vitest";
import { analyze, check, EVAL_TIMEOUT_MS, lint, MAX_HAPS_RETURNED, query } from "./engine";

describe("isolation", () => {
  it("stops an endless loop and still answers the next request", async () => {
    const stuck = await check('while (true) {}\n$: s("bd")');
    expect(stuck).toEqual({ ok: false, error: { message: expect.stringContaining("was stopped") } });
    expect(await check('$: s("bd")')).toEqual({ ok: true });
  }, EVAL_TIMEOUT_MS + 7_000);

  it("survives code that throws outside the evaluation", async () => {
    await check('setTimeout(() => { throw new Error("late") }, 0)\n$: s("bd")');
    // The throw happens on a real timer in another thread, out of reach of fake timers.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await check('$: s("bd")')).toEqual({ ok: true });
  });

  it("keeps Strudel globals and the host environment apart", async () => {
    await check('$: s("bd")');
    expect("note" in globalThis).toBe(false);
    const out = await query("$: s(process.env.HOME === undefined ? 'hidden' : 'leaked')");
    expect(out.ok && out.result.haps[0]!.value).toEqual({ s: "hidden" });
  });
});

describe("panel-only functions", () => {
  it("accepts sample loading and visualizers", async () => {
    const out = await query("samples('github:tidalcycles/dirt-samples')\n$: s(\"bd*4\").pianoroll()");
    expect(out.ok && out.result.total).toBe(4);
  });

  it("accepts a named macro and explains the quoting mistake", async () => {
    const out = await query("$: s(\"saw*2\").lpf(macro('dark').range(200, 1200))");
    expect(out.ok && out.result.haps.map((hap) => hap.value.cutoff)).toEqual([700, 700]);
    const quoted = await check('$: s("saw").lpf(macro("dark"))');
    expect(quoted).toEqual({ ok: false, error: { message: "macro() takes a single-quoted name" } });
  });

  it("still refuses unknown functions", async () => {
    expect((await check('$: s("bd").nope()')).ok).toBe(false);
  });
});

describe("query", () => {
  it("returns four quarter-cycle haps for s(\"bd*4\")", async () => {
    const out = await query('s("bd*4")');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.total).toBe(4);
    expect(out.result.haps.map((h) => h.start)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(out.result.haps.every((h) => h.end - h.start === 0.25)).toBe(true);
  });

  it("returns three third-cycle haps for a three-note melody", async () => {
    const out = await query('note("c3 e3 g3").s("sawtooth")');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.total).toBe(3);
    expect(out.result.haps[1]!.start).toBeCloseTo(1 / 3, 10);
  });

  it("reports a syntax error with a position instead of throwing", async () => {
    const out = await query('s("bd*4');
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.message).toMatch(/Unterminated string/);
    expect(out.error.line).toBe(1);
  });

  it("truncates returned haps but reports the true total", async () => {
    const out = await query('s("bd*1000")');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.total).toBe(1000);
    expect(out.result.haps).toHaveLength(MAX_HAPS_RETURNED);
    expect(out.result.truncated).toBe(true);
  });

  it("rejects a pattern that is too dense to query", async () => {
    const out = await query('s("bd*30000")');
    expect(out.ok).toBe(false);
  });
});

describe("multi-track buffers", () => {
  const total = async (code: string) => {
    const out = await query(code);
    return out.ok ? out.result.total : out.error.message;
  };

  it("stacks anonymous $: tracks", async () => {
    expect(await total('$: s("bd*4")\n$: s("hh*8")')).toBe(12);
  });

  it("stacks labeled tracks", async () => {
    expect(await total('drums: s("bd*4")\nbass: note("c2 e2")')).toBe(6);
  });

  it("accepts setcps before tracks", async () => {
    expect(await total('setcps(0.5)\n$: s("bd*4")')).toBe(4);
  });

  it("silences a track whose label starts with an underscore", async () => {
    expect(await total('_drums: s("bd*4")\nbass: note("c2")')).toBe(1);
  });

  it("reports tempo from setcps", async () => {
    const out = await analyze('setcps(0.5)\n$: s("bd*4")');
    expect(out.ok && out.analysis.cps).toBe(0.5);
  });

  it("keeps concurrent evaluations isolated", async () => {
    const results = await Promise.all([
      total('$: s("bd*2")'),
      total('$: s("bd*3")\n$: s("hh*3")'),
      total('drums: s("bd*5")'),
    ]);
    expect(results).toEqual([2, 6, 5]);
  });

  it("rejects empty code with a message", async () => {
    const out = await query("   ");
    expect(out.ok).toBe(false);
  });
});

describe("analyze", () => {
  it("counts three onsets per cycle and finds the C triad pitch classes", async () => {
    const out = await analyze('note("c3 e3 g3")');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.analysis.eventsPerCycle).toBe(3);
    const present = out.analysis.pitchClasses!
      .map((w, pc) => (w > 0 ? pc : -1))
      .filter((pc) => pc >= 0);
    expect(present).toEqual([0, 4, 7]);
    expect(out.analysis.key?.tonic).toBe("C");
  });

  it("makes no key claim from unpitched material", async () => {
    const out = await analyze('s("bd hh")');
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.analysis.pitchClasses).toBeNull();
    expect(out.analysis.key).toBeNull();
  });
});

describe("lint", () => {
  const cMinor = { tonic: "C", mode: "minor" } as const;

  it("flags an out-of-key note", async () => {
    const out = await lint('note("c3 c#3 g3")', cMinor);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.violations.map((v) => v.pitchClass)).toContain("C#");
  });

  it("stays silent on the in-key version", async () => {
    const out = await lint('note("c3 eb3 g3")', cMinor);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.violations).toEqual([]);
  });
});
