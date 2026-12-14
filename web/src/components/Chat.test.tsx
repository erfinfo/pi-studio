import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import Chat from "./Chat.js";
import type { StudioState, ToolItem } from "../ws.js";

/** Le rendu statique échappe les guillemets du JSON. */
function escaped(value: unknown): string {
  return JSON.stringify(value).replace(/"/g, "&quot;");
}

// Sortie d'outil dépliée et complète, arguments entiers dans un bloc replié.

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
    notice: null,
    ask: null,
  };
}

function tool(output?: string, args: Record<string, unknown> = { path: "/etc/hostname" }): ToolItem {
  return { kind: "tool", id: "t1", toolCallId: "call-1", name: "read", args, status: "done", output };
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

describe("Chat — arguments d'outil", () => {
  it("garde le JSON entier dans un bloc replié", () => {
    const big = { contenu: "y".repeat(5000) };
    const html = renderToStaticMarkup(<Chat state={state([tool("ok", big)])} />);
    expect(html).toContain('<details class="tool-args">');
    expect(html).not.toContain('<details class="tool-args" open');
    expect(html).toContain(escaped(big));
    expect(html).toContain(">arguments<");
  });

  it("garde un aperçu d'une ligne dans l'en-tête", () => {
    const args = { chemin: "a".repeat(200) };
    const html = renderToStaticMarkup(<Chat state={state([tool("ok", args)])} />);
    expect(html).toContain('class="tool-args-preview"');
    expect(html).toContain("…</span>");
    expect(html).toContain(escaped(args));
  });
});
