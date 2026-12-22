import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import App from '../src/App'
import { FALLBACK_REGIONS } from '../src/features/network/constants'
import { ActivityItem, DeviceHeader, DeviceTable, GatewayCard, PageHeadingAction, SettingsForm } from '../src/features/network/components'
import { DeviceConsole } from '../src/features/network/panels/DeviceConsole'
import { DeviceSettings } from '../src/features/network/panels/DeviceSettings'
import { DeviceModels } from '../src/features/network/panels/DeviceModels'
import { Agents } from '../src/features/network/panels/Agents'
import { StatusPanel } from '../src/features/network/panels/Agents'
import { IntegrationEditor, Integrations } from '../src/features/network/panels/Integrations'
import { GatewayConnectPanel, LiveGatewayCard } from '../src/features/network/panels/Gateways'
import { DecodeHealthPanel, NetworkServerPanel } from '../src/features/network/panels/NetworkHealth'
import { attributeMap, attributeRows, describeDeviceEdit, diffDeviceEdit, locationFields, locationProblem } from '../src/features/network/control/device'
import { modelIdProblem } from '../src/features/network/control/models'
import { brokerURLProblem, integrationIdProblem, isBlockingProblem, webhookURLProblem } from '../src/features/network/control/integrations'
import { decodeHealth, formatUptime, gatewaySummary, recentlyRestarted } from '../src/features/network/control/status'
import { formatDecoded } from '../src/features/network/control/traffic'
import type { NetworkStatus, ProvisionedDevice } from '../src/features/network/control/types'
import { RegisterDeviceDialog } from '../src/features/network/panels/RegisterDeviceDialog'
import { EventsView } from '../src/features/network/views/EventsView'
import { GatewaysView } from '../src/features/network/views/GatewaysView'
import { OverviewView } from '../src/features/network/views/OverviewView'
import { DevicesView } from '../src/features/network/views/DevicesView'
import { DEVICE_FILTERS, endpointFor, transportLabel, UNASSIGNED_GROUP, viewOffersDeviceRegistration } from '../src/features/network/constants'
import {
  AGENT_NEVER_ALLOWED, AGENT_TOOLS, MCP_DEFAULT_HTTP_PORT, MCP_ENDPOINT_PATH,
  MCP_TOKEN_PLACEHOLDER, NS_TOKEN_PLACEHOLDER, agentEndpointFor, httpAccessSnippet,
  stdioConfigSnippet,
} from '../src/features/network/constants'
import {
  AGENT_STATE_ACTION, AGENT_STATE_HEADLINE, agentAccessState,
} from '../src/features/network/control/agentAccess'
import {
  ASSISTANT_STATE_ACTION, ASSISTANT_STATE_HEADLINE, applyEvent, assistantCaveats,
  assistantState, createEventReader, emptyAnswer, historyFor, refusalMessage,
  AssistantRefused,
} from '../src/features/network/control/assistant'
import type {
  AssistantEvent, AssistantReport, AssistantTurn,
} from '../src/features/network/control/assistant'
import {
  AnswerPanel, Assistant as AssistantPanel, AssistantNotice, Composer, EmptyState,
} from '../src/features/network/panels/Assistant'
import { readSettings } from '../src/features/network/snapshot'
import { docsSections } from '../src/features/docs/catalog'
import { Markdown } from '../src/features/docs/Markdown'
import { DocsView } from '../src/features/docs/DocsView'
import { ApiExplorer } from '../src/features/docs/ApiExplorer'
import { load as loadYaml } from 'js-yaml'
import openapiSource from '../docs/02-api/openapi.yaml?raw'
import apiGo from '../ns/cmd/ns/api.go?raw'
import type { AgentAccessReport } from '../src/features/network/control/agentAccess'
import { deviceFormError, deviceFormRequest, normalizeHex } from '../src/features/network/validation'
import { CommandRejected, failureMessage, isNotFound, isServerUnavailable } from '../src/features/network/control/http'
import type { GatewayHealth } from '../src/features/network/control/types'
import type { Device, FacilitySettings, GatewayRecord, NetworkEvent, Overview, View } from '../src/features/network/types'
import { emptyOverview } from '../src/features/network/types'

const noop = () => {}
const device: Device = { id: '1', name: 'Tank 3', eui: 'AABBCCDDEEFF0011', group: 'Cooling', gateway: 'GW-1', lastSeen: '2 minutes ago', battery: 88, state: 'Online', rssi: -71 }
const gateway: GatewayRecord = { id: 'gw1', name: 'GW-1', region: 'EU868', lastSeen: '1 minute ago', state: 'Online', uplinks24h: 12, averageRssi: -70, averageSnr: 8.5 }
const event: NetworkEvent = { id: 1, type: 'success', title: 'Device joined', detail: 'Tank 3 came online', timeAgo: '2 minutes ago' }
const draft: FacilitySettings = { configured: true, facilityName: 'North Depot', region: 'EU868', operatorName: 'Ada Lovelace', operatorRole: 'Operator' }

const checks: Array<[string, boolean]> = []
const check = (name: string, html: string, needle: string) => checks.push([name, html.includes(needle)])
const assert = (name: string, ok: boolean) => checks.push([name, ok])

// App itself: effects do not run under renderToString, so this asserts the
// initial shape renders rather than that data appears.
const shell = renderToString(h(App))
checks.push(['App renders without throwing', shell.length > 1000])
checks.push(['App shows the connecting state before data', shell.includes('Connecting')])
checks.push(['App reports an unconfigured facility rather than crashing', shell.includes('Facility not configured')])

// The components that receive the data, rendered with realistic props.
//
// Driven from DEVICE_FILTERS rather than a literal list: the filter values are a
// union type, and a hand-written array with an `as` cast keeps compiling after
// the union changes while quietly testing values the component never receives.
for (const { value, label } of DEVICE_FILTERS) {
  const html = renderToString(h(DeviceHeader, {
    view: 'Devices', setView: noop, query: '', setQuery: noop, filter: value, setFilter: noop,
    group: 'all', setGroup: noop, groups: ['Cooling', 'Roof'],
  }))
  checks.push([`DeviceHeader renders filter=${value}`, html.includes(`>${label}</option>`)])
}
check('DeviceHeader marks the active filter', renderToString(h(DeviceHeader, {
  view: 'Devices', setView: noop, query: 'tank', setQuery: noop, filter: 'Needs attention', setFilter: noop,
  group: 'all', setGroup: noop, groups: ['Cooling'],
})), 'selected=""') // React marks the chosen option; presence proves the value bound

// The group dropdown is built from the groups that exist, so it has to show both
// what was passed in and the unassigned bucket — devices nobody has organised are
// the ones someone filtering by group most needs to find.
const headerHtml = renderToString(h(DeviceHeader, {
  view: 'Devices', setView: noop, query: '', setQuery: noop, filter: 'all', setFilter: noop,
  group: 'Roof', setGroup: noop, groups: ['Cooling', 'Roof'],
}))
check('DeviceHeader offers the groups it was given', headerHtml, '>Cooling</option>')
check('DeviceHeader offers the unassigned bucket', headerHtml, `>${UNASSIGNED_GROUP}</option>`)
assert('DeviceHeader marks the chosen group', headerHtml.includes('value="Roof" selected'))

check('DeviceTable renders a device row', renderToString(h(DeviceTable, { devices: [device] })), 'AABBCCDDEEFF0011')
check('DeviceTable renders its empty state', renderToString(h(DeviceTable, { devices: [] })), 'No devices')
check('GatewayCard renders radio health', renderToString(h(GatewayCard, { gateway })), 'GW-1')
check('ActivityItem renders an event', renderToString(h(ActivityItem, { event })), 'Device joined')
check('SettingsForm renders the draft', renderToString(h(SettingsForm, {
  draft, setDraft: noop, onSubmit: noop, saving: false, error: '', message: '', disabled: false,
  regions: FALLBACK_REGIONS,
})), 'North Depot')
check('SettingsForm surfaces a save error', renderToString(h(SettingsForm, {
  draft, setDraft: noop, onSubmit: noop, saving: false, error: 'Region is not supported', message: '', disabled: false,
  regions: FALLBACK_REGIONS,
})), 'Region is not supported')
// The band list is a prop rather than a constant baked into the form, so this
// asserts both that what the console was given is rendered and that the AS923
// variants — the bands the old three-entry list left out — can reach the dropdown.
check('SettingsForm offers the bands it was given', renderToString(h(SettingsForm, {
  draft, setDraft: noop, onSubmit: noop, saving: false, error: '', message: '', disabled: false,
  regions: FALLBACK_REGIONS,
})), 'AS923-4')

// When the network server could not be asked, the form must say the list is its
// own: an operator choosing a regulatory band needs to know its provenance.
check('SettingsForm flags a fallback band list', renderToString(h(SettingsForm, {
  draft, setDraft: noop, onSubmit: noop, saving: false, error: '', message: '', disabled: false,
  regions: FALLBACK_REGIONS, regionsAreFallback: true,
})), 'could not be reached')

const dialog = renderToString(h(RegisterDeviceDialog, {
  onClose: noop, onRegistered: noop, unreachable: false,
}))
check('RegisterDeviceDialog renders the credential fields', dialog, 'AppKey')
check('RegisterDeviceDialog states where the AppKey goes', dialog, 'never shown again')
check('RegisterDeviceDialog reports an unreachable API', renderToString(h(RegisterDeviceDialog, {
  onClose: noop, onRegistered: noop, unreachable: true,
})), 'Register device')

