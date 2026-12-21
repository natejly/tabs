# mcp-probe reverified at c097eee6 (packages/server/src/plugins/mcp/servers.ts)
No PR in MERGED-DURING-SKIP touched these paths (listTools/closeSession/run unchanged). All 7 confirmed.
- 01 confirmed medium: servers.ts:344-346 (run) and :171-region callHook catch call closeSession for any non-abort, non-isError throw (McpError, RequestTimeout).
- 02 confirmed low: closeSession l.calls.delete(id) at ~:277; with 01 every thrown error resets the 30/min window.
- 03 confirmed medium: listTools (:146-172) validates inputSchema only; client.listTools still compiles outputSchema in the SDK.
- 04 confirmed medium: run() calls client.callTool with no lenient validator; thrown SDK errors go through 01.
- 05 confirmed low: :169 break and :171 slice add nothing to skipped.
- 06 confirmed low: thrown error is not wrapped (only isError results via wrapResult at :338-340); loop.ts:2182-2198 passes errMsg(e) text to the model.
- 07 confirmed low: no terminateSession anywhere in plugins/mcp; closeSession only client.close().
