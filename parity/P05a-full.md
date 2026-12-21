# P05a full: iOS coding session screen, second pass

Branch feat/parity-p05a-rest (first pass: #1533 on feat/parity-p05a). Row remote-devices-33 (part: transcript, approvals, composer).

## Built in this pass (the first pass's "left out" list)
- Steer: the composer's send button, while the session runs, is a menu: tap queues, long-press steers "now" (cuts the step) or "next" (after the turn). Server `/steer` now allows a paired phone.
- Model switching: the model chip is a menu of the engine's models plus Default and the effort levels (Claude Code and Codex; other engines keep a read-only chip, the server answers with its own words). `/model` and `GET /engines` allow a paired phone.
- Live stream: `events/stream` through the existing `EventStream` (reconnect, backoff), frames `ev`, `partial` (token text shown at the foot), `snapshot` (pages through /events). Polling stays as a 4 s fallback for the row and the waiting card, and as the transcript source while the stream is down.
- Queued messages: owner rows "Owner (queued): ..." are parsed (the first pass showed the prefix raw), shown dimmed with Edit and Remove (also context menu), released by `queue` events, removed by `withdrawn`; header "N queued / Send now" (`send-held`); "Never sent" when dropped. Server `queued/:seq`, `send-held`, `interrupt` allow a phone.
- Subagent nesting: rows with `agent` indent under a rule.
- Images and media: tool-result pictures (`tool-images`) draw under the tool row; `media` rows (agent's `send_to_owner`) draw images and name other files. Routes allow a phone.
- Typed-in-terminal rows ("Typed in the terminal: ...").
- Remote (linked server) sessions: the phone sees them in the session list and drives them through this server's relay, limited to the same routes as local sessions (`PHONE_SESSION_PATH`), and answers their approval card through `/peers/:id/relay/api/approvals/:id/resolve` (`PHONE_APPROVAL_PATH`). Diff, files and terminal are hidden for them (their computer's, not reachable by the phone).

## Left out
None for P05a. P05b (diff/files) merged as #1544; P05c owns PR list and browser view.

## Settings added
None.

## Tests
- Kit: CodeTranscriptTests (queue release/withdraw, nesting, images, media, stream frames) pass.
- Server: ownerphone.test.ts (phone path allow-lists). routeclass.test.ts classes updated on purpose: steer, model, interrupt, send-held, queued/:seq moved from owner to mixed.
- xcodebuild generic simulator build succeeded. Server typecheck: only the 17 existing cli-chat/client.test.ts errors.

## QA later
- Paired phone, real running session: stream rows arrive live; steer now/next; model switch (applies now or next turn); queue two messages, Edit one, Remove one, Send now; tool pictures and sent files render; subagent rows indent.
- Linked second server: its sessions list on the phone, send/steer/approve work, Stop and git/file routes stay 403 for the phone.
- Side-panel (non-iOS) device token still gets 403 on steer/model/interrupt/send-held/queued/stream.
- Known: origin/build fails createApp ("GET /api/claude-code/sessions/:id/prs declared by both"): P04's routes.prs.ts list and P74's mentions list share a path. Not from this package; server integration tests that boot the app (routeclass.test.ts) cannot run until one is renamed.

Merged during the owner's QA skip (2026-12-19); QA pending before install.
