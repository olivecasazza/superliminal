// Strudel Jam panel: plays the session head, shows the agent's pending proposal,
// and lets the human edit, accept, reject and revert. Audio runs here; the
// server validates code and tells the agent what the panel reports.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { definePluginApp, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract, SessionView } from "./server";
import { Button } from "@/components/ui/button";
import * as player from "@/lib/player";
import { cn } from "@/lib/utils";

const MACRO_CALL = /\bmacro\(\s*'([a-z][a-z0-9_]*)'/g;

function MacroSlider({ name, value, onCommit }: { name: string; value: number; onCommit: (value: number) => void }) {
  const [live, setLive] = useState(value);
  useEffect(() => setLive(value), [value]);
  return (
    <label className="flex items-center gap-3">
      <span className="w-24 truncate">{name}</span>
      <input
        type="range"
        className="flex-1"
        min={0}
        max={1}
        step={0.01}
        value={live}
        onChange={(event) => setLive(Number(event.target.value))}
        onPointerUp={() => onCommit(live)}
        onKeyUp={() => onCommit(live)}
      />
      <span className="w-10 text-right tabular-nums text-muted-foreground">{live.toFixed(2)}</span>
    </label>
  );
}

function useSession() {
  const rpc = useRpc<typeof rpcContract>();
  const [view, setView] = useState<SessionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refetch = useCallback(() => {
    rpc.call("session_get").then(
      (next) => {
        setView(next);
        setError(null);
      },
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
  }, [rpc]);
  useEffect(refetch, [refetch]);
  useRealtime("session-changed", refetch);
  return { rpc, view, error };
}

function JamPage() {
  const { rpc, view, error } = useSession();
  const audio = useSyncExternalStore(player.subscribe, player.snapshot);
  const [draft, setDraft] = useState("");
  const [applyError, setApplyError] = useState<string | null>(null);

  useEffect(() => {
    if (view !== null) setDraft(view.code);
  }, [view?.head]);

  // The player polls by itself; this makes changes immediate while a view is open.
  const auditioned = view?.pending?.auditioning ? view.pending.id : null;
  const macroValues = JSON.stringify(view?.macros);
  useEffect(() => {
    if (player.snapshot().playing) void player.exchange();
  }, [view?.head, auditioned, macroValues]);

  async function run(call: () => Promise<{ ok: boolean; message?: string; line?: number }>) {
    const outcome = await call();
    setApplyError(outcome.ok ? null : `${outcome.message}${outcome.line === undefined ? "" : ` (line ${outcome.line})`}`);
  }

  if (view === null) return <p className="p-6 text-sm text-muted-foreground">{error ?? "Loading session…"}</p>;
  const failure = audio.error ?? view.playback.error;
  const macroNames = [...new Set([...`${view.code}\n${view.pending?.code ?? ""}`.matchAll(MACRO_CALL)].map((match) => match[1]!))];

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6 text-sm">
      <div className="flex items-center gap-3">
        <h1 className="text-base font-semibold">Strudel Jam</h1>
        <Button size="sm" onClick={() => (audio.playing ? player.stop() : void player.start())}>
          {audio.playing ? "Stop" : "Start audio"}
        </Button>
        <span className="text-muted-foreground">
          head {view.head}
          {view.playback.playing && ` · playing ${view.playback.version ?? "nothing"}`}
          {view.key !== null && ` · ${view.key.tonic} ${view.key.mode}`}
        </span>
      </div>

      {failure !== null && <p className="rounded-md border border-destructive p-2 text-destructive">{failure}</p>}

      <textarea
        className="min-h-40 rounded-md border bg-background p-3 font-mono text-xs"
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          variant="outline"
          disabled={draft === view.code}
          onClick={() => void run(() => rpc.call("session_apply", { code: draft, label: "manual edit" }))}
        >
          Apply
        </Button>
        {applyError !== null && <span className="text-destructive">{applyError}</span>}
      </div>

      {view.pending !== null && (
        <section className="flex flex-col gap-2 rounded-md border p-3">
          <div className="font-medium">Proposed: {view.pending.label}</div>
          <pre className="overflow-auto font-mono text-xs">{view.pending.code}</pre>
          {view.pending.violations.length > 0 && (
            <p className="text-warning-foreground">
              Out of key: {view.pending.violations.map((v) => `${v.pitchClass}@${v.start}`).join(", ")}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!audio.playing}
              onClick={() => void run(() => rpc.call("session_audition", { on: !view.pending!.auditioning }))}
            >
              {view.pending.auditioning ? "Hear current" : "Hear proposal"}
            </Button>
            <Button size="sm" onClick={() => void run(() => rpc.call("session_accept"))}>
              Keep
            </Button>
            <Button size="sm" variant="outline" onClick={() => void run(() => rpc.call("session_reject"))}>
              Discard
            </Button>
          </div>
        </section>
      )}

      {macroNames.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="font-medium">Macros</h2>
          {macroNames.map((name) => (
            <MacroSlider
              key={name}
              name={name}
              value={view.macros[name] ?? player.MACRO_DEFAULT}
              onCommit={(value) => void rpc.call("macro_set", { name, value })}
            />
          ))}
        </section>
      )}

      <section className="flex flex-col gap-1">
        <h2 className="font-medium">Versions</h2>
        {[...view.versions].reverse().map((version) => (
          <div key={version.id} className={cn("flex items-center gap-3", version.id === view.head && "font-semibold")}>
            <span className="w-10">{version.id}</span>
            <span className="min-w-0 flex-1 truncate">{version.label}</span>
            <span className="text-muted-foreground">{version.author}</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={version.id === view.head}
              onClick={() => void run(() => rpc.call("session_revert", { version: version.id }))}
            >
              Revert
            </Button>
          </div>
        ))}
      </section>
    </div>
  );
}

export default definePluginApp((app) => {
  // Its cleanup runs when the plugin is reloaded or disabled, the only time audio must stop by itself.
  app.contentScripts.register({ id: "player", mount: () => player.stop });
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "action",
    id: "jam",
    title: "Strudel Jam",
    icon: "Zap",
    layout: "flush",
    component: JamPage,
    run: ({ panel }) => {
      panel.openTab({ tab: { id: "jam", context: { kind: "thread" }, availability: "action" } });
    },
  });
  app.slots.navPanel({
    id: "strudel-jam",
    title: "Strudel Jam",
    icon: "Zap",
    path: "jam",
    component: JamPage,
  });
});
