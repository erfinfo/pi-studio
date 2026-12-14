# pi-studio

A web interface for [Pi](https://pi.dev) (the minimal coding agent harness), distributed as a pi package. Chat with pi from your browser: streaming, slash commands, model & thinking pickers, session management, and an artifacts pane — branded with pi's look and feel.

> 🇫🇷 [Version française](README.fr.md)

![pi-package](https://img.shields.io/badge/pi-package-6a9fcc) ![license](https://img.shields.io/badge/license-MIT-7fb685)

![pi-studio chat in dark mode](docs/screenshots/02-chat-complete-dark.png)

## Features

- **Full chat** with streaming (`text_delta`, collapsible thinking blocks, tool call cards)
- **Slash commands** — `/` opens autocomplete (extension commands, skills, prompt templates and pi's built-in commands); extension commands, `/skill:*` and templates are executed or expanded by pi itself from the web; built-ins with a web equivalent (`/new`, `/thinking`, `/name`, `/reload`, `/compact`, `/export`) work, the others explain why they stay in the TUI
- **Ask tool in the browser** — with the web-aware pi-ask-tool fork, structured questions are answered right in the web UI
- **Model picker** (all authenticated models) and **thinking level** selector (`off` → `max`)
- **Sessions**: list past sessions, resume, new, fork from any message
- **Artifacts pane**: files touched by pi (write/edit/read), markdown preview, edit diffs, image preview
- **Activity pane**: live runs, tools, durations, errors, and persistent per-project history
- **Responsive dark / light interface** using the [pi.dev](https://pi.dev) palette, polished for desktop and mobile
- **i18n-ready** UI (French locale included)
- **Local-first security**: random per-start token in the URL + WebSocket `Origin` check

## Install

Requirements: Pi, Git, and Node.js 20+.

### Linux / macOS (recommended)

Download and inspect the installer before running it:

```bash
curl -fsSL https://raw.githubusercontent.com/erfinfo/pi-studio/main/scripts/install.sh -o install-pi-studio.sh
less install-pi-studio.sh
chmod +x install-pi-studio.sh
./install-pi-studio.sh
```

### Windows PowerShell

```powershell
Invoke-WebRequest https://raw.githubusercontent.com/erfinfo/pi-studio/main/scripts/install.ps1 -OutFile install-pi-studio.ps1
Get-Content .\install-pi-studio.ps1
powershell -ExecutionPolicy Bypass -File .\install-pi-studio.ps1
```

Both installers support:

| Option | Description |
|---|---|
| `-h`, `--help` | Show built-in help |
| `--ref REF` | Install a branch, tag, or commit (`main` by default) |
| `--no-ask` | Skip the web-aware Ask extension |
| `--launch` | Launch Pi and `/webui` after installation |
| `--port PORT` | Select the web server port (4173 by default) |
| `--lan` | Bind to `0.0.0.0` — read the security warning below |

Example:

```bash
./install-pi-studio.sh --launch --port 8080
```

### Manual install

```bash
# Optional but required for Ask dialogs in the browser
pi install git:github.com/erfinfo/pi-ask-tool@main

pi install git:github.com/erfinfo/pi-studio@main
```

## Usage

Inside pi:

```
/webui                # start the server (127.0.0.1:4173) and open the browser
/webui --port 8080    # custom port
/webui --lan          # bind 0.0.0.0 — share the FULL printed URL (it contains the token)
/webui --no-open      # don't open the browser
/studio               # alias
```

**Interactive questions (ask tool)**: with the web-aware fork [erfinfo/pi-ask-tool](https://github.com/erfinfo/pi-ask-tool), `ask` questions appear directly in the web UI when a browser is connected. Pi Studio acknowledges presentation before the extension suppresses its TUI fallback, and HTML cancellation is returned to the blocked tool. Other extensions' dialogs (permission prompts, etc.) still appear in the TUI.

**Activity history**: enabled when `/webui` starts, retained locally for 30 days, and capped at 100 MB per project. Tool arguments and outputs are automatically redacted before they are written, but a secret in an unknown format may remain. On compatible systems, the directory uses mode `0700` and journals use `0600`.

## Screenshots

| Agent working (dark) | Model search |
|---|---|
| ![Agent streaming in dark mode](docs/screenshots/01-chat-streaming-dark.png) | ![Model search menu](docs/screenshots/03-model-search.png) |

| Ask dialog | Artifact preview |
|---|---|
| ![Ask dialog in the browser](docs/screenshots/04-ask-dialog.png) | ![Rendered Markdown artifact](docs/screenshots/05-artifacts-preview.png) |

![Light theme](docs/screenshots/06-light-theme.png)

![Persistent Activity pane](docs/screenshots/07-activity-panel-dark.png)

All screenshots come from an isolated demo project and contain no private session data.

## Security model

- Binds `127.0.0.1` by default. `--lan` binds `0.0.0.0`.
- A random token is generated on every start and embedded in the auto-opened URL — no password to type, but web pages you visit can't drive the agent (browsers don't apply same-origin policy to WebSockets; the token + `Origin` check close that hole).
- Anyone with the full URL has full agent access (bash, files). Treat the URL like a password, especially with `--lan`.

## Compatibility

Tested with pi **0.81.1** (API is pre-1.0). Node ≥ 20.

## Development

```bash
git clone https://github.com/erfinfo/pi-studio
cd pi-studio
npm install
cd web && npm install && npm run build   # builds web/dist (committed)
cd ..

# try without installing:
pi -e ./pi-studio
# then in pi: /webui
```

- `npm run typecheck` — backend types
- `npm test` — vitest unit tests
- `web/dist` is **committed** (pi installs packages with `npm install --omit=dev`); CI checks it is fresh

### Lanceur local persistant (Linux)

Pour un raccourci bureau qui redémarre Pi Studio au besoin, le lanceur peut définir
`PI_STUDIO_URL_FILE` avant d’exécuter Pi. En mode local seulement, le serveur écrit
alors son URL complète dans ce fichier avec des permissions `0600`. Cela permet au
lanceur d’ouvrir l’URL sécurisée sans journaliser ni afficher son jeton.

```bash
PI_STUDIO_URL_FILE="$XDG_RUNTIME_DIR/pi-studio-url" \
  pi '/webui --port 14191 --no-open'
```

Ne jamais utiliser ce mécanisme avec `--lan` ni placer le fichier hors d’un dossier
privé appartenant à l’utilisateur.

### Manual smoke checklist

1. `pi -e .` then `/webui` → browser opens, chat loads
2. Send a prompt → streaming text appears
3. `/` in the composer → autocomplete lists commands; `/skill:<name>` expands
4. Change model and thinking level → reflected in pi
5. Sessions panel → resume an old session
6. Ask pi to create a `.md` file → appears in Artifacts with preview
7. Toggle dark/light theme

## How it works

The package registers a `/webui` command. The command starts an HTTP + WebSocket server **inside the pi process** and bridges the web UI to pi's extension API: session events (`message_update`, `tool_execution_*`, …) are streamed to the browser; the browser sends actions (`sendUserMessage`, `setModel`, `setThinkingLevel`, session control via the command context). The server is a singleton that survives session replacement (`/new`, `/resume`, `/fork`); the command context is re-stashed via `withSession` after each replacement.

## License

MIT — see [LICENSE](LICENSE). The pi logo and palette come from [pi.dev](https://pi.dev) (earendil-works/pi, MIT).
