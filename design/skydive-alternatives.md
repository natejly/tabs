# Open-source Skydive alternatives: can they control Tabs bot computers?

Research date: 2026-12-20. Read-only: only web pages and the public GitHub API were read. Nothing was cloned, downloaded, installed or run. Every GitHub fact below was read from the repo page or from api.github.com, on the date above. Fetches were summarised by a small model, so treat exact figures as "as read". Source code files were not read; only READMEs, repo metadata and file-tree names. Items marked UNVERIFIED were not confirmed from a primary source.

## Short answer

- No project named "fredive" exists. There is a real repo named Freedive (LarryWg/freedive, MIT), but it is an Android phone agent, not a Mac or VM tool. Source: https://api.github.com/search/repositories?q=freedive+OR+fredive+OR+freefall+skydive and https://github.com/LarryWg/freedive
- None of the four named projects documents control of a remote or virtual machine (no VNC, RDP, in-VM agent or API). All four act on the local machine they run on. Remote support is limited to remote model servers, not remote desktops.
- All were created between 2026-12-14 and 2026-12-16, so every one is under a week old. Treat all of them as unaudited.
- Using one directly inside a bot computer is not plug-and-play. The better idea is to copy the pattern (stream frames to a realtime model, act through the bot computer's own input channel) and write it ourselves. Do not copy their code.

## Per-project findings

### 1. Freefall (walidboulanouar/freefall)
- URL: https://github.com/walidboulanouar/freefall
- License: MIT. Source: https://api.github.com/repos/walidboulanouar/freefall
- Language: README says Swift macOS app plus Python "brain"; API reports Python. Sources: https://github.com/walidboulanouar/freefall , https://api.github.com/repos/walidboulanouar/freefall
- First commit: repo created 2026-12-15T00:03Z; last push 2026-12-18T07:10Z. Source: https://api.github.com/repos/walidboulanouar/freefall (first-commit date itself not shown; created_at is the nearest proxy).
- Stars/forks: about 35,964 stars, 6,123 forks, 2,199 open issues. 57 commits on main per the repo page. Contributors: 12, one author with 41 contributions. Sources: https://api.github.com/repos/walidboulanouar/freefall , https://api.github.com/repos/walidboulanouar/freefall/contributors , https://github.com/walidboulanouar/freefall
- Platforms: macOS 14+ on Apple silicon (the only fully supported target); Windows (unsigned MSI) and Linux AppImage are "preview". Source: https://github.com/walidboulanouar/freefall
- Remote/VM: no VM support described. Its MCP server binds to 127.0.0.1 and needs a bearer token over HTTP; remote "brains" are listed as roadmap; remote Dexter pointer servers go over wss. A tree listing showed no vnc/rdp/ssh/docker paths in the portion read (listing truncated). Source: https://github.com/walidboulanouar/freefall , https://api.github.com/repos/walidboulanouar/freefall/git/trees/main?recursive=1
- Sees the screen: ScreenCaptureKit, continuous, only changed frames sent (downscaled, timestamped), plus the target app's accessibility text. Whole display by default; a "private mode" limits to one app. Source: https://github.com/walidboulanouar/freefall
- Acts: Accessibility actions in Background mode (default in the app), real mouse and keyboard in opt-in Drive mode, Guide mode only points. Dry-run is the CLI default. Source: https://github.com/walidboulanouar/freefall
- Models: OpenAI (Responses, Realtime), Anthropic, Gemini (Live and Computer Use), OpenRouter, DeepSeek, local (Ollama, LM Studio, vLLM). Bring-your-own keys, from env vars or the login Keychain. Can also use a ChatGPT plan through the locally installed Codex CLI. The OpenAI Realtime backend is documented as "not run against the live API yet". Source: https://github.com/walidboulanouar/freefall
- Safety: confirmation before sends, deletes, purchases, payments and credential entry (can be turned off except quit/close); Esc twice stops; user mouse/keyboard input pauses the agent; password field values are not read. Source: https://github.com/walidboulanouar/freefall
- Telemetry: README says none; local timing logs in runs/. Frames, voice and app text go to the chosen provider. Source: https://github.com/walidboulanouar/freefall
- Red flags: DMG not signed with a Developer ID and the installer clears the macOS quarantine flag; main install is curl piped to sh; README tells an AI agent to run the installer; very new; one author wrote 41 of about 57 commits; 36k stars with 57 commits is an odd ratio, and 2,199 open issues in 5 days; policy of not merging outside PRs; marketing claims such as "#1 alternative"; benchmarks self-reported. Source: https://github.com/walidboulanouar/freefall , https://api.github.com/repos/walidboulanouar/freefall
- Secondary press claims that it was built in about 30 minutes with Skydive itself: https://cybernews.com/ai-news/skydive-alternative-freefall/ (UNVERIFIED, third party).
- Name clash: colonelpanic8/freefall (MIT, Linux/Windows/Android client, 302 stars) is a different repo. Source: https://api.github.com/search/repositories?q=freedive+OR+fredive+OR+freefall+skydive

### 2. OpenSkydive (Steelman-Labs/open-skydive)
- URL: https://github.com/Steelman-Labs/open-skydive
- License: Apache-2.0. Language: Python. Owner is an organization. Source: https://api.github.com/repos/Steelman-Labs/open-skydive
- Dates: created 2026-12-14T23:13Z (the earliest of the group); last push 2026-12-19T23:08Z. 193 stars, 20 forks, 117 commits per the repo page. Contributors: 2 (btseytlin with 114, MikhailSagalaev with 3). Sources: https://api.github.com/repos/Steelman-Labs/open-skydive , https://api.github.com/repos/Steelman-Labs/open-skydive/contributors , https://github.com/Steelman-Labs/open-skydive
- Platforms: macOS only; Apple silicon for the default MLX speech model. Source: https://github.com/Steelman-Labs/open-skydive
- Remote/VM: only remote model endpoints (the Dexter-1 0.8B pointer model can run on a remote GPU via DEXTER_SERVER_URL). No VM or remote desktop control mentioned. Source: https://github.com/Steelman-Labs/open-skydive
- Sees the screen: screenshots sent to an LLM that accepts them. Not continuous video. Source: https://github.com/Steelman-Labs/open-skydive
- Acts: mouse actions by pixel, or by the Dexter-1 pointer model (a pinned git submodule from another repo). Author notes about 700 ms or more round trip on MLX and that some gestures fail. Source: https://github.com/Steelman-Labs/open-skydive
- Models: any OpenAI-compatible Responses endpoint whose model accepts screenshots; speech local (Parakeet, GigaAM, Whisper). Bring your own OPENAI_API_KEY. Source: https://github.com/Steelman-Labs/open-skydive
- Safety: double-Escape interrupt; approval for irreversible actions (how classified is not explained); timeouts; cap on concurrent model calls. Source: https://github.com/Steelman-Labs/open-skydive
- Telemetry: none described either way. Source: https://github.com/Steelman-Labs/open-skydive
- Red flags: under a week old; effectively a single author; extra dependency (Dexter submodule); README suggests telling an agent to install it.

### 3. DeskDive (lymvista/DeskDive)
- URL: https://github.com/lymvista/DeskDive
- License: GitHub API reports Apache-2.0; the README says dual MIT OR Apache-2.0. Treat as Apache-2.0 at minimum and read the LICENSE files before relying on it. Sources: https://api.github.com/repos/lymvista/DeskDive , https://github.com/lymvista/DeskDive
- Language: Rust (needs Rust 1.89+ to build from source). Source: https://api.github.com/repos/lymvista/DeskDive , https://github.com/lymvista/DeskDive
- Dates: created 2026-12-15T09:45Z; last push 2026-12-20T16:26Z. About 4,467 stars, 483 forks, 100 commits, latest release v0.4.1, 26 contributors (lymvista 51). Sources: https://api.github.com/repos/lymvista/DeskDive , https://api.github.com/repos/lymvista/DeskDive/contributors , https://github.com/lymvista/DeskDive
- Platforms: Linux (X11 and Wayland, x86_64 and ARM64), macOS (Apple silicon and Intel), Windows 10/11 x64. Binary about 10-14 MB. Source: https://github.com/lymvista/DeskDive
- Remote/VM: not addressed. No VNC, RDP or in-VM agent. It does offer an MCP server over stdio (6 tools), a 19-command JSON CLI and local ACP, so a coding agent can drive it, but on the same machine. A file-tree read found src/mcp.rs and no vnc/rdp/ssh/docker paths in the portion read (listing truncated). Sources: https://github.com/lymvista/DeskDive , https://api.github.com/repos/lymvista/DeskDive/git/trees/main?recursive=1
- Sees the screen: native screen capture (X11, Wayland KWin, macOS, Windows), claimed under 6 ms per frame at 1080p (self-reported); its own HUD is excluded from frames. Live voice modes send frames and mic audio to the provider. Source: https://github.com/lymvista/DeskDive
- Acts: pointer and keyboard injection with click-through overlays. Source: https://github.com/lymvista/DeskDive
- Models: five swappable roles (Speech, Brain, Decide, Motor, Verify); DeepSeek, OpenAI-compatible, Anthropic, Ollama, Whisper, Gemini Live, Qwen Omni; bring your own keys. Source: https://github.com/lymvista/DeskDive
- Safety: physical input pauses it; double Escape or HUD Stop halts; risky actions need a local Confirm click that MCP clients cannot approve. Source: https://github.com/lymvista/DeskDive
- Telemetry: README gives no policy. The tree has src/telemetry/ (history, ledger, pricing, usage), which looks like local cost tracking but was not read. UNVERIFIED. Source: https://api.github.com/repos/lymvista/DeskDive/git/trees/main?recursive=1
- Red flags: curl piped to sh and irm piped to iex installers; unsigned Windows binaries; macOS quarantine removal step; README agent-driven setup prompt; under a week old; one main author; star growth fast.

### 4. Opendive (BOT-HARI-01/opendive)
- URL: https://github.com/BOT-HARI-01/opendive
- License: MIT. Language: TypeScript on Electron (plus a Kotlin Android app in mobile/). Source: https://api.github.com/repos/BOT-HARI-01/opendive , https://github.com/BOT-HARI-01/opendive
- Dates: created 2026-12-15T07:28Z; last push 2026-12-19T07:09Z. 122 stars, 25 forks, 71 commits, release v0.4.0. Contributors: 1 (MikhailSagalaev, 2 contributions per the contributors API, which does not match 71 commits; an unexplained discrepancy to check). Sources: https://api.github.com/repos/BOT-HARI-01/opendive , https://api.github.com/repos/BOT-HARI-01/opendive/contributors , https://github.com/BOT-HARI-01/opendive
- Platforms: Linux GNOME Wayland on Ubuntu 24.04 is the validated target; macOS and Windows are experimental; Android 14+ app. Source: https://github.com/BOT-HARI-01/opendive
- Remote/VM: not described. Its "Allow Remote Interaction" toggle is the local GNOME portal permission. Source: https://github.com/BOT-HARI-01/opendive
- Sees the screen: XDG ScreenCast with GStreamer; sends changed JPEG frames at most about 1 per second. So sampled frames, not video. Source: https://github.com/BOT-HARI-01/opendive
- Acts: XDG RemoteDesktop input, AT-SPI accessibility targeting, and a system() tool for files, terminal commands, windows, clipboard. Source: https://github.com/BOT-HARI-01/opendive
- Models: Gemini Live, OpenAI Realtime, OpenRouter realtime; local qwen3-vl-4b opt-in; Whisper and others for speech; planners DeepSeek, NVIDIA NIM, Ollama, custom OpenAI-compatible. Source: https://github.com/BOT-HARI-01/opendive
- Safety: modes dry-run, guide, background, drive (default drive); regex-based confirmation gate; double Esc stop; protected paths; keys in Electron safeStorage; the README says policy is in-process and not an OS sandbox. Source: https://github.com/BOT-HARI-01/opendive
- Telemetry: README says none and no hosted backend; packaged builds check GitHub Releases for updates. Sources: https://github.com/BOT-HARI-01/opendive
- Red flags: single author; default mode is full control; system() tool can run terminal commands; OpenAI Realtime not yet verified on device per README; macOS is experimental. Release artifacts carry checksums and Sigstore signatures per the README (positive).

### 5. Freedive (LarryWg/freedive) - the nearest match to "fredive"
- URL: https://github.com/LarryWg/freedive
- License MIT; Kotlin; created 2026-12-16T06:43Z; last push 2026-12-19T20:58Z; 215 stars, 26 forks, 537 commits, 8 contributors. Sources: https://api.github.com/repos/LarryWg/freedive , https://api.github.com/repos/LarryWg/freedive/contributors , https://github.com/LarryWg/freedive
- Android 12+ phone agent using the Accessibility service; screenshots optional and off by default; live sessions can share screen and mic with GPT-Live using an OpenAI key. Local-model or own-server options exist. Not useful for Mac bot computers. Source: https://github.com/LarryWg/freedive
- Red flag: a prebuilt APK with an Accessibility service; 537 commits in 4 days is unusual (UNVERIFIED reason). Source: https://github.com/LarryWg/freedive

### Other Skydive clones seen (not reviewed in depth)
Anil-matcha/open-skydive (4,455 stars; repo created 2023-11-10 but the topic is Dec 2026, so likely repurposed), Valen-Team/open-skydive, ThinkFlowLab/openSkydive, nafisfaysal/OpenSkydive, Mars-CRM-Agent/OpenSkydive (background MCP computer use on macOS and Windows 11, preview), MiG-NJU/MiniSkydive, castor639/airglide, fundotinc/joyride. Source: https://api.github.com/search/repositories?q=freedive+OR+fredive+OR+freefall+skydive . Mars-CRM-Agent/OpenSkydive and ThinkFlowLab/openSkydive may be worth a second look because they expose MCP, but they were not read.

## Can any of them control a bot computer?

How a Tabs bot computer is reached (VNC, an in-VM agent, or an API) was not part of this task. As far as the READMEs and file listings show, none of the four exposes a remote-desktop mode. Options, in order of preference:
1. Run the vision-to-action loop inside Tabs, using the realtime model APIs below, and send input through whatever channel bot computers already use. Borrow the design only (frame deltas, double-Esc stop, confirmation gate, dry-run mode), not code.
2. Run one of these tools inside a bot VM, so "local" means the VM. This needs a desktop session in the VM, screen-capture and accessibility permissions, and trusting a week-old project with the bot's whole screen. Only DeskDive (Linux, X11) and Opendive (Linux, GNOME Wayland) plausibly fit a Linux VM; Freefall and OpenSkydive are macOS-only.
3. Drive DeskDive through its MCP server from a coding agent in the same VM. Same trust problem.

## What a streaming loop needs from the vendor realtime APIs

| Vendor | Video or frame input | Latency (vendor docs) | Price |
|---|---|---|---|
| OpenAI | GPT-Live-1.2 accepts video over WebRTC; the model samples and resizes frames and may miss brief motion or small text. Realtime models list image input. Sources: https://developers.openai.com/api/docs/models/gpt-live-1.2 , https://openai.com/index/introducing-gpt-live-1-2/ , https://developers.openai.com/api/docs/pricing | No measured figure in the docs read; video frames add latency per the delegation guide. Transports: WebRTC and WebSocket. Sources: https://developers.openai.com/api/docs/guides/realtime , https://developers.openai.com/api/docs/guides/live-delegation | gpt-live-1.2: $0.05/min audio, $0.07/min audio plus video, $0.02/min standby; per-second billing; backend model and tool use billed separately. gpt-realtime-2.1: image input $5 per 1M tokens, audio $32 in and $64 out per 1M. Source: https://developers.openai.com/api/docs/pricing |
| Google | Live API takes video as a WebRTC track or JPEG frames at up to 1 FPS; gemini-live-duplex-1 (v1beta) does full-duplex audio-visual with screen feeds at 1 FPS and has concurrency caps. Source: https://aistudio.google.com/docs/live-api | "Low latency", no measured figure; direct client connections with ephemeral tokens reduce it. Source: https://aistudio.google.com/docs/live-api | Gemini Live 1 video about $0.015/min at 1 FPS; Gemini 4 Live image/video $0.002/min plus audio $0.005/min in and $0.018/min out; Duplex 1 $0.09/min audio, $0.105/min with 1 FPS video. Source: https://aistudio.google.com/docs/pricing |
| xAI | The voice docs describe audio input only; no image or video frame input to live sessions is documented. Source: https://docs.grok.com/docs/guides/voice | "Sub-second latency" claimed, WebSocket at wss://api.grok.com/v1/realtime. Source: https://docs.grok.com/docs/guides/voice | grok-voice-3.0 speech to speech $0.08/min. Source: https://docs.grok.com/docs/models |

Takeaways for a loop: all vendor video paths top out near 1 FPS sampled, so this is "fast screenshots with voice", not true 30 FPS video. At 1 FPS, vendor video adds about $0.002 to $0.02 per minute on top of audio. Vendor model names here (gpt-live-1.2, gemini-4-live, grok-voice-3.0) are as the vendor pages gave them. Pricing pages change often; recheck before committing. A page fetch summariser read these, so spot-check the numbers on the vendor pages. Also, the Gemini pricing page was read only to character 100,000 of 123,588.

## Recommendation
- Do not adopt any of these as a dependency now. All are under a week old, mostly one-author, with piped-to-shell installers and unsigned or quarantine-stripped binaries (Freefall, DeskDive) and star counts out of proportion to their histories.
- If the owner wants Skydive-style control in bot computers, build a small loop in Tabs with one provider's realtime video API (OpenAI GPT-Live-1.2 or Gemini Live), and reuse the safety pattern the projects share: dry-run first, user input takes over, double-Esc stop, confirmation for irreversible actions.
- Re-check in a few weeks for which projects survive and which add real remote or VM support.
