// Serves the real panel and the real plugin backend over HTTP for the demo recording.
// The recording script plays the agent through POST /agent.
import { createServer, type IncomingMessage } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { isMainThread } from "node:worker_threads";
import plugin from "../server";
import { createFakeBb } from "./fake-bb";

const PLUGIN_HTTP = "/api/v1/plugins/strudel-jam/http/";
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

// The sandboxed evaluator re-imports this module in a worker thread.
async function main() {
  const root = process.env.DEMO_ROOT ?? join(import.meta.dirname, "..", "dist");
  const port = Number(process.env.DEMO_PORT ?? 4401);
  const fake = createFakeBb();
  await plugin(fake.bb as never);

  const read = async (request: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    return text === "" ? null : JSON.parse(text);
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body === null ? "" : JSON.stringify(body));
    };
    try {
      if (request.method === "GET" && url.pathname === "/events") {
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        response.write(": open\n\n");
        const stop = fake.onRealtime((channel, payload) => response.write(`data: ${JSON.stringify({ channel, payload })}\n\n`));
        request.on("close", stop);
        return;
      }
      if (request.method === "POST" && url.pathname === "/rpc") {
        const { name, input } = (await read(request)) as { name: string; input: unknown };
        return send(200, (await fake.callRpc(name, input ?? null)) ?? null);
      }
      if (request.method === "POST" && url.pathname === "/agent") {
        const { tool, args } = (await read(request)) as { tool: string; args: unknown };
        return send(200, await fake.callTool(tool, args ?? {}));
      }
      if (request.method === "POST" && url.pathname.startsWith(PLUGIN_HTTP)) {
        const result = await fake.callRoute("POST", `/${url.pathname.slice(PLUGIN_HTTP.length)}`, await read(request));
        return result === undefined ? send(404, { error: "no route" }) : send(result.status, result.body);
      }
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const body = await readFile(join(root, file));
      response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
      response.end(body);
    } catch (error) {
      send(500, { error: String(error) });
    }
  });
  server.listen(port, "127.0.0.1", () => console.log(`demo ready on http://127.0.0.1:${port}/`));
  process.on("SIGTERM", () => {
    fake.dispose();
    server.close();
    process.exit(0);
  });
}

if (isMainThread) void main();
