import { abi3ConstructionVersions, constructionError, definitionLimit, diskGeometry, engineBaseline, fontAssets, same, sha256Bytes, verifyDefinition } from './definition.mjs';

const capabilities = [
  'pcx86.v2', 'cpu.8086', 'cpu.8088', 'cpu.80188', 'cpu.80286', 'cpu.80386', 'bus.20', 'bus.24', 'bus.32',
  'chipset.5150', 'chipset.5160', 'chipset.5170', 'chipset.att6300', 'chipset.mpc1600', 'chipset.z150',
  'chipset.deskpro386', 'chipset.speaker',
  'ram.conventional', 'ram.extended', 'ram.sparse', 'ram.compaq-high', 'ram.chipset-switches',
  'rom.mapped', 'rom.aliases', 'rom.video-notify', 'video.mda', 'video.cga', 'video.vdu', 'video.ega', 'video.vga',
  'video.multi', 'video.font.ibm-cga-mda-8k', 'video.font.cga-2k',
  'keyboard.us83', 'keyboard.us84', 'keyboard.us101', 'fdc.pcx86', 'hdc.xt-dma', 'hdc.at-pio',
  'disk-table.XT', 'disk-table.AT', 'disk-table.COMPAQ', 'peripheral.serial', 'peripheral.parallel', 'peripheral.mouse',
].sort();
const clockRates = {
  '8086': [8000000], '8088': [4772727], '80188': [4772727], '80286': [6000000, 8000000, 12000000],
  '80386': [16000000],
};
const legacyFloppyShapes = { '360': [40, 2, 9, 512], '1200': [80, 2, 15, 512], '1440': [80, 2, 18, 512] };
const priorFloppyShapes = { ...legacyFloppyShapes, '720': [80, 2, 9, 512] };
const priorFloppyDriveMedia = { '360': [360], '1200': [360, 720, 1200], '1440': [360, 720, 1200, 1440] };
const floppyShapes = { ...priorFloppyShapes, '160': [40, 1, 8, 512], '180': [40, 1, 9, 512], '320': [40, 2, 8, 512] };
const floppyDriveMediaKiB = { ...priorFloppyDriveMedia, '180': [160, 180], '360': [160, 180, 320, 360] };
const monitors = { 'none': 0, 'color': 2, 'mono': 3, 'ega': 0, 'vga': 0 };
const egaSwitches = ['0001', '0110', '0010'];
const hardDiskBytes = 134529024;
const ramBytes = 32 * 1024 * 1024;
const floppyBytes = 2 * 1440 * 1024;
const firmwareBytes = 12 * 512 * 1024 + 2 * 8192;
const mouseQueueBytes = 64;
const budgets = {
  'ramBytes': ramBytes, 'firmwareBytes': firmwareBytes, 'floppyBytes': floppyBytes, 'hardDiskBytes': hardDiskBytes,
  'selectedMediaBytes': hardDiskBytes + floppyBytes, 'transferBytes': firmwareBytes + hardDiskBytes + floppyBytes,
  'captureBytes': hardDiskBytes + floppyBytes, 'hardDiskSectors': hardDiskBytes / 512,
  'mouseQueueBytes': mouseQueueBytes, 'concurrentCommands': 1,
};
const parameters = {
  'clockHz': clockRates, 'busWidths': [20, 24, 32],
  'chipsets': {
    '5150': { 'cpu': [8088], 'dips': 'sw1-required', 'monitor': ['color', 'mono', 'none'], 'hdc': null },
    '5160': { 'cpu': [8088, 80188], 'dips': 'sw1-required', 'monitor': ['color', 'mono', 'none'], 'hdc': 'XT' },
    'mpc1600': { 'cpu': [8088], 'dips': 'sw1-required', 'monitor': ['color', 'mono', 'none'], 'hdc': null },
    'z150': { 'cpu': [8088], 'dips': 'sw1-required', 'monitor': ['color', 'mono', 'none'], 'hdc': null },
    'att6300': { 'cpu': [8086], 'dips': 'sw1-and-sw2-required', 'monitor': ['color', 'mono', 'none'], 'hdc': null },
    '5170': { 'cpu': [80286, 80386], 'dips': 'absent', 'monitor': ['color', 'mono', 'ega', 'vga'], 'hdc': 'AT' },
    'deskpro386': { 'cpu': [80286, 80386], 'dips': 'absent', 'monitor': ['color', 'mono', 'ega', 'vga'], 'hdc': 'AT' },
  },
  'ram': { 'alignment': 4096, 'allocation': ['fixed', 'chipset-switches'], 'regions32Bit': 8,
    'sparseBusWidths': [20, 32], 'extendedBase24Bit': 0x100000, 'aggregateMaxBytes': ramBytes },
  'rom': { 'alignment': 4096, 'aliases': 'ordered-disjoint', 'roles': ['bios', 'basic', 'disk-option', 'expansion', 'video-option'] },
  'video': { 'models': ['mda', 'cga', 'vdu', 'ega', 'vga'], 'dual': ['cga,mda'], 'maxPixelsPerDisplay': 1440 * 900,
    'egaSwitches': egaSwitches, 'irqs': [null, 2, 9], 'fontLayouts': ['ibm-cga-mda-8k', 'cga-2k', 'option-rom'] },
  'keyboard': { '20': ['us83'], '24': ['us84', 'us101'], '32': ['us84', 'us101'] },
  'floppy': { 'earlySlots': ['A', 'B', 'C', 'D'], 'cmosSlots': ['A', 'B'], 'mediaKiB': [360, 1200, 1440] },
  'hardDisk': { 'positions': [0, 1], 'selectable': [0],
    'types': { 'XT': [0, 1, 2, 3], 'AT': [1, 2, 4, 5, 10], 'COMPAQ': [1, 2, 4, 5, 10, 25, 35] },
    'interfaces': ['xt-dma', 'at-pio'] },
  'peripherals': ['serial', 'parallel', 'mouse', 'speaker'],
};
const operations = ['start', 'pause', 'resume', 'stop', 'reset', 'status', 'scan', 'releaseAll',
  'display', 'screenshot', 'exchange', 'capture', 'dispose'];
