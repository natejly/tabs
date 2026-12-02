import os from 'node:os'
import { defaultCodeRunsOn, nameOr, systemTimezone, type InstanceInfo, type Platform } from '@boathouse/protocol'

/** The computer's own name without macOS's ".local". `BOATHOUSE_INSTANCE_NAME` wins (the app sets it for a local workspace: "<Mac name> (local)"). */
export const defaultInstanceName = (env: NodeJS.ProcessEnv = process.env, host: string = os.hostname()): string => nameOr(env.BOATHOUSE_INSTANCE_NAME, host.replace(/\.local$/i, ''), 'this computer')

/** The name of this server instance: the owner's, else the default. Used wherever a message says where something runs or is stored. */
export const instanceName = (owner: string | undefined): string => nameOr(owner, defaultInstanceName())

export const instanceInfo = (owner: string | undefined): InstanceInfo => ({
  name: instanceName(owner), hostname: os.hostname(), platform: process.platform as Platform, timezone: systemTimezone(), codeRunsOn: defaultCodeRunsOn(process.platform),
})
