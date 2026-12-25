// Stateless MCP (Streamable HTTP, JSON responses) over the shared tool list.
import { z } from "zod";
import type { ToolDefinition } from "./tools";

const PROTOCOL_VERSION = "2025-06-18";

const requestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
const callSchema = z.object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) });

type Id = string | number | null;

function rpcError(id: Id, code: number, message: string) {
  return { jsonrpc: "2.0" as const, id, error: { code, message } };
}

/** Answers one JSON-RPC message; null means it was a notification and has no reply. */
export function createMcpHandler(tools: ToolDefinition[], version: string) {
  const listed = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.parameters, { io: "input" }),
  }));

  return async (body: unknown) => {
    const message = requestSchema.safeParse(body);
    if (!message.success) return rpcError(null, -32600, "Invalid request");
    const { id, method, params } = message.data;
    if (id === undefined) return null;
    const reply = (result: unknown) => ({ jsonrpc: "2.0" as const, id, result });

    switch (method) {
      case "initialize":
        return reply({
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "strudel-jam", version },
        });
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: listed });
      case "tools/call": {
        const call = callSchema.safeParse(params);
        if (!call.success) return rpcError(id, -32602, "Invalid tool call");
        const tool = tools.find((candidate) => candidate.name === call.data.name);
        if (tool === undefined) return rpcError(id, -32602, `Unknown tool ${call.data.name}`);
        const args = tool.parameters.safeParse(call.data.arguments);
        if (!args.success) {
          return reply({ content: [{ type: "text", text: z.prettifyError(args.error) }], isError: true });
        }
        const result = await tool.execute(args.data);
        return reply(typeof result === "string" ? { content: [{ type: "text", text: result }] } : result);
      }
      default:
        return rpcError(id, -32601, `Unknown method ${method}`);
    }
  };
}
