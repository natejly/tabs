## P98 Certificate interstitial (chrome-behavior-105)

Built, off the 'certificate-error' event entirely (electron#55799 unchanged; certErrorGuard.test.ts kept and passing).

Rows built: chrome-behavior-105.
- main/certProceed.ts: per-session `setCertificateVerifyProc` on owner sessions (Default and profiles). A host is trusted only after Proceed, only in that session, until quit; everything else returns -3 (Chromium's own verdict). Bot sessions never get the procedure. IPC `web:cert-proceed` checks the sender hosts the tab, https only.
- WebTab.tsx fail overlay: ERR_CERT_* shows an Advanced section with the warning and "Proceed to <host> (unsafe)"; typing `thisisunsafe` on the overlay does the same, then reloads. Revoked and key-pinning errors offer no Proceed.
- shared/pageDialogs.ts: `isCertCode`, `typedUnsafe`; test in main/certProceed.test.ts.

Rows left out: none. Settings added: none.

Typecheck: desktop and protocol show only the two errors origin/build already has (ModelSelect.tsx(45), PrDetail.tsx(224)).

QA later (unverified live): open https://self-signed.badssl.com, confirm no crash, overlay shows the code, Proceed works per host for this session only and not after restart, thisisunsafe works, and Bot tabs still fail the page.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
