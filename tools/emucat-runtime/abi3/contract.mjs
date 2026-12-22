import { abi3ConstructionVersions, definitionLimit } from '../construction/definition.mjs';
import { productionProfile } from '../construction/prepare.mjs';
import { nvramCodec } from './nvram.mjs';
import { rawNvramBindingLimit, rawNvramCodec, rawNvramErrors, rawNvramLength, rawNvramModels } from './raw-nvram.mjs';

const profile = productionProfile();
const obj = (properties, optional = []) => ({ type: 'object', additionalProperties: false,
  required: Object.keys(properties).filter(key => !optional.includes(key)), properties });
const list = (items, maxItems, minItems = 0) => ({ type: 'array', items, minItems, maxItems });
const int = (minimum = 0, maximum = Number.MAX_SAFE_INTEGER) => ({ type: 'integer', minimum, maximum });
const text = (pattern, maxLength) => ({ type: 'string', pattern, maxLength });
const one = (...values) => ({ enum: values });
const nil = { type: 'null' };
const bool = { type: 'boolean' };
const either = (...anyOf) => ({ anyOf });
const nullable = value => either(value, nil);
const sha = text('^[a-f0-9]{64}$', 64);
const commit = text('^[a-f0-9]{40}$', 40);
const session = text('^[a-f0-9]{32}$', 32);
const release = text('^pcx86-emucat-[a-z0-9][a-z0-9.-]{0,48}$', 62);
const component = text('^[A-Za-z][A-Za-z0-9_-]{0,47}$', 48);
const path = text('^machines/pcx86(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+$', 256);
const mediaId = text('^[a-z0-9-]{1,48}$', 48);
const slot = one('A', 'B', 'C', 'D');
const table = one('XT', 'AT', 'COMPAQ');
const chs = { type: 'array', minItems: 4, maxItems: 4,
  prefixItems: [int(1, 1023), int(1, 16), int(1, 34), one(512)] };
const raw = max => ({ 'x-pcjs-type': 'ArrayBuffer', 'x-pcjs-maxBytes': max });
const rawFloppy = raw(profile.budgets.floppyBytes / 2);
const rawHardDisk = raw(profile.budgets.hardDiskBytes);
const floppy = obj({ id: mediaId, controller: component, slot, capacityKiB: one(...profile.parameters.floppy.mediaKiB), chs,
  readOnly: bool, bytes: rawFloppy });
const hardDisk = obj({ id: mediaId, controller: component, slot: one(0), table, driveType: int(0, 35), chs, bytes: rawHardDisk });
const romRole = one(...profile.parameters.rom.roles);
const assetUses = { use: component, consumer: component, role: one(...romRole.enum, 'video-font') };
const assetBytes = {
  originalSha256: sha, decoded: obj({ bytes: int(1, profile.budgets.romBytesPerUse), sha256: sha }),
  buffer: raw(profile.budgets.romBytesPerUse),
};
const asset = obj({ ...assetUses, assetId: mediaId, sourcePath: path, sourceRevision: commit,
  format: one('json5', 'json', 'bin', 'rom'), ...assetBytes });
const generatedAsset = obj({ ...assetUses, assetId: text('^fw-[a-f0-9]{64}$', 67), encoding: one('raw'), ...assetBytes });
const selection = obj({ id: mediaId, chs, readOnly: bool });
const opticalMedia = obj({ id: mediaId, size: int(2048, 1024 ** 3) });
const opticalRead = obj({ id: int(1), offset: int(0, 1024 ** 3 - 1), length: int(2048, 160 * 1024) });
const opticalBlock = obj({ id: int(1), bytes: nullable(raw(160 * 1024)) });
const playback = obj({ state: one('running', 'blocked', 'unavailable') });
const hdSelection = obj({ id: mediaId, type: int(0, 35), chs, readOnly: one(false) });
const display = obj({ id: component, adapter: int(), monitor: nullable(int()), mode: nullable(int(-1)),
  address: nullable(int(0, 0xffffffff)), apertureBytes: int(0, 0x20000), width: int(0, 4096), height: int(0, 4096),
  presentationWidth: int(1, 4096), presentationHeight: int(1, 4096) });
