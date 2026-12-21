# P100 ACP vendor profiles: Antigravity, Pi, Kiro, Muse, fx (full pass)

Branch feat/parity-p100 (no first-round PR existed). Built on the merged P99 engine (#1639). All five profiles are UNVERIFIED: built and tested against the fake ACP agent only, never against a real vendor. Each is an "Other agents" preset, so each stays off until the owner adds it.

## Rows built
- providers-22 Antigravity: preset `agy acp`; four sign-in methods (Google account, Gemini Enterprise, Gemini API key, Agent Platform/Vertex AI) chosen in Settings; project and location (validated) passed to agy as GOOGLE_CLOUD_PROJECT/LOCATION (+ GOOGLE_GENAI_USE_VERTEXAI for Vertex); no key is ever stored (the child env is scrubbed; the hint says to sign in with agy in Terminal). Models and thinking levels are whatever agy reports.
- providers-24 Pi: preset `pi-acp`; launch arguments field with refusal of flags that change Pi's mode or session (--mode, --print, --rpc, --session*, --continue, --resume, --no-session, --fork, ...) and the --provider/--model pairing rule; extension select/confirm/input/editor dialogs arrive as an ACP `elicitation/create` form request (capability advertised only to the Pi profile) and are answered by question cards; extension notices go to the activity log; Auto behaves as Supervised.
- providers-25 Kiro: preset `kiro-cli acp --agent-engine=v3 --auth-method=cli`; Agent selector (built-in Spec and Plan plus `~/.kiro/agents/*.json` names) in the model picker under two headings; only Supervised (autopilot off) and Full access (autopilot on, only in Act) exist.
- providers-26 Muse Code: preset `muse acp`; modes Supervised, Auto (review step) and Full access (Act), picked by name from the agent's own mode list; rewind not offered; login is `muse login` in Terminal.
- providers-27 fx: preset `fx acp`; backend groups (Vercel AI Gateway, Google, Codex, Grok) as headings in the New tab model picker from `fx models --json`; a signed-out backend (from `fx status --json`) shows its login command and refuses to start; the model word `<agent>/<backend>:<model>` sets fx's provider and model options; modes Supervised/Auto/Full access follow the chat step.

## How it works
- profiles.ts holds the data and pure rules; agents.ts adds the presets and stored fields (signIn, project, location, launchArgs, all validated on write and on read); query.ts applies the profile after session/new. Anything below Act that cannot be set Supervised ends the session instead of running unwatched; the leak detector still watches every run.
- Model picker: `group` field on engine models (protocol + NewTabCoding.tsx + .mp-group style).

## Left out
- None.

## Settings
- No new registry row; the existing models.acp-agents card gains: Unverified badge, profile note and modes, Sign-in method select (+ project, location) for Antigravity, Launch arguments for Pi. Defaults: no agent is added; everything off.

## QA later
- Settings > Models > Other agents: add each profile, check the Unverified badge, Antigravity method select, Pi launch-arg refusals.
- New tab model picker with a fake kiro/fx binary on PATH: group headings, signed-out fx backend.
- Real vendors were never run: the preset commands and option ids (autopilot, mode, provider, model, elicitation/create) follow the vendor docs and T3's source and may need correcting.
- Tests: acp.test.ts 103/103, profiles.test.ts 8/8. Typecheck: server 17, desktop 1, same as origin/build.