// Validation is the logic that decides whether a device can be provisioned, and
// it is pure, so it is worth asserting directly rather than through the DOM.
const valid = { name: 'Tank 3', devEui: '0011223344556677', joinEui: '', appKey: '2b7e151628aed2a6abf7158809cf4f3c', group: '' }
assert('validation accepts a well-formed device', deviceFormError(valid) === null)
assert('validation needs a name', deviceFormError({ ...valid, name: '  ' }) !== null)
assert('validation rejects a short DevEUI', deviceFormError({ ...valid, devEui: '00112233' }) !== null)
assert('validation rejects a short AppKey', deviceFormError({ ...valid, appKey: '2b7e1516' }) !== null)
assert('validation accepts an omitted JoinEUI', deviceFormError(valid) === null)
assert('validation rejects a malformed JoinEUI', deviceFormError({ ...valid, joinEui: '0011' }) !== null)

// Copied keys arrive with separators and mixed case; what goes on the wire must
// be the plain upper-case form the network server's schema expects.
assert('validation strips separators from identifiers', normalizeHex('aa:bb-cc dd\n') === 'AABBCCDD')
const request = deviceFormRequest({ ...valid, devEui: '00-11-22-33-44-55-66-77', group: '   ' })
assert('request normalises the DevEUI', request.devEui === '0011223344556677')
assert('request defaults an empty group', request.group === UNASSIGNED_GROUP)

// The device edit form's diff. This is the safety property of the whole panel:
// the network server reads an omitted field as "leave alone", so a form that
// posted everything it displays would turn an untouched checkbox into an
// instruction — renaming a device would quietly re-enable ADR on it.
const storedDevice: ProvisionedDevice = {
  dev_eui: 'AABBCCDDEEFF0011', join_eui: '0102030405060708', name: 'Tank 3',
  enabled: true, activation: 'otaa', group: 'Cooling',
  disable_adr: true, supports_class_c: false,
  max_data_rate: 3, min_data_rate: -1, max_tx_power: -1,
  attributes: { line: '3', purpose: 'cold store' },
  location: { latitude: 51.5074, longitude: -0.1278, altitude: 12 },
}
const untouchedForm = {
  name: 'Tank 3', group: 'Cooling', enabled: true,
  disableAdr: true, supportsClassC: false, maxDataRate: '3',
  attributes: attributeRows(storedDevice.attributes),
  modelId: '',
  ...locationFields(storedDevice.location),
}
assert('an untouched form produces no edit at all', Object.keys(diffDeviceEdit(storedDevice, untouchedForm)).length === 0)

const renamed = diffDeviceEdit(storedDevice, { ...untouchedForm, name: 'Tank 4' })
assert('a rename sends only the name', renamed.name === 'Tank 4' && Object.keys(renamed).length === 1)
assert('a rename does not touch ADR', renamed.disableAdr === undefined)
assert('a rename does not touch the data-rate limit', renamed.maxDataRate === undefined)

// Flipping a stored setting must be visible in the diff, in both directions.
assert('re-enabling ADR is detected',
  diffDeviceEdit(storedDevice, { ...untouchedForm, disableAdr: false }).disableAdr === false)
assert('pausing a device is detected',
  diffDeviceEdit(storedDevice, { ...untouchedForm, enabled: false }).enabled === false)
assert('raising the data-rate limit is detected',
  diffDeviceEdit(storedDevice, { ...untouchedForm, maxDataRate: '5' }).maxDataRate === 5)
assert('lifting the limit to the band default is detected',
  diffDeviceEdit(storedDevice, { ...untouchedForm, maxDataRate: '-1' }).maxDataRate === -1)
// Whitespace-only edits are not edits; sending one would be a pointless write.
assert('trailing spaces are not a change',
  Object.keys(diffDeviceEdit(storedDevice, { ...untouchedForm, name: '  Tank 3  ' })).length === 0)
// A non-numeric select value must not become NaN in the request body.
assert('a non-numeric data rate is not sent',
  diffDeviceEdit(storedDevice, { ...untouchedForm, maxDataRate: '' }).maxDataRate === undefined)
// Number('') is 0, so without a guard a blank field would set the tightest
// possible limit rather than no limit. Both blank spellings are checked.
assert('a blank data rate is not read as DR0',
  diffDeviceEdit(storedDevice, { ...untouchedForm, maxDataRate: ' ' }).maxDataRate === undefined)
assert('a non-numeric data rate is not read as any limit',
  diffDeviceEdit(storedDevice, { ...untouchedForm, maxDataRate: 'abc' }).maxDataRate === undefined)

// The confirmation wording, because two of these changes alter radio behaviour.
assert('the confirmation names the changed field',
  describeDeviceEdit({ name: 'Tank 4' }) === 'Saved: name.')
assert('an ADR change is described as a radio change',
  describeDeviceEdit({ disableAdr: true }).includes('ADR off'))
assert('a radio change says when it applies',
  describeDeviceEdit({ disableAdr: true }).includes('next uplink'))
assert('a label change does not claim a radio change',
  !describeDeviceEdit({ group: 'Roof' }).includes('next uplink'))
assert('lifting a limit is worded as lifting',
  describeDeviceEdit({ maxDataRate: -1 }).includes('limit lifted'))
assert('an empty edit still reads as a confirmation', describeDeviceEdit({}) === 'Saved.')

// Device context: attributes and position. These are the fields most likely to be
// mistyped and the least likely to be checked by anything else, so the pure logic
// is asserted directly.
assert('attribute rows round-trip into a map',
  JSON.stringify(attributeMap(attributeRows(storedDevice.attributes)).map) ===
  JSON.stringify({ line: '3', purpose: 'cold store' }))
assert('attribute keys are lower-cased and trimmed',
  attributeMap([{ key: ' Line ', value: '3' }]).map?.line === '3')
assert('a blank row is not stored', Object.keys(attributeMap([{ key: '', value: '' }]).map ?? {}).length === 0)
assert('a key with no value is refused', attributeMap([{ key: 'line', value: '  ' }]).problem !== undefined)
assert('a key with spaces is refused', attributeMap([{ key: 'rooftop antenna', value: '1' }]).problem !== undefined)
assert('two rows that normalise to one key are refused rather than merged',
  attributeMap([{ key: 'Line', value: '3' }, { key: 'line', value: '4' }]).problem !== undefined)

assert('an unchanged attribute set produces no edit',
  diffDeviceEdit(storedDevice, untouchedForm).attributes === undefined)
assert('editing one value sends the whole map',
  diffDeviceEdit(storedDevice, {
    ...untouchedForm, attributes: [{ key: 'line', value: '4' }, { key: 'purpose', value: 'cold store' }],
  }).attributes?.line === '4')
assert('removing every attribute is an explicit clearing, not silence',
  diffDeviceEdit(storedDevice, { ...untouchedForm, attributes: [] }).attributes !== undefined &&
  Object.keys(diffDeviceEdit(storedDevice, { ...untouchedForm, attributes: [] }).attributes ?? {}).length === 0)
assert('an unusable attribute row produces no attribute edit',
  diffDeviceEdit(storedDevice, { ...untouchedForm, attributes: [{ key: 'bad key', value: 'x' }] }).attributes === undefined)

// Position. The three cases the form has to distinguish are a change, a clearing
// and a half-typed entry that must never reach the network.
assert('an unchanged position produces no edit', diffDeviceEdit(storedDevice, untouchedForm).location === undefined)
assert('moving the device sends a position',
  diffDeviceEdit(storedDevice, { ...untouchedForm, latitude: '51.51' }).location?.latitude === 51.51)
assert('clearing all three fields on a placed device removes the position',
  diffDeviceEdit(storedDevice, { ...untouchedForm, latitude: '', longitude: '', altitude: '' }).location === null)
assert('a device with no position and empty fields sends nothing',
  diffDeviceEdit({ ...storedDevice, location: undefined }, {
    ...untouchedForm, latitude: '', longitude: '', altitude: '',
  }).location === undefined)
assert('a latitude without a longitude is not sent',
  diffDeviceEdit(storedDevice, { ...untouchedForm, longitude: '' }).location === undefined)
assert('a latitude without a longitude is explained',
  locationProblem({ ...untouchedForm, longitude: '' }).includes('both'))
assert('an out-of-range latitude is refused',
  locationProblem({ ...untouchedForm, latitude: '91' }).includes('-90 and 90'))
assert('a valid position reports no problem', locationProblem(untouchedForm) === '')
// An absent altitude must not render as 0, which is a real height.
assert('a position without an altitude leaves the box blank',
  locationFields({ latitude: 1, longitude: 2 }).altitude === '')
assert('an altitude of zero is shown as zero, not blank',
  locationFields({ latitude: 1, longitude: 2, altitude: 0 }).altitude === '0')

assert('clearing attributes is worded as clearing',
  describeDeviceEdit({ attributes: {} }).includes('attributes cleared'))
assert('a new position is described with its coordinates',
  describeDeviceEdit({ location: { latitude: 51.5, longitude: -0.12 } }).includes('51.50000'))
assert('removing a position is worded as removing',
  describeDeviceEdit({ location: null }).includes('position removed'))

// The panels themselves. Effects do not run under renderToString, so these
// assert the initial render rather than fetched data.
const settingsHtml = renderToString(h(DeviceSettings, {
  device, onChanged: noop, onDeleted: noop,
}))
check('DeviceSettings renders its loading state first', settingsHtml, 'Reading the device settings')
assert('DeviceSettings withholds the save button until it has the values',
  !settingsHtml.includes('Save 1 change'))

// The gateway connect panel: the endpoint is the point of it, so both transports
// must appear with their ports, and the UDP one has to say it is unauthenticated
// rather than let someone assume the port is safe to expose.
const connectHtml = renderToString(h(GatewayConnectPanel, {
  listeners: [
    { transport: 'semtech-udp', bind_addr: ':6858', port: 6858, host_wildcard: true, secured: false },
    { transport: 'basic-station', bind_addr: ':30001', port: 30001, host_wildcard: false, secured: true },
  ],
}))
check('GatewayConnectPanel shows the UDP port', connectHtml, '6858')
check('GatewayConnectPanel shows the station endpoint', connectHtml, '30001/updates')
check('GatewayConnectPanel names both transports', connectHtml, 'Basics Station')
check('GatewayConnectPanel warns that UDP is unauthenticated', connectHtml, 'claim a gateway EUI')
check('GatewayConnectPanel says a gateway registers itself', connectHtml, 'nothing to register first')
// A server that binds every interface cannot know which address the gateway
// reaches it on, and the panel has to admit it substituted one.
check('GatewayConnectPanel flags a substituted host', connectHtml, 'loaded from')
// A station endpoint that authenticates must not inherit the UDP warning.
assert('a secured endpoint does not warn about claiming gateways',
  !connectHtml.split('Basics Station')[1]?.includes('claim a gateway EUI'))
