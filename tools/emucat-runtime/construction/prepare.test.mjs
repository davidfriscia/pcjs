import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requiredCapabilities } from './definition.mjs';
import { constructionProfile, prepareConstruction } from './prepare.mjs';
import { curated, fixture, floppyMedium, hardMedium, part, rehash, requestFor } from './test-data.mjs';

const at = () => curated(fixture('ibm-at-5170'), 'us101');
const xt = () => curated(fixture('ibm-xt-5160'));
const pc = () => curated(fixture('ibm-pc-5150'));

const assetCases = [
  ['missing firmware', r => r.firmware.pop()],
  ['unexpected firmware', r => r.firmware.push(r.firmware[0])],
  ['duplicate firmware', r => { r.firmware[1] = r.firmware[0]; }],
  ['unrecognized firmware use', r => { r.firmware[0].use = 'unexpected'; }],
  ['wrong decoded length', r => { r.firmware[0].buffer = new ArrayBuffer(16); }],
  ['wrong decoded digest', r => { r.firmware[0].decoded.sha256 = 'f'.repeat(64); }],
  ['wrong asset source path', r => { r.firmware[0].sourcePath = 'machines/pcx86/other.rom'; }],
  ['wrong asset source revision', r => { r.firmware[0].sourceRevision = 'a'.repeat(40); }],
  ['wrong asset format', r => { r.firmware[0].format = 'rom'; }],
  ['wrong asset consumer', r => { r.firmware[0].consumer = 'unknown'; }],
  ['invalid asset identity', r => { r.firmware[0].assetId = '../no'; }],
  ['unexpected URL descriptor field', r => { r.firmware[0].url = '/no'; }],
  ['invalid original digest', r => { r.firmware[0].originalSha256 = 'not-a-hash'; }],
  ['mismatched definition original digest', r => {
    r.definition.firmware[0].originalSha256 = 'a'.repeat(64);
    r.definition = rehash(r.definition);
  }],
  ['mismatched definition decoded digest', r => {
    r.definition.firmware[0].decoded = { ...r.firmware[0].decoded, sha256: 'b'.repeat(64) };
    r.definition = rehash(r.definition);
  }],
  ['shared firmware', r => { r.firmware[0].buffer = new SharedArrayBuffer(r.firmware[0].decoded.bytes); }],
  ['resizable firmware', r => {
    const n = r.firmware[0].decoded.bytes;
    r.firmware[0].buffer = new ArrayBuffer(n, { maxByteLength: n });
  }],
  ['detached firmware', r => { structuredClone(r.firmware[0].buffer, { transfer: [r.firmware[0].buffer] }); }],
];

for (const [name, change] of assetCases) test(`asset boundary rejects ${name}`, async () => {
  const r = requestFor(at());
  change(r);
  await assert.rejects(prepareConstruction(r), { category: 'asset', code: 'asset-integrity' });
});

const mediaCases = [
  ['hard disk in the second slot', (r, medium) => { r.media.hardDisks = [null, medium]; }],
  ['hard disk controller ID', (r, medium) => { medium.controller = 'other'; }],
  ['hard disk slot ID', (r, medium) => { medium.slot = 1; }],
  ['hard disk table', (r, medium) => { medium.table = 'COMPAQ'; }],
  ['hard disk type', (r, medium) => { medium.driveType = 10; }],
  ['equal-capacity hard disk CHS', (r, medium) => { medium.chs = [820, 3, 17, 512]; }],
  ['hard disk bytes', (r, medium) => { medium.bytes = new ArrayBuffer(16); }],
  ['hard disk shared bytes', (r, medium) => { medium.bytes = new SharedArrayBuffer(medium.bytes.byteLength); }],
  ['hard disk resizable bytes', (r, medium) => { medium.bytes = new ArrayBuffer(medium.bytes.byteLength,
    { maxByteLength: medium.bytes.byteLength }); }],
  ['hard disk absent slot row', r => { r.media.hardDisks.pop(); }],
  ['uncontrolled floppy slot', r => { r.media.floppies[0] = floppyMedium(r.definition, 'B'); }],
  ['duplicate floppy IDs', r => {
    r.media.floppies = [floppyMedium(r.definition), floppyMedium(r.definition, 'B')];
    r.media.floppies[1].id = r.media.floppies[0].id;
  }],
  ['equal-capacity RAW geometry header', r => {
    const medium = r.media.floppies[0] = floppyMedium(r.definition);
    const header = new DataView(medium.bytes);
    header.setUint32(0x199, 0x534a4350, true);
    header.setUint16(0x19e, 40, true);
    header.setUint8(0x1a0, 1);
    header.setUint8(0x1ac, 18);
  }],
];
for (const [name, change] of mediaCases) test(`media boundary rejects ${name}`, async () => {
  const r = requestFor(at());
  const medium = r.media.hardDisks[0] = hardMedium(r.definition);
  change(r, medium);
  await assert.rejects(prepareConstruction(r), { category: 'media', code: 'media-geometry' });
});

