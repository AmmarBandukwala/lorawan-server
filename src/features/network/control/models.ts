/**
 * Device models: what a kind of sensor is, and how its bytes are read.
 *
 * A model is the unit that carries a vendor's payload formatter, so this is the
 * part of the console an operator touches when integrating a new sensor type —
 * paste the vendor's JavaScript, test it against a frame from the datasheet,
 * save it, then point devices at it.
 *
 * The formatter is returned on reads. It is not a secret (it came from a vendor's
 * datasheet) and an operator who cannot see what a fleet is running cannot audit
 * it. The list omits scripts, because a fleet's worth of them is hundreds of
 * kilobytes and a picker only needs names.
 */

import type { DeviceModel, ModelDeletion, ModelInput } from './types'
import { SLUG_ID_PATTERN, SLUG_ID_RULE_MESSAGE } from '../constants'
import { request } from './http'

export function modelIdProblem(id: string): string {
  if (id === '') return 'Give the model an id, for example "cold-chain-probe-v2".'
  if (!SLUG_ID_PATTERN.test(id)) return SLUG_ID_RULE_MESSAGE
  return ''
}

export const fetchModels = () =>
  request<{ models: DeviceModel[] }>('GET', '/models').then((body) => body.models ?? [])

export const fetchModel = (modelID: string) =>
  request<DeviceModel>('GET', `/models/${modelID}`, undefined, {
    404: 'No device model with that name.',
  })

/**
 * Creates a model. A slug that already exists is a 409 rather than an overwrite:
 * a typo must not silently rewrite a formatter a fleet depends on.
 */
export const createModel = (modelID: string, input: ModelInput) =>
  request<DeviceModel>('POST', `/models/${modelID}`, {
    name: input.name,
    description: input.description ?? '',
    codec_kind: input.codecKind,
    codec_script: input.codecScript ?? '',
  }, {
    409: 'A model with that name already exists. Edit it instead of creating a new one.',
  })

/** Replaces a model. Also how a new slug is created, matching the server's upsert. */
export const updateModel = (modelID: string, input: ModelInput) =>
  request<DeviceModel>('PUT', `/models/${modelID}`, {
    name: input.name,
    description: input.description ?? '',
    codec_kind: input.codecKind,
    codec_script: input.codecScript ?? '',
  })

export const deleteModel = (modelID: string) =>
  request<ModelDeletion>('DELETE', `/models/${modelID}`, undefined, {
    404: 'No device model with that name.',
  })

/**
 * The result of running a formatter against bytes without saving anything.
 *
 * A compile error and a runtime error both arrive as a successful HTTP response
 * with ok:false, because the request was well formed and the honest answer to
 * "does this script work" is "no, and here is why". Treating them as transport
 * failures would hide the message that names the offending line.
 */

export type DecodeTrial = {
  ok: boolean
  data?: Record<string, unknown>
  error?: string
  elapsed_ms?: number
}

export const testModelDecode = (
  modelID: string,
  input: { payload: string; fPort: number; devEUI?: string; script?: string },
) =>
  request<DecodeTrial>('POST', `/models/${modelID}/decode`, {
    payload: input.payload,
    f_port: input.fPort,
    dev_eui: input.devEUI,
    script: input.script,
  })
