# sec-8 verified (c097eee6)
- sec-8-01 confirmed, low (was medium): secrets/<slug> under tempOf(sid) passes resolveShare (SECRET, secretReason, secretRoots all miss it). But the agent already reads the file by design and could cat it into the transcript, so send_media adds little.
- sec-8-02 confirmed, medium: onWake -> start() has no lock/halt check; talkInput.ts has none either.
- sec-8-03 confirmed, low: vault_request detail text is reused unchanged.
- sec-8-04 confirmed, low: setTimeout lost on restart; closeBrowserMcp returns at !h before dropTemp; no boot sweep of boathouse-share-*.
- sec-8-05 confirmed, low: DeepLink .talk -> beginTalk only waits for unlock, no confirmation.
- sec-8-06 confirmed, low: capture() never reads s.enabled; only the main renderer can invoke it.
- sec-8-07 plausible, nit: main.swift reads AXValue for every element with no AXSecureTextField skip; macOS normally withholds secure values.
- sec-8-08 confirmed, low: speak/transcribe have no denyNonApp (only instant-command uses denyNonOwner); rate limits exist.
- sec-8-09 confirmed, low: KEY needs sk-/ghp_ etc; sk_live_, npm_, glpat-, hf_, JWTs fail KEY so detectSecrets returns [].
