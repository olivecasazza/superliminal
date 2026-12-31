// In-memory stand-in for the parts of BbPluginApi that server.ts uses, so the
// real plugin backend runs outside BB.
import type { z } from "zod";

interface Tool {
  name: string;
  parameters: z.ZodType;
  execute(params: unknown): Promise<unknown>;
}

interface RouteContext {
  req: { json(): Promise<unknown> };
  json(value: unknown, status?: number): { status: number; body: unknown };
  body(value: null, status: number): { status: number; body: null };
}

type Route = (c: RouteContext) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown };

export function createFakeBb() {
  const kv = new Map<string, unknown>();
  const rpc: Record<string, (input: unknown) => unknown> = {};
  const routes = new Map<string, Route>();
  const tools = new Map<string, Tool>();
  const listeners = new Set<(channel: string, payload: unknown) => void>();
  const disposers: Array<() => void> = [];

  const bb = {
    log: { info() {}, warn() {}, error() {} },
    storage: {
      kv: {
        get: async (key: string) => kv.get(key),
        set: async (key: string, value: unknown) => void kv.set(key, structuredClone(value)),
      },
    },
    realtime: {
      publish(channel: string, payload: unknown) {
        for (const listener of listeners) listener(channel, payload);
      },
    },
    rpc: { register: (_contract: unknown, handlers: typeof rpc) => void Object.assign(rpc, handlers) },
    http: { route: (method: string, path: string, handler: Route) => void routes.set(`${method} ${path}`, handler) },
    agents: {
      registerTool: (definition: Tool) => void tools.set(definition.name, definition),
      experimental_contributeMcpServers() {},
    },
    cli: { register() {} },
    onDispose: (fn: () => void) => void disposers.push(fn),
  };

  return {
    bb,
    onRealtime(listener: (channel: string, payload: unknown) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async callRpc(name: string, input: unknown) {
      const handler = rpc[name];
      if (handler === undefined) throw new Error(`no rpc ${name}`);
      return handler(input);
    },
    async callRoute(method: string, path: string, payload: unknown) {
      const handler = routes.get(`${method} ${path}`);
      if (handler === undefined) return undefined;
      return handler({
        req: { json: async () => payload },
        json: (value, status = 200) => ({ status, body: value }),
        body: (_value, status) => ({ status, body: null }),
      });
    },
    async callTool(name: string, args: unknown) {
      const definition = tools.get(name);
      if (definition === undefined) throw new Error(`no tool ${name}`);
      return definition.execute(definition.parameters.parse(args));
    },
    dispose: () => disposers.forEach((fn) => fn()),
  };
}
