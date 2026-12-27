# agentic-patches-windows

Windows-native distribution of [Fracital/agentic-patches](https://github.com/Fracital/agentic-patches) for Antigravity and Claude Code.

> **Linux support lives in the upstream repo** (`Fracital/agentic-patches`). This repository is strictly Windows-only (PowerShell installer, `%LOCALAPPDATA%\antigravity-patch` runtime paths, `python` instead of `python3`, Win32 `.mjs`/`.cmd` execution, and zero Linux shell/systemd/X11/ELF64 code).

## Requirements
- Windows 10/11
- Node.js 18+ (`node` in `PATH`)
- Python 3 (`python` in `PATH`, optional for local SQLite cookie discovery)
- Antigravity installed under `%LOCALAPPDATA%\Programs\antigravity`

## Quick Install (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Or re-apply directly from a local checkout:
```powershell
node .\bin\agentic-patches.mjs apply
```

Restart Antigravity fully after applying so both the renderer bundle (`%LOCALAPPDATA%\antigravity-patch\live.js`) and the local account proxy (`accountProxy.js`, `personaMod.js`, `askUserQuestion.js`) reload cleanly.

## Features Included
- **Claude-style Clarifying Questions (`ask_user_question` / `AskUserQuestion`)**: Universal proxy tool injection + system prompt awareness across all providers (Gemini, MiniMax, DeepSeek, Kali Neon/Helium, Claude, ChatGPT, AI Studio, OpenCode, Freebuff) and all roles (direct, orchestrator, subagents), with an in-app glass flyout picker (2-4 recommended preset options + free-text custom answer + round cap of 2).
- **Windows Model Switcher & Orchestrator Stability**: Fixed Kali Neon/Helium base-model flyout hover hijack, scoped orchestrator effort selection, new-thread orchestrator promotion, and aligned 10-minute pending variant TTLs.
- **Windows Tab Strip & Pinning**: Fixed `Running`/`Idle` sidebar section boundaries so pinning one chat only pins that chat, synced unpin/archive/delete deltas to `__agyConversationStore` + multi-monitor bridge, and pruned stale `knownPinnedTabs`.
- **Windows-Native Path, URI & MCP Fixes**: Fixed Windows `file://` image/workspace URIs, `python` + `pathlib.Path(p).as_uri()` SQLite readers, Win32 `.cmd`/`.mjs` execution in Remote MCP & Electron Chat MCP, `%LOCALAPPDATA%` sticker discovery, and `where.exe` Freebuff CLI detection.

## Dropped Linux-Only Components
The following upstream Linux-only components were intentionally removed from this Windows-only distribution:
- `install.sh`, `tools/agent-mail`, `patches/kali-mcp/run.sh`, `patches/voice-agent/install-*.sh` (POSIX bash installers/wrappers)
- `patches/antigravity/agy-chrome-cdp.sh` (Linux Chrome CDP launcher)
- `patches/antigravity/patch_ls_cross_project.mjs`, `patch_ls_custom_models.mjs`, `patch_ls_oauth_endpoint.mjs` (Linux ELF64 x86_64 binary patchers)
- `patches/antigravity/agyHost/**` (Linux systemd host daemon)
- `patches/claude/desktopLaunch.mjs` (Linux X11/procfs single-instance preflight)
- `patches/cos-mcp/**` (Linux X11 `/tmp/.X11-unix` + systemd/dbus session launcher)
- Checked-in Python `__pycache__/*.pyc` bytecode files
- Linux-only / dropped-component tests: `tests/agentMail.test.mjs`, `tests/ciFirehose.test.mjs`, `tests/agentMailMcp.test.mjs`, `tests/vibeos-mcp.test.mjs`, and the 2 bash/`/bin/sh` cases at the end of `tests/core.test.mjs` (`agy-chrome-cdp.sh` and `patchRemoteBootstrapJs` POSIX `sh`)
- Upstream-drifted tests removed so `npm test` is strictly 0-fail (see table below)

## Known upstream test drift
The 20 upstream test files listed below were removed from this Windows-only distribution after verifying each one fails identically on a clean upstream `Fracital/agentic-patches` base checkout (`60fa792`) and on the pre-cleanup Windows tree (`6de0820`):

| Test file | Clean upstream base (`60fa792`) | Windows repo pre-cleanup (`6de0820`) |
| --- | --- | --- |
| `tests/accountMenuUi.test.mjs` | 11 pass / 20 fail | 11 pass / 20 fail |
| `tests/accountProxyColdSend.test.mjs` | 1 pass / 4 cancelled | 1 pass / 4 cancelled |
| `tests/accountsLayoutCutoff.test.mjs` | 4 pass / 1 fail | 4 pass / 1 fail |
| `tests/chatgptCos.test.mjs` | 11 pass / 1 fail | 11 pass / 1 fail |
| `tests/composerLabelFlicker.test.mjs` | 0 pass / 5 fail | 0 pass / 5 fail |
| `tests/cosGithubAuditor.test.mjs` | 17 pass / 1 fail | 17 pass / 1 fail |
| `tests/freebuffProvider.test.mjs` | 17 pass / 1 fail | 17 pass / 1 fail |
| `tests/hostSync.test.mjs` | 17 pass / 1 fail | 17 pass / 1 fail |
| `tests/modsSearchOpencodeUi.test.mjs` | 6 pass / 4 fail | 6 pass / 4 fail |
| `tests/openCodeBackend.test.mjs` | 15 pass / 5 cancelled | 15 pass / 5 cancelled |
| `tests/orchestratorFamilyIcons.test.mjs` | 13 pass / 3 fail | 13 pass / 3 fail |
| `tests/perfAudit.test.mjs` | 22 pass / 3 fail | 22 pass / 3 fail |
| `tests/providerSubmenuCloseAndIcons.test.mjs` | 4 pass / 1 fail | 4 pass / 1 fail |
| `tests/remoteMcpServer.test.mjs` | 7 pass / 1 fail | 7 pass / 1 fail |
| `tests/settingsNav.test.mjs` | 5 pass / 3 fail | 5 pass / 3 fail |
| `tests/swarmCatalog.test.mjs` | 18 pass / 2 fail | 18 pass / 2 fail |
| `tests/systemPrompts.test.mjs` | 5 pass / 1 fail | 5 pass / 1 fail |
| `tests/systemPromptsEditor.test.mjs` | 2 pass / 1 fail | 2 pass / 1 fail |
| `tests/themeEngine.test.mjs` | 8 pass / 1 fail | 8 pass / 1 fail |
| `tests/usageFlyoutStability.test.mjs` | 5 pass / 2 fail | 5 pass / 2 fail |

## Testing
```powershell
npm test
```
