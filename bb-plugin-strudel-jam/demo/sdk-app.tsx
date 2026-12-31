// Replaces @get-bb/plugin-sdk/app in the demo bundle: the panel talks to demo/server.ts.
import { useEffect, useRef } from "react";
import type { ComponentType } from "react";

export const registered: { panel: ComponentType | null } = { panel: null };

export function definePluginApp(setup: (app: unknown) => void) {
  setup({
    contentScripts: { register() {} },
    slots: {
      experimental_tab() {},
      navPanel({ component }: { component: ComponentType }) {
        registered.panel = component;
      },
    },
  });
  return setup;
}

export function useRpc<_Contract>() {
  return {
    async call(name: string, input: unknown = null) {
      const response = await fetch("/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, input }),
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json();
    },
  };
}

let source: EventSource | undefined;
const handlers = new Set<(channel: string) => void>();

export function useRealtime(channel: string, handler: () => void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    source ??= new EventSource("/events");
    source.onmessage = (event) => {
      const message = JSON.parse(event.data) as { channel: string };
      for (const listener of handlers) listener(message.channel);
    };
    const listener = (name: string) => name === channel && latest.current();
    handlers.add(listener);
    return () => void handlers.delete(listener);
  }, [channel]);
}
