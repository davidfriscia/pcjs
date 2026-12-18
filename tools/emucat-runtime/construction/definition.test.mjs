import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { canonicalDefinition, diskGeometry, requiredCapabilities, verifyDefinition } from './definition.mjs';
import { fixture, generatedRequestFor, part, pc64, rehash, requestFor, sha } from './test-data.mjs';

const positive = ['ibm-pc-5150', 'ibm-xt-5160', 'ibm-at-5170', 'ibm-xt-ega', 'deskpro-386'];
const negative = ['pcjr-missing-firmware', 'xt-ambiguous-override', 'xt-unsupported-fpu'];
const pc = 'ibm-pc-5150', xt = 'ibm-xt-5160', at = 'ibm-at-5170', ega = 'ibm-xt-ega', deskpro = 'deskpro-386';
const atBIOS = d => part(d, 'rom');
const video = d => part(d, 'video');
const addPorts = (d, type, n) => d.components.push(...Array.from({ length: n }, (_, i) => ({
  type, id: `${type}${i}`, sourcePath: d.source.root, ...(type === 'mouse' ? { serial: 'com1' } : { adapter: 1 }),
})));

const invalidCases = [
  ['unknown version', at, 'schema_version', d => { d.version = 3; }],
  ['schema ID', at, 'schema_version', d => { d.schema = 'x'; }],
  ['engine baseline', at, 'engine_compatibility', d => { d.engine.revision = d.source.revision; }],
  ['compiler version', at, 'invalid_field', d => { d.source.compiler = '1.0.1'; }],
  ['component type', at, 'unknown_component_type', d => { part(d, 'cpu').type = 'script'; }],
  ['unknown field', at, 'unknown_field', d => { part(d, 'cpu').autoStart = true; }],
  ['duplicated component ID', at, 'duplicate_component', d => { part(d, 'cpu').id = part(d, 'bus').id; }],
  ['duplicated firmware use ID', at, 'duplicate_firmware', d => { d.firmware.push(d.firmware[0]); }],
  ['case-sensitive firmware use', at, 'firmware_binding', d => { atBIOS(d).firmware = atBIOS(d).firmware.toUpperCase(); }],
  ['case-sensitive component link', at, 'component_reference', d => { part(d, 'mouse').serial = 'COM1'; }],
  ['case-sensitive provenance', at, 'source_closure', d => { part(d, 'cpu').sourcePath = d.source.root.replace('ibm', 'IBM'); }],
  ['closure order', at, 'source_closure', d => { d.source.closure.reverse(); }],
  ['missing closure root', at, 'source_closure', d => { d.source.closure = d.source.closure.filter(r => r.path !== d.source.root); }],
  ['closure item limit', at, 'invalid_field', d => { d.source.closure = Array(65).fill(d.source.closure[0]); }],
  ['component item limit', at, 'invalid_field', d => { d.components = Array(49).fill(d.components[0]); }],
  ['firmware use limit', at, 'invalid_field', d => { d.firmware = Array(17).fill(d.firmware[0]); }],
  ['invalid default', at, 'invalid_provenance', d => { d.defaults[0].field = 'id'; }],
  ['override field order', at, 'invalid_provenance', d => {
    d.overrides.push({ from: d.source.root, target: d.source.root, tag: 'ram', fields: ['size', 'addr'] });
  }],
  ['RAM cardinality', at, 'component_cardinality', d => {
    d.components.push(...Array.from({ length: 7 }, (_, i) => ({ ...part(d, 'ram'), id: `ram${i}` })));
  }],
  ['ROM cardinality', at, 'component_cardinality', d => {
    d.components.push(...Array.from({ length: 12 }, (_, i) => ({ ...atBIOS(d), id: `rom${i}` })));
  }],
  ['serial cardinality', at, 'component_cardinality', d => addPorts(d, 'serial', 2)],
  ['parallel cardinality', at, 'component_cardinality', d => addPorts(d, 'parallel', 4)],
  ['mouse cardinality', at, 'component_cardinality', d => addPorts(d, 'mouse', 1)],
  ['serial port range', at, 'peripheral_port', d => { part(d, 'serial').adapter = 3; }],
  ['duplicate parallel port', at, 'peripheral_port', d => addPorts(d, 'parallel', 2)],
  ['CPU/bus compatibility', at, 'address_width', d => { part(d, 'bus').addressBits = 20; }],
  ['DIP monitor', pc, 'chipset_switches', d => { part(d, 'chipset').monitor = 'mono'; }],
  ['DIP memory', pc, 'switch_memory', d => { part(d, 'ram').length += 4096; }],
  ['out-of-range memory', at, 'address_range', d => { d.components.filter(p => p.type === 'ram')[1].address = 0x1000000; }],
  ['unaligned memory', at, 'address_range', d => { part(d, 'ram').length--; }],
  ['memory overlap', at, 'memory_overlap', d => {
    d.components.push({ ...part(d, 'ram'), id: 'extra', role: 'sparse', address: 0xf8000, length: 0x400 });
  }],
  ['cross-type shared paging block', at, 'memory_overlap', d => {
    const bios = atBIOS(d);
    d.components.push({ ...bios, id: 'extra', address: 0x90000, length: 0x400, aliases: [], role: 'expansion' });
    part(d, 'ram').length = 0x8fc00;
    d.components.at(-1).address = 0x8fc00;
  }],
  ['duplicate alias', at, 'invalid_alias', d => { atBIOS(d).aliases.push(atBIOS(d).aliases[0]); }],
  ['unaligned alias', at, 'invalid_alias', d => { atBIOS(d).aliases = [0xfe0001]; }],
  ['reset coverage', at, 'reset_vector', d => { atBIOS(d).aliases = []; }],
  ['video aperture', at, 'video_aperture', d => {
    d.components.push({ ...part(d, 'ram'), id: 'extra', role: 'sparse', address: 0xb8000, length: 4096 });
  }],
  ['COMPAQ high-memory role', deskpro, 'ram_role', d => {
    d.components.find(p => p.id === 'ramCPQ').id = 'ramCpq';
    for (const row of d.defaults) if (row.component === 'ramCPQ') row.component = 'ramCpq';
  }],
  ['CGA memory', at, 'video_options', d => { video(d).memoryBytes = 4096; }],
  ['EGA memory', ega, 'video_options', d => { video(d).memoryBytes = 98304; }],
  ['VGA memory', deskpro, 'video_options', d => { video(d).memoryBytes = 131072; }],
  ['MDA memory', at, 'video_options', d => { video(d).model = 'mda'; }],
  ['VDU memory', at, 'video_options', d => { video(d).model = 'vdu'; video(d).memoryBytes = 8192; }],
  ['CGA switches', at, 'video_options', d => { video(d).switches = '0110'; }],
  ['CGA explicit IRQ disable', at, 'video_options', d => { video(d).irq = null; }],
  ['CGA font on MDA', at, 'video_rom_route', d => {
    Object.assign(video(d), { model: 'mda', memoryBytes: 4096 });
    video(d).font.layout = 'cga-2k';
  }],
  ['non-reciprocal ROM route', ega, 'video_rom_route', d => { video(d).font.rom = 'romBIOS'; }],
  ['unordered EGA offsets', ega, 'video_rom_route', d => { d.components.find(p => p.notify).notify.offsets.reverse(); }],
  ['undersized VGA font route', deskpro, 'video_rom_route', d => { d.components.find(p => p.notify).length = 0x5000; }],
  ['missing firmware', at, 'firmware_binding', d => { d.firmware.pop(); }],
  ['incorrect firmware role', at, 'firmware_binding', d => { d.firmware[0].role = 'basic'; }],
  ['incorrect decoded firmware size', at, 'firmware_length', d => { d.firmware[0].decoded = { bytes: 1234, sha256: 'a'.repeat(64) }; }],
  ['unclaimed firmware format', at, 'unclaimed_firmware', d => { d.firmware[0].format = 'bin'; }],
  ['FDC physical order', at, 'floppy_slots', d => { part(d, 'fdc').slots.reverse(); }],
  ['FDC incompatible with DIP bank', pc, 'floppy_slots', d => { part(d, 'fdc').slots[0].capacityKiB = 1200; }],
  ['HDC interface', at, 'disk_controller', d => { part(d, 'hdc').interface = 'xt-dma'; }],
  ['HDC disk ROM', xt, 'required_disk_rom', d => {
    const option = d.components.find(p => p.role === 'disk-option');
    option.role = d.firmware.find(p => p.consumer === option.id).role = 'expansion';
  }],
  ['HDC position count', at, 'disk_slots', d => { part(d, 'hdc').slots.pop(); }],
  ['HDC position order', at, 'disk_slots', d => { part(d, 'hdc').slots.reverse(); }],
  ['equal-capacity CHS', at, 'disk_geometry', d => { part(d, 'hdc').slots[0].constraint.chs = [820, 3, 17, 512]; }],
  ['AT optical type', at, 'disk_geometry', d => { part(d, 'hdc').slots[0].constraint.type = 0; }],
  ['COMPAQ table discrimination', deskpro, 'disk_geometry', d => {
    part(d, 'hdc').slots[0].constraint = { type: 4, chs: [940, 8, 17, 512] };
  }],
  ['XT unreviewed type', xt, 'disk_geometry', d => { part(d, 'hdc').slots[0].constraint.type = 4; }],
  ['capability order', at, 'required_capabilities', d => { d.capabilities.reverse(); }],
  ['capability set', at, 'required_capabilities', d => { d.capabilities.pop(); }],
  ['wrong digest', at, 'digest_mismatch', d => { part(d, 'cpu').hz++; }],
];