// With no listeners at all the panel must not invent an endpoint.
check('GatewayConnectPanel says so when nothing is reporting',
  renderToString(h(GatewayConnectPanel, { listeners: [] })), 'not reported')

const liveHtml = renderToString(h(LiveGatewayCard, {
  region: 'EU868',
  health: {
    gateway_eui: 'AA55555555555555', transport: 'semtech-udp', protocol: 'semtech-udp v2',
    address: '192.168.1.40:44211', online: true, last_seen: '2026-11-17T10:00:00Z', packets: 120,
    downlinks_sent: 7, downlink_errors: 2, downlinks_confirmed: 5, downlinks_unconfirmed: 2,
    last_tx_ack_error: 'TOO_LATE', rx_received: 90, rx_ok: 88, tx_received: 7,
  },
}))
check('LiveGatewayCard shows the gateway EUI', liveHtml, 'AA55555555555555')
check('LiveGatewayCard reports a refused downlink', liveHtml, 'TOO_LATE')
check('LiveGatewayCard shows the transport', liveHtml, 'UDP forwarder')

// The console starts in its loading state — the session read happens in an
// effect, which renderToString does not run — and the settings panel is offered
// regardless, so a device that has not joined yet is still editable.
const consoleHtml = renderToString(h(DeviceConsole, {
  device, onClose: noop, onChanged: noop, onDeleted: noop,
}))
check('DeviceConsole opens in its loading state', consoleHtml, 'Reading the session')
check('DeviceConsole offers settings before any session exists', consoleHtml, 'Settings')
check('DeviceConsole shows the device it is about', consoleHtml, 'AABBCCDDEEFF0011')
// The readings panel reads stored uplinks in an effect, so the first render says
// it is reading rather than claiming the device has never reported.
check('DeviceConsole starts the readings read rather than guessing', consoleHtml, 'Reading stored uplinks')

// Device models: the vendor-formatter editor and the helpers around it.
const modelsHtml = renderToString(h(DeviceModels))
check('DeviceModels renders its heading', modelsHtml, 'Device Models')
check('DeviceModels offers a new model', modelsHtml, 'New model')
assert('DeviceModels does not declare an empty fleet before the read',
  !modelsHtml.includes('No device models yet'))

assert('an empty model id asks for one', modelIdProblem('') !== '')
assert('a one-character model id is refused', modelIdProblem('p') !== '')
assert('an upper-case model id is refused', modelIdProblem('Probe') !== '')

// Integrations: where decoded events get pushed.
const integrationsHtml = renderToString(h(Integrations))
check('Integrations renders its heading', integrationsHtml, 'Event Destinations')
check('Integrations offers a new destination', integrationsHtml, 'New destination')
assert('Integrations does not declare an empty set before the read',
  !integrationsHtml.includes('Nothing is being pushed out yet'))

// The destination-type choice inside the add/edit form. These assert the shape
// of the control rather than its pixels: a named group of native radios, both
// options visible at once so they can be compared, and exactly one marked as
// chosen. A restyle that keeps this shape stays honest; one that quietly turns
// the pair into free text does not.
const editorHtml = renderToString(h(IntegrationEditor, {
  id: '', isNew: true, onClose: noop, onCreated: noop,
}))
check('the editor names the destination-type group', editorHtml, 'Destination Type')
check('the editor groups the options in a fieldset', editorHtml, '<fieldset')
assert('both destination types are offered at once',
  editorHtml.includes('MQTT broker') && editorHtml.includes('Webhook'))
assert('the options are native radios sharing one group name',
  editorHtml.includes('type="radio"') && editorHtml.includes('name="integration-kind"'))
assert('exactly one option carries the selected style',
  (editorHtml.match(/class="option is-selected"/g) ?? []).length === 1)
assert('the other option is left unselected',
  (editorHtml.match(/class="option"/g) ?? []).length === 1)
assert('each option explains itself, so the two can be compared',
  editorHtml.includes('The connection stays open') &&
  editorHtml.includes('One JSON POST per event'))
assert('the option text is not left as a bare caption under the control',
  editorHtml.includes('<b>MQTT broker</b>'))

assert('an empty destination id asks for one', integrationIdProblem('') !== '')
assert('an upper-case destination id is refused', integrationIdProblem('Cloud-MQ') !== '')
assert('a valid destination id is accepted', integrationIdProblem('cloud-mq') === '')

// A broker address is checked for shape only. Reachability belongs to the network
// server, which is the process that has to hold the connection.
assert('an empty broker address is refused', isBlockingProblem(brokerURLProblem('')))
assert('a scheme-less broker address is refused', isBlockingProblem(brokerURLProblem('broker.example:8883')))
assert('an http:// broker scheme is refused', isBlockingProblem(brokerURLProblem('http://broker.example:8883')))
assert('a host-less broker address is refused', isBlockingProblem(brokerURLProblem('tls://:8883')))
assert('a tls:// broker address is accepted', !isBlockingProblem(brokerURLProblem('tls://broker.example:8883')))
assert('a tcp:// broker address is accepted', !isBlockingProblem(brokerURLProblem('tcp://127.0.0.1:1883')))
// Plain tcp:// to a host off the local network is advice, not a refusal: refusing
// would block a working broker on a private network.
assert('plain tcp:// to a remote host warns without blocking',
  brokerURLProblem('tcp://broker.example:1883') !== '' && !isBlockingProblem(brokerURLProblem('tcp://broker.example:1883')))

assert('an empty webhook URL is refused', isBlockingProblem(webhookURLProblem('')))
assert('a non-HTTP webhook scheme is refused', isBlockingProblem(webhookURLProblem('ftp://host/hook')))
assert('an https:// webhook URL is accepted', !isBlockingProblem(webhookURLProblem('https://host/hook')))
assert('a localhost http:// webhook URL is accepted', !isBlockingProblem(webhookURLProblem('http://localhost:9000/hook')))
assert('plain http:// to a remote host warns without blocking',
  webhookURLProblem('http://host.example/hook') !== '' && !isBlockingProblem(webhookURLProblem('http://host.example/hook')))

assert('a normal model id is accepted', modelIdProblem('cold-chain-probe-v2') === '')

// A formatter's object becomes lines an operator can read. Nested and array
// readings must be flattened rather than collapsed into "[object Object]", and a
// null field must survive as a field.
const flat = formatDecoded({ temperature: 21.5, channels: [{ rh: 40 }], alarm: null })
assert('a scalar reading keeps its field', flat.some((l) => l.key === 'temperature' && l.value === '21.5'))
assert('an array reading is flattened with indexed keys',
  flat.some((l) => l.key === 'channels[0].rh' && l.value === '40'))
assert('a null field is shown rather than dropped', flat.some((l) => l.key === 'alarm'))
assert('nothing decoded means no lines', formatDecoded(undefined).length === 0)

// The model association on a device edit, both directions: clearing is the case
// a naive diff loses, and a model that cannot be detached leaves a device being
// decoded by a formatter that no longer describes it.
const storedWithModel: ProvisionedDevice = { ...storedDevice, model_id: 'cold-chain-probe-v2' }
assert('a changed model shows up as an edit',
  diffDeviceEdit(storedWithModel, { ...untouchedForm, modelId: 'other-probe' }).modelId === 'other-probe')
assert('clearing a model shows up as an edit',
  diffDeviceEdit(storedWithModel, { ...untouchedForm, modelId: '' }).modelId === '')
assert('an unchanged model produces no edit',
  Object.keys(diffDeviceEdit(storedWithModel, { ...untouchedForm, modelId: 'cold-chain-probe-v2' })).length === 0)
assert('a device with no model and no choice produces no edit',
  Object.keys(diffDeviceEdit(storedDevice, untouchedForm)).length === 0)
assert('the save message names the model', describeDeviceEdit({ modelId: 'probe-2' }).includes('probe-2'))
assert('the save message says what clearing costs',
  describeDeviceEdit({ modelId: '' }).includes('no longer be decoded'))

// ---------------------------------------------------------------------------
// Network-server health: the values the status endpoint reports and the console
// used to discard.
// ---------------------------------------------------------------------------

// Every required field of GatewayHealth, spelled out. This fixture used to omit
// the counters the gateway cards read, which the compiler never caught because
// the smoke harness was not in any tsconfig — the card crashed at render time
// instead, taking the whole view with it.
const health = (gateway_eui: string, online: boolean): GatewayHealth => ({
  gateway_eui, transport: 'semtech-udp', protocol: '2', address: '10.0.0.5:44321',
  online, last_seen: '2026-11-17T10:00:00Z', packets: 41,
  downlinks_sent: 3, downlink_errors: 0, downlinks_confirmed: 3, downlinks_unconfirmed: 0,
  rx_received: 41, rx_ok: 40, tx_received: 3,
})
const liveStatus: NetworkStatus = {
  uptime_seconds: 3720, region: 'EU868', net_id: '000013', downlink_power_dbm: 14,
  gateways_total: 2, gateways_online: 1,
  gateways: [health('AA55555555555555', true), health('BB55555555555555', false)],
  transports: ['semtech-udp'],
}

