import type { ReactNode } from 'react'
import { CodingAgents } from '../components/CodingAgents'
import { PluginSettings } from '../components/PluginSurfaces'
import { MoreBlocks } from './common'
import { CliUpdates } from './SettingsCliUpdates'
import { CodingMore, CodingSettings } from '../plugins/claude-code/CodingSettings'

/** Settings > Coding: everything about coding sessions, in one place, with one More group. `children` are the blocks plugins add. */
export function CodingPage({ children }: { children?: ReactNode }) {
  return (
    <>
      <CodingAgents />
      <CodingSettings />
      <CliUpdates />
      <MoreBlocks>
        <CodingMore engines={<div className="stack provider-routes"><PluginSettings place="coding-more" /></div>} linked={<div className="stack provider-routes"><PluginSettings place="coding-linked" /></div>}>{children}</CodingMore>
      </MoreBlocks>
    </>
  )
}