for (const name of positive) test(`published digest: ${name}`, async () => {
  const d = fixture(name);
  assert.equal(sha(canonicalDefinition(d)), d.digest);
  await verifyDefinition(d);
});

for (const name of negative) test(`projection report is not a definition: ${name}`, async () => {
  await assert.rejects(verifyDefinition(fixture(name)), { category: 'structure' });
});

for (const [name, base, code, mutate] of invalidCases) test(`contract rejects ${name}`, async () => {
  const d = fixture(base);
  mutate(d);
  await assert.rejects(verifyDefinition(d), { code });
});

test('canonical keys are sorted, only the top-level digest is removed, and arrays retain order', () => {
  assert.equal(canonicalDefinition({ z: [2, 1], a: { digest: 'nested', c: true, b: 'x' }, o: undefined, digest: 'outer' }),
    '{"a":{"b":"x","c":true,"digest":"nested"},"z":[2,1]}');
});

test('generated graphs retain their own canonical identity and cannot be relabeled as v1', async () => {
  const legacy = fixture(pc);
  const { definition } = generatedRequestFor(requestFor(legacy));
  assert.equal(definition.digest, '122469e73921e5c57035fa12e625fca148d66845131a7a6b6a16ca0f6803be33');
  assert.notEqual(definition.digest, legacy.digest);
  assert.equal((await verifyDefinition(definition)).digest, definition.digest);
  assert.equal((await verifyDefinition(legacy)).digest, legacy.digest);
  await assert.rejects(verifyDefinition(rehash({ ...definition, version: 1 })), { code: 'unknown_field' });
  await assert.rejects(verifyDefinition(rehash({ ...legacy, version: 2 })), { code: 'unknown_field' });
  const reordered = Object.fromEntries(Object.entries(definition).reverse());
  assert.equal((await verifyDefinition(reordered)).digest, definition.digest);
  definition.generation.recipe.revision++;
  await assert.rejects(verifyDefinition(definition), { code: 'digest_mismatch' });
});

