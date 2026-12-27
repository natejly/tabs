import { useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { Banner, Field } from '../../ui'
import { Combobox } from '../../ui/Select'
import { t } from '../../../../shared/i18n'

const OTHER = '*' // no repository is called that
const EXAMPLE = { repo: 'owner/name', branch: 'main' }
const VALID = /^[\w.-]+\/[\w.-]+(:(?!-)[\w./-]+)?$/

/** The value is `owner/name`, or `owner/name:branch` for CI. */
function RepoField({ value, onChange, ci }: { value: string; onChange(v: string): void; ci?: boolean }) {
  const [d, setD] = useState<{ repos: string[]; problem?: string } | null>(null)
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    let dead = false
    req<{ repos: string[]; problem?: string }>('GET', '/api/watches/repos').then((r) => { if (!dead) setD(r) }, (e: unknown) => { if (!dead) setD({ repos: [], problem: errText(e) }) })
    return () => { dead = true }
  }, [])
  const at = value.indexOf(':')
  const repo = at < 0 ? value : value.slice(0, at), branch = at < 0 ? '' : value.slice(at + 1)
  const set = (r: string, b = branch) => onChange(b ? `${r}:${b}` : r)
  const free = typing || (!!d && !d.repos.length)
  return (
    <>
      {d?.problem && <Banner kind="warn">{/\bgh auth login\b/.test(d.problem) ? t('GitHub is not signed in on this computer. Run gh auth login in a terminal, then this can start.') : t('GitHub could not be read: {problem}', { problem: d.problem })}</Banner>}
      {!!d?.repos.length && (
        <Field label={t('Repository')}>{(id) => (
          <Combobox id={id} label={t('Repository')} value={typing ? OTHER : repo} placeholder={t('Pick a repository')} options={[...d.repos.map((r) => ({ value: r, label: r })), { value: OTHER, label: t('Another repository…') }]}
            onChange={(v) => { setTyping(v === OTHER); set(v === OTHER ? '' : v) }} />
        )}</Field>
      )}
      {!d && <Field label={t('Repository')}>{(id) => <Combobox id={id} label={t('Repository')} value="" placeholder={t('Loading your repositories…')} options={[]} onChange={() => {}} disabled />}</Field>}
      {free && <Field label={d?.repos.length ? t('Owner and name') : t('Repository')}>{(id) => <input id={id} className="input" value={repo} placeholder={EXAMPLE.repo} maxLength={201} spellCheck={false} autoCapitalize="off" onChange={(e) => set(e.target.value.replace(/[\s:]/g, ''))} />}</Field>}
      {ci && <Field label={t('Branch (all if empty)')}>{(id) => <input id={id} className="input" value={branch} placeholder={EXAMPLE.branch} maxLength={100} spellCheck={false} autoCapitalize="off" onChange={(e) => set(repo, e.target.value.replace(/[\s:]/g, ''))} />}</Field>}
      <p className="hint">{t('GitHub is checked every five minutes, with the GitHub sign-in on this computer.')}</p>
    </>
  )
}

const compose = (key: string, value: string): string => `${key}@${value}`
const missing = (value: string): string | null => (VALID.test(value) ? null : t('Pick a repository to save.'))
export const repoTriggerField = Object.assign((p: { value: string; onChange(v: string): void }) => <RepoField {...p} />, { compose, missing })
export const ciTriggerField = Object.assign((p: { value: string; onChange(v: string): void }) => <RepoField {...p} ci />, { compose, missing })
