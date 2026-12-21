# Brief: reinstall nvm, Node 22.23.5 and pnpm 9.15.9

Read RULES.md first.

## Context

~/.nvm was deleted in the 2026-12-20 incident. The project pins:
- Node 22.23.5, in /Users/natejly/Desktop/personal-agent/app/.nvmrc;
- pnpm 9.15.9, in packageManager in app/package.json.

Agents use PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH".

The owner approved this reinstall, including downloads from github.com (nvm), nodejs.org (Node) and registry.npmjs.org (pnpm).

## Steps

1. **Find the newest nvm release tag.** Run git ls-remote --tags --refs https://github.com/nvm-sh/nvm.git and pick the highest vX.Y.Z.
2. **Clone nvm.** Run git clone --depth 1 --branch <tag> https://github.com/nvm-sh/nvm.git /Users/natejly/.nvm
   The folder must not exist yet. If it does, stop and report.
3. **Install Node, in one command:** export NVM_DIR=/Users/natejly/.nvm && . /Users/natejly/.nvm/nvm.sh && nvm install 22.23.5 && nvm alias default 22.23.5
   nvm verifies the download checksum.
4. **Install pnpm with that Node's npm:** /Users/natejly/.nvm/versions/node/v22.23.5/bin/npm install -g pnpm@9.15.9
5. **Verify** with PATH="/Users/natejly/.nvm/versions/node/v22.23.5/bin:$PATH" set:
   - node -v (expect v22.23.5);
   - npm -v;
   - pnpm -v (expect 9.15.9);
   - which node and which pnpm.
6. **Smoke test, without building:** with the same PATH, run pnpm -C /Users/natejly/Desktop/personal-agent/wt.noindex/i18n-langs exec tsc -v
   If that worktree is missing, use any worktree under /Users/natejly/Desktop/personal-agent/wt.noindex that has node_modules. Report the output.

## Do not

- Pipe anything from the network into a shell (no curl | bash).
- Create or edit ~/.zshrc, ~/.zprofile, ~/.zshenv, ~/.profile or any other shell startup file. Report the two lines the owner would add instead.
- Touch /usr/local/bin/node, /usr/local/bin/pnpm, Homebrew or the global npm config.
- Run pnpm install anywhere.

Return the structured result.
