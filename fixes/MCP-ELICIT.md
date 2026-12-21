# MCP-ELICIT (PR into build, branch feat/mcp-elicitation)

PROTOCOLS.md 1b plus Verification items 4-6.

## Behaviour
- plugins/mcp client declares `elicitation: {form:{}, url:{}}` and handles `elicitation/create` in one function (`elicitHandler`, plugins/mcp/elicit.ts), so the 2026-07-28 wire change stays local.
- The question is posted as an `mcp.elicit` widget card in the chat of the newest in-flight tool call of that server (`withCall`). Form fields come from the shared `fieldsOf` (titled `oneOf` enums are flattened first). Desktop renderer: plugins/mcp/widgets.tsx, reusing the ElicitCard helpers and ui primitives.
- Answer: owner-only widget action; validated against the fields the card showed (extra keys dropped, required, number/enum/boolean types); resolved straight to the server. The card never stores values; its fallback text for the model is generic; audit rows hold server and mode only.
- URL mode: shows the message, host in bold and full URL; "Open link" uses the system browser (openExternal, never the Bot browser) and then accepts. Only http(s) without userinfo; anything else is declined. No pre-fetch.
- Decline, Cancel buttons; tool-call abort, server request cancel, a 5 minute bound (elicitLimits.waitMs) and closing the session all settle the card as cancel.
- Forms asking for password/key/payment data (names, titles, descriptions, format: password) are declined, logged and audited, no card.
- No tool call waiting (add flow, package hooks, quiet turn) = cancel.

## Dropped / left
- `notifications/elicitation/complete` not handled (the owner's click settles the card).
- With concurrent calls on one server the card may land in the wrong chat (ponytail comment).
- Forms over 20 fields are truncated by the shared parser.

## Tests
plugins/mcp/elicit.test.ts: end to end against a stateful streamable-HTTP fixture server built with the installed SDK (form, secret form, URL; accept, decline, cancel, abort, timeout; answer kept off the card).

## Commands
- `npx tsx --test src/plugins/mcp/elicit.test.ts src/mcp.test.ts`: 21 pass, 0 fail.
- server typecheck: only baseline cli-chat errors. desktop typecheck: only baseline ModelSelect error.
- Not verified: Electron rendering of the card, real openExternal.

## After merging origin/build
Conflicts with the MCP Apps/OAuth work in servers.ts and desktop plugins/mcp/widgets.tsx resolved keeping both (card moved to ElicitCard.tsx). Re-ran: elicit.test.ts 5/5 pass; mcp.test.ts 'approve stores the server' now fails at the last assertion (the unreviewed approve returns a sign-in step instead of 400) because the fake server has no auth, an OAuth behaviour from origin/build, not this change. Typechecks: only baseline errors (cli-chat, ModelSelect).
