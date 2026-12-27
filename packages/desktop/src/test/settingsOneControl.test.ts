import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { SETTINGS_REGISTRY } from '@boathouse/protocol'
import { fieldsOf, settingWrites, writesIn } from './settingWrites'

const PROTOCOL = path.join(import.meta.dirname, '../../../protocol/src/index.ts')
const stores = { app: fieldsOf(PROTOCOL, 'Settings'), code: fieldsOf(PROTOCOL, 'CodeConfig') }

/**
 * Settings with more than one control on purpose, with every place that writes them. Adding one? Prefer a link to the row that
 * has the setting (docs/audits/2026-12-27-settings.md). A second control is fine outside Settings, where the owner is already
 * looking at what it changes.
 */
const ALLOWED: Record<string, { at: string[]; why: string }> = {
  accent: { at: ['components/appearance/AppearancePage.tsx#AppearancePage', 'components/onboarding/sections/Look.tsx#Body'], why: 'first-run setup' },
  density: { at: ['components/onboarding/sections/Look.tsx#Body', 'pages/SettingsDisplay.tsx#TypographySection'], why: 'first-run setup' },
  theme: { at: ['components/appearance/AppearancePage.tsx#AppearancePage', 'components/appearance/ThemePicker.tsx#Picker', 'components/onboarding/sections/Look.tsx#Body', 'plugins/core/palette.ts#paletteActions'], why: 'first-run setup, the theme picker window and the command palette' },
  'api.setClaudePlan': { at: ['components/onboarding/useAgents.ts#useAgents', 'plugins/claude-plan/ClaudePlan.tsx#ClaudePlan'], why: 'first-run setup' },
  'api.setBind': { at: ['components/onboarding/PhoneAccess.tsx#PhoneAccess', 'plugins/devices/SettingsDevices.tsx#PairDevice'], why: 'pairing turns access on as one of its steps; the setting is on Server & logs (Dev mode) and in first-run setup' },
  searchEngine: { at: ['plugins/chromeimport/BrowserSettings.tsx#BrowserSettings', 'plugins/chromeimport/ChromeImportSheet.tsx#ChromeImportSheet'], why: 'the import offers the engine the other browser used' },
  showBookmarksBar: { at: ['components/BookmarksHost.tsx#BookmarksHost', 'plugins/chromeimport/BrowserSettings.tsx#BrowserSettings'], why: 'the bookmarks bar\'s own menu' },
  showFullUrls: { at: ['components/WebToolbar.tsx#WebToolbar', 'plugins/chromeimport/BrowserSettings.tsx#BrowserSettings'], why: 'the address bar\'s own menu' },
  stageSide: { at: ['lib/useCommands.ts#useCommands', 'pages/SettingsDisplay.tsx#LayoutSection'], why: 'a command and shortcut' },
  reviewerModel: { at: ['components/BackgroundModelFix.tsx#BackgroundModelFix', 'pages/SettingsAdvanced.tsx#ModelDefaults'], why: 'the fix offered when that model stops working' },
  modelOverrides: { at: ['components/ModelDetails.tsx#ModelDetails', 'pages/UsageModels.tsx#UsageModels'], why: 'different members: what a model can do on Models, its price on Usage' },
  keybindings: { at: ['pages/SettingsShortcuts.tsx#RuleEditor', 'plugins/claude-code/ActionsField.tsx#ActionsField'], why: 'a project action sets the key of its own command' },
  'claude-code:sessionSort': { at: ['plugins/claude-code/ThreadsSettings.tsx#ThreadsSettings', 'plugins/claude-code/sessions/SessionsPanel.tsx#SessionsPanel'], why: 'the Sessions list\'s own menu' },
  'code:repos': { at: ['components/NewTabCoding.tsx#NewTabCoding', 'plugins/claude-code/ReposSettings.tsx#ProjectList'], why: 'a new session asks whether to trust its project' },
  'code:cleanup': { at: ['plugins/claude-code/WorktreeSettings.tsx#RepoWorktree', 'plugins/claude-code/WorktreeSettings.tsx#WorktreeRows'], why: 'the default, and one project\'s own rule' },
  'code:cleanup.enabled': { at: ['plugins/claude-code/WorktreeSettings.tsx#RepoWorktree', 'plugins/claude-code/WorktreeSettings.tsx#WorktreeRows'], why: 'the default, and one project\'s own rule' },
  'service:[*]': { at: ['components/BotEditor.tsx#BotEngines', 'pages/SettingsPlugins.tsx#SlotRows'], why: 'the default, and one Bot\'s own choice' },
  autonomyOverride: { at: ['pages/SettingsSafety.tsx#ApprovalSection', 'pages/SettingsSafety.tsx#ApprovalTuning', 'pages/SettingsSafety.tsx#SafetyPage'], why: 'set by changing one area, cleared by picking a level (which writes `autonomy` too); its own switch shows only while it is on' },
  'desktop.setLocalToolPermission': { at: ['pages/SettingsSafety.tsx#LocalExecution', 'pages/SettingsSafety.tsx#SafetyPage'], why: 'the warning\'s Reset button puts it back to Ask' },
}

