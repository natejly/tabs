# P59 rest: agent tools for threads, typed results and outside-agent access

Branch feat/parity-p59-rest (first pass: #1564, merged).

## Built in this pass
- automation-40: `attachments` on `start_session` / `start_sessions` ({name,text} or {name,base64}, up to 6, checked by bytes, staged then adopted by the session; engine refusals apply).
- automation-41, threads-projects-61: outside tools `organize_session` (pin, settle, tags, group), `list_groups`, `configure_session` (model, effort), `list_queue`, `edit_queued`, `transfer_session` (owner card), each behind its own token switch.
- automation-13: outside `schedule_task`, `list_scheduled_tasks`, `delete_scheduled_task`, `run_scheduled_task_now` (needs the `routines` switch, the agentSchedules setting, and an owner card per task).
- automation-47: setup wizard in Settings > Outside agents (steps 1-2 form with access level, step 3 snippet with a live "connected" check).
- automation-48: access levels (read only / ask / auto) plus a pairing-code sign-in (`POST /api/claude-code/outside-agents/codes` mints; `POST /mcp/pair` redeems once, 10 minutes, loopback, rate limited).
- automation-49, threads-projects-62: `session_events` milestone stream with cursor and long-poll (status, results, background tasks, files and views sent).
- automation-62: session-agent tools `list_projects`, `html_render` (sent to the owner as an HTML file via send_to_owner limits), and `device_*` (the simulator tools Bots have; writes ask through the session's own mode).
- remote-devices-15: PairScope gains chat, files, settings areas (prefixes declared by the devices plugin); Settings > Devices shows "Reaches: <area>" per connection; pair/start accepts the scope.
- automation-45: already done on build (worktree_handoff in wttools.ts, checked).

## Left out
- None by reason. Notes: html_render shows the page as a file the owner opens (no sandboxed in-app renderer exists for session media); a milestone SSE route for the owner was not added (the owner UI already streams session events).

## Settings
No registry settings. New token switches (all off by default): organize, configure, transfer, routines. Scheduling still needs the existing agentSchedules setting.

## QA later
- Real outside agent: start_session with attachments (text and a PNG); organize/configure/queue tools refuse without their switch; transfer and schedule_task raise an owner card.
- Pairing code: mint in Settings, curl /mcp/pair once (second try fails), token works on /mcp.
- session_events with waitSec returns on the next status change.
- Coding session: list_projects, html_render (file card appears), device_list/device_screenshot with a simulator.
- Settings > Devices shows the area badge for a chat/files/settings-scoped code.