const screenshotBytes = 8 * 1024 * 1024;
const mouseDelta = 127;
const mouseButtons = 3;
const scanBytes = [1, 2, 4, 6];
const nativeReadinessMs = 10_000;
const isoCapabilities = [...capabilities, 'keyboard.iso102'].sort();
const soundCapability = 'audio.soundblaster.sb2';
const opticalCapability = 'optical.atapi.secondary-pio';
const ogcCapabilities = ['video.m24-ogc', 'video.font.m24-ogc-4k'];
const isoKeyboards = { ...parameters['keyboard'], '32': [...parameters['keyboard']['32'], 'iso102'] };

export function productionProfile({ legacy = false, iso102 = !legacy, sound = iso102, optical = sound, shortFloppies = optical, ogc } = {}) {
  const includeOGC = ogc ?? shortFloppies;
  const entries = Object.entries(parameters['hardDisk']['types']);
  const floppy = parameters['floppy'];
  return structuredClone({
    'id': 'pcx86-2.30-construction-abi3', 'version': 1,
    'capabilities': [...(iso102 ? isoCapabilities : capabilities),
      ...(sound ? [soundCapability] : []), ...(optical ? [opticalCapability] : []), ...(includeOGC ? ogcCapabilities : [])].sort(),
    'parameters': { ...parameters,
      'video': includeOGC ? { ...parameters['video'], 'models': [...parameters['video']['models'], 'm24-ogc'],
        'fontLayouts': [...parameters['video']['fontLayouts'], 'm24-ogc-4k'] } : parameters['video'],
      'keyboard': iso102 ? isoKeyboards : parameters['keyboard'],
      'floppy': legacy ? { ...floppy, 'shapes': legacyFloppyShapes } :
        { ...floppy, 'mediaKiB': Object.keys(shortFloppies ? floppyShapes : priorFloppyShapes).map(Number),
          'shapes': shortFloppies ? floppyShapes : priorFloppyShapes,
          'driveMediaKiB': shortFloppies ? floppyDriveMediaKiB : priorFloppyDriveMedia },
      'hardDisk': { ...parameters['hardDisk'], 'shapes': Object.fromEntries(entries.map(([table, types]) =>
        [table, Object.fromEntries(types.map(type => [type, diskGeometry(table, type)]))])) },
    },
    'budgets': { ...budgets, 'definitionBytes': definitionLimit, 'components': 48, 'declaredFirmwareUses': 16,
      'effectiveFirmwareUses': 14, 'romBytesPerUse': 512 * 1024, 'fontBytesPerUse': includeOGC ? [2048, 4096, 8192] : [2048, 8192],
      'screenshotBytes': screenshotBytes, 'physicalFloppySlots': 4, 'physicalHardDiskSlots': 2,
      'nativeReadinessMs': nativeReadinessMs },
    'operations': operations,
    'conditionalOperations': { 'mouse': 'peripheral.mouse', ...(sound && { 'audio': soundCapability }),
      ...(optical && { 'mountOptical': opticalCapability }) },
    'media': { 'explicitEmptySlots': true, 'floppyReadOnly': true, 'hardDiskWritable': true,
      'exchange': 'floppy-only', 'capture': 'changed-floppies-and-selected-primary-hard-disk',
      'captureState': 'paused', 'terminalCapture': true },
    'display': { 'ordered': true, 'nullSelection': 'single-only', 'initialSelection': 'single-only',
      'screenshotType': 'image/png' },
    'input': { 'keyboard': 'Set-1', 'scanLengths': scanBytes, 'queuedScanBytes': 20,
      'mouseDelta': mouseDelta, 'mouseButtons': mouseButtons, 'mouseReleaseReserveBytes': 15 },
  });
}

