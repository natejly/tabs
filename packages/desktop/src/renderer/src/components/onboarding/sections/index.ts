import { apps } from './Apps'
import { bot } from './Bot'
import { browser } from './Browser'
import { look } from './Look'
import { phone } from './Phone'
import { projects } from './Projects'
import type { SetupSection } from './types'

export const SECTIONS: SetupSection[] = [look, browser, projects, apps, phone, bot]
