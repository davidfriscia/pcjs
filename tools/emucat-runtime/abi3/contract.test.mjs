import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { requiredCapabilities, verifyDefinition } from '../construction/definition.mjs';
import { prepareConstruction, prepareTransferredConstruction, productionProfile } from '../construction/prepare.mjs';
import { generatedDefinitionSchema } from '../construction/schema-v2.mjs';
import { fixture, floppyMedium, generatedRequestFor, part, rehash, requestFor } from '../construction/test-data.mjs';
import { sha256 } from '../package-runtime.mjs';
import { manifestSchema, profileSchema, protocolSchema, wire } from './contract.mjs';
import { generatedNvramVideo } from './nvram.mjs';
import { rawNvramBindings, rawNvramCodec, rawNvramDigest } from './raw-nvram.mjs';
import { canonicalProfile, digestProfile, packAbi3, runtimeFiles, verifyRawBindings } from './package.mjs';
import { matchWire } from './validate.mjs';
import { verifyDirectory } from './verify.mjs';

const read = name => readFile(new URL(name, import.meta.url), 'utf8').then(JSON.parse);
const preview = process.env.PCJS_ABI3_TEST_DIR;

test('published schemas follow the live dispatcher and native capabilities', async () => {
  assert.deepEqual(await read('protocol.schema.json'), protocolSchema());
  assert.deepEqual(await read('profile.schema.json'), profileSchema());
  assert.deepEqual(await read('manifest.schema.json'), manifestSchema());
  assert.deepEqual(await read('../construction/fixtures/schema-v2.json'), generatedDefinitionSchema());
  const profile = productionProfile();
  assert.deepEqual(Object.keys(wire.commands).sort(),
    ['initialize', ...profile.operations, ...Object.keys(profile.conditionalOperations)].sort());
  assert.equal(wire.deadlines.nativeReadiness, profile.budgets.nativeReadinessMs);
  assert.deepEqual(profile.budgets.fontBytesPerUse, [2048, 4096, 8192]);
  assert.equal(digestProfile({ ogc: false }).sha256, '84b4a14f13772417559701f3ffe4fdd3ec166b3d00d8d6df8eb610b65facb1d6');
  assert.deepEqual(profile.parameters.hardDisk.shapes.COMPAQ[35], [966, 8, 34, 512]);
});

test('profile canonicalization sorts numeric keys lexically and omits only its own sha256', () => {
  const c = { sha256: 'removed', z: [{ sha256: 'retained', b: 1, a: 0 }, 'x'], a: { 2: 3, 10: 4 } };
  const expected = '{"a":{"10":4,"2":3},"z":[{"a":0,"b":1,"sha256":"retained"},"x"]}';
  assert.equal(canonicalProfile(c), expected);
  assert.equal(digestProfile().sha256, sha256(canonicalProfile(digestProfile())));
  assert.equal(digestProfile({ iso102: false }).sha256, '5a1a7589578f3c9777eb158fcd683287773b4d4a2a0e8d53687e2c1004df9da0');
  c.z.reverse();
  assert.notEqual(canonicalProfile(c), expected);
});

test('adapter fixtures materialize the exact v1 request and pin the same profile', async () => {
  const vectors = await read('fixtures.json');
  assert(matchWire(wire.envelopes.connect, vectors.pairing));
  assert(matchWire(wire.envelopes.ready, vectors.ready));
  assert.equal(vectors.pairing.profileSha256, digestProfile({ legacy: true }).sha256);
  assert.equal(canonicalProfile(vectors.canonicalTestVector.profile), vectors.canonicalTestVector.canonical);
  assert.equal(sha256(vectors.canonicalTestVector.canonical), vectors.canonicalTestVector.sha256);
  assert(matchWire(wire.envelopes.request, vectors.transportStatusRequest));
  assert(matchWire(wire.commands.status.result, vectors.transportStatusReply.result));
  assert(matchWire(wire.error, vectors.busyCaptureReply.error));
  assert(matchWire(wire.commands.capture.result, vectors.emptyCaptureReply.result));
  for (const [name, value] of Object.entries(vectors.postInitializePayloads)) assert(matchWire(wire.commands[name].payload, value));
  const { definitionFixture, definitionDigest, media, firmware } = vectors.initializeExample;
  const definition = await read(definitionFixture);
  assert.equal(definition.digest, definitionDigest);
  const assets = firmware.map(({ bufferFixture, ...asset }) => {
    const bytes = new Uint8Array(asset.decoded.bytes);
    if (bufferFixture === 'reset-loop') bytes.set([0xeb, 0xfe], bytes.length - 16);
    else assert.equal(bufferFixture, 'zero');
    return { ...asset, buffer: bytes.buffer };
  });
  const request = { definition, firmware: assets, media };
  assert(matchWire(wire.commands.initialize.payload, request));
  await prepareTransferredConstruction(request);
});