// Uptime is read as "is this the long-running process or the one that just came
// back", so the unit has to match the magnitude.
assert('uptime over a day is read in days', formatUptime(90000) === '1d 1h')
assert('uptime in hours keeps minutes', formatUptime(3720) === '1h 2m')
assert('uptime under an hour keeps seconds', formatUptime(95) === '1m 35s')
assert('a sub-minute uptime is still shown', formatUptime(7) === '7s')
assert('an absent uptime says unknown rather than a number', formatUptime(-1) === 'Unknown')
assert('a server up 14 seconds looks like a restart', recentlyRestarted(14))
assert('a server up an hour does not', !recentlyRestarted(3600))

// Gateway counts: the inventory and the live list are different populations, so
// neither number alone is "how many gateways are online".
const twoHeard = gatewaySummary(liveStatus, ['AA55555555555555', 'CC55555555555555'])
assert('online comes from what the server hears', twoHeard.online === 1)
// 2 the server has heard of, plus the one inventory row it never saw.
assert('the total is the union, not the larger of the two', twoHeard.total === 3)
assert('a gateway heard from is not counted twice',
  gatewaySummary(liveStatus, ['aa55555555555555']).total === 2)
const blindSummary = gatewaySummary(null, ['AA55555555555555', 'BB55555555555555'])
assert('without the server the count is labelled as inventory', blindSummary.source === 'inventory')
assert('and it claims nobody is online', blindSummary.online === 0 && blindSummary.total === 2)

const serverHtml = renderToString(h(NetworkServerPanel, { status: liveStatus, inventoryIds: [] }))
check('NetworkServerPanel shows the NetID to write into a device', serverHtml, '000013')
check('NetworkServerPanel shows the band', serverHtml, 'EU868')
check('NetworkServerPanel shows how long the server has been up', serverHtml, 'up 1h 2m')
check('NetworkServerPanel names the transports it listens for', serverHtml, 'UDP forwarder')
assert('NetworkServerPanel renders nothing when the server is unreachable',
  renderToString(h(NetworkServerPanel, { status: null, inventoryIds: ['x'] })) === '')

// Decode health. The two failure shapes have to read differently: a formatter
// that will not compile is a fleet-wide fault affecting every frame from those
// devices, and a frame the formatter refused is one bad frame.
const brokenDecoding = {
  enabled: true, frames_decoded: 90, frames_failed: 4,
  compiled_formatters: 3, broken_formatters: 2,
  broken_models: [
    { model_id: 'aqi-pro', reason: 'syntax error: unexpected token' },
    { model_id: 'meter-3', reason: 'script is empty' },
  ],
}
assert('no decoder reported means no panel', decodeHealth(undefined) === null)
const brokenHealth = decodeHealth(brokenDecoding)
assert('broken formatters are reported', brokenHealth !== null && brokenHealth.broken.length === 2)
assert('the warning names the models to go and fix',
  brokenHealth !== null && brokenHealth.problem.includes('aqi-pro') && brokenHealth.problem.includes('meter-3'))
assert('the warning carries the compiler message',
  brokenHealth !== null && brokenHealth.problem.includes('unexpected token'))
assert('the warning says the devices still look healthy',
  brokenHealth !== null && brokenHealth.problem.includes('look healthy'))

const noisyDecoding = { ...brokenDecoding, broken_formatters: 0, broken_models: [] }
const noisyHealth = decodeHealth(noisyDecoding)
assert('a rejected frame is not reported as a broken formatter',
  noisyHealth !== null && !noisyHealth.problem.includes('will not run'))
assert('a rejected frame still warns', noisyHealth !== null && noisyHealth.problem.includes('rejected'))

const cleanDecoding = {
  enabled: true, frames_decoded: 90, frames_failed: 0,
  compiled_formatters: 3, broken_formatters: 0,
}
assert('a healthy fleet has nothing to warn about',
  decodeHealth(cleanDecoding)?.problem === '')

const decodeHtml = renderToString(h(DecodeHealthPanel, { decoding: brokenDecoding }))
check('DecodeHealthPanel names the failing model', decodeHtml, 'aqi-pro')
check('DecodeHealthPanel shows why it fails', decodeHtml, 'unexpected token')
check('DecodeHealthPanel says decoding is running', decodeHtml, 'formatters are running')
assert('DecodeHealthPanel renders nothing when there is no decoder',
  renderToString(h(DecodeHealthPanel, { decoding: undefined })) === '')
// A clean report must not read like an alarm, and must not overstate what the
// counters cover.
const cleanHtml = renderToString(h(DecodeHealthPanel, { decoding: cleanDecoding }))
assert('a clean decode report shows no alert', !cleanHtml.includes('role="alert"'))
check('the counters say what they cover', cleanHtml, 'Only models that have sent a')

// ---------------------------------------------------------------------------
// Per-view heading action.
//
// "Add device" used to render on every view except Settings and Models, so the
// Gateways page offered a device form while its own first panel explains that
// gateways are not registered here, and Events offered it for no reason at all.
// It then stayed on the Overview, whose device panel is a five-row preview: the
// form opened for a device you could not see in context, when the inventory,
// filters and session console all live on the Devices page.
// ---------------------------------------------------------------------------

const deviceViews: View[] = ['Devices']
const otherViews: View[] = ['Overview', 'Gateways', 'Events', 'Models', 'Integrations', 'Assistant', 'Agents', 'Docs', 'Settings']
for (const view of deviceViews) {
  assert(`the heading offers device registration on ${view}`, viewOffersDeviceRegistration(view))
}
for (const view of otherViews) {
  assert(`the heading offers no device registration on ${view}`, !viewOffersDeviceRegistration(view))
}

assert('the Gateways heading renders no primary action at all',
  renderToString(h(PageHeadingAction, {
    view: 'Gateways', canProvision: true, onAddDevice: noop,
  })) === '')
assert('the Events heading renders no primary action at all',
  renderToString(h(PageHeadingAction, {
    view: 'Events', canProvision: true, onAddDevice: noop,
  })) === '')
assert('the Overview heading renders no primary action at all',
  renderToString(h(PageHeadingAction, {
    view: 'Overview', canProvision: true, onAddDevice: noop,
  })) === '')
const devicesHeading = renderToString(h(PageHeadingAction, {
  view: 'Devices', canProvision: true, onAddDevice: noop,
}))
check('the Devices heading still offers Add device', devicesHeading, 'Add device')
// Disabled rather than hidden: the action stays discoverable, and the connection
// notice above the heading is what explains why it cannot be used yet.
const offlineHeading = renderToString(h(PageHeadingAction, {
  view: 'Devices', canProvision: false, onAddDevice: noop,
}))
assert('the action is disabled rather than hidden while the API is unreachable',
  offlineHeading.includes('Add device') && offlineHeading.includes('disabled'))
// The Overview is what App renders first, so this checks the wiring end to end
// rather than only the component in isolation.
assert('the Overview page renders no Add device button', !shell.includes('Add device'))
assert('the Overview still offers its route to the page that owns provisioning',
  shell.includes('View all'))

// The address a gateway is pointed at. One function builds it so the card and
// the clipboard can never disagree.
assert('a station endpoint carries the scheme and the path',
  endpointFor('basic-station', '10.0.0.4', '30001') === 'wss://10.0.0.4:30001/updates')
assert('a forwarder endpoint is a bare host and port',
  endpointFor('semtech-udp', '10.0.0.4', '6858') === '10.0.0.4:6858')
assert('an unknown port is left off rather than rendered as :0',
  endpointFor('semtech-udp', '10.0.0.4', 0) === '10.0.0.4')

const copyPanelHtml = renderToString(h(GatewayConnectPanel, {
  listeners: [{
    transport: 'semtech-udp', bind_addr: '0.0.0.0', port: 6858,
    host_wildcard: true, secured: false,
  }, {
    transport: 'basic-station', bind_addr: '0.0.0.0', port: 30001,
    host_wildcard: true, secured: true,
  }],
}))
check('the connect panel offers to copy the forwarder endpoint', copyPanelHtml, '6858')
check('the connect panel offers to copy the station endpoint', copyPanelHtml, 'wss://')
assert('each endpoint has its own copy button, so nothing has to be guessed',
  copyPanelHtml.split('copy-endpoint').length - 1 === 2)
check('a copy button names the endpoint it copies', copyPanelHtml, 'Copy the UDP forwarder endpoint')

// The rejection helpers. These decide what an operator reads when a command
// fails, and which failures are blamed on the device rather than on us.
const rejected = new CommandRejected(502, 'gateway_unreachable', 'The network server could not be reached.')
assert('a rejection shows the network server’s own reason',
  failureMessage(rejected, 'fallback') === 'The network server could not be reached.')
assert('a rejection with no detail falls back to its code, not to a generic string',
  failureMessage(new CommandRejected(409, 'already_queued', ''), 'fallback') === 'already_queued')
assert('a fetch that never got a response keeps its own message',
  failureMessage(new Error('Failed to fetch'), 'fallback') === 'Failed to fetch')
assert('something that is not an error still produces readable text',
  failureMessage('boom', 'The request failed.') === 'The request failed.')
assert('404 reads as “nothing here”, not as a broken server',
  isNotFound(new CommandRejected(404, 'no_session', '')) && !isNotFound(rejected))
assert('502 and up read as our server being unavailable',
  isServerUnavailable(rejected) && isServerUnavailable(new CommandRejected(504, 'timeout', '')) &&
  !isServerUnavailable(new CommandRejected(404, 'no_session', '')))
assert('a non-rejection is neither, so a network error is not mislabelled',
  !isNotFound(new Error('Failed to fetch')) && !isServerUnavailable(new Error('Failed to fetch')))

// The views, rendered on their own. App renders these too, but only in its
// initial loading state under renderToString — so these are what prove the
// extraction kept the content rather than just the file names.
const overview: Overview = {
  ...emptyOverview, deviceCount: 4, onlineDevices: 2, attentionDevices: 1, offlineDevices: 1,
  gatewayCount: 1, onlineGateways: 1, uplinks24h: 128, queuedDownlinks: 2,
  sentDownlinks24h: 9, lastDownlink: '4 minutes ago', hourlyUplinks: [1, 0, 3, 7, 2],
}
const controls = {
  query: '', setQuery: noop, filter: 'all' as const, setFilter: noop,
  group: 'all' as const, setGroup: noop, deviceGroups: ['Cooling'],
}