const cmos = nullable(obj({ floppyTypes: int(0, 255), hardDiskTypes: int(0, 255), baseKiB: int(), extendedKiB: int() }));
const nvram = obj({ codec: one(nvramCodec), definitionDigest: sha, biosSha256: sha, value: int(1, 2), sha256: sha });
const rawBinding = { definitionDigest: sha, deviceModel: one(...rawNvramModels), biosSha256: sha };
const rawRecord = obj({ codec: one(rawNvramCodec), ...rawBinding, definitionVersion: one(2),
  byteLength: one(rawNvramLength), payloadHex: text(`^[0-9a-f]{${rawNvramLength * 2}}$`, rawNvramLength * 2), sha256: sha });
const active = one('ready', 'running', 'paused');
const operationNames = ['initialize', ...profile.operations, ...Object.keys(profile.conditionalOperations)];
const operation = obj({ command: one(...profile.operations, ...Object.keys(profile.conditionalOperations)),
  states: list(active, 4, 1), conditional: nullable(one(...Object.values(profile.conditionalOperations))) });
const status = obj({ state: active, running: bool, busy: bool, aborted: bool, generation: int(), leds: nullable(int(0, 7)),
  cmos, displays: list(display, 2, 1), activeDisplay: nullable(component), mouseActive: bool,
  floppies: list(obj({ slot, motor: bool, selected: nullable(selection), changed: bool, uncertain: bool }), 4, 1),
  optical: obj({ id: nullable(mediaId), reading: bool }), audio: playback }, ['optical', 'audio']);
const effective = obj({
  components: list(obj({ id: component, type: one('bus', 'cpu', 'chipset', 'ram', 'rom', 'video', 'keyboard',
    'fdc', 'hdc', 'serial', 'parallel', 'mouse', 'soundblaster', 'atapi') }), profile.budgets.components, 1),
  cpu: obj({ model: one(8086, 8088, 80188, 80286, 80386), hz: int(), running: one(false) }), busWidth: one(20, 24, 32),
  chipset: obj({ id: component, model: one(...Object.keys(profile.parameters.chipsets)),
    monitor: one('none', 'color', 'mono', 'ega', 'vga'), sw1: nullable(text('^[01]{8}$', 8)),
    sw2: nullable(text('^[01]{8}$', 8)), speaker: bool, cmos }),
  memory: list(obj({ id: component, address: int(), bytes: int(1, profile.budgets.ramBytes), allocated: bool,
    role: one('conventional', 'extended', 'sparse', 'compaq-high'), allocation: one('fixed', 'chipset-switches') }), 8, 1),
  roms: list(obj({ id: component, role: romRole, address: int(), bytes: int(1, profile.budgets.romBytesPerUse),
    aliases: list(int(0, 0xffffffff), 8), firmware: component,
    notify: nullable(obj({ video: component, offsets: list(int(), 3, 1) })) }), 12, 1),
  displays: list(obj({ ...display.properties, model: one(...profile.parameters.video.models), memoryBytes: int(4096, 262144),
    irq: nullable(int(-1, 15)), switches: nullable(int(0, 15)), fontOffsets: list(int(), 3) }), 2, 1),
  keyboard: obj({ id: component, model: one(...new Set(Object.values(profile.parameters.keyboard).flat())) }),
  peripherals: list(either(obj({ id: component, type: one('mouse'), serial: component }),
    obj({ id: component, type: one('serial', 'parallel'), adapter: int(1, 3), port: int(0, 65535), irq: int(0, 15) })), 6),
  floppy: obj({ id: component, slots: list(obj({ id: slot, capacityKiB: one(180, 360, 1200, 1440),
    selected: nullable(selection) }), 4, 1) }),
  hardDisk: nullable(obj({ id: component, model: one('XT', 'AT'), interface: one('xt-dma', 'at-pio'), table,
    slots: list(obj({ index: one(0, 1), constraint: nullable(obj({ type: int(0, 35), chs })),
      selected: nullable(hdSelection) }), 2, 2) })),
  soundblaster: obj({ id: component, model: one('sb2'), port: one(0x220), irq: one(7), dma: one(1) }),
  optical: obj({ id: component, interface: one('secondary-pio'),
    drive: obj({ index: one(0), model: one('pcx86-cdrom'), empty: one('no-medium') }) }),
}, ['soundblaster', 'optical']);
const exportRows = list(either(
  obj({ controller: component, slot, id: mediaId, chs, bytes: rawFloppy }),
  obj({ controller: component, slot: one(0), id: mediaId, chs, bytes: rawHardDisk })), 5);
