import { useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import { store, type CommandInfo, type StudioState } from "../ws";

/**
 * Décide ce que fait Entrée quand l'autocomplétion est ouverte :
 * - "send" : la saisie est déjà exactement la commande surlignée, on envoie ;
 * - "complete" : on complète la ligne avec la commande surlignée ;
 * - "none" : le menu ne s'applique pas (texte avec espace ou hors slash).
 */
export function enterAction(text: string, matches: CommandInfo[], index: number): "send" | "complete" | "none" {
  if (!text.startsWith("/") || text.includes(" ")) return "none";
  const chosen = matches[index] ?? matches[0];
  if (!chosen) return "none";
  return text.trim() === `/${chosen.name}` ? "send" : "complete";
}

export default function Composer({ state }: { state: StudioState }) {
  const [text, setText] = useState("");
  const [slashIndex, setSlashIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const slashQuery = useMemo(() => {
    if (!text.startsWith("/")) return null;
    const first = text.split(/\s/)[0];
    return first.slice(1);
  }, [text]);

  const matches: CommandInfo[] = useMemo(() => {
    if (slashQuery === null) return [];
    const q = slashQuery.toLowerCase();
    const all = state.commands.filter((c) => c.name.toLowerCase().includes(q));
    // Préfixes d'abord (ex. "skill:..." pour "/sk"), puis le reste.
    all.sort((a, b) => {
      const ap = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bp = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return ap - bp || a.name.localeCompare(b.name);
    });
    return all.slice(0, 20);
  }, [slashQuery, state.commands]);

  const showSlash = slashQuery !== null && matches.length > 0 && !text.includes(" ");

  const submit = (mode: "auto" | "steer" | "followUp") => {
    const value = text.trim();
    if (!value) return;
    if (mode === "steer") store.steer(value);
    else if (mode === "followUp") store.followUp(value);
    else store.sendPrompt(value);
    setText("");
    setSlashIndex(0);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showSlash) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIndex((i) => Math.min(i + 1, matches.length - 1));
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        // Une commande déjà écrite en entier s'envoie du premier coup : sinon
        // la première Entrée ne faisait que compléter « /nom », et l'utilisateur
        // croyait que rien ne s'était passé.
        if (enterAction(text, matches, slashIndex) !== "send") {
          e.preventDefault();
          const chosen = matches[slashIndex] ?? matches[0];
          setText(`/${chosen.name} `);
          setSlashIndex(0);
          return;
        }
      } else if (e.key === "Tab") {
        e.preventDefault();
        const chosen = matches[slashIndex] ?? matches[0];
        setText(`/${chosen.name} `);
        setSlashIndex(0);
        return;
      }
      if (e.key === "Escape") {
        setText("");
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit("auto");
    }
  };

  return (
    <div className="composer">
      {showSlash && (
        <div className="slash-menu">
          {matches.map((c, i) => (
            <div
              key={`${c.source}-${c.name}`}
              className={`slash-item ${i === slashIndex ? "active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setText(`/${c.name} `);
                textareaRef.current?.focus();
              }}
            >
              <span className="name">/{c.name}</span>
              <span className="slash-badge">{c.source}</span>
              <span className="desc">{c.description ?? ""}</span>
            </div>
          ))}
        </div>
      )}
      <div className="composer-inner">
        {state.isStreaming && <img className="pi-spinner" src="./logo.svg" alt="pi" />}
        <textarea
          ref={textareaRef}
          value={text}
          placeholder={t("composer.placeholder")}
          rows={Math.min(6, Math.max(2, text.split("\n").length))}
          onChange={(e) => {
            setText(e.target.value);
            setSlashIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="actions">
          {state.isStreaming ? (
            <>
              <button onClick={() => submit("steer")} title="steer">
                {t("composer.steer")}
              </button>
              <button onClick={() => submit("followUp")} title="followUp">
                {t("composer.followUp")}
              </button>
              <button className="danger" disabled={state.isAborting} onClick={() => store.abort()}>
                {state.isAborting ? t("composer.aborting") : t("composer.abort")}
              </button>
            </>
          ) : (
            <button className="primary" onClick={() => submit("auto")}>
              {t("composer.send")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
