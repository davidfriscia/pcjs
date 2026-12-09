import { constructionError, engineBaseline, same, sha256Bytes, verifyDefinition } from './definition.mjs';

const capabilities = [
  'pcx86.v2', 'cpu.8088', 'cpu.80286', 'bus.20', 'bus.24',
  'chipset.5150', 'chipset.5160', 'chipset.5170', 'ram.conventional', 'ram.extended', 'ram.chipset-switches',
  'rom.mapped', 'rom.aliases', 'video.cga', 'video.font.ibm-cga-mda-8k', 'video.font.cga-2k',
  'keyboard.us83', 'keyboard.us84', 'keyboard.us101', 'fdc.pcx86', 'hdc.xt-dma', 'hdc.at-pio',
  'disk-table.XT', 'disk-table.AT',
].sort();
const clockRates = { '8088': [4772727], '80286': [6000000, 8000000] };
const floppyShapes = { '360': [40, 2, 9, 512], '1200': [80, 2, 15, 512] };
const parameters = {
  'clockHz': clockRates, 'busWidths': [20, 24],
  'chipsets': {
    '5150': { 'cpu': 8088, 'dips': 'sw1-required', 'speaker': false, 'monitor': 'color', 'fdcKiB': 360, 'hdc': null },
    '5160': { 'cpu': 8088, 'dips': 'sw1-required', 'speaker': false, 'monitor': 'color', 'fdcKiB': 360, 'hdc': 'XT' },
    '5170': { 'cpu': 80286, 'dips': 'absent', 'speaker': false, 'monitor': 'color', 'fdcKiB': 1200, 'hdc': 'AT' },
  },
  'ram': { 'alignment': 4096, 'allocation': ['fixed', 'chipset-switches'], 'extendedRegions': 1,
    'extendedBase': 0x100000, 'extendedMaxBytes': 0xf00000 },
  'rom': { 'alignment': 4096, 'aliases': 'ordered-disjoint', 'roles': ['bios', 'basic', 'disk-option', 'expansion'] },
  'video': { 'model': 'cga', 'count': 1, 'vramBytes': 16384, 'maxPixels': 1280 * 960,
    'fontLayouts': ['ibm-cga-mda-8k', 'cga-2k'] },
  'keyboard': { '20': ['us83'], '24': ['us84', 'us101'] },
  'floppy': { 'slots': ['A', 'B'], 'mediaKiB': [360, 1200] },
  'hardDisk': { 'positions': [0, 1], 'selectable': [0], 'types': { 'XT': 3, 'AT': 2 },
    'interfaces': ['xt-dma', 'at-pio'] },
  'peripherals': [],
};
const operations = ['start', 'pause', 'resume', 'stop', 'reset', 'status', 'scan', 'releaseAll',
  'display', 'screenshot', 'exchange', 'capture', 'dispose'];

export function constructionProfile() {
  return structuredClone({
    'constructionVersions': [1], 'engineBaseline': engineBaseline, 'engineVersion': '2.30',
    'build': { 'COMPILED': true, 'DEBUG': false, 'MAXDEBUG': false, 'DEBUGGER': true, 'BACKTRACK': false,
      'I386': true, 'PAGEBLOCKS': true, 'TYPEDARRAYS': true },
    'components': ['bus', 'cpu', 'chipset', 'ram', 'rom', 'video', 'keyboard', 'fdc', 'hdc'],
    'capabilities': capabilities, 'parameters': parameters, 'operations': operations,
    'firmware': { 'formats': ['json5', 'json', 'bin', 'rom'], 'decodedMaxBytesPerUse': 512 * 1024, 'maxUses': 16 },
    'capture': { 'mechanics': ['floppy', 'XT', 'AT'], 'qualification': 'synthetic-only', 'requiresStoppedCPU': true },
    'instanceLimit': 'one active machine per document',
  });
}