export function constructionProfile() {
  return structuredClone({
    'constructionVersions': [1], 'engineBaseline': engineBaseline, 'engineVersion': '2.30',
    'build': { 'COMPILED': true, 'DEBUG': false, 'MAXDEBUG': false, 'DEBUGGER': true, 'BACKTRACK': false,
      'I386': true, 'PAGEBLOCKS': true, 'DESKPRO386': true, 'TYPEDARRAYS': true },
    'id': 'pcx86-2.30-construction-b3', 'profileVersion': 1,
    'components': ['bus', 'cpu', 'chipset', 'ram', 'rom', 'video', 'keyboard', 'fdc', 'hdc', 'serial', 'parallel', 'mouse'],
    'capabilities': capabilities, 'parameters': parameters, 'operations': operations,
    'conditionalOperations': { 'mouse': 'peripheral.mouse' },
    'firmware': { 'formats': ['json5', 'json', 'bin', 'rom'], 'decodedMaxBytesPerUse': 512 * 1024, 'maxUses': 16 },
    'capture': { 'mechanics': ['floppy', 'XT', 'AT', 'COMPAQ'], 'qualification': 'synthetic-only', 'requiresStoppedCPU': true },
    'budgets': budgets,
    'instanceLimit': 'one active machine per document',
  });
}

