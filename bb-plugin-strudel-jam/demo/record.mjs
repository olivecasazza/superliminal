// Records the Strudel Jam demo: Playwright drives the real panel in headless Chromium,
// a scripted agent calls the real tools, the page's audio output is tapped, and ffmpeg
// joins picture and sound. Needs dist/ from build.sh, ffmpeg, and PLAYWRIGHT_CORE and
// PLAYWRIGHT_BROWSERS_PATH from the same nixpkgs playwright-driver so the versions match.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
if (process.env.PLAYWRIGHT_CORE === undefined) throw new Error("set PLAYWRIGHT_CORE to the playwright-driver path");
const { chromium } = await import(process.env.PLAYWRIGHT_CORE);

const port = process.env.DEMO_PORT ?? "4401";
const base = `http://127.0.0.1:${port}`;
const outDir = join(process.cwd(), "dist", "recording");
const output = process.env.DEMO_OUT ?? join(process.cwd(), "dist", "strudel-jam-demo.mp4");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const server = spawn(process.execPath, ["dist/server.mjs"], { env: { ...process.env, DEMO_PORT: port }, stdio: ["ignore", "pipe", "inherit"] });
process.on("exit", () => server.kill("SIGTERM"));
await new Promise((resolve, reject) => {
  server.stdout.on("data", (chunk) => String(chunk).includes("demo ready") && resolve());
  server.on("exit", (code) => reject(new Error(`demo server exited with ${code}`)));
});

// Runs in every page before its own scripts: copies everything wired to the speakers into a recorder.
function installAudioTap() {
  const state = { chunks: [], startedAt: 0, recorder: null };
  window.__tap = state;
  const connect = AudioNode.prototype.connect;
  const taps = new WeakMap();
  AudioNode.prototype.connect = function (destination, ...rest) {
    if (destination instanceof AudioDestinationNode) {
      let tap = taps.get(destination.context);
      if (tap === undefined) {
        tap = destination.context.createMediaStreamDestination();
        state.recorder = new MediaRecorder(tap.stream, { mimeType: "audio/webm;codecs=opus" });
        state.recorder.ondataavailable = (event) => state.chunks.push(event.data);
        state.recorder.start(200);
        state.startedAt = Date.now();
        taps.set(destination.context, tap);
      }
      connect.call(this, tap);
    }
    return connect.call(this, destination, ...rest);
  };
}

function installOverlay() {
  addEventListener("DOMContentLoaded", () => {
    document.documentElement.style.zoom = "1.35";
    const style = document.createElement("style");
    style.textContent = `
      #caption { position: fixed; left: 0; right: 0; bottom: 14px; text-align: center; z-index: 9; pointer-events: none;
        font: 600 19px/1.3 system-ui, sans-serif; color: #fff; }
      #caption span { background: rgba(0,0,0,.78); padding: 7px 16px; border-radius: 8px; }
      #agent { position: fixed; top: 10px; right: 10px; width: 330px; z-index: 9; pointer-events: none;
        font: 12px/1.45 ui-monospace, monospace; color: #c8e6c9; background: rgba(0,0,0,.72); padding: 8px 10px;
        border-radius: 8px; display: none; }
      #agent b { color: #fff; } #agent i { color: #9e9e9e; font-style: normal; }`;
    document.head.append(style);
    document.body.insertAdjacentHTML("beforeend", '<div id="caption"></div><div id="agent"></div>');
  });
}

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
});
await context.addInitScript(installAudioTap);
await context.addInitScript(installOverlay);
const page = await context.newPage();
// The video starts with the page; audio timestamps are measured against this.
const startedAt = Date.now();
page.on("pageerror", (error) => console.error("page error:", error.message));

async function caption(text) {
  await page.evaluate((value) => void (document.getElementById("caption").innerHTML = value === "" ? "" : `<span>${value}</span>`), text);
}

