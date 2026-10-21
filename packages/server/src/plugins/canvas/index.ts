import { canvasTools, deleteCanvas } from '../../canvas.js'
import type { PluginManifest } from '../types.js'

const canvas: PluginManifest = {
  id: 'canvas',
  name: 'Canvas',
  icon: 'layout',
  version: '1.0.0',
  description: 'Make live HTML pages the owner can open beside the chat',
  tools: canvasTools,
  hot: ['canvas_create', 'canvas_edit'],
  outbound: [],
  defaultEnabled: true,
  purge: (ctx) => void ctx.canvases.list().filter((c) => c.source === 'canvas').forEach((c) => deleteCanvas(ctx, c.id)),
}
export default canvas
