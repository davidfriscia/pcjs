import constructionSchemaV1 from './fixtures/schema.json' with { type: 'json' };
import constructionSchemaV2 from './fixtures/schema-v2.json' with { type: 'json' };

export const engineBaseline = '3f4b8fb08c8552256623b9ab93916beda1fa375c';
export const definitionLimit = 128 * 1024;
export const abi3ConstructionVersions = Object.freeze([1, 2]);
const ascii = /^[\x20-\x7e]*$/;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

export function constructionError(category, code, message, component = undefined) {
  const error = new Error(message);
  error['category'] = category;
  error['code'] = code;
  if (component) {
    error['component'] = component['id'];
    if (component['sourcePath'] !== undefined) error['sourcePath'] = component['sourcePath'];
  }
  return error;
}

function snapshot(input) {
  let nodes = 0, bytes = 0;
  const fail = () => {
    throw constructionError('structure', 'definition_bounds', 'Definition exceeds bounds or is not plain canonical data.');
  };
  function copy(value, depth) {
    if (++nodes > 16384 || depth > 12) fail();
    if (typeof value === 'string') {
      if (value.length > 256 || !ascii.test(value) || (bytes += value.length) > definitionLimit) fail();
      return value;
    }
    if (value === null || value === undefined || typeof value === 'boolean' ||
        (Number.isSafeInteger(value) && !Object.is(value, -0))) return value;
    if (typeof value !== 'object') fail();
    const array = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (!array && proto !== null && proto !== Object.prototype) fail();
    if (array && value.length > 128) fail();
    const keys = Object.keys(value);
    if (array ? keys.length !== value.length : keys.length > 24) fail();
    const output = array ? [] : Object.create(null);
    for (const [index, key] of keys.entries()) {
      if (array ? key !== String(index) : !/^[A-Za-z][A-Za-z0-9]{0,47}$/.test(key)) fail();
      const property = Object.getOwnPropertyDescriptor(value, String(key));
      if (!own(property, 'value')) fail();
      if (!array && (bytes += key.length) > definitionLimit) fail();
      output[key] = copy(property.value, depth + 1);
    }
    return output;
  }
  return copy(input, 0);
}

