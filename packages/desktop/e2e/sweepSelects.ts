import type { Page, Locator, Request } from '@playwright/test'
import { expect, inside, boxOf, viewport } from './fixtures'

/**
 * Marks every select in `scope` "<name>#<nth of that name>" and returns the marks of the ones an owner can use now.
 * Redone before each lookup: a section that loads late adds selects mid-sweep, and one that is rebuilt after a save
 * (Safety, Approvals by area, once a change makes the level Custom) comes back as new elements without the mark.
 */
const mark = (scope: Locator): Promise<string[]> => scope.locator('select').evaluateAll((els) => {
  const nth = new Map<string, number>()
  return (els as HTMLSelectElement[]).flatMap((e) => {
    const name = (e.getAttribute('aria-label') ?? e.labels?.[0]?.textContent ?? e.id).replace(/\s+/g, ' ').trim()
    const n = nth.get(name) ?? 0
    nth.set(name, n + 1)
    e.setAttribute('data-sweep', `${name}#${n}`)
    return e.disabled || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden' ? [] : [`${name}#${n}`]
  })
})

/** Waits until no placeholder is left (pictures aside: they load only near the screen) and the selects and their options stop changing. A section that shows nothing while it loads has to be waited for by name in the test. */
async function settled(scope: Locator): Promise<void> {
  let last = ''
  await expect.poll(async () => {
    const now = await scope.evaluate((b) => JSON.stringify([b.querySelectorAll('.skeleton:not(.lib-card-wait, .file-thumb-wait), .skeleton-line').length, [...b.querySelectorAll('select')].map((s) => [s.disabled, s.value, s.options.length])]))
    const same = now === last && now.startsWith('[0,')
    last = now
    return same
  }, { message: 'the selects have loaded', intervals: [300], timeout: 15_000 }).toBe(true)
}

/**
 * Every native <select> on screen: scrolls to it, checks it sits inside the window, picks the last option, then restores the original.
 * A select that asks first (Document search engine: "Switch search to …?") is answered with Cancel and has to keep its old value. One that asks only on the way back
 * (When a session wants to act: "Let sessions do more without asking?") gets the same check there, then a yes, so the original is put back.
 * Returns how many it went through and the names of those that asked.
 */
export async function sweepSelects(page: Page, scope: Locator = page.locator('body')): Promise<{ count: number; asked: string[] }> {
  await settled(scope)
  const done = new Set<string>(), asked: string[] = []
  const cancels = page.getByRole('button', { name: 'Cancel', exact: true })
  const question = cancels.and(page.locator(':not([data-sweep-seen])')) // the Cancel of a question the last pick brought up, inline or in a dialog
  for (let key: string | undefined; (key = (await mark(scope)).find((k) => !done.has(k))) !== undefined;) {
    done.add(key)
    const name = key.slice(0, key.lastIndexOf('#'))
    const s = scope.locator(`select[data-sweep="${key.replace(/["\\]/g, '\\$&')}"]`)
    const value = async () => { await mark(scope); return s.evaluateAll((e) => (e[0] as HTMLSelectElement | undefined)?.value) } // undefined while its section is being rebuilt
    // Re-scrolled on every poll: a section that fills in late (Devices lists its machines after the page opens) shifts the select off the screen after the first scroll.
    await expect.poll(async () => { await mark(scope); await s.scrollIntoViewIfNeeded(); return inside(await boxOf(s), await viewport(page)) }, { message: `select "${name}" inside the window` }).toBe(true)
    if (name === 'Model size') continue // picking an undownloaded whisper model starts a real multi-hundred-MB download and locks the select
    const vals = await s.evaluate((e) => [...(e as HTMLSelectElement).options].filter((o) => !o.disabled).map((o) => o.value))
    const orig = await s.inputValue()
    if (vals.length < 2) continue
    if (name === 'Autonomy' && orig === 'mixed') continue // Mixed is only listed while the surfaces disagree; picking one removes it
    const last = vals[vals.length - 1]!
    /** Picks `v` and says what came of it. Saves are async: the value settles after the round trip. */
    const pick = async (v: string): Promise<'took' | 'asks'> => {
      await cancels.evaluateAll((els) => els.forEach((e) => e.setAttribute('data-sweep-seen', '')))
      await mark(scope)
      await s.selectOption(v, { timeout: 3000 })
      let now: 'took' | 'asks' | '' = ''
      await expect.poll(async () => {
        const at = await value()
        // Undoing the last custom area folds Safety's More group shut, with this select in it.
        if (at === undefined) await scope.locator('[data-more] .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
        return (now = await question.count() ? 'asks' : at === v ? 'took' : '')
      }, { message: `select "${name}" took "${v}" or asked first` }).not.toBe('')
      return now as 'took' | 'asks'
    }
    /** Cancel closes the question, saves nothing, and the select still shows `old`. */
    const refuse = async (old: string) => {
      const saves: string[] = []
      const seen = (r: Request) => { if (r.method() === 'PUT' || r.method() === 'PATCH') saves.push(`${r.method()} ${new URL(r.url()).pathname}`) }
      page.on('request', seen)
      try {
        await question.click() // strict: exactly one question
        await expect(question, `Cancel closes the question of "${name}"`).toHaveCount(0)
        await page.waitForTimeout(700) // a wrong save shows in the select only after a round trip; the request itself shows however slow the server is
      } finally { page.off('request', seen) }
      expect(saves, `Cancel on "${name}" saves nothing`).toEqual([])
      expect(await value(), `select "${name}" keeps its old value after Cancel`).toBe(old)
      asked.push(name)
    }
    if (await pick(last) === 'asks') { await refuse(orig); continue }
    const options = await s.locator('option').evaluateAll((os) => (os as HTMLOptionElement[]).map((o) => ({ value: o.value, off: o.disabled })))
    // Some engines can't be picked again once left (Transcription: "Local (whisper.cpp) - not set up" turns disabled): the control is right to refuse, so there is nothing to restore.
    // A limit that is not one of the presets (the fixture's 20) is only listed while it is the value; picking another preset removes it, so there is nothing to restore.
    if (!options.some((o) => o.value === orig && !o.off)) continue
    if (await pick(orig) === 'asks') {
      await refuse(last)
      expect(await pick(orig), `select "${name}" asks again`).toBe('asks')
      await question.locator('xpath=..').getByRole('button').filter({ hasNotText: /^Cancel$/ }).click() // the yes beside Cancel
      await expect.poll(value, { message: `select "${name}" went back to "${orig}" after the yes` }).toBe(orig)
    }
  }
  return { count: done.size, asked }
}
