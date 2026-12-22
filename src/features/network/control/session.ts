/**
 * The live session of one device: reading it, and the commands that reach a
 * device over the radio.
 *
 * These calls resolve when the network server has accepted the work, not when the
 * device has acted on it. A class-A device listens for two seconds after it
 * speaks and then goes quiet, so a queued frame leaves in whatever window the
 * device opens next — the UI must not claim more than "queued".
 */

import type { DeviceSession } from './types'
import { request } from './http'

export const fetchSession = (devEUI: string) =>
  request<DeviceSession>('GET', `/devices/${devEUI}/session`)

export const enqueueDownlink = (
  devEUI: string,
  input: { data: string; fPort?: number; confirmed?: boolean },
) =>
  request<{ dev_eui: string; queued: boolean; f_port: number; confirmed: boolean; explanation: string }>(
    'POST',
    `/devices/${devEUI}/downlink`,
    { data: input.data, f_port: input.fPort, confirmed: input.confirmed ?? false },
  )

export const cancelDownlink = (devEUI: string) =>
  request<{ dev_eui: string; cancelled: boolean }>('DELETE', `/devices/${devEUI}/downlink`)

/** Asks the device for a battery and link-margin report on its next uplink. */
export const requestDeviceStatus = (devEUI: string) =>
  request<{ dev_eui: string; scheduled: boolean }>('POST', `/devices/${devEUI}/devstatus`, {})

/**
 * Whether a hex string is something the network will accept.
 *
 * Checked here so the Send button explains itself instead of firing a request
 * that comes back with a code the operator has to decode. The server enforces
 * the same rules; this only moves the feedback earlier.
 */
export function validatePayload(hex: string, maxBytes = 51): string {
  const cleaned = hex.replace(/\s+/g, '')
  if (cleaned === '') return 'Enter a payload to send.'
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return 'Use hexadecimal digits only (0-9, a-f).'
  if (cleaned.length % 2 !== 0) return 'Hex needs an even number of digits.'
  if (cleaned.length / 2 > maxBytes) return `At most ${maxBytes} bytes per downlink.`
  return ''
}
