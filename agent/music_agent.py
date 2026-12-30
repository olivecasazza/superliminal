# /// script
# requires-python = ">=3.10"
# dependencies = ["a2a-sdk[http-server]==1.4.1", "mcp==2.4.1", "openai", "uvicorn"]
# ///
"""A2A music-development agent: a chat model driving Strudel through its MCP server.

Run: uv run agent/music_agent.py   (needs `npm install` in agent/ and the Strudel dev server)
"""

import asyncio
import contextlib
import json
import os
import sys
from pathlib import Path

import uvicorn
from a2a.server.agent_execution import AgentExecutor, RequestContext
from a2a.server.events import EventQueue
from a2a.server.request_handlers import DefaultRequestHandler
from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
from a2a.server.tasks import InMemoryTaskStore, TaskUpdater
from a2a.helpers import new_task_from_user_message, new_text_part
from a2a.types import AgentCapabilities, AgentCard, AgentInterface, AgentSkill
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from openai import AsyncOpenAI
from starlette.applications import Starlette

HERE = Path(__file__).resolve().parent
HOST = os.environ.get("MUSIC_AGENT_HOST", "127.0.0.1")
PORT = int(os.environ.get("MUSIC_AGENT_PORT", "9100"))
LLM_URL = os.environ.get("MUSIC_AGENT_LLM_URL", "http://127.0.0.1:8100/v1")
LLM_MODEL = os.environ.get("MUSIC_AGENT_MODEL", "qwen4-35b-a3b")
MAX_STEPS = 12
MAX_RESULT_CHARS = 4000
# Excluded: needs a Gemini key (ai_assist) or returns large base64 blobs.
HIDDEN_TOOLS = {"ai_assist", "audio_capture", "import_midi"}

SYSTEM_PROMPT = """You are a music-development partner for live coding with Strudel.
You hear and edit the session only through your tools. Work in small steps: write or
edit the pattern, validate it, play it, then explain what you changed and why in a few
sentences. Prefer edit_pattern/effect/transform for iterating on the current pattern
over rewriting it. Call get_pattern before editing a pattern you did not just write.
Ask one short question when the musical intent is unclear."""

SKILL = AgentSkill(
    id="strudel-music-dev",
    name="Strudel music development",
    description="Compose, edit, play and refine live-coded Strudel patterns by conversation.",
    tags=["music", "strudel", "live-coding"],
    examples=["Start a dark techno groove at 128 bpm", "Add a ride cymbal and filter the bass"],
)


class MusicExecutor(AgentExecutor):
    def __init__(self, mcp: ClientSession, tools: list[dict]):
        self.mcp = mcp
        self.tools = tools
        self.llm = AsyncOpenAI(base_url=LLM_URL, api_key="none")
        self.histories: dict[str, list[dict]] = {}
        # One browser editor: turns must not interleave.
        self.lock = asyncio.Lock()

    async def execute(self, context: RequestContext, event_queue: EventQueue) -> None:
        if not context.current_task:
            await event_queue.enqueue_event(new_task_from_user_message(context.message))
        updater = TaskUpdater(event_queue, context.task_id, context.context_id)
        await updater.start_work()
        try:
            async with self.lock:
                reply = await self.turn(context.context_id, context.get_user_input())
        except Exception as exc:  # surfaced to the caller as a failed task
            await updater.failed(updater.new_agent_message([new_text_part(f"{type(exc).__name__}: {exc}")]))
            return
        await updater.complete(updater.new_agent_message([new_text_part(reply)]))

    async def cancel(self, context: RequestContext, event_queue: EventQueue) -> None:
        await TaskUpdater(event_queue, context.task_id, context.context_id).cancel()

    async def turn(self, context_id: str, user_text: str) -> str:
        history = self.histories.setdefault(context_id, [{"role": "system", "content": SYSTEM_PROMPT}])
        history.append({"role": "user", "content": user_text})
        for _ in range(MAX_STEPS):
            resp = await self.llm.chat.completions.create(
                model=LLM_MODEL, messages=history, tools=self.tools, max_tokens=1500
            )
            msg = resp.choices[0].message
            history.append(msg.model_dump(exclude_none=True))
            if not msg.tool_calls:
                return msg.content or "(no reply)"
            for call in msg.tool_calls:
                history.append(
                    {"role": "tool", "tool_call_id": call.id, "content": await self.run_tool(call)}
                )
        return "Stopped after reaching the tool-step limit; the session is left as it is."

    async def run_tool(self, call) -> str:
        try:
            args = json.loads(call.function.arguments or "{}")
            print(f"tool {call.function.name} {json.dumps(args)[:200]}", file=sys.stderr, flush=True)
            result = await self.mcp.call_tool(call.function.name, args)
        except Exception as exc:
            return f"tool error: {type(exc).__name__}: {exc}"
        text = "\n".join(c.text for c in result.content if getattr(c, "type", "") == "text")
        text = text[:MAX_RESULT_CHARS]
        return f"tool error: {text}" if result.is_error else text


def build_app() -> Starlette:
    server = StdioServerParameters(
        command="node",
        args=[str(HERE / "node_modules/@williamzujkowski/live-coding-music-mcp/dist/index.js")],
        cwd=str(HERE),
    )
    card = AgentCard(
        name="strudel-music-agent",
        description="Conversational partner for developing music with Strudel live coding.",
        version="0.1.0",
        supported_interfaces=[
            AgentInterface(url=f"http://{HOST}:{PORT}/", protocol_binding="JSONRPC", protocol_version="1.0")
        ],
        capabilities=AgentCapabilities(streaming=False),
        default_input_modes=["text/plain"],
        default_output_modes=["text/plain"],
        skills=[SKILL],
    )
    state: dict = {}

    @contextlib.asynccontextmanager
    async def lifespan(app: Starlette):
        async with contextlib.AsyncExitStack() as stack:
            read, write = await stack.enter_async_context(stdio_client(server))
            session = await stack.enter_async_context(ClientSession(read, write))
            await session.initialize()
            listed = (await session.list_tools()).tools
            tools = [
                {
                    "type": "function",
                    "function": {"name": t.name, "description": t.description or "", "parameters": t.input_schema},
                }
                for t in listed
                if t.name not in HIDDEN_TOOLS
            ]
            handler = DefaultRequestHandler(
                agent_executor=MusicExecutor(session, tools), task_store=InMemoryTaskStore(), agent_card=card
            )
            app.router.routes.extend(create_jsonrpc_routes(handler, rpc_url="/"))
            state["tools"] = len(tools)
            print(f"music agent ready: {len(tools)} tools, model {LLM_MODEL}", file=sys.stderr, flush=True)
            yield

    return Starlette(routes=create_agent_card_routes(card), lifespan=lifespan)


if __name__ == "__main__":
    uvicorn.run(build_app(), host=HOST, port=PORT, log_level="info")