const disposed = obj({ state: one('disposed') });
const pairing = type => obj({ type: one(type), protocol: one(3), adapter: one(3), session, release, profileSha256: sha });
const envelopes = { connect: pairing('pcjs-connect'), ready: pairing('pcjs-ready'),
  request: obj({ id: int(1), session, command: text('^[A-Za-z]{1,24}$', 24), payload: {} }),
  success: obj({ id: int(1), session, ok: one(true), result: {} }),
  error: obj({ id: int(1), session, ok: one(false), error: {} }) };
const stateRules = {
  initialize: ['transport-ready'], status: ['transport-ready', 'ready', 'running', 'paused'],
  start: ['ready'], pause: ['running'], stop: ['running', 'paused'], resume: ['paused'], reset: ['running', 'paused'],
  scan: ['running'], releaseAll: ['ready', 'running', 'paused'], mouse: ['running'],
  display: ['ready', 'running', 'paused'], screenshot: ['ready', 'running', 'paused'],
  exchange: ['ready', 'running', 'paused'], capture: ['paused'], dispose: ['transport-ready', 'ready', 'running', 'paused'],
  audio: ['ready', 'running', 'paused'],
  mountOptical: ['ready', 'running', 'paused'],
};
const media = obj({ floppies: list(nullable(floppy), 4, 1), hardDisks: list(nullable(hardDisk), 2) });
const initialize = (version, file, firmware, rawMode = false) => obj({
  definition: { '$ref': `../construction/fixtures/${file}`, 'x-pcjs-maxBytes': definitionLimit, 'x-pcjs-definitionVersion': version },
  firmware, media, ...(rawMode ? { nvramMode: one(rawNvramCodec), nvram: either(rawRecord, nvram) } : { nvram }),
}, ['nvram']);
const generatedFirmware = list(generatedAsset, profile.budgets.effectiveFirmwareUses, 1);
const payloads = {
  initialize: either(initialize(1, 'schema.json', list(asset, profile.budgets.declaredFirmwareUses)),
    initialize(2, 'schema-v2.json', generatedFirmware), initialize(2, 'schema-v2.json', generatedFirmware, true)),
  scan: { ...list(int(0, 255), 6, 1), anyOf: profile.input.scanLengths.map(length => ({ minItems: length, maxItems: length })) },
  mouse: obj({ dx: int(-127, 127), dy: int(-127, 127), buttons: int(0, 3) }),
  display: obj({ display: nullable(component) }), screenshot: obj({ display: nullable(component) }),
  exchange: obj({ controller: component, slot, medium: nullable(floppy) }),
  audio: obj({ muted: bool, volume: int(0, 100) }),
  mountOptical: nullable(opticalMedia),
};
const results = {
  initialize: obj({ state: one('ready'), definitionDigest: sha, effective, operations: list(operation, 16, 13),
    nvramCodec: one(nvramCodec, rawNvramCodec) }, ['nvramCodec']),
  status: either(obj({ state: one('transport-ready') }), status),
  display,
  screenshot: obj({ display: component, png: { 'x-pcjs-type': 'Blob', 'x-pcjs-mime': 'image/png',
    'x-pcjs-maxBytes': profile.budgets.screenshotBytes } }),
  exchange: obj({ status, exports: { ...exportRows, maxItems: 1 } }),
  capture: either(obj({ state: one('disposed'), exports: exportRows, nvram: nullable(nvram) }, ['nvram']),
    obj({ state: one('disposed'), exports: exportRows, nvram: rawRecord }),
    obj({ state: one('disposed'), exports: exportRows, nvramError: one(...rawNvramErrors) })),
  dispose: disposed,
  audio: playback,
};
const codes = {
  structure: ['invalid_field', 'unknown_field', 'unknown_component_type', 'definition_bounds', 'schema_version', 'engine_compatibility'],
  semantics: ['source_closure', 'duplicate_component', 'duplicate_firmware', 'invalid_provenance', 'component_cardinality',
    'chipset_switches', 'address_width', 'address_range', 'invalid_alias', 'memory_overlap', 'firmware_binding',
    'firmware_length', 'required_memory', 'ram_role', 'switch_memory', 'required_bios', 'reset_vector', 'video_rom_route',
    'video_topology', 'video_options', 'video_aperture', 'unclaimed_firmware', 'floppy_slots', 'disk_controller',
    'required_disk_rom', 'disk_slots', 'disk_geometry', 'peripheral_port', 'component_reference', 'required_capabilities',
    'audio_resources', 'optical_controller'],
  integrity: ['digest_mismatch'], capability: ['capability-unavailable'], asset: ['asset-integrity'],
  media: ['media-geometry', 'media-busy', 'capture-unstable', ...rawNvramErrors],
  device: ['bus-initialization', 'device-readiness', 'display-unavailable', 'input-backpressure', 'native-failure'],
  lifecycle: ['invalid-state', 'cancelled', 'timeout'],
  protocol: ['invalid-input', 'bad-envelope', 'wrong-session', 'out-of-order', 'operation-in-progress', 'invalid-response'],
};
const errorBody = either(...Object.entries(codes).map(([category, values]) => obj({
  category: one(category), code: one(...values), message: text('^[ -~]{1,160}$', 160), terminal: bool,
})));

