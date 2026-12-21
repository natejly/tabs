# QF-H review 2 (PR #1775, a50b2b221)

Verdict: changes.

Round-1 items: og upload-pack fixed (test via og passes); GIT_ATTR_SOURCE now on git() and og() reads (marker test passes); officepdf .rels capped, a 300 MB bomb in another entry is not inflated (JSZip reuses compressed data); the "11 reads with right password" case passes.

Blocking
1. sec-9-15 rate limit bypass by concurrency. `guessing()` checks `passwordLocked` first and records only after a wrong answer. 50 parallel wrong guesses: all 50 ran the KDF, none were stopped at the pre-check (probe: ran 50, 40 later got 429 but only after the work was done). A correct guess in the burst succeeds, since success is never counted. Fix: reserve a slot before running (record the attempt up front, refund it on success or a non-password error), with a test that fires 20 parallel wrong guesses and asserts at most 10 reach the worker.
2. sec-9-08 filter drivers via og add/commit. og() skips GIT_ATTR_SOURCE for add and commit. Probe: repo with `.gitattributes * filter=evil` and filter.evil.clean in .git/config; og(['add','--','b.txt']) and og(['commit',...]) ran the marker (git itself says "died of signal 15"). The PR body only mentions "(except the owner's add/commit)" and drops it from Limits; no test and no owner sign-off. Fix: either neutralise it (for add/commit use `-c filter.<name>.*` cleared for the names in .gitattributes, or refuse to add/commit when the repo config defines filter.*.clean/process unless the owner opted in) with a marker test, or get owner sign-off and put it in Limits.

Minor
- Probe files were deleted; git status is clean.