const overviewHtml = renderToString(h(OverviewView, {
  overview, gatewayTotals: gatewaySummary(liveStatus, ['gw1', 'gw-typed-but-dead']),
  status: liveStatus, gateways: [gateway], events: [event], filteredDevices: [device],
  view: 'Overview', setView: noop, onSelectDevice: noop, ...controls,
}))
check('the Overview renders its metric grid', overviewHtml, 'Registered devices')
check('the Overview counts the devices it was given', overviewHtml, '>4<')
check('the Overview names the traffic window rather than a bare number', overviewHtml, 'last 24 hours')
check('the Overview shows the gateway health panel', overviewHtml, 'Gateway Health')
check('the Overview keeps the network server’s own identity panel', overviewHtml, 'NetID')
// The gap this closes: the preview rows used to look like the clickable ones on
// the Devices view and do nothing.
check('the Overview preview rows are the selectable kind', overviewHtml, 'row-selectable')

const devicesHtml = renderToString(h(DevicesView, {
  filteredDevices: [device], selected: null, setSelected: noop, refresh: noop,
  view: 'Devices', setView: noop, ...controls,
}))
check('the Devices view renders the table', devicesHtml, 'DEVICE')
check('the Devices view renders the row it was given', devicesHtml, 'Tank 3')
assert('an unselected device does not open a session panel', !devicesHtml.includes('Reading the session'))
// The session column must not be reserved when no session is open: a second
// grid track left declared keeps its width and its gap even with nothing
// rendered into it, which stopped the inventory using the full width.
assert('no session column is reserved while nothing is open', !devicesHtml.includes('with-console'))
const devicesWithSessionHtml = renderToString(h(DevicesView, {
  filteredDevices: [device], selected: device, setSelected: noop, refresh: noop,
  view: 'Devices', setView: noop, ...controls,
}))
assert('the session column is reserved once one is open', devicesWithSessionHtml.includes('with-console'))
assert('opening a session still renders the panel', devicesWithSessionHtml.includes('Reading the session'))

const gatewaysHtml = renderToString(h(GatewaysView, {
  status: liveStatus, gateways: [gateway],
  unheardGateways: [{ ...gateway, id: 'gw-dead', name: 'GW-DEAD' }],
}))
check('the Gateways view leads with how to connect one', gatewaysHtml, 'Connect a Gateway')
// A gateway the server has heard from but nobody named is still shown, by the
// only identifier there is.
check('the Gateways view shows a live gateway nobody named', gatewaysHtml, 'AA55555555555555')
// And when an inventory row matches it, the card upgrades to the operator's name
// plus the database's aggregates.
const matchedHtml = renderToString(h(GatewaysView, {
  status: liveStatus,
  gateways: [{ ...gateway, id: 'AA55555555555555' }],
  unheardGateways: [],
}))
check('a live gateway with an inventory row is shown by its name', matchedHtml, 'GW-1')
assert('a matched gateway leaves nothing in the unheard section',
  !matchedHtml.includes('Registered, Never Heard From'))
// The two populations must stay visibly separate; merging them is what makes
// "I registered three and see one" unanswerable.
check('the Gateways view separates inventory rows that never spoke', gatewaysHtml, 'Registered, Never Heard From')
check('the Gateways view names the unheard row rather than hiding it', gatewaysHtml, 'GW-DEAD')

const eventsHtml = renderToString(h(EventsView, { events: [event] }))
check('the Events view renders the feed', eventsHtml, 'Device joined')
check('the Events view says what the feed is', eventsHtml, 'Network Events')
assert('an empty event list says so rather than rendering a blank panel',
  renderToString(h(EventsView, { events: [] })).includes('No network events recorded.'))

// Dead controls. Anything that renders as a button is a promise, so the check is
// not "does this look right" but "is every button here actually wired".
const wiredRows = renderToString(h(DeviceTable, { devices: [device], onSelect: noop }))
assert('a device row renders exactly one button, and it is the wired one',
  wiredRows.split('<button').length - 1 === 1 && wiredRows.includes('Open the session of'))
// The row used to render a second, identical chevron labelled "More actions" with
// no handler at all — a button on every row of the primary table that did nothing.
assert('no device row offers a “More actions” button that goes nowhere',
  !wiredRows.includes('More actions'))
assert('a table without a row handler renders no buttons rather than inert ones',
  !renderToString(h(DeviceTable, { devices: [device] })).includes('<button'))
// The gateway card carried an arrow promising a record page that does not exist.
const cardHtml = renderToString(h(GatewayCard, { gateway, health: health('AA55555555555555', true) }))
assert('a gateway card renders no button, because there is nothing to open',
  !cardHtml.includes('<button'))
// Asserted through transportLabel rather than a literal, so the check says what
// the card states without hard-coding the wording.
assert('the gateway card still states the transport it is connected over',
  cardHtml.includes(transportLabel('semtech-udp')))
// The sidebar carried three carets implying menus; the window captions carried
// the styling, cursor included, of the dropdowns they replaced.
assert('the shell renders no caret that opens nothing', !shell.includes('More actions'))
assert('window captions are captions, not fake dropdowns', !shell.includes('select-button'))
check('the Overview still states its window', overviewHtml, 'Last 24 hours')
check('the Events view still states its order', eventsHtml, 'Most recent')

// ---------------------------------------------------------------------------
// The Agents page: the one page that describes a service this console cannot
// control, so the checks are about what it is allowed to claim.
// ---------------------------------------------------------------------------

// Effects do not run under renderToString, so this is the pre-read render. The page
// must not announce a state it has not established: "not enabled on this deployment"
// and "cannot be checked right now" are both findings, and rendering either before the
// request has returned is the mistake the other panels already guard against.
const agentsHtml = renderToString(h(Agents))
check('the Agents page renders its status panel', agentsHtml, 'Agent Access')
check('the Agents page starts by saying it is checking', agentsHtml, 'Checking…')
assert('the Agents page declares no state before the read has returned',
  !agentsHtml.includes('Not Enabled on This Deployment') &&
  !agentsHtml.includes('Cannot Be Checked Right Now') &&
  !agentsHtml.includes('Running and Reachable'))

// Every state has words and an action. The Record makes the coverage a compile-time
// check, so what is asserted here is the part a Record cannot catch: that no state was
// given a placeholder string.
const agentStates = ['checking', 'not-configured', 'reachable', 'unreachable', 'unknown'] as const
for (const state of agentStates) {
  assert(`state ${state} has a headline and an action`,
    (AGENT_STATE_HEADLINE[state] ?? '').length > 3 &&
    (AGENT_STATE_ACTION[state] ?? '').length > 10)
}

const agentReport = (over: Partial<AgentAccessReport>): AgentAccessReport => ({
  configured: true, reachable: true, endpoint: 'http://10.0.0.4:8092',
  detail: '', checked_at: '2026-11-17T10:00:00Z', ...over,
})
assert('a listener that was never configured is its own state, not a failure',
  agentAccessState(agentReport({ configured: false, reachable: false }), 'done') === 'not-configured')
assert('configured and answering is reachable',
  agentAccessState(agentReport({}), 'done') === 'reachable')
assert('configured and silent is unreachable, not merely unknown',
  agentAccessState(agentReport({ reachable: false, detail: 'connection refused' }), 'done') === 'unreachable')
// The distinction that sends an operator to the right container: the console failing
// to ask is not evidence about the listener.
assert('a read that never arrived is unknown, never reported as not running',
  agentAccessState(null, 'failed') === 'unknown')
assert('an outstanding read is checking, not unknown',
  agentAccessState(null, 'checking') === 'checking')

// The endpoint an operator pastes into another machine. Built from the browser's host,
// because the API's container address resolves to nothing out there — and a blank host
// must stay visibly a placeholder rather than become a URL that looks usable.
assert('a blank host leaves a placeholder rather than a half-built URL',
  agentEndpointFor('', '8092') === `http://HOST:8092${MCP_ENDPOINT_PATH}`)
assert('the default port is the one compose publishes',
  agentEndpointFor('10.0.0.4', MCP_DEFAULT_HTTP_PORT) === `http://10.0.0.4:8092${MCP_ENDPOINT_PATH}`)
// The listener serves plain HTTP, so the builder emits plain HTTP. An operator putting
// TLS in front edits the scheme themselves; silently emitting https:// would produce a
// config that fails against the listener as actually deployed.
assert('a standard port is not repeated in the URL',
  agentEndpointFor('node.example', '443') === `http://node.example${MCP_ENDPOINT_PATH}`)
assert('surrounding spaces do not survive into a copied address',
  agentEndpointFor('  10.0.0.4  ', '  8092  ') === agentEndpointFor('10.0.0.4', '8092'))

// The generated configs. The load-bearing property is that no secret is ever rendered:
// the console does not hold either token, and a page that fetched one to be helpful
// would dissolve the separation between this listener and the network server's API.
const stdio = stdioConfigSnippet('fieldnode-mcp', 'http://HOST:8091', 'http://HOST:8090')
assert('the stdio config is JSON an agent host can read verbatim',
  stdio.includes('"mcpServers"') && stdio.includes('"command": "fieldnode-mcp"'))
assert('the stdio config carries both upstream addresses',
  stdio.includes('http://HOST:8091') && stdio.includes('http://HOST:8090'))
assert('the stdio config puts a placeholder where a token belongs',
  stdio.includes(NS_TOKEN_PLACEHOLDER))
assert('a placeholder is obviously a placeholder, not a finished value',
  NS_TOKEN_PLACEHOLDER.startsWith('PASTE_') && MCP_TOKEN_PLACEHOLDER.startsWith('PASTE_'))
assert('no token-shaped value is rendered anywhere on the page',
  !/[0-9a-f]{32}/.test(agentsHtml))