export const wire = {
  'deadlines': { 'connection': 10_000, 'initialize': 30_000, 'command': 30_000, 'nativeReadiness': profile.budgets.nativeReadinessMs },
  'envelopes': envelopes,
  'commands': Object.fromEntries(operationNames.map(name => [name, {
    'states': stateRules[name], 'payload': payloads[name] ?? nil, 'result': results[name] ?? status,
  }])),
  'codes': codes, 'error': errorBody,
  'optical': { 'read': opticalRead, 'block': opticalBlock },
};

export function protocolSchema() {
  const reference = name => ({ '$ref': `#/$defs/${name}` });
  const definitions = { ...envelopes, errorBody: wire.error, opticalRead, opticalBlock };
  const requests = [], replies = [], commands = {};
  for (const [name, spec] of Object.entries(wire.commands)) {
    const request = `${name}Request`, reply = `${name}Reply`;
    definitions[`${name}Payload`] = spec.payload;
    definitions[`${name}Result`] = spec.result === status ? reference('activeStatus') : spec.result;
    definitions[request] = obj({ ...envelopes.request.properties, command: one(name), payload: reference(`${name}Payload`) });
    definitions[reply] = obj({ ...envelopes.success.properties, result: reference(`${name}Result`) });
    requests.push(reference(request));
    replies.push(reference(reply));
    commands[name] = { states: spec.states, request: reference(request), response: reference(reply) };
  }
  definitions.activeStatus = status;
  definitions.error = obj({ ...envelopes.error.properties, error: reference('errorBody') });
  return {
    '$schema': 'https://json-schema.org/draft/2020-12/schema',
    'title': 'PCjs ABI 3 envelopes (structured-clone extensions required)',
    '$defs': definitions,
    'anyOf': [reference('connect'), reference('ready'), ...requests, ...replies, reference('error')],
    'x-pcjs-deadlinesMs': wire.deadlines,
    'x-pcjs-commands': commands,
  };
}

