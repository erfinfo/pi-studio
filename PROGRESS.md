# PROGRESS.md — pi-studio

## 2026-12-14 — /compact et /export depuis le web

### Fait
- `/compact [instructions]` câblée sur `ExtensionContext.compact()` : compaction lancée, résultat et échec renvoyés dans un bandeau d'avis
- `/export [chemin]` écrit le HTML de la session : chemin donné résolu dans le cwd, sinon `~/pi-session-<horodatage>.html`
- `exportFromFile` n'est pas dans la carte `exports` du paquet : chargé par chemin réel, d'abord à côté de pi (`getPackageDir()`), sinon la copie locale du SDK, remontée en `^1.10.0` pour coller au pi installé
- Nouveau canal d'avis dans le web (`notice`) : bandeau refermable au-dessus du composeur, alimenté par la réponse de la commande ou par un événement `notice`
- Messages nets quand la session n'est pas encore écrite sur disque (cas de `pi -p`) au lieu du « File not found » du SDK

### Preuves
- 73 tests verts (`tests/commands.test.ts` : compaction avec instructions, compaction sans API, export sans session, export sans fichier sur disque), `tsc` propre serveur et web, `dist` reconstruit
- Chrome réel sur une session pi vivante : `/compact` renvoie bien le verdict de pi (« Nothing to compact (session too small) ») dans le bandeau d'avis
- Sonde hors dépôt : `runCommand("/export …")` sur une vraie session pi 1.10 a produit un HTML de 449 012 octets

## 2026-12-14 — Arguments d'outil en entier

### Fait
- La carte d'outil coupait le JSON des arguments à 300 caractères
- L'en-tête garde un aperçu d'une ligne (80 caractères + …) pour lire vite un chemin ou une commande
- Un bloc `details.tool-args` replié porte le JSON complet, borné en hauteur comme la sortie
- Libellé « arguments » ajouté aux locales fr

### Preuves
- `web/src/components/Chat.test.tsx` : JSON de 5 000 caractères présent en entier dans le bloc replié, aperçu tronqué à l'en-tête (5 cas sur la carte)
- 70 tests verts, `tsc --noEmit` propre côté web, `web/dist` reconstruit
- Chrome réel sur une session pi vivante : carte `bash` avec `details.tool-args` replié, aperçu de 81 caractères finissant par « … », sortie dépliée

### Limite rencontrée
- Un second tour déclenché par WebSocket dans un processus `pi -p` est refusé par pi (« extension ctx is stale ») : en mode impression la session est close à la fin du tour, l'API capturée est périmée. Sans effet sur l'usage réel (TUI + serveur persistant), mais c'est un piège pour les essais automatisés.

## 2026-12-14 — Entrée envoie une commande déjà complète

### Fait
- Dans le composeur web, quand l'autocomplétion slash est ouverte, Entrée complétait toujours la ligne : sur une commande sans argument il fallait appuyer deux fois, et la première semblait ne rien faire
- La décision est isolée dans `enterAction(text, matches, index)` : `send` si la saisie est exactement la commande surlignée, `complete` si c'est un préfixe, `none` hors du menu
- Tab complète toujours ; Entrée envoie quand la commande est déjà écrite en entier

### Preuves
- `web/src/components/Composer.test.tsx` : 6 cas (envoi, préfixe, surlignage différent, argument présent, hors slash)
- 68 tests verts, `tsc --noEmit` propre côté web, `web/dist` reconstruit
- Navigateur réel : `/ping-web` tapé puis **une seule** Entrée → le gestionnaire de l'extension a journalisé `ping-web args=`

## 2026-12-14 — Sorties d'outils dépliées dans le web

### Fait
- La carte d'outil affiche sa sortie dans un bloc ouvert d'emblée (`<details open>`) au lieu d'un résumé à cliquer
- La sortie n'est plus tronquée à 4 000 caractères : le texte complet est rendu, borné visuellement par `max-height: 24rem` avec défilement
- Libellé « sortie » passé dans les locales fr (plus de chaîne anglaise en dur)

### Preuves
- `web/src/components/Chat.test.tsx` : bloc déplié, sortie de 9 000 caractères non amputée, rien quand l'outil n'a pas de sortie (3 cas)
- 62 tests verts, `tsc --noEmit` propre côté serveur et côté web
- Rendu réel vérifié dans Chrome sur une session pi vivante : une carte `read` avec la sortie du fichier, `details[open]=true`, libellé « sortie », contenu complet

## 2026-12-14 — Commandes slash exécutables depuis le web

