## P25 (rest) Add a project: clone progress, New project remote, Bot clone URL, folder drop, drag out, agent setup

**Rows built in this pass** (the first PR #1531 built the basics)
- threads-projects-13 / git-review-24: clone runs as a server job (clonejobs.ts) with staged progress (connecting, counting, receiving, resolving, checkout), cancel, retry, stall notice, SSH/HTTPS fallback on auth failure, no partial folder left behind; "Clone into host folders" layout (host/owner/repo); From GitHub picker (gh repo list); New project gets a colour and icon from its name and can create a private or public GitHub repo; the Bot's `code start` takes a repository URL and raises one Allow card that clones then starts.
- desktop-shell-31: folder drop on the sidebar adds projects (several at once); native drag out of Library files (hold Option; stageDrag/startDrag, macOS and Windows).
- threads-projects-37: Settings > Get started "Coding agents": numbered Install, Sign in, Paste the code per agent (Claude Code, Codex) and Set up all (install shows the vendor command to copy; the server never runs an installer).
- composer-chat-31, git-review-22, git-review-23: already built in #1531, checked.

**Left out**
- threads-projects-13 (environment choice / other computers): reason 5, clone, init and publish on a paired computer would run git and gh on another device through the remote shell; no safe path without a live spike, routes stay server-local and owner-only.
- threads-projects-37 (Antigravity and other detected agents, Add to PATH, project import step): reason 3 for sign-in parts needing accounts; built only for Claude Code and Codex, unverified.
- threads-projects-13 (Open WSL folder): reason 2, no WSL on macOS.

**Settings added**: Clone into host folders (`coding.clone-host-folders`, CodeConfig.cloneHostFolders), default off.

**Tests**: addproject.test.ts (progress parsing, fallback URLs, host layout, job cancel cleanup, GitHub picker), codingAgents.test.ts. Typechecks: protocol clean; server and desktop show only baseline errors (cli-chat client.test, ModelSelect).

**QA later**: real clone over https and ssh with progress, cancel, retry; SSH to HTTPS fallback; host-folder layout; From GitHub list with a signed-in gh; New project with private repo (fake gh only); Bot `code start` with a URL card; folder drop on the sidebar (Electron); Option-drag a Library file to Finder; Coding agents dialog with real CLIs.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
