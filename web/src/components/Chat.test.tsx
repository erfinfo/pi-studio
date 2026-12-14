import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import Chat from "./Chat.js";
import type { StudioState, ToolItem } from "../ws.js";

// La sortie d'un outil doit être dépliée d'emblée et affichée en entier :
// c'est ce qui distingue la version web du TUI pour lire un résultat.

beforeAll(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: () => "fr", setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 },
    configurable: true,
  });
});

function state(items: StudioState["items"]): StudioState {
  return {
    connected: true,
    cwd: "/tmp/project",
    commands: [],
    thinkingLevel: "off",
    model: null,
    items,
    streamText: "",
    streamThinking: "",
    artifacts: [],
    activity: { runs: [], isRunning: false },
    isStreaming: false,
    isAborting: false,
    sessions: [],
    models: [],
    error: null,
    ask: null,
  };
}

function tool(output?: string): ToolItem {
  return { kind: "tool", id: "t1", toolCallId: "call-1", name: "read", args: { path: "/etc/hostname" }, status: "done", output };
}

describe("Chat — sortie d'outil", () => {
  it("rend la sortie dans un bloc déplié", () => {
    const html = renderToStaticMarkup(<Chat state={state([tool("omarchybytheway")])} />);
    expect(html).toContain('<details class="tool-output" open');
    expect(html).toContain("omarchybytheway");
    expect(html).toContain(">sortie<");
  });

  it("n'ampute pas une longue sortie", () => {
    const long = "x".repeat(9000);
    const html = renderToStaticMarkup(<Chat state={state([tool(long)])} />);
    expect(html).toContain(long);
  });

  it("n'affiche rien quand l'outil n'a pas de sortie", () => {
    const html = renderToStaticMarkup(<Chat state={state([tool(undefined)])} />);
    expect(html).not.toContain("tool-output");
  });
});
