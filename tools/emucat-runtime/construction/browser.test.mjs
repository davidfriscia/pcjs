import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { diskGeometry, requiredCapabilities } from './definition.mjs';
import { checkCapabilities } from './prepare.mjs';
import { curated, fixture, floppyMedium, hardMedium, part, pc64, rehash, requestFor, sha } from './test-data.mjs';

const directory = process.env.PCJS_CONSTRUCTION_TEST_DIR;
const parity = fixture('b4-parity');
const bundleName = 'pcx86.js';

function program(request, bytes, highReset = false) {
  const bios = request.firmware.find(row => row.role === 'bios');
  const rom = new Uint8Array(bios.buffer);
  const biosAddress = request.definition.components.find(p => p.role === 'bios').address;
  assert.equal(biosAddress % 16, 0);
  rom.set(bytes);
  rom.set(highReset ? [0xe9, ...dword(13 - rom.length).slice(0, 2)] :
    [0xea, 0, 0, (biosAddress >> 4) & 0xff, biosAddress >> 12], rom.length - 16);
  bios.decoded.sha256 = bios.originalSha256 = sha(rom);
}

const dword = n => [n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24];
const zeroDS = [0x31, 0xc0, 0x8e, 0xd8];
const write8 = (address, byte) => [0x67, 0xc6, 0x05, ...dword(address), byte];
const compare8 = (address, byte) => [0x67, 0x80, 0x3d, ...dword(address), byte];
const write32 = (address, value) => [0x66, 0xc7, 0x06, address & 255, address >> 8, ...dword(value)];
const out8 = (port, byte) => [0xba, port & 255, port >> 8, 0xb0, byte, 0xee];
const assertEqual8 = [0x74, 0x02, 0xeb, 0xfe];
const spin = [0xeb, 0xfe];

function protected386(codeBase, setup = []) {
  const real = [
    ...zeroDS,
    ...write32(0x500, 0x06000017), ...write32(0x504, 0),
    ...write32(0x608, ((codeBase & 0xffff) << 16) | 0xffff),
    ...write32(0x60c, (codeBase & 0xff000000) | (codeBase >>> 16 & 255) | 0x00009a00),
    ...write32(0x610, 0x0000ffff), ...write32(0x614, 0x008f9200),
    ...setup,
    0x0f, 0x01, 0x16, 0x00, 0x05, // LGDT
    0x66, 0xb8, ...dword(1), 0x0f, 0x22, 0xc0, // CR0.PE
  ];
  const offset = 0x8000 + real.length + 5;
  return [...real, 0xea, offset & 255, offset >> 8, 8, 0, 0xb8, 0x10, 0, 0x8e, 0xd8];
}

function wire(request) {
  const raw = ({ bytes, ...row }) => ({ ...row, length: bytes.byteLength, marker: new Uint8Array(bytes)[128] });
  return {
    definition: request.definition,
    firmware: request.firmware.map(({ buffer, ...row }) => ({ ...row, bytes: Array.from(new Uint8Array(buffer)) })),
    media: {
      floppies: request.media.floppies.map(m => m && raw(m)),
      hardDisks: request.media.hardDisks.map(m => m && raw(m)),
    },
  };
}

