# sec-9 verified (c097eee6)

- sec-9-01 confirmed, high: tarOct uses parseInt base 8 (accepts "-"); type L pushes no entry; p += 512 + ceil(-512/512)*512 = 0, so the loop never advances. describeOriginal -> listArchive -> tarEntries on any .tar/.tgz. Isar needs only 'ustar' at offset 257 (attacker controlled).
- sec-9-02 plausible, medium: JSZip async() inflates without cap after header-declared size check (inspect.ts:122, epubChapter). Not run.
- sec-9-03 plausible, medium: sqlitePage lists views, runs count(*) synchronously; describeOriginal calls it on uploads.
- sec-9-04 confirmed, medium: file/range and file/raw use ownerOrPhone (viewroutes.ts:134,140); file uses ownerOrReviewPhone (off by default).
- sec-9-05 plausible, medium.
- sec-9-06 confirmed, medium: forgeFor/prtools never call prInRepo; any github URL passes REF_OK; reads have no surface.
- sec-9-07 plausible, medium. 08-13, 15, 16 plausible, low/nit (not traced).
- sec-9-14 confirmed, nit: GET /api/recovery/service has no denyNonOwner (recovery/index.ts:151), PUT does.
