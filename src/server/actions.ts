/**
 * Actions du bridge : opérations demandées par les clients web et exécutées
 * contre l'API pi via le hub (pi + ctx de commande stashé).
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { clearActivity as clearActivityRuntime, getActivityState, markActivityAbortRequested, switchActivityProject } from "../activity/runtime.js";
import { emitToWeb, hub } from "../bridge.js";

// ---------------------------------------------------------------------------
// Types lâches sur l'API pi (les types exacts vivent dans pi-coding-agent;
// on ne dépend que des formes documentées).
// ---------------------------------------------------------------------------

interface PiApi {
  /** `expandPromptTemplates: true` fait exécuter par pi les commandes d'extension
   *  (dist/core/agent-session.js, `_tryExecuteExtensionCommand`) puis expanse les
   *  skills et prompt templates — l'option n'est pas dans la signature publiée. */
  sendUserMessage(
    text: string,
    options?: { deliverAs?: "steer" | "followUp"; expandPromptTemplates?: boolean },
  ): void;
  setModel(model: unknown): Promise<boolean>;
  events?: { emit(channel: string, data: unknown): void };
  getThinkingLevel(): string;
  setThinkingLevel(level: string): void;
  getCommands(): Array<{ name: string; description?: string; source: string }>;
  setSessionName(name: string): void;
  getAgentDir?(): string;
}

interface ModelRegistry {
  getAll(): Array<{ provider: string; id: string; name?: string }>;
  hasConfiguredAuth(model: unknown): boolean;
  find(provider: string, modelId: string): unknown | undefined;
}

interface SessionManagerLike {
  getBranch(): Array<Record<string, unknown>>;
  getSessionFile(): string | undefined;
  getSessionName(): string | undefined;
}

interface CommandCtx {
  isIdle(): boolean;
  abort(): void;
  cwd: string;
  modelRegistry: ModelRegistry;
  scopedModels?: ReadonlyArray<{ model: { provider: string; id: string; name?: string } }>;
  sessionManager: SessionManagerLike;
  getContextUsage(): { tokens: number | null; contextWindow: number; percent: number | null } | undefined;
  newSession(options?: { withSession?: (ctx: unknown) => Promise<void> }): Promise<{ cancelled: boolean }>;
  switchSession(path: string, options?: { withSession?: (ctx: unknown) => Promise<void> }): Promise<unknown>;
  fork(entryId: string, options?: { withSession?: (ctx: unknown) => Promise<void> }): Promise<{ cancelled: boolean }>;
  reload(): Promise<void>;
  /** Compaction manuelle (ExtensionContext.compact) : asynchrone, avec rappels. */
  compact?(options?: {
    customInstructions?: string;
    onComplete?: (result: unknown) => void;
    onError?: (error: Error) => void;
  }): void;
}

const SESSION_OP_TIMEOUT_MS = 60_000;

function pi(): PiApi {
  const value = hub.livePi ?? hub.pi;
  if (!value) throw new Error("extension pi non initialisée");
  return value as PiApi;
}

function ctx(): CommandCtx {
  if (!hub.ctx) throw new Error("contexte de commande indisponible — lancez /webui dans le TUI");
  return hub.ctx as CommandCtx;
}

function modelRegistry(): ModelRegistry {
  const value = hub.modelRegistry ?? (hub.liveCtx as { modelRegistry?: unknown } | null)?.modelRegistry;
  if (!value) throw new Error("registre des modèles Pi indisponible");
  return value as ModelRegistry;
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error("timeout — confirmation en attente dans le TUI ?")), SESSION_OP_TIMEOUT_MS),
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Snapshot / état
// ---------------------------------------------------------------------------