test('ABI 3 admits verified normalized uses only with a v2 definition', async () => {
  const legacy = requestFor(fixture('ibm-pc-5150'));
  const generated = generatedRequestFor(legacy);
  const shape = wire.commands.initialize.payload;
  assert(matchWire(shape, generated));
  assert(matchWire(shape, legacy));
  assert(!matchWire(shape, { ...generated, firmware: legacy.firmware }));
  assert(!matchWire(shape, { ...legacy, firmware: generated.firmware }));
  await assert.rejects(prepareTransferredConstruction({ ...generated, firmware: legacy.firmware }), { code: 'asset-integrity' });
  await assert.rejects(prepareTransferredConstruction({ ...legacy, firmware: generated.firmware }), { code: 'asset-integrity' });
  await assert.rejects(prepareConstruction(generated), { code: 'schema_version' });
  const row = generated.firmware[0];
  row.originalSha256 = 'a'.repeat(64);
  assert.equal((await prepareTransferredConstruction(generated)).buffers.get(row.use), row.buffer);
  row.assetId = 'synthetic-bios';
  await assert.rejects(prepareTransferredConstruction(generated), { code: 'asset-integrity' });
});

test('v2 independently verifies profile constraints and decoded firmware transferred to the runtime', async () => {
  const generated = generatedRequestFor(requestFor(fixture('ibm-pc-5150')));
  const row = generated.firmware[0];
  const original = row.decoded;
  row.decoded = { ...original, sha256: '0'.repeat(64) };
  await assert.rejects(prepareTransferredConstruction(generated), { code: 'asset-integrity' });
  row.decoded = original;
  new Uint8Array(row.buffer)[0] ^= 1;
  await assert.rejects(prepareTransferredConstruction(generated), { code: 'asset-integrity' });
  part(generated.definition, 'cpu').hz = 123;
  generated.definition = rehash(generated.definition);
  await assert.rejects(prepareTransferredConstruction(generated), { code: 'capability-unavailable' });
  const oversized = generatedRequestFor(requestFor(fixture('deskpro-386')));
  const extended = oversized.definition.components.find(component => component.role === 'extended');
  oversized.definition.components.push({ ...extended, id: 'extraRam', address: 0x10000000, length: 32 * 1024 ** 2 });
  oversized.definition = rehash(oversized.definition);
  await verifyDefinition(oversized.definition);
  await assert.rejects(prepareTransferredConstruction(oversized), { code: 'capability-unavailable' });
});

test('requires exact media shapes on both ABI 3 commands, including single-sided disks', async () => {
  const media = { 180: [160, 180], 360: [160, 180, 320, 360], 1200: [360, 720, 1200], 1440: [360, 720, 1200, 1440] };
  const { parameters } = productionProfile();
  assert.deepEqual(parameters.floppy.driveMediaKiB, media);
  assert.deepEqual(profileSchema().properties.parameters.enum,
    [productionProfile({ legacy: true }).parameters, productionProfile({ iso102: false }).parameters,
      productionProfile({ shortFloppies: false }).parameters, productionProfile({ ogc: false }).parameters, parameters]);
  for (const [drive, supported] of Object.entries(media)) {
    const request = drive === '180' ? generatedRequestFor(requestFor(fixture('ibm-pc-5150'))) :
      requestFor(fixture('deskpro-386'));
    const definition = request.definition;
    part(definition, 'fdc').slots[0].capacityKiB = Number(drive);
    request.definition = rehash(definition);
    for (const capacity of [160, 180, 320, 360, 720, 1200, 1440]) {
      const medium = request.media.floppies[0] = floppyMedium(definition, 'A', capacity);
      const listed = parameters.floppy.mediaKiB.includes(capacity);
      assert.equal(matchWire(wire.commands.initialize.payload, request), listed);
      assert.equal(matchWire(wire.commands.exchange.payload, { controller: medium.controller, slot: 'A', medium }), listed);
      if (supported.includes(capacity)) {
        const plan = await prepareTransferredConstruction(request);
        assert.equal(plan.floppies[0].capacity, capacity);
        assert.deepEqual(plan.floppies[0].chs, parameters.floppy.shapes[capacity]);
      } else {
        await assert.rejects(prepareTransferredConstruction(request), { code: 'media-geometry' });
      }
    }
  }
  const request = requestFor(fixture('deskpro-386'));
  const medium = request.media.floppies[0] = floppyMedium(request.definition, 'A', 720);
  medium.chs = [40, 2, 18, 512]; // Same bytes, different shape.
  await assert.rejects(prepareTransferredConstruction(request), { code: 'media-geometry' });
  medium.chs = [80, 2, 9, 512];
  medium.bytes = new ArrayBuffer(737_279);
  await assert.rejects(prepareTransferredConstruction(request), { code: 'media-geometry' });
});

