// @strudel/* ship no types; declare only the surface lib/ uses.
interface StrudelSpan {
  begin: unknown;
  end: unknown;
}
interface StrudelHap {
  whole?: StrudelSpan;
  part: StrudelSpan;
  value: unknown;
}

declare module "@strudel/core" {
  export function evalScope(...modules: Array<Promise<unknown> | unknown>): Promise<unknown[]>;
  export function noteToMidi(note: string): number;
  export const silence: unknown;
  export function signal(read: () => number): unknown;
  export const Pattern: { prototype: Record<string, unknown> };
  export function repl(options: {
    defaultOutput: (...args: unknown[]) => unknown;
    getTime: () => number;
    transpiler: unknown;
    onEvalError?: (err: unknown) => void;
    setInterval?: typeof setInterval;
    clearInterval?: typeof clearInterval;
  }): {
    evaluate(
      code: string,
      autostart?: boolean,
    ): Promise<{ queryArc(begin: number, end: number): StrudelHap[] } | undefined>;
    scheduler: { cps: number };
  };
}
declare module "@strudel/mini" {}
declare module "@strudel/tonal" {}
declare module "@strudel/transpiler" {
  export const transpiler: unknown;
}
