# P28 Background service and run survival (full pass)

Branch feat/parity-p28 (continued from a stopped builder's worktree).

## Built
- automation-26 / remote-devices-48: plugins/recovery/service.ts, a launchd user agent hosting the server (RunAtLoad, KeepAlive after crash, one label per data root). Routes GET/PUT /api/recovery/service and POST /api/recovery/service/restart (owner only, audited). Settings row "Keep running after quit" (registry autonomy.service, default off) with Restart service button. Unit test with a fake launchctl.
- remote-devices-55: after reboot or restart the service boots the server and the existing recovery plugin auto-resumes interrupted sessions (autoResume default auto, capped by MAX_AUTO_RESUMES); checked in the code, no change needed.
- remote-devices-20: new desktop setting "Use only the paired server" (health.remote-only, default off, Settings > Servers, shown when a paired server is active). Main never offers or falls back to the local server (workspace step/startState take remoteOnly). Unit test in src/test/workspace.test.ts.
- terminal-files-06: owner terminals persist scrollback to <dataRoot>/shells/<id>.json (250 ms debounce, 0600, atomic), restored after a server restart as ended terminals with history, pruned after 24 h; test shellpersist.test.ts.

## Left out
- Packaged-app service: reason 3, the packaged server is an Electron utilityProcess bundle (RunAsNode fuse disabled in scripts/package.mjs, native modules built for Electron ABI), so no standalone binary can be launched by launchd. Code path reports "not supported" in Settings. Service works for a node-run server (dev/install-local from source). Unverified live.
- Restarting the shell itself after a server restart (T3 restarts it): history is kept, shell is not respawned.

## QA later
Install the service on a throwaway data root, quit the app, confirm runs continue; reboot and check auto-resume; toggle "Use only the paired server" with the remote down and confirm no local prompt.

Typecheck: protocol clean; server and desktop only show errors already on origin/build (cli-chat client.test, ModelSelect.tsx).