### Fait
- Le refus « commande d'extension — à lancer dans le TUI (limitation v1) » est retiré
- Une commande d'extension, un `/skill:*` et un prompt template sont transmis tels quels à pi avec `expandPromptTemplates: true` : pi exécute la commande (`_tryExecuteExtensionCommand`) puis expanse skills et templates
- La réplication locale du pipeline d'expansion (skill, template, `parseCommandArgs`, `substituteArgs`) est supprimée : une seule source de vérité, celle de pi
- Les commandes intégrées de pi 1.10 (absentes de `getCommands()`, câblées dans le TUI) apparaissent dans l'autocomplete avec la source `builtin`
- Équivalents web câblés : `/new` (nouvelle session, le client repart d'un snapshot), `/thinking <niveau>`, `/name <nom>`, `/reload`
- Les autres builtins répondent avec leur raison ou l'équivalent web (`/model`, `/resume`, `/fork`, `/compact`…)
- Tests : `tests/commands.test.ts` (14 cas) ; `tests/templates.test.ts` retiré avec le code qu'il couvrait

### Preuves
- 59 tests verts, `tsc --noEmit` propre
- Bout en bout, serveur WebSocket réel dans un runtime pi réel : `/smoke bonjour-web` → `{"type":"accepted","what":"command"}` et le gestionnaire de l'extension a reçu l'argument
- Bout en bout du refus : `/compact` → `{"type":"error","error":"/compact : la compaction manuelle n'est pas exposée côté web"}`

### Limite assumée
- Les builtins sans API (compact, export, import, share, settings, tree, clone, login, logout, trust, copy, bug, quit, hotkeys, changelog, session, scoped-models, resume, fork, model) ne sont pas exécutées depuis le web : pi ne les expose à aucune API, seulement au TUI

## 2026-07-23 — Cockpit IA v2 / Activité persistante

### Fait
- Branche `feature/cockpit-ia-v2` créée depuis `main`; backup local créé
- Base validée : 22 tests, typecheck backend et build web
- Requirements approuvés dans `specs/jtbd-09-activite-persistante.md`
- Plan détaillé rédigé dans `IMPLEMENTATION_PLAN.md`
- Documentation officielle Pi 0.81.1 vérifiée : événements, `agent_settled`, `getAgentDir()` et package extension

### En cours
- Validation du plan par Erick

### Limite connue
- Critique Kimi K3 non obtenue : quota du cycle atteint (`403 access_terminated_error`)

### Build 1 terminé
- Domaine `ActivityRun` / `ActivityStep` et événements JSONL versionnés
- Redaction récursive : clés sensibles, Bearer, PEM, variables et paramètres URL
- Sérialisation sûre : cycles, profondeur, valeurs spéciales et payload limité à 64 Kio
- Journal append-only, queue d’écriture, synchronisation disque à la clôture et réécriture atomique
- Rétention 30 jours et plafond 100 Mo avec seuil injectable en tests
- Permissions `0700` / `0600`
- Tracker : outils parallèles, fins orphelines, interruptions et statuts honnêtes
- 40 tests, typecheck et build production réussis
- Smoke test disque réel validé avec secret de test redigé

### Build 2 terminé
- Runtime Activity activé uniquement après `/webui`
- Événements Pi branchés au tracker et au journal
- Snapshot et `activity_update` WebSocket intégrés
- Effacement diffusé et refusé pendant une exécution active
- Interruption web transmise au tracker
- Changement de projet isolé via le `cwd` frais
- Store React restaure et met à jour l’activité
- Smoke réel serveur WebSocket : snapshot, 4 mises à jour, statut final `completed`

### Build 3 terminé
- Panneau Activité ouvrable et exclusif avec Sessions/Artifacts
- Runs repliables, étapes chronologiques, détails arguments/sorties et statuts textuels
- Avertissement de confidentialité et erreur de persistance visibles
- Effacement confirmé et désactivé pendant une exécution
- Dates fr-CA dans `America/Montreal`, focus clavier et reduced-motion
- Responsive validé à 390 × 844 sans débordement horizontal
- Dark/light validés à 1440 × 900
- Pi réel : état En cours, durée, outil réussi, outil en erreur et fin stabilisée
- Reconnexion et redémarrage : historique restauré
- Secret factice redigé sur disque; effacement ramenant le journal à 0 octet
- Défaut préexistant de message fantôme après reconnexion corrigé et testé
- README fr/en et capture du panneau ajoutés

### État
- Module Activité terminé sur la branche `feature/cockpit-ia-v2`
- `main` demeure intacte; aucun push ni merge effectué

## 2026-07-24

### Fait
- Requirements + Planning validés via skill plan-simple-k3 (critique K3 intégrée)
- **Toutes les phases Build (1-8) terminées et validées par tests E2E réels**
- Validations E2E (pi réel en tmux + clients WS) :
  - serveur démarré par `/webui` dans le processus pi, token + Origin OK
  - prompt → streaming text_delta/thinking_delta, message_end, agent_end
  - 258 modèles listés, set_thinking appliqué, 170 commandes énumérées
  - 39 sessions listées, resume (6 messages restaurés), fork, new_session
  - artifacts : write tracké, read_file OK, diff disponible
  - 19 tests vitest (fidélité substituteArgs/parseCommandArgs, sécurité Origin/traversal)
- Bugs trouvés et corrigés :
  - ctx stale après remplacement de session → re-stash via `withSession`
  - `sendUserMessage` n'expanse pas les commandes → expansion skill/templates répliquée dans le bridge
- Typecheck backend + build web OK
- README.md (en) + README.fr.md + LICENSE MIT + CI GitHub Actions

### En cours
- (rien)

### Bloqué
- (rien)

### Reste
- Créer le repo GitHub public et pousser (demander confirmation pour le push)

## 2026-07-24 (suite)

### Fait
- Fixes UI : cookie assets (page blanche), menu modèle vers le bas + recherche, tri slash par préfixe, pi animé, compteur ctx rafraîchi (state_patch)
- **Bridge ask web-aware (Option A)** : fork local de pi-ask-tool (`~/projets/pi-ask-tool`) qui publie les questions sur `pi.events` ; pi-studio les affiche dans le web et renvoie la réponse sur le bus. Race TUI/web, premier arrivé gagne. Test E2E validé (question → réponse web 'Bleu' → tool résolu sans toucher au TUI).
- Bascule settings pi : `git:github.com/devkade/pi-ask-tool` → `/home/erick/projets/pi-ask-tool` (réversible avec `pi remove` + réinstall)

### Notes
- Si le web répond en premier, le dialog TUI reste affiché → Échap pour l'ignorer (limitation connue)
- pi-ask-tool est publié sous `erfinfo/pi-ask-tool` et installé depuis GitHub

## 2026-07-24 — Installation et documentation visuelle

### Fait
- Installateur Bash `scripts/install.sh` (Linux/macOS) : `-h/--help`, `--ref`, `--no-ask`, `--launch`, `--port`, `--lan`
- Installateur PowerShell `scripts/install.ps1` (Windows) avec les mêmes options
- Test réel `--launch --no-ask --port 14177` : Pi démarre et `/webui` fournit une URL tokenisée
- 6 captures réelles dans `docs/screenshots/`, projet de démonstration isolé sous `/tmp`
- README fr/en : installation sécurisée, options, captures dark/light, modèle, Ask, Artifacts
- CI : validation Bash (bash -n + ShellCheck + aide) et PowerShell (aide via pwsh)
- Validations : 19/19 tests, typecheck, build web, liens screenshots, scan secrets

## 2026-07-24 — Retour visuel du bouton Arrêter

### Diagnostic
- Route WebSocket `abort` et API Pi `ctx.abort()` fonctionnelles
- Reproduction réelle : outil `bash sleep 30` interrompu en 40 ms par client WebSocket
- Test Chrome réel : clic sur Arrêter, retour à Envoyer en 61 ms
- Cause du « n'a pas l'air de fonctionner » : aucun accusé visuel entre le clic et `agent_end`

### Correctif
- État client `isAborting` immédiat
- Libellé `Arrêt…` et bouton désactivé pour empêcher le double clic
- Réinitialisation sur fin d'agent, erreur, snapshot ou déconnexion
- 3 tests de régression pour la demande, la fin d'agent et le cas inactif
- Test Chrome du correctif : `Arrêt…` désactivé visible immédiatement, arrêt complet en 86 ms
- Ajustement des mocks pour Node 20 après détection CI (`WebSocket` global absent) ; test ciblé Node 20 validé

## 2026-07-24 — Modernisation visuelle responsive

### Fait
- Nouvelle hiérarchie visuelle inspirée de pi.dev : palette affinée, élévation, contrastes, typographie et espacements
- Topbar restructurée : statut de connexion, modèle tronqué proprement, contrôles cohérents et menu modèle non coupé
- Chat modernisé : bulles différenciées, cartes outils, code/tableaux, réflexion et animations discrètes
- Composer flottant avec focus visible, actions compactes et adaptation mobile
- Panneaux Sessions/Artifacts opaques et plein écran sur mobile ; modals avec backdrop blur
- Accessibilité minimale : focus clavier, labels ARIA, `prefers-reduced-motion`
- Responsive vérifié à 390 px sans débordement horizontal
- 6 captures anonymisées régénérées avec la nouvelle interface

### Validation réelle
- Chrome desktop dark/light : chat, modèle, Artifact preview et Ask validés visuellement
- Chrome mobile 390×844 : Sessions et composer validés, largeur document = viewport
- E2E Arrêter : feedback `Arrêt…` immédiat, retour à Envoyer en 83 ms
- Typecheck, 22 tests et build web réussis