test('ISO 102 is available to ABI 3 on the reviewed 32-bit construction path only', async () => {
  const iso = name => {
    const definition = fixture(name);
    part(definition, 'keyboard').model = 'iso102';
    definition.capabilities = requiredCapabilities(definition.components);
    return requestFor(rehash(definition));
  };
  const request = iso('deskpro-386');
  assert.equal(part((await prepareTransferredConstruction(request)).definition, 'keyboard').model, 'iso102');
  await assert.rejects(prepareTransferredConstruction(iso('ibm-at-5170')), { code: 'capability-unavailable' });
  await assert.rejects(prepareConstruction(request), { code: 'capability-unavailable' });
});

test('wire shape rejects invalid binary and mixed success/error responses', () => {
  const shape = wire.commands.screenshot.result;
  assert(matchWire(shape, { display: 'video', png: new Blob(['PNG'], { type: 'image/png' }) }));
  assert(!matchWire(shape, { display: 'video', png: new Blob(['PNG'], { type: 'text/plain' }) }));
  assert(!matchWire(shape, { display: 'video', png: new Blob([], { type: 'image/png' }) }));
  assert(!matchWire(wire.envelopes.success, { id: 1, session: '0'.repeat(32), ok: true, result: {}, error: {} }));
  assert(!matchWire(wire.commands.scan.payload, [0xe0, 0x1d, 0xe0]));
  assert(!matchWire(wire.commands.mouse.payload, { dx: 100, dy: 0, buttons: 4 }));
});

test('raw NVRAM wire is closed, v2-only and mutually exclusive with legacy capture failure shapes', async () => {
  const legacy = requestFor(fixture('ibm-at-5170'));
  const v2 = generatedRequestFor(legacy);
  const binding = { definitionDigest: v2.definition.digest, biosSha256: v2.firmware[0].decoded.sha256, deviceModel: '5170' };
  const capability = { codec: rawNvramCodec, bindings: [binding] };
  const record = { codec: rawNvramCodec, ...binding, definitionVersion: 2, byteLength: 47, payloadHex: 'a0'.repeat(47) };
  record.sha256 = await rawNvramDigest(record);
  assert.equal(record.sha256, sha256(JSON.stringify([rawNvramCodec, '5170', 2, binding.definitionDigest, binding.biosSha256,
    47, 'a0'.repeat(47)])));
  const semantic = { codec: 'pcx86-at-cmos-v1', definitionDigest: binding.definitionDigest, biosSha256: binding.biosSha256,
    value: 1, sha256: 'a'.repeat(64) };
  const init = wire.commands.initialize.payload;
  assert(matchWire(init, v2));
  assert(matchWire(init, { ...v2, nvramMode: rawNvramCodec }));
  assert(matchWire(init, { ...v2, nvramMode: rawNvramCodec, nvram: semantic }));
  assert(matchWire(init, { ...v2, nvramMode: rawNvramCodec, nvram: record }));
  assert(!matchWire(init, { ...legacy, nvramMode: rawNvramCodec }));
  assert(!matchWire(init, { ...v2, nvram: record }));
  for (const invalid of [null, { ...record, byteLength: 46 }, { ...record, payloadHex: 'AA'.repeat(47) },
    { ...record, payloadHex: 'aa'.repeat(46) + 'a\n' }, { ...record, payloadHex: 'aa'.repeat(48) },
    { ...record, offsets: [] }, { ...record, value: 1 }, { ...record, deviceModel: '5160' }])
    assert(!matchWire(init, { ...v2, nvramMode: rawNvramCodec, nvram: invalid }));
  const response = wire.commands.capture.result;
  const base = { state: 'disposed', exports: [] };
  for (const extension of [{}, { nvram: null }, { nvram: semantic }, { nvram: record },
    { nvramError: 'nvram-invalid' }, { nvramError: 'nvram-checksum' }, { nvramError: 'nvram-topology' }])
    assert(matchWire(response, { ...base, ...extension }));
  for (const extension of [{ nvramError: 'media-busy' }, { nvram: null, nvramError: 'nvram-invalid' },
    { nvram: record, nvramError: 'nvram-checksum' }])
    assert(!matchWire(response, { ...base, ...extension }));
  assert.doesNotThrow(() => verifyRawBindings(capability));
  for (const bindings of [[], [binding, { ...binding, deviceModel: 'deskpro386' }], [{ ...binding, extra: true }],
    Array.from({ length: 33 }, (_, i) => ({ ...binding, definitionDigest: i.toString(16).padStart(64, '0') }))])
    assert.throws(() => verifyRawBindings({ ...capability, bindings }));
});