export function profileSchema() {
  const properties = Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, { const: value }]));
  const historical = productionProfile({ iso102: false });
  const keyboard = productionProfile({ sound: false });
  const previous = productionProfile({ ogc: false });
  return { '$schema': 'https://json-schema.org/draft/2020-12/schema', title: 'PCx86 2.30 ABI 3 capability profile v1',
    ...obj({ ...properties, capabilities: one(historical.capabilities, keyboard.capabilities, previous.capabilities, profile.capabilities),
      parameters: one(productionProfile({ legacy: true }).parameters, historical.parameters,
        productionProfile({ shortFloppies: false }).parameters, previous.parameters, profile.parameters),
      budgets: one(previous.budgets, profile.budgets),
      conditionalOperations: one(historical.conditionalOperations, profile.conditionalOperations), sha256: sha }) };
}

export function manifestSchema() {
  const artifact = obj({ size: int(1, 2 * 1024 * 1024), sha256: sha });
  const version = text('^[ -~]{1,80}$', 80);
  const videoModels = ['ega', 'vga'];
  const nvramVideo = { ...list(obj({ model: one(...videoModels), optionRomSha256: sha }), 2),
    allOf: videoModels.map(model => ({
      contains: { properties: { model: one(model) } }, minContains: 0, maxContains: 1,
    })) };
  return { '$schema': 'https://json-schema.org/draft/2020-12/schema', title: 'PCx86 runtime manifest 3',
    ...obj({ schemaVersion: one(3), engine: one('pcx86'), engineVersion: one('2.30'),
      engineBaseline: one('3f4b8fb08c8552256623b9ab93916beda1fa375c'), sourceRepository: one('davidfriscia/pcjs'),
      sourceCommit: commit, release, bridgeProtocol: one(3), adapterCompatibility: one(3),
      constructionVersions: one([1], abi3ConstructionVersions),
      constructionProfile: { '$ref': './profile.schema.json' },
      buildMode: one('integration-preview', 'production'),
      toolchain: obj({ node: version, npm: version, platform: one('linux-x64', 'win32-x64'), java: version,
        gulp: one('5.0.1'), gulpCli: one('3.1.0'), closure: one('20260128.0.0'), closureBackend: one('java') }),
      recipe: obj({ id: one('pcjs-emucat-gulp-advanced-v3'), sha256: sha }), lockSha256: sha, inputsSha256: sha,
      artifacts: obj(Object.fromEntries(['LICENSE.txt', 'NOTICE.txt', 'pcx86.js', 'runtime.css', 'runtime.html']
        .map(name => [name, artifact]))), license: one('LICENSE.txt'), notice: one('NOTICE.txt'),
      nvramCodec: one(nvramCodec), generatedNvram: one(true), generatedNvramVideo: nvramVideo,
      generatedRawNvram: obj({ codec: one(rawNvramCodec),
        bindings: { ...list(obj(rawBinding), rawNvramBindingLimit, 1), uniqueItems: true } }) },
    ['nvramCodec', 'generatedNvram', 'generatedNvramVideo', 'generatedRawNvram']),
    dependentSchemas: {
      generatedNvramVideo: { required: ['generatedNvram', 'nvramCodec'],
        properties: { constructionVersions: one(abi3ConstructionVersions) } },
      generatedRawNvram: { properties: { constructionVersions: one(abi3ConstructionVersions) } },
    } };
}