test('no controller is not an empty controller and admitted bytes are copied', async () => {
  const no = requestFor(pc());
  const empty = requestFor(xt());
  const selected = requestFor(at());
  selected.media.hardDisks[0] = hardMedium(selected.definition);
  selected.media.floppies[0] = floppyMedium(selected.definition);
  const [absent, blank, installed] = await Promise.all([no, empty, selected].map(prepareConstruction));
  assert.deepEqual(absent.hardDisks, []);
  assert.deepEqual(blank.hardDisks, [null, null]);
  assert.deepEqual(installed.hardDisks[0].chs, [615, 4, 17, 512]);
  assert.notEqual(installed.hardDisks[0].bytes, selected.media.hardDisks[0].bytes);
  assert.notEqual(installed.floppies[0].bytes, selected.media.floppies[0].bytes);
  assert.notEqual(installed.buffers.get(selected.firmware[0].use), selected.firmware[0].buffer);
  no.media.hardDisks = [null, null];
  await assert.rejects(prepareConstruction(no), { code: 'media-geometry' });
});

test('extended definitions retain the pinned digest and unsupported features fail closed', async () => {
  for (const name of ['ibm-pc-5150', 'ibm-xt-5160', 'ibm-at-5170', 'ibm-xt-ega', 'deskpro-386']) {
    const d = fixture(name);
    assert.equal((await prepareConstruction(requestFor(d))).definition.digest, d.digest);
  }
  const d = fixture('ibm-pc-5150');
  part(d, 'keyboard').model = 'us62';
  d.capabilities = requiredCapabilities(d.components);
  await assert.rejects(prepareConstruction(requestFor(rehash(d))),
    { code: 'capability-unavailable', message: /keyboard\.us62/ });
});

test('valid but unreviewed parameter combinations cannot bypass capability tokens', async () => {
  const d = at();
  part(d, 'hdc').slots[1].constraint = { type: 4, chs: [940, 8, 17, 512] };
  await assert.rejects(prepareConstruction(requestFor(rehash(d))), { code: 'capability-unavailable', component: part(d, 'hdc').id });
  part(d, 'cpu').hz = 7_500_000;
  await assert.rejects(prepareConstruction(requestFor(rehash(d))), { code: 'capability-unavailable', component: part(d, 'cpu').id });
  const early = pc();
  part(early, 'chipset').sw1 = '00001001';
  await assert.rejects(prepareConstruction(requestFor(rehash(early))), { code: 'capability-unavailable', component: 'chipset' });
  const profile = constructionProfile();
  profile.capabilities.pop();
  assert.notDeepEqual(constructionProfile().capabilities, profile.capabilities);
});

test('oversized sparse RAM is refused before any private media validation', async () => {
  const d = fixture('deskpro-386');
  d.components.push({ ...part(d, 'ram'), id: 'ramTooLarge', role: 'sparse', address: 0x90000000, length: 32 * 1024 * 1024 });
  d.capabilities = requiredCapabilities(d.components);
  await assert.rejects(prepareConstruction({ definition: rehash(d), firmware: [], media: null }),
    { code: 'capability-unavailable', component: 'ramTooLarge', message: /aggregate allocation budget/ });
});