// This interpreter only supports the keywords used by the pinned, build-owned schema.
function structure(schema, value, path = []) {
  const invalid = () => ({ path, code: 'invalid_field' });
  if ('const' in schema && value !== schema['const']) return invalid();
  if (schema['enum'] && !schema['enum'].includes(value)) return invalid();
  if (schema['oneOf']) {
    const componentType = path[0] === 'components' && path.length === 2;
    const discriminant = componentType ? 'type' : 'kind';
    const branch = schema['oneOf'].find(candidate => {
      const tag = candidate['properties']?.[discriminant];
      return tag && ((own(tag, 'const') && tag['const'] === value?.[discriminant]) || tag['enum']?.includes(value?.[discriminant]));
    });
    return branch ? structure(branch, value, path) :
      componentType ? { path, code: 'unknown_component_type' } : invalid();
  }
  if (schema['anyOf'] && schema['anyOf'].every(candidate => structure(candidate, value, path))) return invalid();
  switch (schema['type']) {
  case 'object': {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
    const properties = schema['properties'];
    for (const key of Object.keys(value)) {
      if (!own(properties, key)) return { path: [...path, key], code: 'unknown_field' };
    }
    for (const [key, rule] of Object.entries(properties)) {
      if (value[key] === undefined && !schema['required']?.includes(key)) continue;
      const issue = structure(rule, value[key], [...path, key]);
      if (issue) return issue;
    }
    break;
  }
  case 'array':
    if (!Array.isArray(value) || value.length < schema['minItems'] || value.length > schema['maxItems']) return invalid();
    for (const [index, item] of value.entries()) {
      const issue = structure(schema['prefixItems']?.[index] ?? schema['items'], item, [...path, index]);
      if (issue) return issue;
    }
    break;
  case 'string':
    if (typeof value !== 'string' || value.length > schema['maxLength'] ||
        (schema['pattern'] && !new RegExp(schema['pattern']).test(value))) return invalid();
    break;
  case 'number': case 'integer':
    if (!Number.isSafeInteger(value) || value < schema['minimum'] || value > schema['maximum']) return invalid();
    break;
  case 'boolean':
    if (typeof value !== 'boolean') return invalid();
    break;
  case 'null':
    if (value !== null) return invalid();
    break;
  case undefined: break;
  default: throw new Error('Unsupported pinned schema keyword');
  }
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = /** @type {!Object} */ (value);
    const fields = Object.keys(object).sort().filter(key => object[key] !== undefined);
    return `{${fields.map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
  }
  if (value === undefined) throw new TypeError('Not a canonical PCx86 JSON value');
  return JSON.stringify(value);
}

export function canonicalDefinition(definition) {
  const body = snapshot(definition);
  delete body['digest'];
  return canonical(body);
}

export async function sha256Bytes(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function requiredCapabilities(components) {
  const caps = new Set(['pcx86.v2']);
  let videos = 0;
  for (const part of components) {
    const type = part['type'], model = part['model'];
    switch (type) {
    case 'cpu': case 'keyboard':
      caps.add(`${type}.${model}`);
      break;
    case 'chipset':
      caps.add(`chipset.${model}`);
      if (part['speaker']) caps.add('chipset.speaker');
      break;
    case 'bus': caps.add(`bus.${part['addressBits']}`); break;
    case 'ram':
      caps.add(`ram.${part['role']}`);
      if (part['allocation'] === 'chipset-switches') caps.add('ram.chipset-switches');
      break;
    case 'rom':
      caps.add('rom.mapped');
      if (part['aliases'].length) caps.add('rom.aliases');
      if (part['notify']) caps.add('rom.video-notify');
      break;
    case 'video':
      if (++videos > 1) caps.add('video.multi');
      caps.add(`video.${model}`);
      if (part['font']['kind'] === 'asset') caps.add(`video.font.${part['font']['layout']}`);
      break;
    case 'fdc': caps.add('fdc.pcx86'); break;
    case 'hdc':
      caps.add(`hdc.${part['interface']}`);
      caps.add(`disk-table.${part['table']}`);
      break;
    case 'soundblaster': caps.add('audio.soundblaster.sb2'); break;
    case 'atapi': caps.add('optical.atapi.secondary-pio'); break;
    default: caps.add(`peripheral.${type}`);
    }
  }
  return [...caps].sort();
}

const diskTables = {
  'XT': [[306, 2], [375, 8], [306, 6], [306, 4]],
  'AT': { 1: [306, 4], 2: [615, 4], 4: [940, 8], 5: [940, 6], 10: [820, 3] },
  'COMPAQ': { 1: [306, 4], 2: [615, 4], 4: [1023, 8], 5: [940, 6], 10: [980, 5], 25: [966, 16], 35: [966, 8, 34] },
};

export function diskGeometry(table, type) {
  const shape = diskTables[table]?.[type];
  return Array.isArray(shape) ? [shape[0], shape[1], shape[2] ?? 17, 512] : undefined;
}

export const same = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);
const dip = text => [...text].reduce((bits, setting, index) => bits | ((setting === '0' ? 1 : 0) << index), 0);
const ordered = values => values.every((value, index) => index === 0 || value > values[index - 1]);
export const fontAssets = { 'ibm-cga-mda-8k': 8192, 'cga-2k': 2048, 'm24-ogc-4k': 4096 };
const videoRules = {
  'mda': { vram: [4096], apertures: [[0xb0000, 0xb1000]] },
  'cga': { vram: [16384], apertures: [[0xb8000, 0xbc000]] },
  'm24-ogc': { vram: [32768], apertures: [[0xb8000, 0xc0000]] },
  'vdu': { vram: [4096, 16384], apertures: [[0xb0000, 0xb1000], [0xb8000, 0xbc000]] },
  'ega': { vram: [65536, 131072, 262144], apertures: [[0xa0000, 0xc0000]], fonts: [[0x3160, 0x800], [0x2230, 0xe00]] },
  'vga': { vram: [262144], apertures: [[0xa0000, 0xc0000]], fonts: [[0x378d, 0x800], [0x3f8d, 0xe00], [0x4eba, 0x1000]] },
};

function semantics(d) {
  const fail = (code, message, part = undefined) => { throw constructionError('semantics', code, message, part); };
  const { 'components': parts, 'firmware': firmware, 'source': source } = d;
  const groups = new Map(), ids = new Map(), uses = new Map();
  const closure = source?.['closure'].map(row => row['path']);
  if (closure && (!closure.includes(source['root']) || !ordered(closure)))
    fail('source_closure', 'Closure must contain the root and sorted unique paths.');
  for (const p of parts) {
    if (ids.has(p['id'])) fail('duplicate_component', 'Component IDs must be unique.', p);
    ids.set(p['id'], p);
    if (closure && !closure.includes(p['sourcePath']))
      fail('source_closure', 'Component source is not in the closure.', p);
    if (!groups.has(p['type'])) groups.set(p['type'], []);
    groups.get(p['type']).push(p);
  }
  for (const use of firmware) {
    if (uses.has(use['id'])) fail('duplicate_firmware', 'Firmware use IDs must be unique.');
    uses.set(use['id'], use);
  }
  const keys = new Set();
  for (const row of d['defaults'] ?? []) {
    const p = ids.get(row['component']), field = row['field'], key = `${row['component']}:${field}`;
    if (!p || !own(p, field) || ['id', 'type', 'sourcePath'].includes(field) || keys.has(key))
      fail('invalid_provenance', 'Default must name a unique component parameter.', p);
    keys.add(key);
  }
  if (closure && (d['overrides'].some(row => !closure.includes(row['from']) || !closure.includes(row['target']) || !ordered(row['fields'])) ||
      d['excluded'].some(row => !closure.includes(row['path']))))
    fail('invalid_provenance', 'Override or exclusion refers to invalid paths or fields.');
  function group(type, min, max = min) {
    const members = groups.get(type) ?? [];
    if (members.length < min || members.length > max) fail('component_cardinality', `Invalid ${type} component count.`);
    return members;
  }
  const [cpu] = group('cpu', 1), [bus] = group('bus', 1), [board] = group('chipset', 1);
  const ram = group('ram', 1, 8), rom = group('rom', 1, 12), video = group('video', 1, 2);
  group('keyboard', 1);
  const [fdc] = group('fdc', 1), [hdc] = group('hdc', 0, 1);
  const serial = group('serial', 0, 2), parallel = group('parallel', 0, 3), [mouse] = group('mouse', 0, 1);
  const [soundblaster] = group('soundblaster', 0, 1), [atapi] = group('atapi', 0, 1);
  if (soundblaster && parallel.some(part => part['adapter'] !== 3))
    fail('audio_resources', 'The Sound Blaster and parallel adapter both use IRQ 7.', soundblaster);
  if (atapi && (bus['addressBits'] === 20 || hdc?.['model'] === 'XT'))
    fail('optical_controller', 'Secondary ATAPI requires an AT-class interface.', atapi);
  const model = board['model'], bank = board[model === 'att6300' ? 'sw2' : 'sw1'];
  if (bank ? ['none', 'tv', 'color', 'mono'][(dip(bank) >> 4) & 3] !== board['monitor'] : model === 'att6300')
    fail('chipset_switches', 'The board monitor must agree with its model-specific DIP bank.', board);
  const width = bus['addressBits'], limit = 2 ** width;
  if (width !== (cpu['model'] === 80386 ? 32 : cpu['model'] === 80286 ? 24 : 20))
    fail('address_width', 'CPU reset address is incompatible with the bus width.', bus);

  const spans = [];
  function map(p, start, length, alias = false) {
    const block = alias ? 4096 : 1024, end = start + length;
    if (start % block || length % block || end > limit)
      fail(alias ? 'invalid_alias' : 'address_range', 'The mapped range is unaligned or exceeds the address bus.', p);
    for (const prior of spans) {
      if (start < prior.end && prior.start < end)
        fail(p === prior.part && (alias || prior.alias) ? 'invalid_alias' : 'memory_overlap', 'Initial memory mappings overlap.', p);
      if (p['type'] !== prior.part['type'] && (Math.floor(start / 4096) <= Math.floor((prior.end - 1) / 4096)) &&
          Math.floor(prior.start / 4096) <= Math.floor((end - 1) / 4096))
        fail('memory_overlap', 'Different mapping types cannot share one PCx86 paging block.', p);
    }
    spans.push({ start, end, part: p, alias });
  }
  const claimed = new Set();
  function bind(p, id, role, length) {
    const use = uses.get(id);
    if (!use || use['consumer'] !== p['id'] || use['role'] !== role || claimed.has(id))
      fail('firmware_binding', 'Required firmware is missing, has the wrong role, or is reused.', p);
    claimed.add(id);
    if (use['decoded'] && use['decoded']['bytes'] !== length)
      fail('firmware_length', 'Decoded length does not match its mapped length.', p);
  }
  if (ram.filter(p => p['role'] === 'conventional').length !== 1)
    fail('required_memory', 'Exactly one conventional RAM region is required.');
  for (const p of ram) {
    const addr = p['address'], size = p['length'], role = p['role'];
    map(p, addr, size);
    if ((role === 'conventional' && (addr !== 0 || size > 0xa0000)) ||
        (role === 'extended' && addr < 0x100000) || (role === 'sparse' && addr < 0xa0000) ||
        (role === 'compaq-high' && (model !== 'deskpro386' || width !== 32 ||
          p['id'] !== 'ramCPQ' || addr !== 0xfa0000 || size !== 0x60000)))
      fail('ram_role', 'RAM mapping is incompatible with its construction role.', p);
    if (role === 'compaq-high') map(p, 0x80c00000, 4096);
    if (p['allocation'] === 'chipset-switches') {
      const expansion = dip(board['sw2'] ?? '11111111') & 31;
      const base = (model === '5150' ? 16 : 64) * (1 + ((dip(board['sw1'] ?? '') >> 2) & 3));
      if (role !== 'conventional' || !board['sw1'] || !['5150', '5160'].includes(model) ||
          expansion > 18 || size !== (base + 32 * expansion) * 1024)
        fail('switch_memory', 'Switch-derived length must agree with the reviewed chipset switches.', p);
    }
  }
  if (rom.filter(p => p['role'] === 'bios').length !== 1) fail('required_bios', 'One system BIOS mapping is required.');
  for (const p of rom) {
    const addr = p['address'], size = p['length'], aliases = p['aliases'], role = p['role'];
    map(p, addr, size);
    if (aliases.length && (addr % 4096 || size % 4096)) fail('invalid_alias', 'Aliased ROMs require complete 4 KiB blocks.', p);
    for (const alias of aliases) map(p, alias, size, true);
    bind(p, p['firmware'], role, size);
    if (role === 'bios' && ![addr, ...aliases].some(start => start <= limit - 16 && start + size > limit - 16))
      fail('reset_vector', 'System BIOS does not map the CPU reset vector.', p);
    const notify = p['notify'];
    if (notify) {
      const consumer = ids.get(notify['video']), font = consumer?.['font'];
      const route = consumer?.['type'] === 'video' ? videoRules[consumer['model']].fonts : undefined;
      const offsets = notify['offsets'];
      if (role !== 'video-option' || font?.['kind'] !== 'option-rom' || font['rom'] !== p['id'] ||
          !route || offsets.length !== route.length ||
          route.some(([offset, bytes], i) => offsets[i] !== offset || offset + bytes > size))
        fail('video_rom_route', 'ROM notification does not reference an admitted option-ROM font route.', p);
    }
  }
  if (video.length === 2 && !['cga,mda', 'ega,mda', 'mda,vga'].includes(video.map(p => p['model']).sort().join(',')))
    fail('video_topology', 'Dual-video declarations must use a reviewed pair.');
  for (const p of video) {
    const adapter = p['model'], font = p['font'], rule = videoRules[adapter];
    if (adapter === 'm24-ogc') {
      const bios = rom.find(r => r['role'] === 'bios');
      if (model !== 'att6300' || board['monitor'] !== 'color' || ram.length !== 1 ||
          ram[0]['length'] !== 0xa0000 || ram[0]['allocation'] !== 'fixed' || hdc || atapi || soundblaster ||
          p['screenWidth'] !== 640 || p['screenHeight'] !== 400 || fdc['slots'].length !== 2 ||
          bios['address'] !== 0xfc000 || bios['aliases'].length !== 0)
        fail('video_topology', 'M24 OGC requires the reviewed color att6300 configuration.', p);
      if (font['kind'] !== 'asset' || font['layout'] !== 'm24-ogc-4k' ||
          uses.get(font['firmware'])?.['decoded']?.['sha256'] !== '2e0388c9e5c53432679a4a87fbe7705f55585420a55d2004ad2c1ea78119fda8' ||
          uses.get(bios['firmware'])?.['decoded']?.['sha256'] !== '708e321b6638ae26918d85ea2156af56b3aa098db41b723a5e2eb4b5d856982b')
        fail('video_rom_route', 'M24 OGC requires the exact BIOS 1.43 and GO380 character ROM.', p);
    }
    if (!rule.vram.includes(p['memoryBytes']) || (p['switches'] && adapter !== 'ega') ||
        (p['irq'] !== undefined && !rule.fonts)) fail('video_options', 'Video memory, switches, or IRQ are incompatible.', p);
    if (font['kind'] === 'asset') {
      if (rule.fonts || (font['layout'] === 'cga-2k' && adapter !== 'cga') ||
          (font['layout'] === 'm24-ogc-4k' && adapter !== 'm24-ogc'))
        fail('video_rom_route', 'Character ROM layout is incompatible with this adapter.', p);
      bind(p, font['firmware'], 'video-font', fontAssets[font['layout']]);
    } else {
      const target = ids.get(font['rom']);
      if (target?.['type'] !== 'rom' || target['notify']?.['video'] !== p['id'])
        fail('video_rom_route', 'Video option ROM must notify its consumer.', p);
    }
    if (spans.some(({ start, end }) => rule.apertures.some(([low, high]) => start < high && low < end)))
      fail('video_aperture', 'A mapped RAM/ROM region intersects the video aperture.', p);
  }
  for (const use of firmware) {
    if (!claimed.has(use['id']) || (closure && !use['sourcePath'].endsWith(`.${use['format']}`)))
      fail('unclaimed_firmware', 'Firmware requires an exact source format and one compatible consumer.', ids.get(use['consumer']));
  }
  const slots = fdc['slots'];
  if (slots.some((slot, i) => slot['id'] !== 'ABCD'[i]) ||
      slots.some(slot => slot['capacityKiB'] === 180 ?
        d['version'] !== 2 || board['model'] !== '5150' : bank && slot['capacityKiB'] !== 360) ||
      (bank && slots.length !== 1 + (dip(bank) >> 6)))
    fail('floppy_slots', 'Floppy slots must be in physical order and consistent with the chipset.', fdc);
  if (hdc) {
    const xt = hdc['model'] === 'XT', table = hdc['table'], positions = hdc['slots'];
    if (hdc['interface'] !== (xt ? 'xt-dma' : 'at-pio') ||
        table !== (xt ? 'XT' : model === 'deskpro386' ? 'COMPAQ' : 'AT'))
      fail('disk_controller', 'The controller, interface and disk table do not agree.', hdc);
    if (xt && !rom.some(p => p['role'] === 'disk-option')) fail('required_disk_rom', 'XT DMA requires the controller option ROM.', hdc);
    if (positions.length !== 2 || positions.some((slot, i) => slot['index'] !== i))
      fail('disk_slots', 'Hard disk slots must identify the two controller positions in order.', hdc);
    for (const slot of positions) {
      const constraint = slot['constraint'];
      if (!constraint) continue;
      const shape = diskGeometry(table, constraint['type']);
      if (!shape || !same(shape, constraint['chs'])) fail('disk_geometry', 'Exact CHS does not match the controller table.', hdc);
    }
  }
  for (const ports of [serial, parallel])
    if (new Set(ports.map(p => p['adapter'])).size !== ports.length || (ports === serial && ports.some(p => p['adapter'] > 2)))
      fail('peripheral_port', 'Peripheral ports must be valid and unique.');
  if (mouse && ids.get(mouse['serial'])?.['type'] !== 'serial')
    fail('component_reference', 'Mouse must reference a declared serial port.', mouse);
  if (!same(requiredCapabilities(parts), d['capabilities']))
    fail('required_capabilities', 'Capability list must exactly match sorted component requirements.');
}

export async function verifyDefinition(input, versions = abi3ConstructionVersions) {
  const definition = snapshot(input);
  const version = definition?.['version'];
  const schema = version === 1 ? constructionSchemaV1 : version === 2 ? constructionSchemaV2 : undefined;
  if (!schema || !versions.includes(version))
    throw constructionError('structure', 'schema_version', 'Unsupported construction definition version.');
  const issue = structure(schema, definition);
  if (issue) {
    const [field, index] = issue.path;
    const code = field === 'schema' || field === 'version' ? 'schema_version' :
      field === 'engine' ? 'engine_compatibility' : issue.code;
    const part = field === 'components' && Number.isInteger(index) ? definition['components'][index] : undefined;
    // Invalid provenance is never echoed to the caller.
    const diagnosticPart = part && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(part['id'] ?? '') &&
      (version === 2 || /^machines\/pcx86(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+\.xml$/.test(part['sourcePath'] ?? '')) ?
      (version === 2 ? { 'id': part['id'] } : part) : undefined;
    throw constructionError('structure', code, 'A field is absent, unsupported, or outside the schema bounds.', diagnosticPart);
  }
  const { 'digest': digest, ...content } = definition;
  const body = canonical(content);
  if (body.length + 76 > definitionLimit)
    throw constructionError('structure', 'definition_bounds', 'Canonical definition exceeds the byte limit.');
  semantics(definition);
  if (await sha256Bytes(new TextEncoder().encode(body)) !== digest)
    throw constructionError('integrity', 'digest_mismatch', 'Digest does not match the canonical definition.');
  return definition;
}
