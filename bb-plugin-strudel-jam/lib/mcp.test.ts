import { expect, it } from "vitest";
import { z } from "zod";
import { createMcpHandler } from "./mcp";
import { initialState, type SessionState } from "./session";
import { createTools } from "./tools";

function connect() {
  let state: SessionState = initialState('drums: s("bd*4")');
  const handle = createMcpHandler(
    createTools({
      load: async () => state,
      listen: async () => ({ ok: false, message: "no panel" }),
      macros: async () => ({}),
      setMacro: async (name, value) => ({ [name]: value }),
      change: async (step) => {
        const outcome = await step(state);
        if (outcome.ok) state = outcome.state;
        return outcome;
      },
      playback: () => ({ version: null, playing: false, error: null }),
    }),
    "0.0.0",
  );
  const send = (method: string, params?: unknown) => handle({ jsonrpc: "2.0", id: 1, method, params });
  return { handle, send, state: () => state };
}

it("changes the session through tools/call", async () => {
  const mcp = connect();
  const reply = await mcp.send("tools/call", {
    name: "strudel_propose",
    arguments: { track: "hats", code: 'hats: s("~ hh")', label: "hats" },
  });
  expect(reply).not.toHaveProperty("result.isError");
  expect(mcp.state().pending?.code).toBe('drums: s("bd*4")\nhats: s("~ hh")');
});

it("reports bad arguments to the model as a tool error naming the field", async () => {
  const mcp = connect();
  const reply = await mcp.send("tools/call", { name: "strudel_propose", arguments: { code: "x" } });
  expect(reply).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining("label") }] } });
  expect(mcp.state().pending).toBeNull();
});

it("lets clients omit arguments that have defaults", async () => {
  const mcp = connect();
  const tool = z.object({ name: z.string(), inputSchema: z.object({ required: z.array(z.string()).default([]) }) });
  const { result } = z.object({ result: z.object({ tools: z.array(tool) }) }).parse(await mcp.send("tools/list"));
  expect(result.tools.find(({ name }) => name === "strudel_query")?.inputSchema.required).toEqual([]);
});

it("does not answer notifications and rejects unknown methods, tools and malformed input", async () => {
  const mcp = connect();
  expect(await mcp.handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  expect(await mcp.send("nope")).toMatchObject({ error: { code: -32601 } });
  expect(await mcp.send("tools/call", { name: "nope" })).toMatchObject({ error: { code: -32602 } });
  expect(await mcp.handle([])).toMatchObject({ error: { code: -32600 } });
});