test('v2 is closed, requires normalized firmware, and enforces the common graph rules', async () => {
  const legacy = fixture(pc);
  for (const [code, mutate] of [
    ['unknown_field', d => { d.components[0].sourcePath = legacy.source.root; }],
    ['unknown_field', d => { d.firmware[0].originalSha256 = 'f'.repeat(64); }],
    ['invalid_field', d => { delete d.firmware[0].decoded; }],
    ['invalid_field', d => { d.firmware[0].encoding = 'json'; }],
    ['invalid_field', d => { d.generation.recipe.revision = 0x80000000; }],
    ['invalid_field', d => { d.firmware = Array(15).fill(d.firmware[0]); }],
    ['invalid_field', d => { d.firmware = []; }],
    ['firmware_length', d => { d.firmware[0].decoded.bytes--; }],
    ['firmware_binding', d => { d.firmware[0].consumer = 'wrongConsumer'; }],
    ['reset_vector', d => { d.components.find(p => p.role === 'bios').address = 0xe0000; }],
    ['required_capabilities', d => { d.capabilities.reverse(); }],
  ]) {
    const { definition } = generatedRequestFor(requestFor(legacy));
    mutate(definition);
    await assert.rejects(verifyDefinition(rehash(definition)), { code });
  }
});

test('preflight bounds depth, width, node count, string length and canonical byte count', async () => {
  const cycle = {}; cycle.next = cycle;
  let largeTree = ['x'];
  for (let i = 0; i < 3; i++) largeTree = Array(32).fill(largeTree);
  for (const bad of [cycle, Array(129).fill(0), new Array(2), { text: 'x'.repeat(257) },
    Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`k${i}`, i])), largeTree,
    { bad: -0 }, { bad: 1.2 }, { bad: '\u00e9' }, Object.defineProperty({}, 'bad', { enumerable: true, get() {
      assert.fail('Validation must not invoke getters');
    } })]) await assert.rejects(verifyDefinition(bad), { code: 'definition_bounds' });
  const d = fixture(at);
  const path = `machines/pcx86/${'x'.repeat(236)}.xml`;
  d.source.closure = Array.from({ length: 64 }, () => ({ path, sha256: 'a'.repeat(64) }));
  d.overrides = Array.from({ length: 64 }, () => ({ from: path, target: path, tag: 'x',
    fields: Array.from({ length: 10 }, (_, i) => `field${i}`.padEnd(48, 'x')) }));
  d.excluded = Array.from({ length: 128 }, () => ({ path, directive: 'presentation' }));
  assert(canonicalDefinition(d).length + 76 > 128 * 1024);
  await assert.rejects(verifyDefinition(d), { code: 'definition_bounds' });
});

