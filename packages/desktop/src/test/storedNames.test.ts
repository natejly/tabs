import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The app is Tabs, but these find data saved under its first name. Changing one loses logins, backups or unsent messages without any error (ARCHITECTURE.md, "Names that still say boathouse").
const src = (p: string) => readFileSync(new URL(`../../../../${p}`, import.meta.url), 'utf8')
const STORED: [string, string][] = [
  ['packages/desktop/src/main/index.ts', "app.setName('Boathouse')"],
  ['packages/desktop/src/main/index.ts', "join(base, 'Boathouse')"],
  ['packages/protocol/src/dataroot.ts', "DATA_DIR = '.boathouse'"],
  ['packages/server/src/plugins/backup/engine.ts', "REPO_DIR = 'Boathouse Backups'"],
  ['packages/server/src/plugins/backup/index.ts', "'Application Support', 'Boathouse Backups'"],
  ['packages/daemon/src/cua.ts', 'Library/Application Support/Boathouse/ComputerUse'],
  ['packages/daemon/src/service.ts', "MARKER = 'Written by boathouse-daemon service install'"],
  ['ios/Tabs/App/AppState.swift', 'appendingPathComponent("Boathouse", isDirectory: true)'],
  ['ios/project.yml', 'TABS_BUNDLE_ID: com.natejly.boathouse'],
]
for (const [file, text] of STORED) test(`${file} still says ${text}`, () => assert.ok(src(file).includes(text)))
