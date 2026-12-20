import type { Manifest } from './compat.js'

/** The bundled CLI compatibility manifest (the same shape is refreshed from the repository between releases). Advisory seeds: a driver's CLI below `min` is Unsupported, inside a `broken` range Incompatible, above `testedThrough` Limited; a model with `minCli` needs that CLI or newer. */
export const BUNDLED: Manifest = {
  "version": 1,
  "updated": "2026-12-19",
  "drivers": {
    "claude": {
      "name": "Claude Code",
      "min": "2.0.0",
      "testedThrough": "2.99.99",
      "broken": []
    },
    "codex": {
      "name": "Codex",
      "min": "0.100.0",
      "testedThrough": "0.999.0",
      "broken": []
    },
    "cursor": {
      "name": "Cursor",
      "min": "2025.10.1",
      "testedThrough": "2099.1.1",
      "broken": []
    },
    "grok": {
      "name": "Grok",
      "min": "0.1.0",
      "testedThrough": "0.999.0",
      "broken": []
    }
  },
  "models": [
    {
      "driver": "claude",
      "match": "opus-5",
      "minCli": "2.1.0"
    },
    {
      "driver": "claude",
      "match": "sonnet-5",
      "minCli": "2.1.0"
    },
    {
      "driver": "codex",
      "match": "gpt-5.5",
      "minCli": "0.150.0"
    }
  ]
}
