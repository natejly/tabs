# QF-D2 review 2 (PR #1778, 38d9b8c62)
Verdict: pass.
- mcp-probe-06 connect/list path: servers.ts:417 now wraps McpError/StreamableHTTPError text from session(); callHook text is wrapped. Probes: JSON-RPC error on initialize (closing tag escaped, single closing tag), HTTP 500 body, wrong content type: all wrapped. Test added fails without the fix (HTTP 500 body).
- Existing mcp-qfd2, mcp, mcphooks, stdio tests pass; no probe files left, git status clean.
Minor:
- A 200 response with a non-JSON body gives a SyntaxError carrying ~20 chars of server text ("Unexpected token 'I', ...") unwrapped; same for any non-McpError/StreamableHTTPError error from a remote server. Wrap every error from a remote (non-stdio) session() instead of type-testing.
- Test covers only the HTTP 500 case, not a JSON-RPC error answer on initialize (same branch).
- callHook error logs slice the wrapped text to 200 chars, so the audit mostly shows the preamble.