export function checkCapabilities(definition, { iso102 = false, sound = false, optical = false, ogc = false } = {}) {
  const admitted = iso102 ? isoCapabilities : capabilities;
  const unavailable = definition['capabilities'].filter(cap =>
    !admitted.includes(cap) && !(sound && cap === soundCapability) && !(optical && cap === opticalCapability) &&
    !(ogc && definition['version'] === 2 && ogcCapabilities.includes(cap)));
  const fail = (message, part = undefined) => { throw constructionError('capability', 'capability-unavailable', message, part); };
  if (unavailable.length) fail(`Runtime capabilities not compiled for generic construction: ${unavailable.join(', ')}.`);
  const parts = definition['components'];
  const find = type => parts.find(p => p['type'] === type);
  const board = find('chipset'), cpu = find('cpu'), fdc = find('fdc'), hdc = find('hdc'), kbd = find('keyboard');
  const width = find('bus')['addressBits'];
  const allowed = parameters['chipsets'][board['model']];
  const early = allowed['dips'] !== 'absent';
  const twoDIPBanks = allowed['dips'] === 'sw1-and-sw2-required';
  if (!allowed['monitor'].includes(board['monitor']) ||
      (early ? !board['sw1'] || (twoDIPBanks && !board['sw2']) : board['sw1'] !== undefined || board['sw2'] !== undefined))
    fail('The board DIP and monitor combination is not supported.', board);
  if (early && board['sw1'][twoDIPBanks ? 4 : 1] !== '1')
    fail('The early-board coprocessor switch must be off.', board);
  if (twoDIPBanks && board['sw2'][0] !== '1')
    fail('The AT&T floppy switch must select 48 TPI for declared 360 KiB drives.', fdc);
  if (!allowed['cpu'].includes(cpu['model']) || !clockRates[cpu['model']].includes(cpu['hz']))
    fail('The CPU model or clock is not supported on this chipset.', cpu);
  if (!(iso102 ? isoKeyboards : parameters['keyboard'])[width].includes(kbd['model']))
    fail('The keyboard is not supported on this chipset.', kbd);
  if (!early && fdc['slots'].length > 2)
    fail('CMOS floppy topology supports only slots A and B.', fdc);
  if (hdc && (hdc['model'] !== allowed['hdc'] || hdc['slots'][1]['constraint'] ||
      (hdc['slots'][0]['constraint'] && !parameters['hardDisk']['types'][hdc['table']]
        .includes(hdc['slots'][0]['constraint']['type']))))
    fail('Only the reviewed controller and primary-slot drive types are supported on this chipset.', hdc);
  const displays = parts.filter(p => p['type'] === 'video');
  if (displays.length > 1 && !parameters['video']['dual'].includes(displays.map(p => p['model']).sort().join(',')))
    fail('Only CGA plus MDA has independent native port ownership.');
  let extended = 0, totalRAM = 0;
  for (const p of parts) {
    if (p['type'] === 'video') {
      if (p['screenWidth'] * p['screenHeight'] > parameters['video']['maxPixelsPerDisplay'])
        fail('Display exceeds the harness canvas budget.', p);
      if ((p['switches'] && !egaSwitches.includes(p['switches'])) ||
          (p['irq'] !== undefined && (!parameters['video']['irqs'].includes(p['irq']) || (early && p['irq'] === 9))))
        fail('The video switch or IRQ setting is not supported.', p);
      if (p['model'] === 'vdu' && (!['mono', 'color'].includes(board['monitor']) ||
          p['memoryBytes'] !== (board['monitor'] === 'mono' ? 4096 : 16384)))
        fail('VDU memory must match the adapter inferred from the board monitor.', p);
      if (['cga', 'mda', 'vdu'].includes(p['model'])) {
        const address = p['memoryBytes'] === 4096 ? 0xb0000 : 0xb8000;
        if (parts.some(mapping => ['ram', 'rom'].includes(mapping['type']) &&
            [mapping['address'], ...(mapping['aliases'] ?? [])].some(start =>
              start < address + 0x8000 && address < start + mapping['length'])))
          fail('A mapping intersects the native video mirrors.', p);
      }
    }
    if ((p['type'] === 'ram' || p['type'] === 'rom') && (p['address'] % 4096 || p['length'] % 4096))
      fail('This runtime requires full 4 KiB memory blocks.', p);
    if (p['type'] === 'ram') {
      totalRAM += p['length'];
      if (totalRAM > ramBytes) fail('Physical RAM exceeds the aggregate allocation budget.', p);
      if (p['role'] === 'compaq-high' &&
          !parts.some(r => r['type'] === 'ram' && r['role'] === 'conventional' && r['length'] === 0xa0000))
        fail('COMPAQ high memory requires 640 KiB of conventional memory.', p);
      if ((p['role'] === 'sparse' && (!parameters['ram']['sparseBusWidths'].includes(width) ||
          (width === 32 && p['address'] < 0x100000))) ||
          (p['role'] === 'extended' && width !== 32 &&
            (early || ++extended > 1 || p['address'] !== parameters['ram']['extendedBase24Bit'])))
        fail('This RAM region is not supported by the board memory topology.', p);
    }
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
const firmwareId = value => typeof value === 'string' && value.length === 67 && /^fw-[a-f0-9]{64}$/.test(value);
const arrayBufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get;
const arrayBufferResizable = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'resizable')?.get;

function privateBuffer(value, bytes, category, code, transfer) {
  if (value instanceof ArrayBuffer && !arrayBufferResizable?.call(value) && arrayBufferLength.call(value) === bytes) {
    if (transfer) {
      if (transfer.seen.has(value) || (transfer.total += bytes) > budgets['transferBytes'])
        throw constructionError(category, code, 'Repeated buffer reference or initialization byte budget exceeded.');
      transfer.seen.add(value);
      return value;
    }
    const copy = new Uint8Array(bytes);
    copy.set(new Uint8Array(value));
    return copy.buffer;
  }
  throw constructionError(category, code, 'Expected an exact-length, fixed, private ArrayBuffer.');
}

function assetFailure(message) {
  throw constructionError('asset', 'asset-integrity', message);
}

function prepareFirmware(definition, provided, transfer) {
  const generated = definition['version'] === 2;
  const required = definition['firmware'];
  const rows = dataRows(provided, required.length);
  if (!rows) assetFailure('Missing or unexpected firmware buffers.');
  const parts = new Map(definition['components'].map(p => [p['id'], p]));
  const uses = new Map(required.map(use => [use['id'], use]));
  const buffers = new Map(), checks = [];
  let total = 0;
  for (const row of rows) {
    const asset = dataRecord(row, generated ?
      ['use', 'assetId', 'consumer', 'role', 'encoding', 'originalSha256', 'decoded', 'buffer'] :
      ['use', 'assetId', 'consumer', 'role', 'sourcePath', 'sourceRevision', 'format', 'originalSha256', 'decoded', 'buffer']);
    const decoded = dataRecord(asset?.['decoded'], ['bytes', 'sha256']);
    const id = asset?.['use'];
    const use = uses.get(id);
    if (!use || buffers.has(id) || !decoded ||
        !hash(decoded['sha256']) || !hash(asset['originalSha256']) ||
        asset['consumer'] !== use['consumer'] || asset['role'] !== use['role'] ||
        (generated ? !firmwareId(asset['assetId']) || asset['encoding'] !== use['encoding'] :
          !mediaId(asset['assetId']) || asset['sourceRevision'] !== definition['source']['revision'] ||
          ['sourcePath', 'format'].some(key => asset[key] !== use[key]) ||
          (use['originalSha256'] && asset['originalSha256'] !== use['originalSha256'])) ||
        (use['decoded'] && decoded['sha256'] !== use['decoded']['sha256']))
      assetFailure('Firmware authorization does not match the required use.');
    const part = parts.get(use['consumer']);
    const length = part['type'] === 'rom' ? part['length'] : fontAssets[part['font']['layout']];
    if (decoded['bytes'] !== length || (total += length) > firmwareBytes)
      assetFailure('Firmware decoded length or aggregate byte budget does not match its use.');
    const buffer = privateBuffer(asset['buffer'], length, 'asset', 'asset-integrity', transfer);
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

function rawMedia(bytes, shape, transfer) {
  const copy = privateBuffer(bytes, shape.reduce((total, n) => total * n, 1), 'media', 'media-geometry', transfer);
  const header = new DataView(copy);
  // PCx86 can prefer a PCjs MBR geometry over its length-based table.
  if (header.getUint32(0x199, true) === 0x534a4350 && header.getUint16(0x19e, true) &&
      !same(shape, [header.getUint16(0x19e, true), header.getUint8(0x1a0), header.getUint8(0x1ac), 512]))
    mediaFailure('RAW image geometry header differs from the selected slot geometry.');
  return copy;
}

export function prepareFloppy(fdc, index, input, { transfer, legacy = false } = {}) {
  const slot = fdc['slots'][index];
  if (!slot) mediaFailure('Unknown floppy slot.');
  if (input === null) return null;
  const selected = dataRecord(input, ['id', 'controller', 'slot', 'capacityKiB', 'chs', 'readOnly', 'bytes']);
  const capacity = selected?.['capacityKiB'];
  const shape = Number.isInteger(capacity) && (legacy ? legacyFloppyShapes : floppyShapes)[capacity];
  const chs = dataRows(selected?.['chs'], 4);
  if (!shape || !chs || !same(chs, shape) || !mediaId(selected['id']) ||
      selected['controller'] !== fdc['id'] || selected['slot'] !== slot['id'] ||
      !floppyDriveMediaKiB[slot['capacityKiB']]?.includes(capacity) || typeof selected['readOnly'] !== 'boolean')
    mediaFailure('Floppy selection does not match its controller, slot or exact geometry.');
  return { 'capacity': capacity, 'id': selected['id'], 'readOnly': selected['readOnly'],
    'bytes': rawMedia(selected['bytes'], shape, transfer), 'chs': shape };
}

function prepareMedia(definition, input, options) {
  const data = dataRecord(input, ['floppies', 'hardDisks']);
  const fdc = definition['components'].find(p => p['type'] === 'fdc');
  const hdc = definition['components'].find(p => p['type'] === 'hdc');
  const floppyRows = dataRows(data?.['floppies'], fdc['slots'].length);
  const hardRows = dataRows(data?.['hardDisks'], hdc?.['slots'].length ?? 0);
  if (!floppyRows || !hardRows) mediaFailure('Explicit selection is required for every slot, and only those slots.');
  const floppies = floppyRows.map((row, index) => prepareFloppy(fdc, index, row, options));
  const floppyTotal = floppies.reduce((total, row) => total + (row?.['bytes'].byteLength ?? 0), 0);
  if (floppyTotal > floppyBytes) mediaFailure('Selected floppies exceed the aggregate byte budget.');
  const ids = floppies.filter(Boolean).map(s => s['id']);
  if (new Set(ids).size !== ids.length) mediaFailure('A floppy is selected in more than one slot.');
  const hardDisks = hardRows.map((row, index) => {
    if (row === null) return null;
    const constraint = hdc['slots'][index]['constraint'];
    const selection = dataRecord(row, ['id', 'controller', 'slot', 'table', 'driveType', 'chs', 'bytes']);
    const chs = dataRows(selection?.['chs'], 4);
    if (index !== 0 || !constraint || !chs || !same(chs, constraint['chs']) || !mediaId(selection['id']) ||
        selection['controller'] !== hdc['id'] || selection['slot'] !== index ||
        selection['table'] !== hdc['table'] || selection['driveType'] !== constraint['type'])
      mediaFailure('Hard disk selection does not match its controller, slot, table, type or exact CHS.');
    const length = chs.reduce((n, value) => n * value, 1);
    if (length > hardDiskBytes || floppyTotal + length > budgets['selectedMediaBytes'])
      mediaFailure('Selected hard disk exceeds the byte budget.');
    return { id: selection['id'], type: constraint['type'], chs, bytes: rawMedia(selection['bytes'], chs, options.transfer) };
  });
  return { floppies, hardDisks };
}

export function prepareConstruction(input, signal = undefined) {
  return prepare(input, signal, false);
}

export function prepareTransferredConstruction(input, signal = undefined) {
  return prepare(input, signal, true);
}

async function prepare(input, signal, ownsBuffers) {
  const request = dataRecord(input, ['definition', 'firmware', 'media']);
  if (!request) throw constructionError('structure', 'invalid_field', 'Invalid construction request envelope.');
  const definition = await verifyDefinition(request['definition'], ownsBuffers ? abi3ConstructionVersions : [1]);
  checkCapabilities(definition, { iso102: ownsBuffers, sound: ownsBuffers, optical: ownsBuffers, ogc: ownsBuffers });
  if (signal?.aborted) throw constructionError('device', 'device-readiness', 'Construction was cancelled.');
  const transfer = ownsBuffers ? { seen: new Set(), total: 0 } : undefined;
  const { buffers, checks } = prepareFirmware(definition, request['firmware'], transfer);
  const ownedMedia = ownsBuffers ? prepareMedia(definition, request['media'], { transfer }) : null;
  await Promise.all(checks.map(check => check()));
  if (signal?.aborted) throw constructionError('device', 'device-readiness', 'Construction was cancelled.');
  const media = ownedMedia ?? prepareMedia(definition, request['media'], { legacy: true });
  return { definition, buffers, ...media };
}