function checkCapabilities(definition) {
  const unavailable = definition['capabilities'].filter(cap => !capabilities.includes(cap));
  const fail = (message, part = undefined) => { throw constructionError('capability', 'capability-unavailable', message, part); };
  if (unavailable.length) fail(`Runtime capabilities not compiled for generic construction: ${unavailable.join(', ')}.`);
  const parts = definition['components'];
  const find = type => parts.find(p => p['type'] === type);
  const board = find('chipset'), cpu = find('cpu'), fdc = find('fdc'), hdc = find('hdc'), kbd = find('keyboard');
  const allowed = parameters['chipsets'][board['model']];
  const early = allowed['dips'] === 'sw1-required';
  if (board['monitor'] !== allowed['monitor'] ||
      (early ? !board['sw1'] : board['sw1'] !== undefined || board['sw2'] !== undefined))
    fail('The board DIP and monitor combination is not supported.', board);
  if (early && board['sw1'][1] !== '1')
    fail('The early-board coprocessor switch must be off.', board);
  if (cpu['model'] !== allowed['cpu'] || !clockRates[cpu['model']].includes(cpu['hz']))
    fail('The CPU model or clock is not supported on this chipset.', cpu);
  if (!parameters['keyboard'][early ? '20' : '24'].includes(kbd['model']))
    fail('The keyboard is not supported on this chipset.', kbd);
  if (fdc['slots'].length !== 2 || fdc['slots'].some(s => s['capacityKiB'] !== allowed['fdcKiB']))
    fail('Only dual floppy slots of the reviewed board capacity are supported.', fdc);
  if (hdc && (hdc['model'] !== allowed['hdc'] || hdc['slots'][1]['constraint'] ||
      (hdc['slots'][0]['constraint'] && hdc['slots'][0]['constraint']['type'] !== parameters['hardDisk']['types'][hdc['table']])))
    fail('Only the reviewed controller and primary drive type are supported on this chipset.', hdc);
  let extended = 0;
  for (const p of parts) {
    if (p['type'] === 'video' && p['screenWidth'] * p['screenHeight'] > parameters['video']['maxPixels'])
      fail('Display exceeds the harness canvas budget.', p);
    if ((p['type'] === 'ram' || p['type'] === 'rom') && (p['address'] % 4096 || p['length'] % 4096))
      fail('This runtime requires full 4 KiB memory blocks.', p);
    if (p['type'] === 'ram' && p['role'] === 'extended' &&
        (early || ++extended > 1 || p['address'] !== parameters['ram']['extendedBase']))
      fail('Only one contiguous AT extended RAM region starting at 1 MiB is supported.', p);
    if (p['type'] === 'rom' && !parameters['rom']['roles'].includes(p['role']))
      fail('The ROM role is not supported.', p);
  }
}

function dataRecord(value, fields) {
  if (!value || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return null;
  if (Object.keys(value).length !== fields.length) return null;
  const data = Object.create(null);
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor?.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) return null;
    data[field] = descriptor.value;
  }
  return data;
}

function dataRows(value, length) {
  if (!Array.isArray(value) || value.length !== length || Object.keys(value).length !== length) return null;
  const rows = [];
  for (let i = 0; i < length; i++) {
    const item = Object.getOwnPropertyDescriptor(value, String(i));
    if (!item?.enumerable || !Object.prototype.hasOwnProperty.call(item, 'value')) return null;
    rows.push(item.value);
  }
  return rows;
}

const hash = value => typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/.test(value);
const mediaId = value => typeof value === 'string' && value.length > 0 && value.length <= 48 && !/[^a-z0-9-]/.test(value);
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const arrayBufferResizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;

function privateBuffer(value, bytes, category, code) {
  if (value instanceof ArrayBuffer && !arrayBufferResizable?.call(value) && arrayBufferLength.call(value) === bytes) {
    const copy = new Uint8Array(bytes);
    copy.set(new Uint8Array(value));
    return copy.buffer;
  }
  throw constructionError(category, code, 'Expected an exact-length, fixed, private ArrayBuffer.');
}

function assetFailure(message) {
  throw constructionError('asset', 'asset-integrity', message);
}

function prepareFirmware(definition, provided) {
  const required = definition['firmware'];
  const rows = dataRows(provided, required.length);
  if (!rows) assetFailure('Missing or unexpected firmware buffers.');
  const parts = new Map(definition['components'].map(p => [p['id'], p]));
  const uses = new Map(required.map(use => [use['id'], use]));
  const buffers = new Map(), checks = [];
  for (const row of rows) {
    const asset = dataRecord(row, ['use', 'assetId', 'consumer', 'role', 'sourcePath', 'sourceRevision',
      'format', 'originalSha256', 'decoded', 'buffer']);
    const decoded = dataRecord(asset?.['decoded'], ['bytes', 'sha256']);
    const id = asset?.['use'];
    const use = uses.get(id);
    if (!use || buffers.has(id) || !mediaId(asset['assetId']) || !decoded ||
        !hash(decoded['sha256']) || !hash(asset['originalSha256']) ||
        asset['sourceRevision'] !== definition['source']['revision'] ||
        ['consumer', 'role', 'sourcePath', 'format'].some(key => asset[key] !== use[key]) ||
        (use['originalSha256'] && asset['originalSha256'] !== use['originalSha256']) ||
        (use['decoded'] && decoded['sha256'] !== use['decoded']['sha256']))
      assetFailure('Firmware authorization does not match the required use.');
    const part = parts.get(use['consumer']);
    const length = part['type'] === 'rom' ? part['length'] :
      part['font']['layout'] === 'cga-2k' ? 2048 : 8192;
    if (decoded['bytes'] !== length) assetFailure('Firmware decoded length does not match its use.');
    const buffer = privateBuffer(asset['buffer'], length, 'asset', 'asset-integrity');
    buffers.set(id, buffer);
    checks.push(async () => {
      const actual = await sha256Bytes(buffer);
      if (actual !== decoded['sha256']) assetFailure('Firmware decoded SHA-256 does not match its authorization.');
    });
  }
  return { buffers, checks };
}

