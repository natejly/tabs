// Same one-liner as packages/desktop/src/main/canvas.ts (separate tsconfig); keep both in sync.
export const canvasUrl = (id: string, version: number): string => `canvas://c/${id}/${version}`
