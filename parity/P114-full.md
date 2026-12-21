# P114 Thread tags and hidden tags (full)

Row built: threads-projects-63.

No first-round PR or report existed; the row was missing entirely (checked in origin/build: no tags field, route or setting).

## Built
- protocol `threadTags.ts`: normalizeTags (free text, 64 chars each, max 16, de-duplicated ignoring case), hasHiddenTag, parseHiddenTags; `tags` on CodeSession and ThreadInfo.
- Coding sessions: `POST /api/claude-code/sessions/:id/tags` (owner only), `tags` kept on session move; session menu "Tags..." with a dialog.
- Bot threads: `POST /api/agents/:id/threads/:sid/tags`; the Bot name menu has "Tags..." (current chat) and "Tag a past thread".
- Hiding: server filters the sessions list, Settled page, archive list and search; a hidden session's helper sessions (delegatedBy) and side chats (sideOf) hide with it, transitively. Bot old threads with a hidden tag leave `/threads` and the SSE list. The Bot's Main chat is never hidden (it is the Bot's one live chat).
- Settings (Settings > Coding > Sessions list, registry rows coding.hide-tagged-threads and coding.hidden-thread-tags): `hideTaggedThreads` default off, `hiddenThreadTags` default empty.
- Tests: protocol threadTags.test.ts, claude-code/tagfilter.test.ts, onechat.test.ts (thread tags), settings key list and registry counts updated on purpose.

## Left out
None.

## QA later
- Tag a session, turn the setting on with that tag: row, its delegated helpers, side chats and search hits disappear; off brings them back.
- Bot chat menu Tags...; a tagged past thread disappears from Past threads when hidden, Main chat stays.
- Toggling the setting refreshes the Bot thread list only on its next push (reopen the menu).
- Typecheck: protocol 0 errors; server 17 and desktop 1, identical to baseline.
