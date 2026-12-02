import type { ProbeReason } from '@boathouse/protocol'

/** One line saying why the home server cannot be reached (banner copy). */
export function outageDetail(reason: ProbeReason | undefined): string {
  switch (reason) {
    case 'refused': return 'Server refused the connection'
    case 'timeout': return 'Timed out'
    case 'dns': return 'Address not found; it may have changed'
    case 'tls': return 'Certificate error'
    case 'unauthorized': return 'Sign-in expired, pair again'
    default: return "Can't connect"
  }
}