/** Calls a real plugin tool as the agent and shows the call beside the panel. */
async function agent(tool, args, summary) {
  const reply = await (await fetch(`${base}/agent`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool, args }) })).json();
  const failed = typeof reply === "object" && reply !== null && reply.isError === true;
  const text = typeof reply === "string" ? reply : (reply.content?.[0]?.text ?? "");
  console.log(`${failed ? "refused" : "ok"} ${tool}: ${text.slice(0, 160)}`);
  await page.evaluate(
    ({ tool: name, summary: line }) => {
      const box = document.getElementById("agent");
      box.style.display = "block";
      box.insertAdjacentHTML("beforeend", `<div><b>${name}</b> <i>${line}</i></div>`);
    },
    { tool, summary },
  );
  return { failed, text };
}

const click = (name) => page.getByRole("button", { name, exact: true }).click();

await page.goto(base);
await page.getByText("Strudel Jam", { exact: true }).waitFor();
await caption("Strudel Jam: make music with an agent. You hear every change before you keep it.");
await pause(4000);

await caption("Start audio: the panel plays the session in your browser.");
await click("Start audio");
await page.getByText(/playing v1/).waitFor({ timeout: 60_000 });
await pause(4500);

await caption("The agent locks the key to C minor.");
await agent("strudel_set_key", { key: { tonic: "C", mode: "minor" } }, "C minor");
await pause(2500);

await caption("It proposes a change. Nothing you hear has changed yet.");
await agent("strudel_propose", { track: "hats", code: 'hats: s("hh*8").gain(0.7)', label: "Add closed hats" }, "Add closed hats");
await page.getByText("Proposed: Add closed hats").waitFor();
await pause(3500);

await caption("Hear proposal: it swaps in at the next cycle.");
await click("Hear proposal");
await pause(6000);

await caption("Keep it: the change becomes a new version.");
await click("Keep");
await pause(3000);

await caption("A bassline with a note outside the key: the panel flags it.");
await agent(
  "strudel_propose",
  { track: "bass", code: 'bass: note("c2 e2 g2 b2").s("sawtooth").lpf(500).gain(0.6)', label: "Bassline" },
  "Bassline (E and B are out of key)",
);
await page.getByText(/Out of key/).waitFor();
await pause(4500);

await caption("Discard it. The music never changed.");
await click("Discard");
await pause(3000);

await caption("The agent fixes the notes and proposes again.");
await agent(
  "strudel_propose",
  { track: "bass", code: 'bass: note("c2 eb2 g2 bb2").s("sawtooth").lpf(500).gain(0.6)', label: "Bassline in C minor" },
  "Bassline in C minor",
);
await page.getByText("Proposed: Bassline in C minor").waitFor();
await pause(2500);
await click("Hear proposal");
await pause(6000);
await click("Keep");
await pause(2500);

await caption("The agent listens to the result: loudness, frequency balance, rhythm.");
const heard = await agent("strudel_listen", { cycles: 1 }, "measure one cycle");
console.log(heard.text.slice(0, 300));
await pause(2500);

await caption("Every step is a version. Go back to any of them.");
await page.getByRole("button", { name: "Revert", exact: true }).last().click();
await pause(7000);

await caption("Strudel Jam: a BB plugin for making music with an agent.");
await pause(3500);

const audioDone = await page.evaluate(async () => {
  const { recorder, chunks, startedAt: tapStart } = window.__tap;
  if (recorder === null) return null;
  await new Promise((resolve) => {
    recorder.onstop = resolve;
    recorder.stop();
  });
  const blob = new Blob(chunks, { type: "audio/webm" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary), startedAt: tapStart };
});
if (audioDone === null) throw new Error("no audio reached the speakers");

const videoPath = await page.video().path();
await context.close();
await browser.close();
server.kill("SIGTERM");

const audioPath = join(outDir, "audio.webm");
writeFileSync(audioPath, Buffer.from(audioDone.base64, "base64"));
const offset = ((audioDone.startedAt - startedAt) / 1000).toFixed(3);
mkdirSync(join(output, ".."), { recursive: true });
execFileSync(
  "ffmpeg",
  ["-y", "-loglevel", "error", "-i", videoPath, "-itsoffset", offset, "-i", audioPath, "-map", "0:v", "-map", "1:a",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-shortest", output],
  { stdio: "inherit" },
);
console.log(`wrote ${output} (audio offset ${offset}s)`);