test('no setting has two controls, except the ones listed here with a reason', () => {
  const twice = [...settingWrites(path.join(import.meta.dirname, '../renderer/src'), stores)].filter(([, at]) => at.length > 1)
  assert.deepEqual(Object.fromEntries(twice.sort()), Object.fromEntries(Object.entries(ALLOWED).map(([k, v]) => [k, v.at]).sort()))
})

test('no two rows of the settings list edit the same setting', () => {
  const by = new Map<string, string[]>()
  for (const x of SETTINGS_REGISTRY) if (x.key) by.set(x.key, [...(by.get(x.key) ?? []), x.id])
  assert.ok(by.size > 100)
  assert.deepEqual([...by].filter(([, ids]) => ids.length > 1), [])
})

test('the scan sees each way a control saves', () => {
  const keys = (file: string, body: string) => writesIn(file, `function Row() { ${body} }`, stores).map((w) => w.key)
  assert.deepEqual(keys('pages/A.tsx', 'save({ density: v })'), ['density'])
  assert.deepEqual(keys('pages/A.tsx', 'void patchSettings({ loop: { ...settings.loop, toolSearch: v } } as never)'), ['loop.toolSearch'])
  assert.deepEqual(keys('pages/A.tsx', 'void save(on ? { density: v } : { accent: v })'), ['density', 'accent'])
  assert.deepEqual(keys('pages/A.tsx', 'save(pickThemePatch(settings, id))'), ['theme'])
  assert.deepEqual(keys('pages/A.tsx', "patchSettings(schemaPatch('sshenv', 'enabled', v))"), ['sshenv:enabled'])
  assert.deepEqual(keys('pages/A.tsx', "void api.setCapability('sandbox', v)"), ['service:sandbox'])
  assert.deepEqual(keys('pages/A.tsx', 'return <ServiceRow slot="browser" setting="x.y" />'), ['service:browser'])
  assert.deepEqual(keys('plugins/claude-code/A.tsx', 'save((c) => ({ ...c, autoPull: v }))'), ['code:autoPull'])
  assert.deepEqual(keys('plugins/claude-code/A.tsx', "save(withText('cliPath', v))"), ['code:cliPath'])
  assert.deepEqual(keys('plugins/claude-code/A.tsx', 'save({ codeWordWrap: v })'), ['codeWordWrap'])
  assert.deepEqual(keys('plugins/claude-code/A.tsx', "const x = (k) => api.patchSettings(schemaPatch('claude-code', k, 1)); set('diffWrap', v)"), ['claude-code:diffWrap'])
  assert.deepEqual(keys('pages/A.tsx', 'save({ notASetting: v })'), [])
})
