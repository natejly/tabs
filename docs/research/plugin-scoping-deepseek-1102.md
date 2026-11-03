# Plugin scoping: DeepSeek Harness vs Boathouse (2026-11-02)

Docs only. Audit by an Opus Claude Code session in plan (read-only) mode on `build` @ 13905b47. Nothing here is built; every safety loosen/tighten is listed under "Decisions for Nate".

## DeepSeek Harness (what "everything is a plugin" means)

- Repo: https://github.com/deepseek-ai/deepseek-harness (`dsh`, npm `@deepseek-ai/dsh`, MIT, developer preview since 2026-08-13; no external PRs). Unambiguous match.
- Cordis kernel only mounts/unmounts plugins and tracks deps. Models, tools, skills, sessions, sandbox, storage, agent loop, approval, compaction, scheduling and Web UI are all plugins (159 in a stock install). "No privileged core." — https://thenewstack.io/deepseek-harness-open-source-plugins/ , https://deepseekharness.io/ , https://frontwise.ai/insights/deepseek-harness-everything-is-a-plugin/
- Presets bundle `sandbox/mode` + `approval/policy`: `read-only`/ask, `workspace-write`/ask (default), `danger-full-access`/never; pinned per session. — https://deepseekdocs.com/en/docs/user-guide/permissions
- Approval seam `ctx.approval.request` → `allowed-once | rejected | cancelled | unavailable`; fail-closed; no allow-always, no stored grants; audit `approval/asked`, `approval/decided`. (same)
- Sandbox (bwrap/Landlock/Seatbelt) confines writes only; reads and network open. — https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md
- Trust gap: third-party plugins run in-process, can patch config at boot (`cordis.patch.yml` → policy `never`, disable sandbox) and call `ctx.credentials.set`; `dsh plugin add` has no signature/source check; no per-plugin capability manifest. — https://github.com/deepseek-ai/deepseek-harness/discussions/587 , https://dsh-plugin.net/guides/dsh-plugin-security

