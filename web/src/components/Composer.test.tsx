import { describe, expect, it } from "vitest";
import { enterAction } from "./Composer.js";
import type { CommandInfo } from "../ws.js";

// Entrée dans le composeur quand l'autocomplétion est ouverte : une commande
// déjà écrite en entier doit partir du premier coup, sans deuxième Entrée.

const cmds: CommandInfo[] = [
  { name: "compact", description: "Compacter", source: "builtin" },
  { name: "thinking", description: "Niveau de réflexion", source: "builtin" },
  { name: "ping-web", description: "preuve", source: "extension" },
];

describe("enterAction", () => {
  it("envoie quand la saisie est exactement la commande surlignée", () => {
    expect(enterAction("/compact", cmds, 0)).toBe("send");
    expect(enterAction("/ping-web", cmds, 2)).toBe("send");
  });

  it("complète quand la saisie est un préfixe", () => {
    expect(enterAction("/thin", cmds, 1)).toBe("complete");
    expect(enterAction("/", cmds, 0)).toBe("complete");
  });

  it("complète quand la commande surlignée n'est pas celle qui est écrite", () => {
    expect(enterAction("/ping-web", cmds, 0)).toBe("complete");
  });

  it("ne s'applique pas à un texte avec argument", () => {
    expect(enterAction("/thinking high", cmds, 1)).toBe("none");
  });

  it("ne s'applique pas hors slash", () => {
    expect(enterAction("bonjour", cmds, 0)).toBe("none");
  });

  it("ignore les espaces autour de la commande", () => {
    expect(enterAction(" /compact ", cmds, 0)).toBe("none");
  });
});