const httpSnippet = httpAccessSnippet('http://10.0.0.4:8092/mcp')
assert('the network config states the endpoint and the scheme, and invents no file format',
  httpSnippet.includes('endpoint: http://10.0.0.4:8092/mcp') &&
  httpSnippet.includes('Authorization: Bearer '))

// The capability table. It describes the software rather than the deployment, so the
// page has to say that on the same screen as the list.
check('the capability table states that it is not live state', agentsHtml, 'not what is switched on here')
check('the capability table names the setting that gates writes', agentsHtml, 'MCP_PROFILE')
assert('every tool in the table is rendered',
  AGENT_TOOLS.every((tool) => agentsHtml.includes(tool.name)))
assert('a write is badged differently from a read',
  agentsHtml.includes('Changes the network') && agentsHtml.includes('Read only'))
assert('the exclusions are listed rather than left to be inferred',
  AGENT_NEVER_ALLOWED.every((item) => agentsHtml.includes(item.what)))
check('the page says a provisioning key must not transit an agent', agentsHtml, 'AppKey')
check('the page says nothing here forces a human to approve', agentsHtml, 'forces a human to approve')
check('the page says a downlink is queued rather than sent', agentsHtml, 'queued, never sent')
check('the page warns that the endpoint is plain HTTP', agentsHtml, 'readable by anyone')

// Dead controls. Every button here does something: one re-check and one copy per
// config block. A tool row rendered as a button would promise a page that does not
// exist, on the one screen whose job is saying what is and is not possible.
assert('the Agents page renders exactly three buttons, and all three are wired',
  agentsHtml.split('<button').length - 1 === 3)
assert('capability rows are styled as read rather than clickable',
  agentsHtml.includes('agent-tool-row') && agentsHtml.includes('agent-never-row'))

// The heading must not offer device registration here: provisioning is deliberately
// absent from every MCP profile, so an "Add device" button on the page that explains
// why an agent cannot create a device would contradict its own content.
assert('the Agents heading offers no device registration',
  !viewOffersDeviceRegistration('Agents'))
assert('the Agents heading renders no primary action at all',
  renderToString(h(PageHeadingAction, {
    view: 'Agents', canProvision: true, onAddDevice: noop,
  })) === '')

// A settings body is the one response whose fields the sidebar dereferences without a
// guard, so a body missing one used to throw inside App and unmount the whole console
// to a blank page. Coercion, not trust: a wrong type is as absent as a missing key.
assert('a full settings body survives intact',
  readSettings({
    configured: true, facilityName: 'North Depot', region: 'EU868',
    operatorName: 'Ada Lovelace', operatorRole: 'Operator',
  }).operatorName === 'Ada Lovelace')
assert('a body missing the operator name yields an empty string, not undefined',
  readSettings({ configured: true, facilityName: 'North Depot' }).operatorName === '')
assert('a snake_case body does not crash the console',
  readSettings({ operator_name: 'Ada' }).operatorName === '')
assert('a null body still produces a complete settings object',
  readSettings(null).facilityName === '' && readSettings(undefined).configured === false)
assert('a non-string field is not passed through to be dereferenced later',
  readSettings({ operatorName: 42 }).operatorName === '')
assert('configured is only true when it is exactly true',
  readSettings({ configured: 'yes' }).configured === false)

// Which lines each Agents state is allowed to show. The panel had two defects here
// that only show up in the least-exciting state: it rendered the API's guidance ("set
// MCP_URL…") in the same red it uses for a genuine failure, and it printed "Checked
// /healthz on no address" for a deployment where nothing was configured and nothing
// was probed.
const statusProps = { loading: false, onRecheck: noop, loadError: '' }
const notConfiguredHtml = renderToString(h(StatusPanel, {
  ...statusProps, state: 'not-configured',
  report: agentReport({
    configured: false, reachable: false, endpoint: '',
    detail: 'this console was not told where an MCP listener is; set MCP_URL on the console API',
  }),
}))
assert('a deployment that never configured a listener is not dressed as a failure',
  !notConfiguredHtml.includes('role="alert"'))
assert('a deployment that never configured a listener does not claim a probe ran',
  !notConfiguredHtml.includes('Checked /healthz'))
assert('the not-configured state still names the state and its remedy',
  notConfiguredHtml.includes('Not Enabled on This Deployment') &&
  notConfiguredHtml.includes('--profile mcp'))

const unreachableHtml = renderToString(h(StatusPanel, {
  ...statusProps, state: 'unreachable',
  report: agentReport({ reachable: false, detail: 'nothing is listening at http://mcp:8092' }),
}))
assert('a configured listener that will not answer IS reported as a failure',
  unreachableHtml.includes('role="alert"') &&
  unreachableHtml.includes('nothing is listening at http://mcp:8092'))
assert('the unreachable state still says what was probed and when',
  unreachableHtml.includes('Checked /healthz on http://10.0.0.4:8092'))

const reachableHtml = renderToString(h(StatusPanel, {
  ...statusProps, state: 'reachable', report: agentReport({}),
}))
assert('a reachable listener shows no alert', !reachableHtml.includes('role="alert"'))
assert('the reachable state names the address it measured',
  reachableHtml.includes('Running and Reachable') &&
  reachableHtml.includes('<code>http://10.0.0.4:8092</code>'))

// The console failing to reach its own API must blame the console, not the listener.
const unknownHtml = renderToString(h(StatusPanel, {
  ...statusProps, state: 'unknown', report: null, loadError: 'Failed to fetch',
}))
assert('an unanswerable check reports the console’s own failure, not the listener’s',
  unknownHtml.includes('Cannot Be Checked Right Now') &&
  unknownHtml.includes('Failed to fetch') &&
  !unknownHtml.includes('Not Enabled on This Deployment'))

// ---------------------------------------------------------------------------
// The assistant: reading a streamed answer.
//
// The parser is the part most worth pinning. A streamed response arrives in chunks
// that have nothing to do with frame boundaries — one read can carry three events and
// another can split one in the middle of its JSON. Every fake reader hands over whole
// frames, so a parser written for that works in every test and drops half an answer
// over a real socket. These feed it the splits a socket actually makes.
// ---------------------------------------------------------------------------

const frame = (event: AssistantEvent) => `data: ${JSON.stringify(event)}\n\n`

const oneFrameOneChunk = createEventReader()
assert('a whole frame in one read yields one event',
  oneFrameOneChunk(frame({ type: 'status', text: 'thinking' })).length === 1)

const threeInOne = createEventReader()
const batched = threeInOne(
  frame({ type: 'status', text: 'a' }) + frame({ type: 'token', text: 'b' })
  + frame({ type: 'done', model: 'llama' }),
)
assert('three frames in one read yield three events', batched.length === 3)
assert('and they keep their order', batched[2].type === 'done')

// The split that matters: the boundary falls inside the JSON, not between frames.
const splitMidJSON = createEventReader()
const partial = frame({ type: 'token', text: 'no session' })
assert('a frame cut mid-JSON yields nothing yet rather than a guess',
  splitMidJSON(partial.slice(0, partial.length - 9)).length === 0)
const completed = splitMidJSON(partial.slice(partial.length - 9))
assert('the rest completes it, with the text intact',
  completed.length === 1 && completed[0].text === 'no session')

// Split at every possible offset, which is the only way to be sure the parser is
// genuinely incremental rather than accidentally right on the two splits above.
let everySplitHeld = true
const probe = frame({ type: 'token', text: 'temperature 21.5' })
for (let cut = 1; cut < probe.length; cut++) {
  const reader = createEventReader()
  const got = [...reader(probe.slice(0, cut)), ...reader(probe.slice(cut))]
  if (got.length !== 1 || got[0].text !== 'temperature 21.5') everySplitHeld = false
}
assert('the parser survives a split at every offset in the frame', everySplitHeld)

// One character at a time: the pathological case, and the one a mocked reader never
// produces.
const dribble = createEventReader()
let dribbled: AssistantEvent[] = []
for (const char of frame({ type: 'done', model: 'qwen', tokens: 12 })) {
  dribbled = dribbled.concat(dribble(char))
}
assert('a frame dribbled in one character at a time still arrives',
  dribbled.length === 1 && dribbled[0].model === 'qwen' && dribbled[0].tokens === 12)

// A keepalive comment must not end the answer. Proxies emit them precisely when a
// response is slow, which is every time here.
const withComment = createEventReader()
assert('a keepalive comment is ignored rather than parsed',
  withComment(': keepalive\n\n' + frame({ type: 'token', text: 'still here' })).length === 1)

const badFrame = createEventReader()
assert('a frame that is not JSON is dropped rather than thrown on',
  badFrame('data: not json at all\n\n' + frame({ type: 'token', text: 'kept' })).length === 1)

// A frame the server wrote without its terminating blank line — what a proxy timing
// out mid-answer looks like — must still be surfaced rather than discarded silently.
const truncated = createEventReader()
truncated('data: {"type":"token","text":"the device has no"}')
assert('a frame left unterminated when the stream closes still arrives',
  truncated('\n\n').length === 1)

// ---------------------------------------------------------------------------
// Folding events into the answer. What a failure does to the text already on screen
// is the whole behaviour of this panel, and all of it is pure.
// ---------------------------------------------------------------------------

let folded = emptyAnswer()
for (const event of [
  { type: 'status', text: 'thinking' },
  { type: 'tool_call', tool: 'diagnose_device' },
  { type: 'tool_result', tool: 'diagnose_device', ok: true },
  { type: 'token', text: 'The device ' },
  { type: 'token', text: 'has no session.' },
  { type: 'done', model: 'llama3.1', endpoint: 'http://ollama:11434/v1', tokens: 812 },
] as AssistantEvent[]) folded = applyEvent(folded, event)

assert('tokens accumulate rather than replace', folded.text === 'The device has no session.')
assert('the progress line clears once real text arrives', folded.status === '')
assert('the lookup trail records what was read',
  folded.tools.length === 1 && folded.tools[0].name === 'diagnose_device'
  && folded.tools[0].ok === true)
