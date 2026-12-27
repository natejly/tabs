import { createContext } from 'react'
import { reduceMotion } from '../../lib/motion'
import type { Mood } from './geometry'

/** True under a rail tile the mouse is over: the faces in it look pleased to see it. */
export const Pleased = createContext(false)

/** Only an idle face changes: working, waiting and errors are news the owner needs. */
export const hoverMood = (mood: Mood, hovered: boolean): Mood => (hovered && mood === 'idle' ? 'happy' : mood)

/** A mouse (not a finger or pen) arriving, with motion wanted and a machine that can draw it. */
export const pleases = (pointerType: string): boolean => pointerType === 'mouse' && !reduceMotion() && !document.documentElement.hasAttribute('data-lowfx')
