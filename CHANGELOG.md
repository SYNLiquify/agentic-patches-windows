# Changelog (agentic-patches-windows)

## Unreleased (Initial Windows-Only Release)

### Features
- **Clarifying Questions (`ask_user_question` / `AskUserQuestion`)**:
  - Added `patches/antigravity/askUserQuestion.js` (dual-mode CommonJS + renderer IIFE) with tool declaration, validation/caps (1-4 questions, 2-4 options, Recommended badge, automatic custom free-text input, max 2 rounds), structured text fallback (`<ask_user_question>`) for toolless providers, proxy pause/resume state, `/_agy/ask-user/pending|answer|ack` endpoints, and glass flyout picker UI (`data-agy-own="1"`).
  - Wired universal tool + system prompt injection into `accountProxy.js`, allowed `ask_user_question` in `KALI_NEON_ALLOWED_TOOLS`, added prompt awareness to `KALI_NEON_ORCHESTRATOR_ADDENDUM`, `KALI_HELIUM_WORKER_ADDENDUM`, and `personas/kali-epsilon.json`, added `toolCompat.js` aliases, and added `clarifyingQuestions` toggle in `live.js` + styles in `live.css`.

### Windows Fixes (carried from `fix/win32-model-tabs`: `67529ac`, `bc747a5`, `a22b214`)
- **Model Selector & Orchestrator**:
  - Removed `mouseenter` hover hijack on Kali persona inline effort labels (`live.js`), threaded `extraPatch` (`personaBaseModels`) and `orchestrator`/`direct` scope into `openEffortFlyout`, skipped clicking native `Gemini Neon Medium` default when Orchestrator is already active, promoted `pendingNewThreadOrchestratorVariant` independently of direct mode on new chats, cleared the `""` orchestrator pin after promotion, and aligned all pending variant TTLs to 10 minutes across `live.js`, `accountProxy.js`, and `remoteSyncHub.js`.
- **Tab Strip & Conversation Store**:
  - Added `Running`, `Idle`, and other non-pinned sidebar section headings to `tabStrip.js` so pinning one chat never pins all chats.
  - Deep-merged `annotations`/`metadata`/`state` in `conversationStore.js` `applyUpsert` so renames keep `pinned` and unpins keep `title`.
  - Synced `unpinConversation`, `archiveConversation`, and `deleteConversation` deltas to `__agyConversationStore` and `agyMultiMonitorBridge`, pruned stale `knownPinnedTabs` on non-truncated `ListConversations`, and handled `DRAG_STATE_KEY` removal before `!ev.newValue` in `onStorageChange`.
- **Windows Paths, URIs, SQLite & MCP**:
  - Fixed Windows `file://C:\...` and `file:///C:/...` URI parsing in `personaMod.js` (`readLocalImageAsBase64`) and `agy-agents.mjs` (`extractWorkspacePath`).
  - Replaced hardcoded `python3` with `python` on `win32` + `pathlib.Path(p).as_uri()` in `accountProxy.js`, `chatgptCos.js`, and `personaMod.js`.
  - Fixed Win32 `.cmd`/`.mjs` execution in `remoteMcpServer.js` and `electron-chat-mcp/server.mjs`, added `agy-agents.mjs` to `RUNTIME_ASSETS`, fixed case-insensitive drive-root `isInsideRoot`, added `%LOCALAPPDATA%` sticker paths and `Documents` default allowed root, and added Win32 `where.exe` + `shell:true` support in `freebuffProvider.js`.
- **Linux Cleanup**:
  - Removed all Linux-only shell scripts, systemd units, ELF64 binary patchers, X11/procfs helpers, Linux-only test fixtures, and tracked `.pyc` bytecode files.