test('private input rejects aliases across media descriptors; preserves receiver-owned buffers', async () => {
  const definition = fixture('ibm-pc-5150');
  const request = requestFor(definition);
  request.media.floppies = ['A', 'B'].map(slot => floppyMedium(definition, slot));
  const plan = await prepareTransferredConstruction(request);
  assert.equal(plan.buffers.get(request.firmware[0].use), request.firmware[0].buffer);
  assert.equal(plan.floppies[0].bytes, request.media.floppies[0].bytes);
  request.media.floppies[1].bytes = request.media.floppies[0].bytes;
  await assert.rejects(prepareTransferredConstruction(request), { code: 'media-geometry' });
  const buffer = request.firmware[0].buffer;
  structuredClone(buffer, { transfer: [buffer] });
  await assert.rejects(prepareTransferredConstruction(request), { code: 'asset-integrity' });
});

test('preview archive exactly matches the allowlist and authenticated extraction', {
  skip: !preview && 'Set PCJS_ABI3_TEST_DIR to the packaged ABI 3 integration preview',
}, async () => {
  const manifest = JSON.parse(await readFile(join(preview, 'manifest.json'), 'utf8'));
  const archive = await readFile(join(preview, `${manifest.release}.tar`));
  await assert.rejects(verifyDirectory(preview, '0'.repeat(64), archive.length));
  assert.deepEqual(await verifyDirectory(preview, sha256(archive), archive.length), manifest);
  const engine = await readFile(join(preview, 'pcx86.js'), 'utf8');
  assert.doesNotMatch(engine, /emuCatPCx86|pcjsGuestTest|sourceMappingURL=|new Function\s*\(|\beval\s*\(/);
});

test('packaged generated NVRAM video is additive, strict and tied to the v2 codec', {
  skip: !preview && 'Set PCJS_ABI3_TEST_DIR to the packaged ABI 3 candidate',
}, async () => {
  const manifest = await readFile(join(preview, 'manifest.json'), 'utf8').then(JSON.parse);
  const files = Object.fromEntries(await Promise.all(runtimeFiles.map(async name => [name, await readFile(join(preview, name))])));
  assert.deepEqual(manifest.generatedNvramVideo, generatedNvramVideo);
  assert.deepEqual(manifest.generatedRawNvram, { codec: rawNvramCodec, bindings: rawNvramBindings });
  const { generatedNvramVideo: video, ...legacy } = manifest;
  assert.doesNotThrow(() => packAbi3(legacy, files));
  assert.doesNotThrow(() => packAbi3({ ...manifest, generatedNvramVideo: [video[0]] }, files));
  for (const invalid of [null, [video[0], video[1], video[0]], [{ ...video[0], model: 'cga' }],
    [{ ...video[0], optionRomSha256: video[0].optionRomSha256.toUpperCase() }], [{ model: 'ega' }],
    [{ ...video[0], extra: true }], [video[0], { ...video[1], model: 'ega' }]])
    assert.throws(() => packAbi3({ ...manifest, generatedNvramVideo: invalid }, files));
  for (const field of ['generatedNvram', 'nvramCodec']) {
    const invalid = { ...manifest };
    delete invalid[field];
    assert.throws(() => packAbi3(invalid, files));
  }
  assert.throws(() => packAbi3({ ...manifest, constructionVersions: [1] }, files));
});
