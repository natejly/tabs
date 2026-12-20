import type { AcpAgentInput, AcpAgentsRes, AcpRegistryRes } from '@boathouse/protocol'
import { req } from '../../api'

// acp-engine plugin routes (owner auth).
export const acpApi = {
  agents: (fresh = false) => req<AcpAgentsRes>('GET', `/api/acp/agents${fresh ? '?fresh=1' : ''}`),
  /** Fetches the registry index; only called when the owner opens Browse. */
  registry: (fresh = false) => req<AcpRegistryRes>('GET', `/api/acp/registry${fresh ? '?fresh=1' : ''}`),
  save: (agents: AcpAgentInput[]) => req<AcpAgentsRes>('PUT', '/api/acp/agents', { agents }),
}
