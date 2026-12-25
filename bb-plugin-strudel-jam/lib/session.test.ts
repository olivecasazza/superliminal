import { describe, expect, it } from "vitest";
import {
  accept,
  applyHuman,
  headVersion,
  initialState,
  parseTracks,
  propose,
  prune,
  reject,
  replaceTrack,
  revert,
  setKey,
  type Outcome,
  type SessionState,
} from "./session";

const BASE = 'setcps(0.5)\ndrums: s("bd*4")\nbass: note("c2 e2")';

function applied(outcome: Outcome): SessionState {
  if (!outcome.ok) throw new Error(`expected ok, got ${outcome.error.message}`);
  return outcome.state;
}

describe("parseTracks", () => {
  it("separates the preamble from labeled and anonymous tracks", () => {
    const parsed = parseTracks('setcps(0.5)\n$: s("bd")\n  .fast(2)\ndrums: s("hh")\n$: s("sd")');
    expect(parsed.preamble).toBe("setcps(0.5)");
    expect(parsed.tracks.map((t) => t.name)).toEqual(["$1", "drums", "$2"]);
    expect(parsed.tracks[0]!.text).toBe('$: s("bd")\n  .fast(2)');
  });
});

describe("replaceTrack", () => {
  it("replaces only the named track", () => {
    expect(replaceTrack(BASE, "drums", 'drums: s("bd*8")')).toBe(
      'setcps(0.5)\ndrums: s("bd*8")\nbass: note("c2 e2")',
    );
  });

  it("appends a track that does not exist yet", () => {
    expect(replaceTrack(BASE, "hats", 'hats: s("hh*8")')).toBe(`${BASE}\nhats: s("hh*8")`);
  });

  it("rejects a patch whose label does not match the track", () => {
    const out = replaceTrack(BASE, "drums", 'bass: s("bd")');
    expect(typeof out).toBe("object");
  });

  it("rejects a patch containing two blocks", () => {
    expect(typeof replaceTrack(BASE, "drums", 'drums: s("bd")\nbass: s("sd")')).toBe("object");
  });
});

describe("proposal lifecycle", () => {
  it("stages a proposal without touching the head until accepted", async () => {
    const start = initialState(BASE);
    const staged = applied(await propose(start, { track: "drums", code: 'drums: s("bd*8")', label: "busier kick" }));
    expect(staged.pending?.code).toContain('drums: s("bd*8")');
    expect(staged.head).toBe("v1");
    expect(staged.versions).toHaveLength(1);

    const done = applied(accept(staged));
    expect(done.head).toBe("v2");
    expect(headVersion(done).parent).toBe("v1");
    expect(headVersion(done).code).toBe('setcps(0.5)\ndrums: s("bd*8")\nbass: note("c2 e2")');
    expect(done.pending).toBeNull();
  });

  it("reject leaves versions and head exactly as they were", async () => {
    const start = initialState(BASE);
    const staged = applied(await propose(start, { track: "drums", code: 'drums: s("bd*8")', label: "x" }));
    const rejected = applied(reject(staged));
    expect(rejected).toEqual({ ...start, nextProposal: staged.nextProposal });
  });

  it("never stages malformed code and leaves state untouched", async () => {
    const start = initialState(BASE);
    const out = await propose(start, { track: "drums", code: 'drums: s("bd*4', label: "typo" });
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.error.message).toMatch(/Unterminated string/);
    expect(accept(start).ok).toBe(false);
  });

  it("refuses duplicate track labels", async () => {
    const out = await propose(initialState(BASE), { code: 'a: s("bd")\na: s("hh")', label: "dup" });
    expect(out.ok).toBe(false);
  });

  it("branches when a change is accepted after reverting", async () => {
    const v2 = applied(accept(applied(await propose(initialState(BASE), { track: "drums", code: 'drums: s("bd*8")', label: "a" }))));
    const back = applied(revert(v2, "v1"));
    const v3 = applied(accept(applied(await propose(back, { track: "bass", code: 'bass: note("c2 g2")', label: "b" }))));
    expect(v3.versions.map((v) => [v.id, v.parent])).toEqual([
      ["v1", null],
      ["v2", "v1"],
      ["v3", "v1"],
    ]);
    expect(headVersion(v3).code).toContain('note("c2 g2")');
    expect(headVersion(v3).code).toContain('s("bd*4")');
  });

  it("revert drops a pending proposal and rejects unknown ids", async () => {
    const staged = applied(await propose(initialState(BASE), { track: "drums", code: 'drums: s("bd*8")', label: "a" }));
    expect(applied(revert(staged, "v1")).pending).toBeNull();
    expect(revert(staged, "v99").ok).toBe(false);
  });
});

describe("key lock", () => {
  it("attaches violations to the proposal for out-of-key notes only", async () => {
    const locked = setKey(initialState(BASE), { tonic: "C", mode: "minor" });
    const bad = applied(await propose(locked, { track: "bass", code: 'bass: note("c2 c#2")', label: "bad" }));
    expect(bad.pending?.violations.map((v) => [v.pitchClass, v.start])).toEqual([
      ["C#", 0.5],
      ["C#", 1.5],
      ["C#", 2.5],
      ["C#", 3.5],
    ]);
    const good = applied(await propose(locked, { track: "bass", code: 'bass: note("c2 eb2")', label: "good" }));
    expect(good.pending?.violations).toEqual([]);
  });
});

describe("prune", () => {
  it("drops oldest versions to fit, keeping an old head and newer history", () => {
    const start = initialState("x".repeat(1_000));
    const versions = Array.from({ length: 50 }, (_, i) => ({ ...start.versions[0]!, id: `v${i + 1}` }));
    const pruned = prune({ ...start, versions, head: "v2" }, 20_000);
    expect(Buffer.byteLength(JSON.stringify(pruned))).toBeLessThanOrEqual(20_000);
    const ids = pruned.versions.map((version) => version.id);
    expect(ids[0]).toBe("v2");
    expect(ids).not.toContain("v3");
    expect(ids.at(-1)).toBe("v50");
    expect(prune(start, 20_000)).toBe(start);
  });
});

describe("human edits", () => {
  it("commits valid code as a human version and refuses invalid code", async () => {
    const start = initialState(BASE);
    const edited = applied(await applyHuman(start, '$: s("hh*8")', "my edit"));
    expect(headVersion(edited).author).toBe("human");
    const refused = await applyHuman(edited, '$: s("hh*8', "oops");
    expect(refused.ok).toBe(false);
  });
});
