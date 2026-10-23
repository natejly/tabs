/**
 * BUI tree shapes. Expression kinds mirror OpenUI Lang's AST (`Str Num Bool Null Arr Obj StateRef BinOp
 * UnaryOp Ternary Member Index Comp`) so the conformance test can compare trees; differences:
 *  - `StateRef.n` has no leading `$`; `data` is `{k:'Data'}`.
 *  - `@Fn(...)` and `Action(...)` are `Comp` (name without `@`). Components are `ElNode` (`type:'el'`).
 *  - `Ref` is an unresolved statement reference (streaming: the renderer draws a skeleton).
 * Statement refs are inlined: an element defined by `name = Comp(...)` carries `key: name`.
 * Partial (still streaming) elements may lack required props.
 */
export type Expr =
  | { k: 'Str'; v: string }
  | { k: 'Num'; v: number }
  | { k: 'Bool'; v: boolean }
  | { k: 'Null' }
  | { k: 'Arr'; els: Expr[] }
  | { k: 'Obj'; entries: [string, Expr][] }
  | { k: 'StateRef'; n: string }
  | { k: 'Data' }
  | { k: 'Ref'; n: string }
  | { k: 'BinOp'; op: string; left: Expr; right: Expr }
  | { k: 'UnaryOp'; op: '!' | '-'; operand: Expr }
  | { k: 'Ternary'; cond: Expr; then: Expr; else: Expr }
  | { k: 'Member'; obj: Expr; field: string }
  | { k: 'Index'; obj: Expr; index: Expr }
  | { k: 'Comp'; name: string; args: Expr[] }
  | ElNode

export interface ElNode {
  k: 'El'
  type: 'el'
  name: string
  key?: string
  props: Record<string, Expr>
  partial: boolean
}

export const isEl = (e: Expr): e is ElNode => e.k === 'El'

export interface ParamSpec {
  name: string
  type: string
  required?: boolean
  enum?: readonly string[]
}
export interface ComponentSpec {
  name: string
  params: readonly ParamSpec[]
  help: string
  container?: true
}

export interface BuiWarning { code: string; message: string; line?: number }

export interface BuiParse {
  root: ElNode | null
  /** Declared `$vars` (name without `$`) and their defaults. */
  states: Record<string, unknown>
  warnings: BuiWarning[]
  /** Statement names referenced but not (yet) defined. */
  unresolved: string[]
  /** The last statement was cut off (streaming). */
  incomplete: boolean
  stats: { statements: number; nodes: number; depth: number }
}

export interface ParseOpts {
  /** Final spec (not a stream prefix): unclosed/unresolved/missing-root become warnings. */
  complete?: boolean
  registry?: Readonly<Record<string, Pick<ComponentSpec, 'params'>>>
  /** Allowed `@Fn` names (actions are built in). */
  fns?: readonly string[]
}