test('case-sensitive component IDs and firmware use IDs are distinct namespaces', async () => {
  const d = fixture(at);
  const bios = atBIOS(d), use = d.firmware.find(p => p.id === bios.firmware);
  bios.firmware = use.id = bios.id;
  d.components.push({ ...part(d, 'serial'), id: 'COM1', adapter: 2 });
  await verifyDefinition(rehash(d));
});

test('every admitted mechanical disk type validates against its exact normative table', async () => {
  for (const [table, types, base] of [['XT', [0, 1, 2, 3], xt], ['AT', [1, 2, 4, 5, 10], at],
    ['COMPAQ', [1, 2, 4, 5, 10, 25, 35], deskpro]]) {
    for (const type of types) {
      const d = fixture(base);
      part(d, 'hdc').slots[0].constraint = { type, chs: diskGeometry(table, type) };
      await verifyDefinition(rehash(d));
    }
  }
  assert.deepEqual(diskGeometry('COMPAQ', 35), [966, 8, 34, 512]);
  assert.deepEqual(diskGeometry('AT', 4), [940, 8, 17, 512]);
  assert.deepEqual(diskGeometry('COMPAQ', 4), [1023, 8, 17, 512]);
  assert.equal(diskGeometry('AT', 0), undefined);
});

test('64 KiB variant reproduces the B1 per-root inventory digest', async () => {
  const d = pc64();
  assert.equal(d.digest, '5c52f0ece88625a83d866c1afed1ba3de8f1bfecc91893464645e9c9e5793255');
  assert.equal(part(d, 'ram').length, 65536);
  assert.deepEqual(d.capabilities, requiredCapabilities(d.components));
  await verifyDefinition(d);
});

const oracle = process.env.PCJS_EMUCAT_ORACLE;
test('differential acceptance and diagnostic codes against the pinned EmuCat validator', {
  skip: !oracle && 'Set PCJS_EMUCAT_ORACLE to a separately prepared B1 validator module',
}, async t => {
  const { verifyPcx86Construction } = await import(pathToFileURL(oracle));
  for (const [name, d, code] of [
    ...positive.map(name => [name, fixture(name)]),
    ['64 KiB inventory variant', pc64()],
    ...negative.map(name => [name, fixture(name), 'structure']),
    ...invalidCases.map(([name, base, code, mutate]) => {
      const d = fixture(base);
      mutate(d);
      return [name, d, code];
    }),
  ]) await t.test(name, async () => {
    const actual = await verifyDefinition(d).then(() => null, error => error);
    const expected = await verifyPcx86Construction(d);
    assert.equal(actual === null, expected.ok);
    if (code) {
      const field = code === 'structure' ? 'category' : 'code';
      assert.equal(actual[field], code);
      assert(expected.errors.some(error => error[field] === code), JSON.stringify(expected.errors));
    }
  });
});