assert('the answer says which model gave it', folded.meta?.model === 'llama3.1')
assert('and how much it cost', folded.meta?.tokens === 812)
assert('a finished answer is marked finished', folded.done)

// A lookup that failed must stay visible as a failure. An answer built on a read that
// never happened is exactly the confident wrong answer this feature risks.
const failedRead = applyEvent(
  applyEvent(emptyAnswer(), { type: 'tool_call', tool: 'list_events' }),
  { type: 'tool_result', tool: 'list_events', ok: false })
assert('a failed lookup is marked failed rather than dropped', failedRead.tools[0].ok === false)

// Two calls to the same tool: a result must close the outstanding one, not the first
// one it happens to see.
let twice = emptyAnswer()
for (const event of [
  { type: 'tool_call', tool: 'get_device' },
  { type: 'tool_result', tool: 'get_device', ok: true },
  { type: 'tool_call', tool: 'get_device' },
  { type: 'tool_result', tool: 'get_device', ok: false },
] as AssistantEvent[]) twice = applyEvent(twice, event)
assert('a result answers the outstanding call, not the earlier one',
  twice.tools.length === 2 && twice.tools[0].ok === true && twice.tools[1].ok === false)

// The load-bearing one: a failure partway through keeps the text that arrived.
const halfAnswered = applyEvent(
  applyEvent({ ...emptyAnswer(), text: 'Two gateways are online. ' },
    { type: 'error', text: 'the runtime stopped answering' }),
  { type: 'done' })
assert('a failure keeps the part of the answer that arrived',
  halfAnswered.text === 'Two gateways are online. ')
assert('and reports the failure beside it rather than instead of it',
  halfAnswered.error.includes('stopped answering'))
assert('an error with no text still says something happened',
  applyEvent(emptyAnswer(), { type: 'error' }).error !== '')

// An event kind this build does not know must not blank the screen: the console and
// the API are deployed independently, and a new event type is a routine change.
const unknownKind = applyEvent({ ...emptyAnswer(), text: 'kept' },
  { type: 'reasoning_summary' } as unknown as AssistantEvent)
assert('an unrecognised event kind is ignored rather than fatal',
  unknownKind.text === 'kept' && unknownKind.error === '')

// History: the API refuses more than it accepts, so the page trims first, and from
// the front, because the oldest exchange is the one least likely to be needed.
const longConversation: AssistantTurn[] = []
for (let i = 0; i < 60; i++) {
  longConversation.push({ role: i % 2 === 0 ? 'user' : 'assistant', content: `turn ${i}` })
}
const trimmedHistory = historyFor(longConversation)
assert('history is capped at what the API accepts', trimmedHistory.length === 40)
assert('the oldest turns are the ones dropped', trimmedHistory[0].content === 'turn 20')
assert('the newest turn survives', trimmedHistory[39].content === 'turn 59')
assert('a short conversation is sent whole',
  historyFor([{ role: 'user', content: 'a' }]).length === 1)
assert('an empty turn is not sent as context',
  historyFor([{ role: 'user', content: '   ' }, { role: 'user', content: 'real' }]).length === 1)

// ---------------------------------------------------------------------------
// The assistant's configuration states, and what the page may claim in each.
// ---------------------------------------------------------------------------

for (const state of ['checking', 'not-configured', 'ready', 'unreachable'] as const) {
  assert(`assistant state ${state} has a headline and an action`,
    (ASSISTANT_STATE_HEADLINE[state] ?? '').length > 3
    && (ASSISTANT_STATE_ACTION[state] ?? '').length > 10)
}

const assistantReport = (over: Partial<AssistantReport>): AssistantReport => ({
  configured: true, model: 'llama3.1', endpoint: 'http://ollama:11434/v1',
  has_vocabulary: true, detail: '', ...over,
})
assert('an assistant that was never configured is its own state, not a failure',
  assistantState(assistantReport({ configured: false }), 'done') === 'not-configured')
assert('configured is ready', assistantState(assistantReport({}), 'done') === 'ready')
// The console failing to reach its own API must not be reported as the assistant
// being switched off: one sends the operator to .env, the other to the container.
assert('the console not answering is not read as the assistant being off',
  assistantState(null, 'failed') === 'unreachable')
assert('and nothing is claimed before the read returns',
  assistantState(null, 'checking') === 'checking')

assert('the read-only limit is stated before the first question',
  assistantCaveats(assistantReport({})).some((note) => note.includes('only read')))
assert('a missing vocabulary is called out, because it changes what an answer quotes',
  assistantCaveats(assistantReport({ has_vocabulary: false }))
    .some((note) => note.includes('paraphrased')))
assert('and it is not mentioned when the vocabulary was read',
  !assistantCaveats(assistantReport({})).some((note) => note.includes('paraphrased')))

assert('an unconfigured assistant is explained in terms of what to set',
  refusalMessage(new AssistantRefused(503, 'assistant_not_configured', ''), 'fallback')
    .includes('LLM_BASE_URL'))
assert('a buffering proxy is explained as the proxy problem it is',
  refusalMessage(new AssistantRefused(500, 'assistant_streaming_unsupported', ''), 'x')
    .includes('buffering'))
assert('an ordinary network error keeps its own message',
  refusalMessage(new Error('Failed to fetch'), 'fallback') === 'Failed to fetch')
assert('an error with nothing to say falls back rather than rendering blank',
  refusalMessage(new Error('   '), 'The console could not ask the model.')
    === 'The console could not ask the model.')
assert('a refusal with no code of its own falls back to the console’s sentence',
  refusalMessage(new AssistantRefused(500, 'assistant_failed', 'the runtime is down'), 'fb')
    === 'the runtime is down')

// The panels. Effects do not run under renderToString, so the page render is the
// pre-read state: it must not announce a configuration it has not established.
const assistantHtml = renderToString(h(AssistantPanel))
check('the assistant page starts by saying it is checking', assistantHtml, 'Checking…')
assert('and shows no composer while it does not know a model exists',
  !assistantHtml.includes('assistant-question'))
assert('it declares no configuration before the read has returned',
  !assistantHtml.includes('Not Enabled on This Deployment')
  && !assistantHtml.includes('Cannot Be Checked Right Now'))
// The three unusable states each say their own thing. Rendered alike they would send an
// operator to the wrong remedy: one needs .env, one needs a container, one needs patience.
for (const [state, words] of [
  ['not-configured', 'LLM_BASE_URL'], ['unreachable', 'Cannot Be Checked Right Now'],
] as const) {
  const notice = renderToString(h(AssistantNotice, {
    state, report: assistantReport({ configured: state === 'unreachable' }),
  }))
  check(`the ${state} notice names its own remedy`, notice, words)
}
assert('the not-configured notice does not read as a failure',
  !renderToString(h(AssistantNotice, { state: 'not-configured', report: assistantReport({ configured: false }) }))
    .includes('role="alert"'))

// The opening state. A blank box under a heading is the shape of a page that has
// nothing to say; the suggestions are the part that makes it usable, so their presence
// and their count are the contract, not the wording of any one of them.
const emptyHtml = renderToString(h(EmptyState, { report: assistantReport({}), onPick: () => undefined }))
check('the opening state invites the question', emptyHtml, 'Ask About This Network')
assert('and offers several starting points rather than one',
  (emptyHtml.match(/class="chat-suggestion"/g) ?? []).length >= 3)
assert('it states the read-only limit before the first question',
  emptyHtml.includes('only read'))
assert('picking one fills the composer rather than sending it',
  emptyHtml.includes('chat-suggestion') && !emptyHtml.includes('type="submit"'))

const composerHtml = renderToString(h(Composer, {
  question: '', asking: false, report: assistantReport({}),
  onChange: () => undefined, onAsk: () => undefined, onStop: () => undefined,
}))
check('the composer names the model it will ask', composerHtml, 'llama3.1')
check('and the endpoint the question goes to', composerHtml, 'ollama')
assert('an empty composer cannot send', composerHtml.includes('disabled'))
check('and it says how to send', composerHtml, 'Enter to send')

const typingHtml = renderToString(h(Composer, {
  question: 'why is tank 3 quiet', asking: false, report: assistantReport({}),
  onChange: () => undefined, onAsk: () => undefined, onStop: () => undefined,
}))
assert('a composer with a question in it can send', !typingHtml.includes('disabled'))

const streamingComposerHtml = renderToString(h(Composer, {
  question: '', asking: true, report: assistantReport({}),
  onChange: () => undefined, onAsk: () => undefined, onStop: () => undefined,
}))
assert('while an answer is arriving the send control becomes a stop',
  streamingComposerHtml.includes('is-stop') && !streamingComposerHtml.includes('aria-label="Ask"'))

const answerProps = { asking: false, refusal: '' }
const blankAnswerHtml = renderToString(h(AnswerPanel, { ...answerProps, answer: emptyAnswer() }))
check('an answer panel with nothing in it says so', blankAnswerHtml, 'Nothing asked yet.')
assert('and it does not claim a failure where there is none',
  !blankAnswerHtml.includes('role="alert"'))

const partialHtml = renderToString(h(AnswerPanel, { ...answerProps, answer: halfAnswered }))
check('a partial answer is still shown after a failure', partialHtml, 'Two gateways are online.')
check('and the failure is shown too', partialHtml, 'the runtime stopped answering')
assert('both at once, rather than one replacing the other',
  partialHtml.includes('Two gateways are online.') && partialHtml.includes('role="alert"'))

const trailHtml = renderToString(h(AnswerPanel, { ...answerProps, answer: twice }))
check('the lookup trail names the tool it read', trailHtml, 'get_device')
check('a failed lookup is labelled as one', trailHtml, 'could not be read')

