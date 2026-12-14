import { afterEach, describe, expect, it } from "vitest";
import { hub } from "../src/bridge.js";
import { classifyCommand, listBuiltinCommands, runCommand } from "../src/server/actions.js";

// Les commandes slash côté web : pi exécute lui-même les commandes
// d'extension, skills et prompt templates ; les builtins (absentes de
// getCommands()) passent par la table d'équivalents ou sont refusées avec
// leur raison.

interface FakePi {
  sent: Array<{ text: string; options?: Record<string, unknown> }>;
  sessionName?: string;
  thinking?: string;
  commands: Array<{ name: string; description?: string; source: string }>;
  sendUserMessage(text: string, options?: Record<string, unknown>): void;
  setModel(model: unknown): Promise<boolean>;
  getThinkingLevel(): string;
  setThinkingLevel(level: string): void;
  getCommands(): Array<{ name: string; description?: string; source: string }>;
  setSessionName(name: string): void;
}

function installPi(commands: Array<{ name: string; description?: string; source: string }> = []): FakePi {
  const fake: FakePi = {
    sent: [],
    commands,
    sendUserMessage(text: string, options?: Record<string, unknown>) {
      fake.sent.push({ text, options });
    },
    setModel: async () => true,
    getThinkingLevel: () => fake.thinking ?? "off",
    setThinkingLevel(level: string) {
      fake.thinking = level;
    },
    getCommands: () => fake.commands,
    setSessionName(name: string) {
      fake.sessionName = name;
    },
  };
  hub.pi = fake;
  hub.livePi = fake;
  return fake;
}

const originalCtx = hub.ctx;
const originalStreaming = hub.streaming;

function installIdleCtx(): { newSessionCalls: number; compactions: Array<{ customInstructions?: string }>; sessionFile: string | undefined } {
  const state = { newSessionCalls: 0, compactions: [] as Array<{ customInstructions?: string }>, sessionFile: undefined as string | undefined };
  hub.ctx = {
    isIdle: () => true,
    abort: () => {},
    cwd: "/tmp",
    sessionManager: { getBranch: () => [], getSessionFile: () => state.sessionFile, getSessionName: () => undefined },
    newSession: async (options?: { withSession?: (ctx: unknown) => Promise<void> }) => {
      state.newSessionCalls++;
      await options?.withSession?.(hub.ctx);
      return { cancelled: false };
    },
    reload: async () => {},
    compact: (options?: { customInstructions?: string; onComplete?: (r: unknown) => void }) => {
      state.compactions.push({ customInstructions: options?.customInstructions });
      options?.onComplete?.({});
    },
  } as never;
  return state;
}

afterEach(() => {
  hub.pi = null;
  hub.livePi = null;
  hub.ctx = originalCtx;
  hub.streaming = originalStreaming;
});

describe("listBuiltinCommands", () => {
  it("expose les builtins avec leur source", () => {
    const commands = listBuiltinCommands();
    expect(commands.length).toBeGreaterThan(20);
    expect(commands.find((c) => c.name === "new")?.source).toBe("builtin");
    expect(commands.find((c) => c.name === "resume")).toBeTruthy();
  });
});

describe("classifyCommand", () => {
  it("texte sans slash → plain", () => {
    expect(classifyCommand("bonjour")).toMatchObject({ kind: "plain" });
  });

  it("builtin reconnue sans être dans getCommands", () => {
    installPi([]);
    expect(classifyCommand("/new")).toMatchObject({ kind: "builtin", name: "new" });
    expect(classifyCommand("/thinking high")).toMatchObject({ kind: "builtin", name: "thinking", args: "high" });
  });

  it("commande d'extension reconnue", () => {
    installPi([{ name: "webui", description: "web", source: "extension" }]);
    expect(classifyCommand("/webui --port 4174")).toMatchObject({ kind: "extension", name: "webui" });
  });

  it("skill et prompt template reconnues", () => {
    installPi([
      { name: "skill:tdd", source: "skill" },
      { name: "review", source: "prompt" },
    ]);
    expect(classifyCommand("/skill:tdd")).toMatchObject({ kind: "skill" });
    expect(classifyCommand("/review src/")).toMatchObject({ kind: "prompt" });
  });

  it("commande inconnue → plain (traitée comme un message)", () => {
    installPi([]);
    expect(classifyCommand("/inconnue")).toMatchObject({ kind: "plain", name: "inconnue" });
  });
});

describe("runCommand", () => {
  it("laisse pi exécuter une commande d'extension en expandant les templates", async () => {
    const fake = installPi([{ name: "webui", source: "extension" }]);
    const result = await runCommand("/webui --port 4174");
    expect(result).toMatchObject({ ok: true, kind: "extension" });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].text).toBe("/webui --port 4174");
    expect(fake.sent[0].options?.expandPromptTemplates).toBe(true);
  });

  it("laisse pi expanser un skill", async () => {
    const fake = installPi([{ name: "skill:tdd", source: "skill" }]);
    await runCommand("/skill:tdd");
    expect(fake.sent[0].options?.expandPromptTemplates).toBe(true);
  });

  it("un message normal part sans expansion de commandes", async () => {
    const fake = installPi([]);
    await runCommand("explique-moi ce fichier");
    expect(fake.sent[0].options?.expandPromptTemplates).toBeUndefined();
  });

  it("/thinking applique le niveau", async () => {
    const fake = installPi([]);
    const result = await runCommand("/thinking high");
    expect(result).toMatchObject({ ok: true, kind: "builtin" });
    expect(fake.thinking).toBe("high");
    expect(fake.sent).toHaveLength(0);
  });

  it("/thinking sans argument valide est refusé", async () => {
    installPi([]);
    const result = await runCommand("/thinking très-fort");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("niveaux");
  });

  it("/name nomme la session", async () => {
    const fake = installPi([]);
    const result = await runCommand("/name refonte composeur");
    expect(result.ok).toBe(true);
    expect(fake.sessionName).toBe("refonte composeur");
  });

  it("/new crée une session", async () => {
    installPi([]);
    const state = installIdleCtx();
    const result = await runCommand("/new");
    expect(result).toMatchObject({ ok: true, kind: "builtin", name: "new" });
    expect(state.newSessionCalls).toBe(1);
  });

  it("un builtin sans équivalent web est refusé avec sa raison", async () => {
    installPi([]);
    const result = await runCommand("/share");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("/share");
    expect(result.error).toContain("partage");
  });

  it("/compact lance la compaction avec ses instructions", async () => {
    installPi([]);
    const fake = installIdleCtx();
    const result = await runCommand("/compact résume les décisions d'architecture");
    expect(result).toMatchObject({ ok: true, kind: "builtin" });
    expect(fake.compactions).toHaveLength(1);
    expect(fake.compactions[0].customInstructions).toBe("résume les décisions d'architecture");
  });

  it("/compact sans API de compaction est refusé", async () => {
    installPi([]);
    installIdleCtx();
    (hub.ctx as Record<string, unknown>).compact = undefined;
    const result = await runCommand("/compact");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("compaction");
  });

  it("/export refuse une session absente du disque", async () => {
    installPi([]);
    const fake = installIdleCtx();
    fake.sessionFile = "/tmp/inexistant-pour-le-test.jsonl";
    const result = await runCommand("/export");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("pas encore écrite sur disque");
  });

  it("/export refuse une session jamais enregistrée", async () => {
    installPi([]);
    installIdleCtx();
    const result = await runCommand("/export");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("pas encore enregistrée");
  });
});