export function getSnapshot(): Record<string, unknown> {
  const c = (hub.liveCtx ?? hub.ctx) as CommandCtx | null;
  let messages: unknown[] = [];
  let sessionFile: string | undefined;
  let sessionName: string | undefined;
  if (c) {
    try {
      messages = c.sessionManager
        .getBranch()
        .filter((e) => e.type === "message")
        .map((e) => ({ id: e.id, message: e.message }));
    } catch {
      messages = [];
    }
    try {
      sessionFile = c.sessionManager.getSessionFile();
      sessionName = c.sessionManager.getSessionName();
    } catch {
      // ignore
    }
  }
  let model: unknown = hub.model;
  if (!model) {
    try {
      model = (c as { model?: unknown } | null)?.model ?? null;
    } catch {
      // ignore
    }
  }
  return {
    type: "snapshot",
    cwd: hub.cwd,
    sessionFile,
    sessionName,
    commands: [...safe(() => pi().getCommands(), []), ...listBuiltinCommands()],
    thinkingLevel: safe(() => pi().getThinkingLevel(), "off"),
    model,
    isStreaming: hub.streaming.active,
    streaming: hub.streaming,
    messages,
    artifacts: [...hub.artifacts.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    activity: getActivityState(),
    contextUsage: safe(() => c?.getContextUsage(), undefined),
  };
}

/** Patch d'état léger poussé après les événements (fin de tour, changement de modèle…). */
export function getStatePatch(): Record<string, unknown> {
  const c = (hub.liveCtx ?? hub.ctx) as CommandCtx | null;
  let model: unknown = hub.model;
  if (!model) {
    try {
      model = (c as { model?: unknown } | null)?.model ?? null;
    } catch {
      // ignore
    }
  }
  return {
    type: "state_patch",
    contextUsage: safe(() => c?.getContextUsage(), undefined),
    thinkingLevel: safe(() => pi().getThinkingLevel(), "off"),
    model,
    isStreaming: hub.streaming.active,
  };
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

export function sendPrompt(
  text: string,
  deliverAs?: "steer" | "followUp",
  expandPromptTemplates = false,
): void {
  const streaming = hub.streaming.active || !((hub.liveCtx ?? hub.ctx) as CommandCtx | null)?.isIdle?.();
  const mode = deliverAs ?? (streaming ? "followUp" : undefined);
  const options: { deliverAs?: "steer" | "followUp"; expandPromptTemplates?: boolean } = {};
  if (mode) options.deliverAs = mode;
  if (expandPromptTemplates) options.expandPromptTemplates = true;
  pi().sendUserMessage(text, options);
}

export function abort(): void {
  markActivityAbortRequested();
  ctx().abort();
}

export async function clearActivity(): Promise<Record<string, unknown>> {
  await clearActivityRuntime();
  return { type: "activity_cleared", activity: getActivityState() };
}

// ---------------------------------------------------------------------------
// Modèle / thinking
// ---------------------------------------------------------------------------

export function listModels(): Array<{ provider: string; id: string; name?: string }> {
  const registry = modelRegistry();
  const scoped = hub.scopedModels as ReadonlyArray<{
    model: { provider: string; id: string; name?: string };
  }>;
  // Pi 0.84 remplit getAvailable() de façon asynchrone et son snapshot peut être
  // vide dans un hôte sans interaction TUI. getAll() contient déjà le catalogue
  // fusionné (built-ins, models.json, extensions); hasConfiguredAuth applique le
  // même filtre de fournisseurs configurés sans refaire de requêtes réseau.
  const models = scoped.length > 0
    ? scoped.map((entry) => entry.model)
    : registry.getAll().filter((model) => registry.hasConfiguredAuth(model));
  return models.map((m) => ({
    provider: m.provider,
    id: m.id,
    name: m.name,
  }));
}

export async function setModel(provider: string, modelId: string): Promise<{ ok: boolean; error?: string }> {
  const model = modelRegistry().find(provider, modelId);
  if (!model) return { ok: false, error: `modèle introuvable: ${provider}/${modelId}` };
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolvePromise) => {
    const timeout = setTimeout(() => {
      hub.pendingModelChanges.delete(requestId);
      resolvePromise({ ok: false, error: "délai dépassé lors du changement de modèle" });
    }, 10_000);
    hub.pendingModelChanges.set(requestId, (result) => {
      clearTimeout(timeout);
      resolvePromise(result);
    });
    pi().events?.emit("pi-studio:set-model", { requestId, provider, modelId });
  });
}