const finishedHtml = renderToString(h(AnswerPanel, { ...answerProps, answer: folded }))
check('a finished answer names the model that gave it', finishedHtml, 'llama3.1')
check('and where the question went', finishedHtml, 'http://ollama:11434/v1')
check('and what it cost', finishedHtml, '812 tokens')
assert('a finished answer does not claim to still be writing',
  !finishedHtml.includes('Still writing'))

const writingHtml = renderToString(h(AnswerPanel, {
  asking: true, refusal: '', answer: { ...emptyAnswer(), text: 'The device ' },
}))
check('an answer in progress says so', writingHtml, 'Still writing')

const refusedHtml = renderToString(h(AnswerPanel, {
  asking: false, refusal: 'No model is configured on this console.', answer: emptyAnswer(),
}))
assert('a refusal is dressed as one', refusedHtml.includes('role="alert"'))
check('and says what it says', refusedHtml, 'No model is configured on this console.')

// The parts of an answer that only exist in this layout.
//
// Paragraph breaks are the difference between an answer and a wall of text, and the
// model emits them: a single element running the whole reply together was most of what
// made the first version feel wrong, even though nothing was technically missing.
const paragraphed = applyEvent(
  applyEvent(applyEvent(emptyAnswer(), { type: 'token', text: 'Two gateways are online.\n\n' }),
    { type: 'token', text: 'The third stopped reporting Tuesday.' }),
  { type: 'done', model: 'llama3.1', endpoint: 'http://ollama:11434/v1', tokens: 40 })
const paragraphHtml = renderToString(h(AnswerPanel, { answer: paragraphed, asking: false, refusal: '' }))
assert('a blank line in the answer becomes a real paragraph break',
  (paragraphHtml.match(/<p/g) ?? []).length >= 2)
assert('and the text survives the split intact',
  paragraphHtml.includes('Two gateways are online.')
  && paragraphHtml.includes('The third stopped reporting Tuesday.'))

// The count has to be readable with the group collapsed, because "did it look at
// anything" is the question being asked at that moment.
const lookupsHtml = renderToString(h(AnswerPanel, { answer: twice, asking: false, refusal: '' }))
check('the lookups are counted where a collapsed group still shows it',
  lookupsHtml, 'Read 2 things')
assert('a single lookup is not pluralised wrongly',
  renderToString(h(AnswerPanel, { answer: failedRead, asking: false, refusal: '' }))
    .includes('Read 1 thing'))

// A retry is offered only where there is something to retry and a way to do it.
const retryHtml = renderToString(h(AnswerPanel, {
  answer: halfAnswered, asking: false, refusal: '',
  lastQuestion: 'why is tank 3 quiet', onRetry: () => undefined,
}))
check('a failed answer offers to be asked again', retryHtml, 'Try again')
assert('and an answer that went fine does not',
  !renderToString(h(AnswerPanel, { answer: folded, asking: false, refusal: '' }))
    .includes('Try again'))
assert('nor does a failure the page cannot retry',
  !renderToString(h(AnswerPanel, { answer: halfAnswered, asking: false, refusal: '' }))
    .includes('Try again'))

// A finished answer can be taken somewhere else. The button is absent while text is
// still arriving, since copying a half answer is how wrong numbers get circulated.
assert('a finished answer can be copied',
  renderToString(h(AnswerPanel, { answer: folded, asking: false, refusal: '' })).includes('Copy'))
assert('while one is arriving there is nothing to copy yet',
  !renderToString(h(AnswerPanel, {
    answer: { ...emptyAnswer(), text: 'The device ' }, asking: true, refusal: '',
  })).includes('Copy'))

// ---------------------------------------------------------------------------
// The Docs blade: the catalog is derived from the repository's docs/ tree, so
// these checks pin the tree's shape (sections and pages in path order, titles
// from each H1) and the renderer's two rewrites — a relative .md link becomes
// an in-blade selection, and a screenshot resolves to a bundled asset rather
// than a path the SPA does not serve.
// ---------------------------------------------------------------------------

check('the sidebar offers the Docs blade', shell, '>Docs<')

assert('the catalog lists the sections in path order',
  JSON.stringify(docsSections.map((s) => s.id)) === JSON.stringify(
    ['01-getting-started', '02-api', '03-operations', '04-contributing.md']))
const gettingStarted = docsSections[0]
assert('the getting-started section has its six pages in order',
  JSON.stringify(gettingStarted.pages.map((p) => p.id)) === JSON.stringify([
    'docs/01-getting-started/01-installation.md',
    'docs/01-getting-started/02-tour-the-console.md',
    'docs/01-getting-started/03-connect-a-gateway.md',
    'docs/01-getting-started/04-register-a-device.md',
    'docs/01-getting-started/05-decode-payloads.md',
    'docs/01-getting-started/06-read-the-event-log.md',
  ]))
assert('every page has a title and a blurb',
  gettingStarted.pages.every((p) => p.title.length > 0 && p.blurb.length > 0))
assert('the TOC title is the H1 in Title Case',
  gettingStarted.pages[0].title === 'Install and Start the Stack')

const operations = docsSections.find((s) => s.id === '03-operations')
if (!operations) throw new Error('the operations section is missing from the catalog')
assert('the operations section has its five pages in order',
  JSON.stringify(operations.pages.map((p) => p.id)) === JSON.stringify([
    'docs/03-operations/01-configuration.md',
    'docs/03-operations/02-agent-integration-mcp.md',
    'docs/03-operations/03-ai-assistant.md',
    'docs/03-operations/04-before-you-run-this.md',
    'docs/03-operations/05-troubleshooting.md',
  ]))
assert('the operations section title comes from the section map',
  operations.title === 'Operations')

// A root-level docs/NN-name.md is a single-page section titled by its H1.
const contributing = docsSections[docsSections.length - 1]
assert('the contributing section is the root file, one page, titled by its H1',
  contributing.id === '04-contributing.md'
  && contributing.pages.length === 1
  && contributing.pages[0].title === 'Contributing'
  && contributing.title === 'Contributing')

const docsHtml = renderToString(h(DocsView))
check('DocsView opens on the first page', docsHtml, 'Install and Start the Stack')
check('DocsView lists the other pages in the TOC', docsHtml, 'Tour the Console')
assert('the body H1 is Title Case at the source, matching the TOC',
  docsHtml.includes('Install and Start the Stack') && docsHtml.includes('<h1>Install and Start the Stack</h1>'))
assert('the TOC keeps small words lowercase inside a heading',
  docsHtml.includes('Ask the Network with a Local Model'))
assert('the TOC leaves acronyms as written',
  docsHtml.includes('API Reference (Swagger UI)'))
assert('DocsView renders standalone', docsHtml.length > 1000)

const tourPage = gettingStarted.pages.find((p) => p.id.endsWith('02-tour-the-console.md'))
if (!tourPage) throw new Error('the tour page is missing from the catalog')
const tourHtml = renderToString(h(Markdown, { page: tourPage, onSelect: noop }))
assert('the tour page renders its screenshots', tourHtml.includes('<img'))
assert('the screenshot keeps its alt text', tourHtml.includes('alt="The network overview"'))
assert('the screenshot src is a bundled asset, not a raw relative path',
  !tourHtml.includes('src="../screenshots'))
check('a relative .md link becomes an in-blade link', tourHtml, 'docs-internal-link')

const installPage = gettingStarted.pages[0]
assert('a markdown table renders as a table',
  renderToString(h(Markdown, { page: installPage, onSelect: noop })).includes('<table'))

// ---------------------------------------------------------------------------
// The API reference: the OpenAPI spec is hand-written, so the load-bearing
// check is that it cannot drift from the router — every route registered in
// ns/cmd/ns/api.go must appear in the spec, which turns "someone added an
// endpoint and forgot the docs" into a failed build. Go's {dev_eui}-style
// path placeholders are spelled identically in OpenAPI, so the comparison is
// string-equal.
// ---------------------------------------------------------------------------

const spec = loadYaml(openapiSource) as {
  openapi: string
  info: { title: string }
  paths: Record<string, Record<string, unknown>>
  components: { securitySchemes: Record<string, { type?: string; scheme?: string }> }
}
assert('the OpenAPI spec is version 3', String(spec.openapi).startsWith('3.'))
assert('the spec names the Fieldnode API', /Fieldnode/i.test(spec.info.title))
assert('the spec declares bearer auth',
  spec.components.securitySchemes.bearerAuth.type === 'http'
  && spec.components.securitySchemes.bearerAuth.scheme === 'bearer')

const specOperations = Object.values(spec.paths)
  .flatMap((item) => Object.keys(item)
    .filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method)))
assert('the spec documents 25 operations (24 token routes + /status)',
  specOperations.length === 25)

const goRoutes = [...apiGo.matchAll(/"(GET|POST|PUT|PATCH|DELETE) (\/api\/v1[^"]*)"/g)]
  .map((match) => ({ method: match[1], path: match[2] }))
assert('the router registers 24 routes', goRoutes.length === 24)
for (const route of goRoutes) {
  assert(`the spec documents ${route.method} ${route.path}`,
    !!spec.paths[route.path]?.[route.method.toLowerCase()])
}

const explorerHtml = renderToString(h(ApiExplorer))
check('ApiExplorer shows its loading placeholder under SSR', explorerHtml, 'Loading the API reference')
assert('ApiExplorer injects no swagger script server-side', !explorerHtml.includes('swagger-ui-bundle'))

const apiSection = docsSections.find((s) => s.id === '02-api')
assert('the API section leads with the Swagger page', apiSection?.pages[0].id === 'openapi')
const apiOverview = apiSection?.pages.find((p) => p.id.endsWith('01-overview.md'))
if (!apiOverview) throw new Error('the API overview page is missing from the catalog')
check('the API overview page renders its H1',
  renderToString(h(Markdown, { page: apiOverview, onSelect: noop })), 'API Overview')

let failed = 0
for (const [name, ok] of checks) {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
}
console.log(failed === 0 ? `\nall ${checks.length} checks passed` : `\n${failed} of ${checks.length} failed`)
process.exit(failed === 0 ? 0 : 1)
