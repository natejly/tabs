# CLI adapter drift audit at c097eee6

Installed: claude 2.1.327 (SDK 0.3.307 bundles 2.1.307), codex-cli 0.172.0, cursor-agent/agent 2026.12.04-3564be9, opencode v2.4.4, agy 1.5.20. Not on PATH: grok, gemini, kiro-cli, muse, fx (unverifiable). Method: --version/--help only (plus `claude --permission-mode X --version` to test a flag value); no sessions, no auth files read. Codex JSON event shapes were compared with refs/t3code effect-codex-app-server generated schema (Dec 19 2026), ACP with effect-acp.

Verified OK: every Claude flag Tabs passes (terminal argv, claude-plan, extraArgs allowlist), `claude auth status --json`, `auth login --claudeai`, `mcp add-json/remove --scope`, `plugin list/marketplace list --json` and the five plugin actions, `agents --json --all`, stop/rm/logs/respawn; all Codex app-server methods Tabs calls except thread/rollback (see cli-02); Cursor `-p --output-format stream-json --trust --workspace --mode ask --model --resume --force --yolo`, `status`, `models`, `--list-models`; `opencode acp`; `agy acp`.

See the structured findings for severity, scenarios and fixes.
