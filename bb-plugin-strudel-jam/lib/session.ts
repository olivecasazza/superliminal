// Session state: a buffer of named tracks, a version tree, and at most one
// pending proposal. All operations are pure; callers persist the returned state.
import { check, lint, type EngineError, type KeyLock, type LintViolation } from "./engine";

export interface Track {
  /** `$1`, `$2`, ... for anonymous `$:` blocks, otherwise the label. */
  name: string;
  /** Label as written: `$` or the track name. */
  label: string;
  text: string;
}

export interface ParsedBuffer {
  preamble: string;
  tracks: Track[];
}

const TRACK_START = /^(\$|[A-Za-z_]\w*)\s*:/;

export function parseTracks(code: string): ParsedBuffer {
  const preamble: string[] = [];
  const tracks: Array<{ name: string; label: string; lines: string[] }> = [];
  let anonymous = 0;
  for (const line of code.split("\n")) {
    const start = TRACK_START.exec(line);
    if (start !== null) {
      const label = start[1]!;
      anonymous += label === "$" ? 1 : 0;
      tracks.push({ name: label === "$" ? `$${anonymous}` : label, label, lines: [line] });
    } else if (tracks.length > 0) {
      tracks[tracks.length - 1]!.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  return {
    preamble: preamble.join("\n"),
    tracks: tracks.map(({ name, label, lines }) => ({ name, label, text: lines.join("\n") })),
  };
}

function joinTracks(buffer: ParsedBuffer): string {
  const parts = buffer.preamble.trim() === "" ? [] : [buffer.preamble];
  return [...parts, ...buffer.tracks.map((track) => track.text)].join("\n");
}

/** Replace track `name` with `text`, or append it when absent. */
export function replaceTrack(code: string, name: string, text: string): string | { error: string } {
  const patch = parseTracks(text);
  const expectedLabel = name.startsWith("$") ? "$" : name;
  if (patch.preamble.trim() !== "" || patch.tracks.length !== 1 || patch.tracks[0]!.label !== expectedLabel) {
    return { error: `A patch for track "${name}" must be exactly one block starting with "${expectedLabel}:"` };
  }
  const buffer = parseTracks(code);
  const index = buffer.tracks.findIndex((track) => track.name === name);
  const replacement: Track = { ...patch.tracks[0]!, name };
  const tracks =
    index < 0
      ? [...buffer.tracks, replacement]
      : buffer.tracks.map((track, i) => (i === index ? replacement : track));
  return joinTracks({ preamble: buffer.preamble, tracks });
}

export interface Version {
  id: string;
  parent: string | null;
  code: string;
  label: string;
  author: "agent" | "human";
  at: string;
}

export interface Proposal {
  id: string;
  /** Version the proposal was built on; always the head while pending. */
  base: string;
  track: string | null;
  code: string;
  label: string;
  violations: LintViolation[];
  /** The panel plays this proposal instead of the head. */
  auditioning: boolean;
}

export interface SessionState {
  versions: Version[];
  head: string;
  pending: Proposal | null;
  key: KeyLock | null;
  nextId: number;
  nextProposal: number;
}

export type Failure = { ok: false; error: EngineError };
export type Applied = { ok: true; state: SessionState };
export type Outcome = Applied | Failure;

export function initialState(code = ""): SessionState {
  const root: Version = { id: "v1", parent: null, code, label: "start", author: "human", at: new Date().toISOString() };
  return { versions: [root], head: root.id, pending: null, key: null, nextId: 2, nextProposal: 1 };
}

export function headVersion(state: SessionState): Version {
  return state.versions.find((version) => version.id === state.head)!;
}

function fail(message: string): Failure {
  return { ok: false, error: { message } };
}

function duplicateTrack(code: string): string | undefined {
  const seen = new Set<string>();
  for (const track of parseTracks(code).tracks) {
    if (track.label !== "$" && seen.has(track.name)) return track.name;
    seen.add(track.name);
  }
  return undefined;
}

async function validate(code: string): Promise<Failure | undefined> {
  const duplicate = duplicateTrack(code);
  if (duplicate !== undefined) return fail(`Duplicate track "${duplicate}"`);
  const checked = await check(code);
  return checked.ok ? undefined : checked;
}

function commit(state: SessionState, code: string, label: string, author: Version["author"]): SessionState {
  const version: Version = {
    id: `v${state.nextId}`,
    parent: state.head,
    code,
    label,
    author,
    at: new Date().toISOString(),
  };
  return {
    ...state,
    versions: [...state.versions, version],
    head: version.id,
    pending: null,
    nextId: state.nextId + 1,
  };
}

export interface ProposeInput {
  /** Patch only this track; `code` is then that track's full block. Omit to replace the whole buffer. */
  track?: string;
  code: string;
  label: string;
}

/** Validate a change against the head and stage it. Nothing is applied until accept. */
export async function propose(state: SessionState, input: ProposeInput): Promise<Outcome> {
  const base = headVersion(state);
  const next = input.track === undefined ? input.code : replaceTrack(base.code, input.track, input.code);
  if (typeof next !== "string") return fail(next.error);
  const invalid = await validate(next);
  if (invalid !== undefined) return invalid;
  let violations: LintViolation[] = [];
  if (state.key !== null) {
    const linted = await lint(next, state.key);
    if (linted.ok) violations = linted.violations;
  }
  const pending: Proposal = {
    id: `p${state.nextProposal}`,
    base: base.id,
    track: input.track ?? null,
    code: next,
    label: input.label,
    violations,
    auditioning: false,
  };
  return { ok: true, state: { ...state, pending, nextProposal: state.nextProposal + 1 } };
}

/** Switch what the panel plays between the pending proposal and the head. */
export function audition(state: SessionState, on: boolean): Outcome {
  if (state.pending === null) return fail("No pending proposal");
  return { ok: true, state: { ...state, pending: { ...state.pending, auditioning: on } } };
}

export function accept(state: SessionState): Outcome {
  if (state.pending === null) return fail("No pending proposal");
  return { ok: true, state: commit(state, state.pending.code, state.pending.label, "agent") };
}

export function reject(state: SessionState): Outcome {
  if (state.pending === null) return fail("No pending proposal");
  return { ok: true, state: { ...state, pending: null } };
}

/** Move the head to an earlier version; the next accepted change branches from it. */
export function revert(state: SessionState, id: string): Outcome {
  if (!state.versions.some((version) => version.id === id)) return fail(`Unknown version ${id}`);
  return { ok: true, state: { ...state, head: id, pending: null } };
}

/** A buffer edit made by the human in the panel. Invalid code is refused and the head is kept. */
export async function applyHuman(state: SessionState, code: string, label: string): Promise<Outcome> {
  const invalid = await validate(code);
  if (invalid !== undefined) return invalid;
  return { ok: true, state: commit(state, code, label, "human") };
}

/** Drop the oldest versions, never the head, until the state serializes within `maxBytes`. */
export function prune(state: SessionState, maxBytes: number): SessionState {
  let excess = Buffer.byteLength(JSON.stringify(state)) - maxBytes;
  if (excess <= 0) return state;
  const versions = state.versions.filter((version) => {
    if (excess <= 0 || version.id === state.head) return true;
    excess -= Buffer.byteLength(JSON.stringify(version)) + 1;
    return false;
  });
  return { ...state, versions };
}

export function setKey(state: SessionState, key: KeyLock | null): SessionState {
  return { ...state, key };
}
