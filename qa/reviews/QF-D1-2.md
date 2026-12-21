# QF-D1 review 2 (PR #1784, 2192ef7ca)
Verdict: changes.

Earlier ask (sec-3-01 scope): the fix works for the Bot's own chat. forgetAppContext on onChatCut, the session match and the thread skip are all in place, and the new test covers fresh, another session and thread. Existing tests in the touched modules pass (40/40).

Blocking: author case. The /context route taints `${rec.sessionId}:${rec.authorAgentId}` when the view was opened by an invited guest Bot, but appContext is read by the host (rec.agentId, host currentSessionId) and never by the guest. Probe (deleted afterwards): view rec with authorAgentId 'guest1', post context. taintChat got `<hostsid>:guest1`, and the host main chat's context() still returned the stranger text. The host chat is not tainted. Fix: taint the session that reads the text (rec.sessionId) always, or also, and add a test with authorAgentId set that asserts the host session is tainted.

Minor: context hook gets no reading session, so a routine run (runIsolated, session rt:...) or other non-thread session of the same Bot reads the main chat's view text with its own session not latched (routines are already untrusted). Test does not cover it.
