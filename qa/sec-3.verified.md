# sec-3 verified (c097eee6)
- sec-3-01 confirmed medium: appContext (app.ts:175) returns prose-labelled text; contextParts (snapshot.ts) puts it in the system prompt; /context route stores with no ask or taint.
- sec-3-02 confirmed medium: runner.ts:1890 appends takeContext to owner message; nothing sets s.tainted.
- sec-3-03 confirmed low: skipAllows (prompts.ts:156) is first in ask() and waives MCP tools by documented design under Skip; ui_message is not a SEND_NAME floor; text still says "approved by the owner". Owner chose Skip, so low.
- sec-3-04 confirmed low (host.ts scheme check only).
- sec-3-05 confirmed low: connectFirst/peekRec call peek -> connectClient strict=false, no assertPublicHost; only session() guards.
- sec-3-06 confirmed low: sessionServers filters only on shareOn/enabled/approved, no origin or taint check.
- sec-3-07 confirmed low: scope.ts guards only put; setHalted exists unguarded (settings.ts:607).
- sec-3-08 plausible low, 09 plausible low, 10 plausible low (not traced to runtime).
- sec-3-11 confirmed nit: DOMAIN regex accepts https://*.com and localhost lookahead is a prefix match.
