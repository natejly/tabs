import type { Device, DeviceKind, Settings } from '@boathouse/protocol'

export const pairLink = (url: string, code: string) => `boathouse://pair?url=${encodeURIComponent(url)}&code=${code}`

export const deviceKindLabel = (k: DeviceKind) => (k === 'home' ? 'Home' : k === 'phone' ? 'Phone' : 'Computer')

/** Label of the device Bots run on by default: the chosen one, else the home device. */
export function agentBoxLabel(settings: Pick<Settings, 'agentBox'>, devices: Device[]): string {
  const d = settings.agentBox ? devices.find((x) => x.id === settings.agentBox) : devices.find((x) => x.kind === 'home')
  return d?.label ?? (settings.agentBox ? 'Unknown device' : 'Home')
}
