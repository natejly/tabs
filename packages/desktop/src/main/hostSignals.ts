import { execFile } from 'node:child_process'
import { app, powerMonitor } from 'electron'
import type { HostSignals } from '@boathouse/protocol'

let speedLimit: number | undefined
let watching = false

/** macOS Low Power Mode: Electron has no API for it, so ask `pmset` (read-only). */
function lowPowerMode(): Promise<boolean | undefined> {
  if (process.platform !== 'darwin') return Promise.resolve(undefined)
  return new Promise((resolve) => {
    execFile('pmset', ['-g'], { timeout: 2000 }, (err, out) => {
      if (err) return resolve(undefined)
      const m = /lowpowermode\s+(\d)/i.exec(out)
      resolve(m ? m[1] === '1' : undefined)
    })
  })
}

/** What only the desktop app knows: power source, Low Power Mode, idle or locked, thermal state, the CPU speed limit the system announced, and per-process CPU and memory of Electron's own processes. */
export async function hostSignals(): Promise<HostSignals> {
  if (!watching) { watching = true; powerMonitor.on('speed-limit-change', (d: { limit?: number }) => { speedLimit = d?.limit }) }
  const low = await lowPowerMode()
  return {
    onBattery: powerMonitor.isOnBatteryPower(),
    thermal: powerMonitor.getCurrentThermalState(),
    idle: powerMonitor.getSystemIdleState(60),
    ...(speedLimit !== undefined ? { speedLimit } : {}),
    ...(low !== undefined ? { lowPower: low } : {}),
    metrics: app.getAppMetrics().map((m) => ({ type: m.type, ...(m.name ? { name: m.name } : {}), pid: m.pid, cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10, rssMb: Math.round(m.memory.workingSetSize / 1024) })),
  }
}