test('Closure ADVANCED harness with real PCx86 components', {
  skip: !directory && 'Set PCJS_CONSTRUCTION_TEST_DIR to the unpackaged compiled harness',
  timeout: 120_000,
}, async t => {
  const bundle = await readFile(join(directory, bundleName));
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (req.url === `/${bundleName}`) {
      res.setHeader('Content-Type', 'application/javascript');
      return res.end(bundle);
    }
    if (req.url !== '/') return res.writeHead(404).end();
    res.setHeader('Content-Type', 'text/html');
    res.end(`<!doctype html><meta charset="utf-8"><p><a href="https://www.pcjs.org">PCjs</a> &copy; 2012-2026 ` +
      `<a href="https://github.com/jeffpar">Jeff Parsons</a></p><script src="/${bundleName}"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const browser = await chromium.launch(process.env.PCJS_CHROMIUM_PATH ? { executablePath: process.env.PCJS_CHROMIUM_PATH } : {});
  t.after(() => browser.close());
  const errors = [];
  async function newPage() {
    const page = await browser.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.evaluate(() => {
      window.harness = window.emuCatPCx86ConstructionHarness;
      window.request = ({ definition, firmware, media }) => {
        const inflate = ({ length, marker, ...rest }) => {
          const bytes = new Uint8Array(length);
          bytes[128] = marker;
          return { ...rest, bytes: bytes.buffer };
        };
        return { definition, firmware: firmware.map(({ bytes, ...row }) => ({
          ...row, decoded: { ...row.decoded }, buffer: Uint8Array.from(bytes).buffer })),
          media: { floppies: media.floppies.map(row => row && inflate(row)), hardDisks: media.hardDisks.map(row => row && inflate(row)) } };
      };
    });
    return page;
  }
  const page = await newPage();
  const profile = await page.evaluate(() => ({ profile: window.harness.profile(), legacy: 'emuCatPCx86' in window }));
  assert.equal(profile.legacy, false);
  assert.deepEqual(profile.profile.constructionVersions, [1]);
  assert.deepEqual(profile.profile.build, { COMPILED: true, DEBUG: false, MAXDEBUG: false, DEBUGGER: true,
    BACKTRACK: false, I386: true, PAGEBLOCKS: true, DESKPRO386: true, TYPEDARRAYS: true });

  for (const data of parity.cases) await t.test(`${data.vector}: native parameters, readiness, lifecycle and disposal`, async () => {
    const definition = curated(fixture(data.vector), data.b4Keyboard);
    const request = requestFor(definition);
    request.media.floppies[0] = floppyMedium(definition);
    const result = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      const request = window.request(input);
      const vm = await window.harness.initialize(request);
      const initial = await vm.command('status');
      const start = await vm.command('start');
      await vm.command('scan', [0x1e]);
      await vm.command('scan', [0xe0, 0x4d]);
      await vm.command('releaseAll');
      const image = (await vm.command('screenshot')).png;
      const pause = await vm.command('pause');
      const resume = await vm.command('resume');
      const reset = await vm.command('reset');
      const eject = await vm.command('exchange', { slot: 'A', medium: null });
      const insert = await vm.command('exchange', { slot: 'A', medium: request.media.floppies[0] });
      const stop = await vm.command('stop');
      const captured = await vm.command('capture');
      return { hardware: vm.effective, before, initial, cmos: [start.cmos, reset.cmos],
        running: [start.running, pause.running, resume.running, reset.running, stop.running],
        image: [image.type, image.size], ejected: eject.floppies, inserted: insert.floppies, capture: captured,
        after: window.harness.registrySize() };
    }, wire(request));
    const h = result.hardware;
    assert.equal(result.before, result.after);
    assert.deepEqual([h.cpu.model, h.cpu.hz, h.busWidth], data.cpu);
    assert.equal(h.cpu.running, false);
    assert.equal(result.initial.state, 'ready');
    assert.equal(result.initial.running, false);
    assert.equal(result.initial.floppies[0].id, 'synthetic-floppy-a');
    assert.deepEqual(h.memory.map(mem => [mem.address, mem.bytes, mem.allocated]), data.ram.map(([a, b]) => [a, b, false]));
    assert.deepEqual([h.video.model, h.video.memoryBytes, h.video.width, h.video.height], data.video.slice(0, 4));
    assert.deepEqual(h.video.fontOffsets, parity.shared.fontOffsets);
    assert.equal(h.keyboard, data.b4Keyboard);
    assert.equal(h.chipset.speaker, parity.shared.b4Speaker);
    assert.deepEqual(h.floppy.slots.map(s => s.capacityKiB), data.floppy);
    assert.deepEqual(h.floppy.selected, [{ id: 'synthetic-floppy-a', chs: [40, 2, 9, 512], readOnly: true }, null]);
    assert.deepEqual(h.roms, data.roms);
    assert.deepEqual(h.components.map(({ id, type }) => [id, type]), definition.components.map(({ id, type }) => [id, type]));
    assert.deepEqual(h.components.map(({ id, type, localId }) => localId.replace(`${h.namespace}.`, '')),
      definition.components.map(({ id, type }) => type === 'bus' ? 'bus' : `part-${id}`));
    assert.deepEqual(h.registrationOrder.filter(id => id.includes('.part-')),
      ['cpu', 'chipset'].map(type => h.components.find(row => row.type === type).localId)
        .concat(h.components.filter(row => !['bus', 'cpu', 'chipset'].includes(row.type)).map(row => row.localId)));
    if (data.disk) {
      assert.deepEqual([h.hardDisk.table, h.hardDisk.interface], [data.disk.table, data.disk.interface]);
      assert.deepEqual(h.hardDisk.slots.map(s => s.selected), [null, null]);
    } else assert.equal(h.hardDisk, null);
    assert.deepEqual(result.running, [true, false, true, true, false]);
    const cmos = data.disk?.table === 'AT' ? { floppyTypes: 0x22, hardDiskTypes: 0, baseKiB: 640, extendedKiB: 384 } : null;
    assert.deepEqual(result.cmos, [cmos, cmos]);
    assert.equal(result.image[0], 'image/png');
    assert(result.image[1] > 0);
    assert.deepEqual(result.ejected, [null, null]);
    assert.equal(result.inserted[0].id, 'synthetic-floppy-a');
    assert.deepEqual(result.capture, { state: 'disposed', exports: [] });
  });

  for (const data of parity.cases.filter(row => row.disk)) await t.test(`${data.disk.table}: exact mounted geometry and stopped capture`, async () => {
    const request = requestFor(curated(fixture(data.vector), data.nativeKeyboard));
    const medium = request.media.hardDisks[0] = hardMedium(request.definition);
    new Uint8Array(medium.bytes)[128] = 42;
    const result = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      const vm = await window.harness.initialize(window.request(input));
      await vm.command('start');
      const runningRefusal = await vm.command('capture').then(() => null, e => e.code);
      await vm.command('stop');
      const captured = await vm.command('capture');
      return { hardware: vm.effective, runningRefusal, state: captured.state, exports: captured.exports,
        bytes: captured.image.byteLength, marker: new Uint8Array(captured.image)[128], before,
        after: window.harness.registrySize() };
    }, wire(request));
    assert.equal(result.hardware.keyboard, data.nativeKeyboard);
    assert.deepEqual(result.hardware.hardDisk.slots[0].selected,
      { id: medium.id, type: data.disk.type, chs: data.disk.chs });
    assert.equal(result.hardware.hardDisk.slots[1].selected, null);
    assert.equal(result.runningRefusal, 'invalid-state');
    assert.equal(result.state, 'disposed');
    assert.equal(result.marker, 42);
    assert.equal(result.bytes, medium.bytes.byteLength);
    assert.deepEqual(result.exports, []);
    assert.equal(result.before, result.after);
  });

  await t.test('invalid inputs allocate no components and a partial native registration is unwound', async () => {
    const request = requestFor(curated(fixture('ibm-at-5170')));
    const result = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      async function reject(request) {
        try {
          const vm = await window.harness.initialize(request);
          await vm.command('dispose');
          throw Error('Unexpected successful construction');
        } catch (e) {
          return [e.code, window.harness.registrySize()];
        }
      }
      const invalid = window.request(input);
      invalid.firmware[0].decoded.sha256 = 'a'.repeat(64);
      const bad = await reject(invalid);
      const getContext = HTMLCanvasElement.prototype.getContext;
      let inConstruction;
      HTMLCanvasElement.prototype.getContext = function() {
        inConstruction = window.harness.registrySize();
        return null;
      };
      let failed;
      try { failed = await reject(window.request(input)); }
      finally { HTMLCanvasElement.prototype.getContext = getContext; }
      const vm = await window.harness.initialize(window.request(input));
      await vm.command('dispose');
      const stale = await vm.command('status').then(() => null, e => e.code);
      return { before, bad, failed, inConstruction, after: window.harness.registrySize(), stale };
    }, wire(request));
    assert.deepEqual(result.bad, ['asset-integrity', result.before]);
    assert.deepEqual(result.failed, ['display-unavailable', result.before]);
    assert(result.inConstruction > result.before);
    assert.equal(result.after, result.before);
    assert.equal(result.stale, 'invalid-state');
  });

  await t.test('64 KiB variant and distinct documents run without shared registrations or selectors', async () => {
    const second = await newPage();
    const d = curated(pc64());
    const start = (p, request) => p.evaluate(async input => {
      window.vm = await window.harness.initialize(window.request(input));
      const error = await window.harness.initialize(window.request(input)).then(() => null, e => e.code);
      await window.vm.command('start');
      return { hardware: window.vm.effective, error, active: window.harness.registrySize() };
    }, wire(request));
    const [variant, standard] = await Promise.all([start(page, requestFor(d)),
      start(second, requestFor(curated(fixture('ibm-pc-5150'))))]);
    try {
      assert.equal(variant.hardware.memory[0].bytes, 65536);
      assert.equal(standard.hardware.memory[0].bytes, 262144);
      assert.notEqual(variant.hardware.namespace, standard.hardware.namespace);
      assert.equal(variant.error, 'instance-in-use');
      assert.equal(standard.error, 'instance-in-use');
      assert(variant.active > 0 && standard.active > 0);
      assert.equal(part(d, 'ram').biosTest, true);
    } finally {
      await Promise.all([page, second].map(p => p.evaluate(() => window.vm.command('dispose'))));
      await second.close();
    }
  });

  await t.test('an incomplete AT PIO sector write returns no capture bytes and blocks reset', async () => {
    const request = requestFor(curated(fixture('ibm-at-5170')));
    request.media.hardDisks[0] = hardMedium(request.definition);
    const bios = request.firmware.find(row => row.role === 'bios');
    const rom = new Uint8Array(bios.buffer);
    rom.set([0xea, 0, 0, 0, 0xf0], 0xfff0);
    rom.set([0xba, 0xf2, 1, 0xb0, 1, 0xee, 0x42, 0xee, 0x42, 0x30, 0xc0, 0xee, 0x42, 0xee, 0x42,
      0xb0, 0xa0, 0xee, 0x42, 0xb0, 0x30, 0xee, 0xba, 0xf0, 1, 0xb8, 0x34, 0x12, 0xef, 0xeb, 0xfe]);
    bios.decoded.sha256 = bios.originalSha256 = sha(rom);
    const result = await page.evaluate(async input => {
      const vm = await window.harness.initialize(window.request(input));
      try {
        await vm.command('start');
        let progress = await vm.command('status');
        for (let i = 0; i < 50 && !progress.generation; i++) {
          await new Promise(resolve => setTimeout(resolve, 20));
          progress = await vm.command('status');
        }
        await vm.command('stop');
        return { reset: await vm.command('reset').then(() => null, e => e.message),
          captured: await vm.command('capture') };
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert.match(result.reset, /interrupt a disk command/);
    assert.equal(result.captured.busy, true);
    assert(result.captured.generation > 0);
    assert.equal(result.captured.running, false);
    assert(!('image' in result.captured) && !('exports' in result.captured));
  });

  for (const count of [511, 255]) await t.test(`XT DMA ${count === 511 ? 'complete' : 'aborted'} write`, async () => {
    const request = requestFor(curated(fixture('ibm-xt-5160')));
    request.media.hardDisks[0] = hardMedium(request.definition);
    const bios = request.firmware.find(row => row.role === 'bios');
    const rom = new Uint8Array(bios.buffer);
    rom.set([0xea, 0, 0, 0, 0xfe], 0x1ff0);
    // Program channel 3 with a complete or short count, then issue XTC WRITE DATA.
    rom.set([0x30, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0x00, 0x10, 0x42,
      0xe6, 0x0c, 0xe6, 0x06, 0xb0, 0x10, 0xe6, 0x06,
      0xb0, count & 0xff, 0xe6, 0x07, 0xb0, count >> 8, 0xe6, 0x07,
      0x30, 0xc0, 0xe6, 0x82, 0xb0, 0x4b, 0xe6, 0x0b, 0xb0, 0x03, 0xe6, 0x0a,
      0xba, 0x22, 0x03, 0x30, 0xc0, 0xee, 0xba, 0x20, 0x03, 0xb0, 0x0a, 0xee,
      0x30, 0xc0, 0xee, 0xee, 0xee, 0xb0, 0x01, 0xee, 0x30, 0xc0, 0xee,
      0x42, 0xec, 0xa8, 0x20, 0x74, 0xfb, 0x4a, 0xec, 0xeb, 0xfe]);
    bios.decoded.sha256 = bios.originalSha256 = sha(rom);
    const result = await page.evaluate(async input => {
      const vm = await window.harness.initialize(window.request(input));
      try {
        await vm.command('start');
        let progress = await vm.command('status');
        for (let i = 0; i < 50 && (!progress.generation || progress.busy); i++) {
          await new Promise(resolve => setTimeout(resolve, 20));
          progress = await vm.command('status');
        }
        await vm.command('stop');
        const capture = await vm.command('capture').then(
          value => [value.state, value.image && new Uint8Array(value.image)[0]], e => [e.code]);
        return { progress, capture };
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert(result.progress.generation > 0);
    assert.equal(result.progress.busy, false);
    assert.equal(result.progress.aborted, count === 255);
    assert.deepEqual(result.capture, count === 255 ? ['capture-unstable'] : ['disposed', 0x42]);
  });

  for (const fixedDisk of [false, true]) await t.test(fixedDisk ?
    'Stopped capture returns the changed floppy and primary HDD together' :
    'FDC DMA write exports exact bytes and a refused replacement leaves the old medium', async () => {
    const request = requestFor(curated(fixture(fixedDisk ? 'ibm-xt-5160' : 'ibm-pc-5150')));
    request.media.floppies[0] = { ...floppyMedium(request.definition), readOnly: false };
    if (fixedDisk) {
      request.media.hardDisks[0] = hardMedium(request.definition);
      new Uint8Array(request.media.hardDisks[0].bytes)[128] = 0x76;
    }
    // Channel 2 sends one sector from DS:1000; drain the seven-byte FDC result.
    program(request, [0x30, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0, 0x10, 0x42,
      0xe6, 0x0c, 0xe6, 0x04, 0xb0, 0x10, 0xe6, 0x04,
      0xb0, 0xff, 0xe6, 0x05, 0xb0, 1, 0xe6, 0x05,
      0x30, 0xc0, 0xe6, 0x81, 0xb0, 0x4a, 0xe6, 0x0b, 0xb0, 2, 0xe6, 0x0a,
      0xba, 0xf2, 3, 0xb0, 0x1c, 0xee, 0xba, 0xf5, 3,
      ...[0x45, 0, 0, 0, 1, 2, 1, 0x2a, 0xff].flatMap(value => [0xb0, value, 0xee]),
      0xba, 0xf4, 3, 0xec, 0x24, 0xc0, 0x3c, 0xc0, 0x75, 0xf9,
      0x42, ...Array(7).fill(0xec), 0xeb, 0xfe]);
    const result = await page.evaluate(async input => {
      const request = window.request(input);
      const vm = await window.harness.initialize(request);
      try {
        await vm.command('start');
        let progress = await vm.command('status');
        for (let i = 0; i < 50 && (!progress.floppies[0].changed || progress.busy); i++) {
          await new Promise(resolve => setTimeout(resolve, 20));
          progress = await vm.command('status');
        }
        await vm.command('stop');
        const medium = { ...request.media.floppies[0], bytes: new ArrayBuffer(16) };
        const refusal = await vm.command('exchange', { slot: 'A', medium }).then(() => null, e => e.code);
        const preserved = await vm.command('status');
        const result = await vm.command('capture');
        return { progress, refusal, preserved, state: result.state,
          hard: result.image && [result.image.byteLength, new Uint8Array(result.image)[128]],
          exports: result.exports?.map(({ id, image }) =>
          [id, image.byteLength, new Uint8Array(image)[0]]) };
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert.equal(result.progress.busy, false);
    assert.equal(result.progress.floppies[0].changed, true);
    assert.equal(result.refusal, 'media-geometry');
    assert.equal(result.preserved.floppies[0].id, 'synthetic-floppy-a');
    assert.equal(result.state, 'disposed');
    assert.deepEqual(result.hard, fixedDisk ? [request.media.hardDisks[0].bytes.byteLength, 0x76] : undefined);
    assert.deepEqual(result.exports, [['synthetic-floppy-a', 368640, 0x42]]);
  });

  await t.test('compiled parameter alternatives: 6 MHz AT, 2 KiB CGA ROM and 1200 KiB floppy', async () => {
    const d = curated(fixture('ibm-at-5170'));
    part(d, 'cpu').hz = 6_000_000;
    part(d, 'video').font.layout = 'cga-2k';
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    request.media.floppies[0] = floppyMedium(d, 'A', 1200);
    const h = await page.evaluate(async input => {
      const vm = await window.harness.initialize(window.request(input));
      await vm.command('start');
      await vm.command('dispose');
      return vm.effective;
    }, wire(request));
    assert.equal(h.cpu.hz, 6_000_000);
    assert.deepEqual(h.video.fontOffsets, [0]);
    assert.deepEqual(h.floppy.selected[0].chs, [80, 2, 15, 512]);
  });

  for (const [name, adapter, memory, offsets] of [
    ['ibm-xt-ega', 4, 131072, [0x3160, 0x2230]],
    ['deskpro-386', 8, 262144, [0x378d, 0x3f8d, 0x4eba]],
  ]) await t.test(`${name}: original definition, native video ROM route and peripheral wiring`, async () => {
    const d = fixture(name);
    const result = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      const vm = await window.harness.initialize(window.request(input));
      const start = await vm.command('start');
      const display = await vm.command('display');
      const png = (await vm.command('screenshot')).png;
      const reset = await vm.command('reset');
      await vm.command('dispose');
      return { hardware: vm.effective, start, reset, display: [display.id, display.mode, display.width, display.height],
        image: [png.type, png.size], clean: before === window.harness.registrySize() };
    }, wire(requestFor(d)));
    assert(result.clean);
    assert.equal(result.hardware.chipset.speaker, true);
    assert.equal(result.hardware.cpu.model, part(d, 'cpu').model);
    assert.deepEqual(result.hardware.peripherals.map(p => p.port ?? p.serial),
      [0x3f8, 0x2f8, part(d, 'mouse').serial]);
    assert.deepEqual(result.hardware.displays[0].fontOffsets, offsets);
    assert.equal(result.hardware.displays[0].irq, 2);
    assert.equal(result.hardware.displays[0].memoryBytes, memory);
    assert.equal(result.start.displays[0].adapter, adapter);
    assert.equal(result.start.displays[0].address, 0xb8000);
    assert(result.start.displays[0].apertureBytes > 0);
    assert.equal(result.reset.running, true);
    assert.equal(result.display[0], part(d, 'video').id);
    assert(result.display[2] > 0 && result.display[3] > 0);
    assert.equal(result.image[0], 'image/png');
    assert(result.image[1] > 0);
  });

  for (const [memory, switches, irq] of [[65536, '0001', null], [262144, '0010', 2]]) {
    await t.test(`EGA ${memory}: native switches, IRQ configuration and guest aperture selection`, async () => {
      const d = fixture('ibm-xt-ega');
      Object.assign(part(d, 'video'), { memoryBytes: memory, switches, irq });
      const request = requestFor(rehash(d));
      program(request, [...out8(0x3c2, 0x03), ...out8(0x3ce, 6), ...out8(0x3cf, 4), ...spin]);
      const result = await page.evaluate(async input => {
        const vm = await window.harness.initialize(window.request(input));
        try {
          await vm.command('start');
          let display;
          for (let i = 0; i < 40; i++) {
            display = (await vm.command('status')).displays[0];
            if (display.address === 0xa0000) break;
            await new Promise(resolve => setTimeout(resolve, 15));
          }
          return [vm.effective.displays[0], display];
        } finally {
          await vm.command('dispose');
        }
      }, wire(request));
      assert.deepEqual([result[0].memoryBytes, result[0].switches, result[0].irq],
        [memory, switches === '0001' ? 7 : 11, irq]);
      assert.deepEqual([result[1].address, result[1].apertureBytes], [0xa0000, memory / 4]);
    });
  }

  await t.test('80386 unsigned reset alias, sparse RAM and cold COMPAQ shadow transitions', async () => {
    const d = fixture('deskpro-386');
    d.components.push({ ...part(d, 'ram'), id: 'ramSparse', role: 'sparse', address: 0x90000000, length: 4096 });
    const ramTotal = d.components.filter(p => p.type === 'ram').reduce((n, p) => n + p.length, 0);
    d.components.push({ ...part(d, 'ram'), id: 'ramBudget', role: 'sparse', address: 0x91000000,
      length: 32 * 1024 * 1024 - ramTotal });
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    program(request, [
      ...protected386(0xffff0000), ...write8(0x417, 0x10),
      ...compare8(0xe0000, 0xff), ...assertEqual8,
      ...compare8(0x90001000, 0xff), ...assertEqual8,
      ...write8(0x90000000, 0xa5), ...write8(0x90000fff, 0xb6),
      ...compare8(0x90000000, 0xa5), ...assertEqual8, ...compare8(0x90000fff, 0xb6), ...assertEqual8,
      ...write8(0x417, 0x20),
      ...write8(0xfc0000, 0xc7), ...compare8(0xfc0000, 0xc7), ...assertEqual8,
      ...write8(0xfe0000, 0xd8), ...write8(0x80c00000, 0xfe),
      ...compare8(0xe0000, 0xd8), ...assertEqual8,
      ...write8(0x417, 0x30),
      ...write8(0xe0000, 0xe9), ...compare8(0xfe0000, 0xe9), ...assertEqual8,
      ...write8(0x80c00000, 0xfc), ...write8(0xe0000, 0x0a),
      ...compare8(0xe0000, 0xe9), ...assertEqual8,
      ...write8(0x417, 0x70), ...spin,
    ], true);
    const out = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      const vm = await window.harness.initialize(window.request(input));
      try {
        async function check() {
          for (let i = 0; i < 40; i++) {
            if ((await vm.command('status')).leds === 7) return true;
            await new Promise(resolve => setTimeout(resolve, 15));
          }
          return false;
        }
        const start = await vm.command('start');
        const first = await check();
        await vm.command('reset');
        await new Promise(resolve => setTimeout(resolve, 40));
        const second = await check();
        return { start, first, second, last: (await vm.command('status')).leds, memory: vm.effective.memory };
      } finally {
        await vm.command('dispose');
        if (before !== window.harness.registrySize()) throw Error('Native components retained after disposal.');
      }
    }, wire(request));
    assert.equal(out.start.cmos.extendedKiB, (32 * 1024 - 640 - 384));
    assert(out.memory.some(row => row.address === 0x90000000 && row.bytes === 4096));
    assert(out.first && out.second, JSON.stringify(out));
  });

  await t.test('native UART mouse packets, parallel I/O and speaker context disposal', async () => {
    const d = fixture('ibm-at-5170');
    d.components.push({ id: 'lpt2', sourcePath: d.source.root, type: 'parallel', adapter: 3 });
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    const in8 = port => [0xba, port & 255, port >> 8, 0xec];
    const uart = expected => [0xba, 0xfd, 3, 0xec, 0xa8, 1, 0x74, 0xfb, ...in8(0x3f8),
      0x3c, expected, ...assertEqual8];
    program(request, [
      ...zeroDS,
      ...out8(0x278, 0x5a), ...in8(0x278), 0x3c, 0x5a, ...assertEqual8,
      ...out8(0x43, 0xb6), ...out8(0x42, 0xa9), ...out8(0x42, 0x04), ...out8(0x61, 3),
      ...out8(0x3fc, 0x0b), ...uart(0x4d), ...uart(0x4d),
      0xc6, 0x06, 0x17, 0x04, 0x30,
      ...uart(0x40), ...uart(5), ...uart(6),
      0xc6, 0x06, 0x17, 0x04, 0x70, ...spin,
    ]);
    const result = await page.evaluate(async input => {
      const close = AudioContext.prototype.close;
      let closed = 0;
      AudioContext.prototype.close = function() {
        closed++;
        return close.call(this);
      };
      let vm;
      const before = window.harness.registrySize();
      async function waitFor(value) {
        for (let i = 0; i < 40; i++) {
          const last = (await vm.command('status')).leds;
          if (last === value) return last;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        return (await vm.command('status')).leds;
      }
      try {
        vm = await window.harness.initialize(window.request(input));
        const inactive = await vm.command('mouse', [5, 6, 0]).then(() => null, error => error.code);
        await vm.command('start');
        const identified = await waitFor(3);
        const moved = await vm.command('mouse', [5, 6, 0]).then(() => true, error => error.code);
        const packet = await waitFor(7);
        let backpressure;
        for (let i = 0; i < 24 && !backpressure; i++) {
          backpressure = await vm.command('mouse', [0, 0, i % 2 ? 0 : 3]).then(() => null, error => error.code);
        }
        await vm.command('releaseAll');
        await vm.command('dispose');
        return [inactive, identified, moved, packet, backpressure, closed, before === window.harness.registrySize()];
      } finally {
        await vm?.command('dispose');
        AudioContext.prototype.close = close;
      }
    }, wire(request));
    assert.deepEqual(result, ['invalid-state', 3, true, 7, 'input-backpressure', 1, true]);
  });

  await t.test('80386 paging maps a linear address to separate high physical RAM', async () => {
    const d = fixture('deskpro-386');
    d.components.push({ ...part(d, 'ram'), id: 'ramPaged', role: 'sparse', address: 0x90000000, length: 4096 });
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    const setup = protected386(0xf0000, [
      ...write32(0x1000, 0x2003), ...write32(0x1004, 0x3003),
      ...write32(0x2000, 3), ...write32(0x23e0, 0xf8003), ...write32(0x3000, 0x90000003),
    ]);
    program(request, [
      ...setup, ...write8(0x90000000, 0x5a), ...write8(0x417, 0x10),
      0x66, 0xb8, ...dword(0x1000), 0x0f, 0x22, 0xd8, // CR3
      0x66, 0xb8, ...dword(0x80000001), 0x0f, 0x22, 0xc0, // CR0.PG
      ...compare8(0x00400000, 0x5a), ...assertEqual8,
      ...write8(0x417, 0x60), ...spin,
    ]);
    const leds = await page.evaluate(async input => {
      const vm = await window.harness.initialize(window.request(input));
      try {
        await vm.command('start');
        let value;
        for (let i = 0; i < 40; i++) {
          value = (await vm.command('status')).leds;
          if (value === 6) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        return value;
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert.equal(leds, 6);
  });

  for (const [model, vram, monitor, dual] of [
    ['mda', 4096, 'mono', false], ['vdu', 4096, 'mono', false],
    ['vdu', 16384, 'color', false], ['mda', 4096, 'color', 'mono-first'], ['mda', 4096, 'color', 'color-first'],
  ]) await t.test(`${model} ${vram} ${dual || monitor}`, async () => {
    const d = curated(fixture('ibm-pc-5150'));
    const original = part(d, 'video');
    if (dual) {
      const id = 'videoMono', use = 'fw-videoMono';
      d.components.splice(d.components.indexOf(original) + (dual === 'color-first' ? 1 : 0), 0,
        { ...original, id, model, memoryBytes: vram, font: { ...original.font, firmware: use } });
      d.firmware.push({ ...d.firmware.find(row => row.id === original.font.firmware), id: use, consumer: id });
    } else {
      original.model = model;
      original.memoryBytes = vram;
    }
    if (monitor === 'mono') {
      const board = part(d, 'chipset');
      board.monitor = monitor;
      board.sw1 = board.sw1.slice(0, 4) + '00' + board.sw1.slice(6);
    }
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    if (dual) program(request, [
      ...zeroDS, ...out8(0x3b4, 0x0e), ...out8(0x3d4, 0x0f),
      0xba, 0xb4, 3, 0xec, 0x3c, 0x0e, ...assertEqual8,
      0xba, 0xd4, 3, 0xec, 0x3c, 0x0f, ...assertEqual8,
      0xc6, 0x06, 0x17, 0x04, 0x70, ...spin,
    ]);
    const out = await page.evaluate(async ({ input, dual }) => {
      const vm = await window.harness.initialize(window.request(input));
      const status = await vm.command('start');
      const implicit = await vm.command('display').then(() => null, error => error.code);
      let leds;
      if (dual) {
        for (let i = 0; i < 40; i++) {
          leds = (await vm.command('display', status.displays[0].id)).leds;
          if (leds === 7) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
      }
      const screenshots = [];
      for (const d of status.displays) {
        const result = await vm.command('screenshot', d.id);
        screenshots.push([result.display, result.png.size]);
      }
      await vm.command('dispose');
      return { displays: status.displays, screenshots, implicit, leds };
    }, { input: wire(request), dual });
    assert.deepEqual(out.displays.map(p => p.address), dual === 'mono-first' ? [0xb0000, 0xb8000] :
      dual === 'color-first' ? [0xb8000, 0xb0000] :
      [vram === 4096 ? 0xb0000 : 0xb8000]);
    assert.equal(out.implicit, dual ? 'invalid-input' : null);
    if (dual) assert.equal(out.leds, 7);
    assert.deepEqual(out.screenshots.map(([id]) => id), out.displays.map(row => row.id));
    assert(out.screenshots.every(([, size]) => size > 0));
  });

  for (const [base, type] of [
    ...[0, 1, 2].map(type => ['ibm-xt-5160', type]),
    ...[1, 4, 5, 10].map(type => ['ibm-at-5170', type]),
    ...[1, 2, 4, 5, 10, 25, 35].map(type => ['deskpro-386', type]),
  ])
    await t.test(`${base} native disk type ${type}: exact RAW import and capture`, async () => {
      const d = fixture(base);
      const table = part(d, 'hdc').table;
      const shape = diskGeometry(table, type);
      part(d, 'hdc').slots[0].constraint = { type, chs: shape };
      const maxSelected = table === 'COMPAQ' && type === 35;
      if (maxSelected) part(d, 'fdc').slots.forEach(slot => { slot.capacityKiB = 1440; });
      const request = requestFor(rehash(d));
      request.media.hardDisks[0] = hardMedium(d);
      if (maxSelected) request.media.floppies = ['A', 'B'].map(slot => floppyMedium(d, slot, 1440));
      new Uint8Array(request.media.hardDisks[0].bytes)[128] = 0x95;
      const result = await page.evaluate(async input => {
        const vm = await window.harness.initialize(window.request(input));
        await vm.command('start');
        await vm.command('stop');
        const { image } = await vm.command('capture');
        return [vm.effective.hardDisk.slots[0].selected.chs, image.byteLength, new Uint8Array(image)[128],
          vm.effective.floppy.selected.map(row => row?.chs ?? null)];
      }, wire(request));
      assert.deepEqual(result, [shape, request.media.hardDisks[0].bytes.byteLength, 0x95,
        maxSelected ? [[80, 2, 18, 512], [80, 2, 18, 512]] : [null, null]]);
    });

  for (const [name, capacity, slot, dor] of [
    ['ibm-pc-5150', 360, 'D', 0x8f], ['ibm-at-5170', 1440, 'A', 0x1c],
  ]) await t.test(`${slot}: ${capacity} KiB native DMA write, physical motor and exchange cleanup`, async () => {
    const d = fixture(name);
    const fdc = part(d, 'fdc');
    if (slot === 'D') {
      const board = part(d, 'chipset');
      board.sw1 = board.sw1.slice(0, 6) + '00';
      fdc.slots.push({ ...fdc.slots[0], id: 'C' }, { ...fdc.slots[0], id: 'D' });
    } else {
      fdc.slots[0].capacityKiB = 1440;
    }
    const request = requestFor(rehash(d));
    const index = fdc.slots.findIndex(row => row.id === slot);
    request.media.floppies[index] = { ...floppyMedium(d, slot, capacity), readOnly: false };
    program(request, [
      ...zeroDS, 0xc6, 0x06, 0, 0x10, 0x42,
      0xe6, 0x0c, 0xe6, 0x04, 0xb0, 0x10, 0xe6, 0x04,
      0xb0, 0xff, 0xe6, 0x05, 0xb0, 1, 0xe6, 0x05,
      0x30, 0xc0, 0xe6, 0x81, 0xb0, 0x4a, 0xe6, 0x0b, 0xb0, 2, 0xe6, 0x0a,
      ...out8(0x3f2, dor), 0xba, 0xf5, 3,
      ...[0x45, index, 0, 0, 1, 2, 1, 0x2a, 0xff].flatMap(value => [0xb0, value, 0xee]),
      0xba, 0xf4, 3, 0xec, 0x24, 0xc0, 0x3c, 0xc0, 0x75, 0xf9,
      0x42, ...Array(7).fill(0xec), ...spin,
    ]);
    const result = await page.evaluate(async ({ input, index, slot }) => {
      const request = window.request(input);
      const vm = await window.harness.initialize(request);
      try {
        await vm.command('start');
        let status;
        for (let i = 0; i < 50; i++) {
          status = await vm.command('status');
          if (status.floppies[index]?.changed && !status.busy) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        await vm.command('stop');
        const count = window.harness.registrySize();
        const ejected = await vm.command('exchange', { slot, medium: null });
        const exports = ejected.exports.map(row => [row.id, row.image.byteLength, new Uint8Array(row.image)[0]]);
        for (let i = 0; i < 3; i++) await vm.command('exchange', { slot, medium: request.media.floppies[index] });
        return { status, exports, count, after: window.harness.registrySize(), empty: ejected.floppies[index] };
      } finally {
        await vm.command('dispose');
      }
    }, { input: wire(request), index, slot });
    assert.equal(result.status.floppyMotors[index], true);
    assert.equal(result.status.busy, false);
    assert.equal(result.empty, null);
    assert.deepEqual(result.exports, [[`synthetic-floppy-${slot.toLowerCase()}`, capacity * 1024, 0x42]]);
    assert.equal(result.count, result.after);
  });

  for (const [board, model, hz, sw1, sw2, probe] of [
    ['att6300', 8086, 8_000_000, '01001000', '11111001',
      [0xe4, 0x66, 0x3c, 0xed, ...assertEqual8, 0xe4, 0x67, 0x3c, 0x60, ...assertEqual8]],
    ['mpc1600', 8088, 4_772_727, '01001001', '11110000',
      [0xb0, 4, 0xe6, 0x61, 0xe4, 0x62, 0x24, 0x0f, 0x3c, 0, ...assertEqual8]],
    ['z150', 8088, 4_772_727, '01001001', undefined,
      [0xb8, 0, 0xf0, 0x8e, 0xc0, 0x26, 0xc6, 0x06, 0xff, 0x3f, 0x37,
        0x26, 0xa0, 0xff, 0x3f, 0x3c, 0x37, ...assertEqual8]],
    ['5160', 80188, 4_772_727, '01000001', undefined,
      [0x8e, 0xd0, 0xbc, 0, 0x20, 0x6a, 0x2b, 0x58, 0x3c, 0x2b, ...assertEqual8]],
  ]) await t.test(`${board}/${model}: native DIP, sparse RAM or model-specific guest behavior`, async () => {
    const d = curated(fixture(model === 80188 ? 'ibm-xt-5160' : 'ibm-pc-5150'));
    Object.assign(part(d, 'cpu'), { model, hz });
    const chipset = part(d, 'chipset');
    Object.assign(chipset, { model: board, sw1, monitor: model === 80188 ? 'mono' : 'color' });
    if (sw2) chipset.sw2 = sw2;
    else delete chipset.sw2;
    if (model !== 80188) Object.assign(part(d, 'ram'), { length: 655360, allocation: 'fixed' });
    if (board === 'z150') d.components.push({ ...part(d, 'ram'), id: 'ramUpper', role: 'sparse',
      address: 0xf0000, length: 16384 });
    d.capabilities = requiredCapabilities(d.components);
    const request = requestFor(rehash(d));
    program(request, [...zeroDS, ...probe, 0xc6, 0x06, 0x17, 0x04, 0x70, ...spin]);
    const result = await page.evaluate(async input => {
      const vm = await window.harness.initialize(window.request(input));
      try {
        await vm.command('start');
        let leds;
        for (let i = 0; i < 40; i++) {
          leds = (await vm.command('display')).leds;
          if (leds === 7) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        return { leds, cpu: vm.effective.cpu, busWidth: vm.effective.busWidth };
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert.deepEqual(result, { leds: 7, cpu: { model, hz, running: false }, busWidth: 20 });
  });

  const inventory = process.env.PCJS_CONSTRUCTION_INVENTORY;
  if (inventory) {
    const { results } = JSON.parse(await readFile(inventory, 'utf8'));
    for (const { root, definition } of results) {
      if (!definition) continue;
      try {
        checkCapabilities(definition);
      } catch (error) {
        if (error.category !== 'capability') throw error;
        continue;
      }
      await t.test(`inventory: ${root}`, async () => {
        const result = await page.evaluate(async input => {
          const before = window.harness.registrySize();
          const vm = await window.harness.initialize(window.request(input));
          const status = await vm.command('start');
          await vm.command('dispose');
          return [status.running, before, window.harness.registrySize()];
        }, wire(requestFor(definition)));
        assert.deepEqual(result, [true, result[1], result[1]]);
      });
    }
  }

  await t.test('cancelling validation releases the document lease without registering components', async () => {
    const request = requestFor(curated(fixture('ibm-pc-5150')));
    const result = await page.evaluate(async input => {
      const before = window.harness.registrySize();
      const cancelled = window.harness.initialize(window.request(input)).then(() => null, e => e.code);
      window.harness.disposeActive();
      const fresh = await window.harness.initialize(window.request(input));
      await fresh.command('dispose');
      return [await cancelled, before, window.harness.registrySize()];
    }, wire(request));
    assert.deepEqual(result, ['device-readiness', result[1], result[1]]);
  });
  assert.deepEqual(errors, []);
  assert(requests.every(path => ['/', '/pcx86.js', '/favicon.ico'].includes(path)), `Unexpected URL: ${requests}`);
});
