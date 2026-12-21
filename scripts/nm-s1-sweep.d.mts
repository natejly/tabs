export const TITLE_RE: RegExp
export const DECORATIVE_OPACITY_RE: RegExp
export function keepsOutlineNone(sel: string): boolean
export function sweepFontShorthand(v: string, sel: string): string
export function tokenForPx(px: number): string
export function convertColors(v: string, defined?: Set<string>): string
export function sweepCss(src: string, file?: string, defined?: Set<string>): string
export function cssFiles(dir: string): string[]
export function definedTokens(files: string[]): Set<string>
export function unmappedColors(src: string): string[]