function mediaFailure(message) {
  throw constructionError('media', 'media-geometry', message);
}

function rawMedia(bytes, shape) {
  const copy = privateBuffer(bytes, shape.reduce((total, n) => total * n, 1), 'media', 'media-geometry');
  const header = new DataView(copy);
  // PCx86 can prefer a PCjs MBR geometry over its length-based table.
  if (header.getUint32(0x199, true) === 0x534a4350 && header.getUint16(0x19e, true) &&
      !same(shape, [header.getUint16(0x19e, true), header.getUint8(0x1a0), header.getUint8(0x1ac), 512]))
    mediaFailure('RAW image geometry header differs from the selected slot geometry.');
  return copy;
}

export function prepareFloppy(fdc, index, input) {
  const slot = fdc['slots'][index];
  if (!slot) mediaFailure('Unknown floppy slot.');
  if (input === null) return null;
  const selected = dataRecord(input, ['id', 'controller', 'slot', 'capacityKiB', 'chs', 'readOnly', 'bytes']);
  const capacity = selected?.['capacityKiB'];
  const shape = Number.isInteger(capacity) && floppyShapes[capacity];
  const chs = dataRows(selected?.['chs'], 4);
  if (!shape || !chs || !same(chs, shape) || !mediaId(selected['id']) ||
      selected['controller'] !== fdc['id'] || selected['slot'] !== slot['id'] ||
      capacity > slot['capacityKiB'] || typeof selected['readOnly'] !== 'boolean')
    mediaFailure('Floppy selection does not match its controller, slot or exact geometry.');
  return { 'capacity': capacity, 'id': selected['id'], 'readOnly': selected['readOnly'],
    'bytes': rawMedia(selected['bytes'], shape) };
}

function prepareMedia(definition, input) {
  const data = dataRecord(input, ['floppies', 'hardDisks']);
  const fdc = definition['components'].find(p => p['type'] === 'fdc');
  const hdc = definition['components'].find(p => p['type'] === 'hdc');
  const floppyRows = dataRows(data?.['floppies'], fdc['slots'].length);
  const hardRows = dataRows(data?.['hardDisks'], hdc?.['slots'].length ?? 0);
  if (!floppyRows || !hardRows) mediaFailure('Explicit selection is required for every slot, and only those slots.');
  const floppies = floppyRows.map((row, index) => prepareFloppy(fdc, index, row));
  const ids = floppies.filter(Boolean).map(s => s['id']);
  if (new Set(ids).size !== ids.length) mediaFailure('A floppy is selected in more than one slot.');
  const hardDisks = hardRows.map((row, index) => {
    if (row === null) return null;
    const constraint = hdc['slots'][index]['constraint'];
    const selection = dataRecord(row, ['id', 'controller', 'slot', 'table', 'driveType', 'chs', 'bytes']);
    const chs = dataRows(selection?.['chs'], 4);
    if (!constraint || !chs || !same(chs, constraint['chs']) || !mediaId(selection['id']) ||
        selection['controller'] !== hdc['id'] || selection['slot'] !== index ||
        selection['table'] !== hdc['table'] || selection['driveType'] !== constraint['type'])
      mediaFailure('Hard disk selection does not match its controller, slot, table, type or exact CHS.');
    return { id: selection['id'], type: constraint['type'], chs, bytes: rawMedia(selection['bytes'], chs) };
  });
  return { floppies, hardDisks };
}

export async function prepareConstruction(input) {
  const request = dataRecord(input, ['definition', 'firmware', 'media']);
  if (!request) throw constructionError('structure', 'invalid_field', 'Invalid construction request envelope.');
  const definition = await verifyDefinition(request['definition']);
  checkCapabilities(definition);
  const media = prepareMedia(definition, request['media']);
  const { buffers, checks } = prepareFirmware(definition, request['firmware']);
  await Promise.all(checks.map(check => check()));
  return { definition, buffers, ...media };
}