export function setThinking(level: string): void {
  pi().setThinkingLevel(level);
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

interface SessionListItem {
  path: string;
  id: string;
  cwd: string;
  name?: string;
  firstMessage?: string;
  modified?: string;
}

export async function listSessions(): Promise<SessionListItem[]> {
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  const list = await SessionManager.list(hub.cwd);
  return (list as unknown as Array<Record<string, unknown>>).map((s) => ({
    path: String(s.path ?? ""),
    id: String(s.id ?? ""),
    cwd: String(s.cwd ?? ""),
    name: s.name ? String(s.name) : undefined,
    firstMessage: s.firstMessage ? String(s.firstMessage) : undefined,
    modified: s.modified ? String(s.modified) : undefined,
  }));
}

/**
 * Après un remplacement de session, le ctx capturé devient stale (erreur
 * explicite de pi). Le callback withSession reçoit le ctx frais : on le
 * re-stashe immédiatement pour les opérations suivantes.
 */
async function restash(newCtx: unknown): Promise<void> {
  hub.ctx = newCtx;
  const cwd = (newCtx as { cwd?: string }).cwd;
  if (cwd) {
    hub.cwd = cwd;
    await switchActivityProject(cwd);
  }
}

export async function newSession(): Promise<void> {
  const c = ctx();
  if (!c.isIdle()) throw new Error("agent occupé");
  await withTimeout(c.newSession({ withSession: restash }));
}

export async function resumeSession(path: string): Promise<void> {
  const c = ctx();
  if (!c.isIdle()) throw new Error("agent occupé");
  if (!existsSync(path)) throw new Error(`session introuvable: ${path}`);
  await withTimeout(c.switchSession(path, { withSession: restash }));
}

export async function forkSession(entryId: string): Promise<void> {
  const c = ctx();
  if (!c.isIdle()) throw new Error("agent occupé");
  await withTimeout(c.fork(entryId, { withSession: restash }));
}

// ---------------------------------------------------------------------------
// Commandes slash
//
// Trois familles, trois traitements :
//  - builtin (liste figée de pi, dist/core/slash-commands.js) : absentes de
//    getCommands() et câblées en dur dans le TUI. Le web n'exécute que celles
//    qui ont un équivalent réel (table ci-dessous), et répond honnêtement
//    pour les autres ;
//  - extension / skill / prompt template : pi sait les exécuter lui-même
//    depuis sendUserMessage(texte, { expandPromptTemplates: true })
//    (dist/core/agent-session.js : _tryExecuteExtensionCommand, puis
//    _expandSkillCommand et expandPromptTemplate). On lui passe donc le texte
//    brut, sans répliquer son pipeline ;
//  - tout le reste : message normal.
// ---------------------------------------------------------------------------

export type CommandKind = "builtin" | "extension" | "skill" | "prompt" | "plain";

/** Commandes intégrées de pi 1.10 — miroir de BUILTIN_SLASH_COMMANDS. */
const BUILTIN_COMMANDS: ReadonlyArray<{ name: string; description: string }> = [
  { name: "settings", description: "Ouvrir les réglages" },
  { name: "model", description: "Choisir le modèle (sélecteur du TUI)" },
  { name: "tree", description: "Naviguer dans l'arbre de session" },
  { name: "thinking", description: "Régler le niveau de réflexion" },
  { name: "scoped-models", description: "Activer/désactiver les modèles du cycle Ctrl+P" },
  { name: "export", description: "Exporter la session (HTML ou JSONL)" },
  { name: "import", description: "Importer une session JSONL" },
  { name: "share", description: "Partager la session" },
  { name: "bug", description: "Signaler un bogue aux développeurs de pi" },
  { name: "copy", description: "Copier le dernier message dans le presse-papiers" },
  { name: "name", description: "Nommer la session" },
  { name: "session", description: "Infos et statistiques de session" },
  { name: "changelog", description: "Afficher les nouveautés" },
  { name: "hotkeys", description: "Afficher les raccourcis clavier" },
  { name: "fork", description: "Créer un fork depuis un message" },
  { name: "clone", description: "Dupliquer la session ici" },
  { name: "trust", description: "Enregistrer la confiance du projet" },
  { name: "login", description: "Configurer l'authentification d'un fournisseur" },
  { name: "logout", description: "Retirer l'authentification d'un fournisseur" },
  { name: "new", description: "Nouvelle session" },
  { name: "compact", description: "Compacter le contexte" },
  { name: "resume", description: "Reprendre une autre session" },
  { name: "reload", description: "Recharger extensions, skills, prompt templates et thèmes" },
  { name: "quit", description: `Quitter pi` },
];

const BUILTIN_NAMES = new Set(BUILTIN_COMMANDS.map((c) => c.name));

/** Ce que le web sait faire d'une commande builtin. */
const BUILTIN_RUNNERS: Record<string, (args: string) => Promise<{ ok: boolean; error?: string; notice?: string }>> = {
  new: async () => {
    await newSession();
    return { ok: true };
  },
  thinking: async (args) => {
    const level = args.trim();
    const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
    if (!levels.includes(level)) {
      return { ok: false, error: `/thinking <niveau> — niveaux : ${levels.join(", ")}` };
    }
    setThinking(level);
    return { ok: true };
  },
  name: async (args) => {
    const name = args.trim();
    if (!name) return { ok: false, error: "/name <nom> — nom manquant" };
    pi().setSessionName(name);
    return { ok: true };
  },
  reload: async () => {
    await withTimeout(ctx().reload());
    return { ok: true };
  },
  compact: async (args) => {
    const c = ctx();
    if (typeof c.compact !== "function") return { ok: false, error: "compaction indisponible dans cette version de pi" };
    const instructions = args.trim();
    c.compact({
      ...(instructions ? { customInstructions: instructions } : {}),
      onComplete: () => emitToWeb({ type: "notice", text: "contexte compacté" }),
      onError: (error) => emitToWeb({ type: "notice", text: `compaction échouée : ${error.message}` }),
    });
    return { ok: true };
  },
  export: async (args) => {
    const target = args.trim();
    const sessionFile = ctx().sessionManager.getSessionFile();
    if (!sessionFile) return { ok: false, error: "/export : cette session n'est pas encore enregistrée sur disque" };
    if (!existsSync(sessionFile)) {
      // `pi -p` n'écrit sa session qu'en fin de tour : message net plutôt que
      // le « File not found » brut du SDK.
      return { ok: false, error: "/export : la session n'est pas encore écrite sur disque, réessaie dans un instant" };
    }
    const outputPath = target
      ? resolve(hub.cwd, target)
      : resolve(homedir(), `pi-session-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.html`);
    const html = await exportSessionHtml(sessionFile, outputPath);
    return { ok: true, notice: `session exportée : ${html}` };
  },
};

/** Équivalent web des builtins qui n'ont pas d'exécution directe. */
const BUILTIN_HINTS: Record<string, string> = {
  model: "utilise le sélecteur de modèle en haut de la page",
  resume: "utilise la liste des sessions (bouton Sessions)",
  fork: "utilise le bouton Fork sur un message de la conversation",
  tree: "utilise le panneau des sessions pour changer de branche",
  clone: "utilise la liste des sessions",
  session: "les statistiques de session ne sont pas encore affichées côté web",
  import: "import non exposé côté web",
  share: "partage non exposé côté web",
  copy: "sélectionne le texte dans la conversation",
  settings: "réglages non exposés côté web",
  "scoped-models": "cycle de modèles non exposé côté web",
  trust: "gestion de la confiance non exposée côté web",
  login: "authentification à faire dans le TUI",
  logout: "authentification à faire dans le TUI",
  changelog: "afficher le journal des versions dans le TUI",
  hotkeys: "raccourcis clavier du TUI sans équivalent ici",
  bug: "signaler un bogue depuis le TUI",
  quit: "ferme l'onglet ou arrête le processus pi",
};

export function listBuiltinCommands(): Array<{ name: string; description: string; source: string }> {
  return BUILTIN_COMMANDS.map((c) => ({ ...c, source: "builtin" }));
}

/** Répertoire de ce fichier (src/server à l'exécution). */
function thisDir(): string {
  try {
    return dirname(fileURLToPath(import.meta.url));
  } catch {
    return hub.cwd;
  }
}

/**
 * Export HTML d'une session. `exportFromFile` n'est pas dans la carte
 * `exports` du paquet : on charge le fichier réel depuis la copie du SDK la
 * plus proche. On cherche d'abord à côté de pi (installation par npm), puis
 * la copie locale de pi-studio — la version y est alignée sur le pi installé.
 */
async function exportSessionHtml(sessionFile: string, outputPath: string): Promise<string> {
  const { getPackageDir, VERSION } = await import("@earendil-works/pi-coding-agent");
  const candidates = [
    resolve(getPackageDir(), "dist/core/export-html/index.js"),
    resolve(thisDir(), "../../node_modules/@earendil-works/pi-coding-agent/dist/core/export-html/index.js"),
  ];
  const modulePath = candidates.find((path) => existsSync(path));
  if (!modulePath) {
    throw new Error(`module d'export introuvable (version de pi ${VERSION})`);
  }
  const mod = (await import(pathToFileURL(modulePath).href)) as {
    exportFromFile(inputPath: string, options?: { outputPath?: string } | string): Promise<string>;
  };
  return mod.exportFromFile(sessionFile, { outputPath });
}

export function classifyCommand(text: string): { kind: CommandKind; name: string; args: string } {
  if (!text.startsWith("/")) return { kind: "plain", name: "", args: text };
  const space = text.search(/\s/);
  const name = (space === -1 ? text.slice(1) : text.slice(1, space)).trim();
  const args = space === -1 ? "" : text.slice(space + 1);
  if (BUILTIN_NAMES.has(name)) return { kind: "builtin", name, args };
  const found = safe(() => pi().getCommands(), []).find((c) => c.name === name);
  if (!found) return { kind: "plain", name, args };
  if (found.source === "extension") return { kind: "extension", name, args };
  if (found.source === "skill") return { kind: "skill", name, args };
  if (found.source === "prompt") return { kind: "prompt", name, args };
  return { kind: "plain", name, args };
}

/**
 * Exécute une entrée du composeur. Un texte sans « / » part comme message.
 * Une commande connue est laissée à pi (exécution de l'extension, expansion
 * du skill ou du template), une builtin est câblée ou refusée avec sa raison.
 */
export async function runCommand(
  text: string,
  deliverAs?: "steer" | "followUp",
): Promise<{ ok: boolean; kind: CommandKind; name?: string; error?: string; notice?: string }> {
  const command = classifyCommand(text);
  if (command.kind === "plain") {
    sendPrompt(text, deliverAs);
    return { ok: true, kind: "plain" };
  }
  if (command.kind === "builtin") {
    const runner = BUILTIN_RUNNERS[command.name];
    if (!runner) {
      const hint = BUILTIN_HINTS[command.name] ?? "sans équivalent web pour l'instant";
      return { ok: false, kind: "builtin", name: command.name, error: `/${command.name} : ${hint}` };
    }
    try {
      const result = await runner(command.args);
      return {
        ok: result.ok,
        kind: "builtin",
        name: command.name,
        ...(result.error ? { error: result.error } : {}),
        ...(result.notice ? { notice: result.notice } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        kind: "builtin",
        name: command.name,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  sendPrompt(text, deliverAs, true);
  return { ok: true, kind: command.kind, name: command.name };
}

// ---------------------------------------------------------------------------
// Fichiers (artifacts)
// ---------------------------------------------------------------------------

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp"]);

export function readArtifactFile(path: string): { content?: string; base64?: string; mime?: string; error?: string } {
  // Lecture seule, déjà protégée par le token. Le token donne de toute façon
  // accès à l'agent (qui a accès complet au FS) : restreindre au cwd serait
  // du théâtre de sécurité. On se limite donc à vérifier que c'est un fichier.
  const abs = resolve(hub.cwd, path);
  if (!existsSync(abs) || !statSync(abs).isFile()) return { error: "fichier introuvable" };
  const ext = `.${basename(abs).split(".").pop()?.toLowerCase() ?? ""}`;
  if (IMAGE_EXTS.has(ext)) {
    const mime =
      ext === ".svg" ? "image/svg+xml" : ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : ext === ".webp" ? "image/webp" : "image/jpeg";
    return { base64: readFileSync(abs).toString("base64"), mime };
  }
  const content = readFileSync(abs, "utf-8");
  return { content: content.length > 500_000 ? content.slice(0, 500_000) : content };
}
