# Brief: verify the findings for a new package and write its spec

Read RULES.md and pkg-common.md first. Then read the package's section in PACKAGES-R1.md. It names the audit report or reports, the finding ids, and the worktree and branch to create.

## Do

1. **Create the worktree.** Run git -C /Users/natejly/Desktop/personal-agent/app fetch origin, then:

       git -C /Users/natejly/Desktop/personal-agent/app worktree add /Users/natejly/Desktop/personal-agent/wt.noindex/<worktree> -b <branch> origin/build

   If the worktree already exists, use it as it is.
2. **Install dependencies** through heavy.sh: pnpm install --frozen-lockfile.
3. **Check each finding.** Read it in the report, then check the current code in your worktree. Mark it as one of:
   - **confirmed:** give the file and line;
   - **already fixed:** cite the commit or the code;
   - **refuted:** say why.

   Where a quick probe test settles a doubt, write and run it, then delete it.
4. **Write the spec** to P/audit-1219/qa/fix-<ID>.md, following the shape of P/audit-1219/qa/fix-QF-G.md:
   - the scope;
   - a findings table: id, status, file:line and the fix plan;
   - the tests planned;
   - risks;
   - owner calls. Decide them yourself where DECISIONS.md or the product's direction answers them, and list only true owner calls.
5. **Change no product code** in this step. Leave the worktree clean.

## Result

Return the structured result:
- the worktree and branch;
- the confirmed, already-fixed and refuted ids;
- the spec path.
