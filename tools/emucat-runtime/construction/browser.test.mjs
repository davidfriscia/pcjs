import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { requiredCapabilities } from './definition.mjs';
import { curated, fixture, floppyMedium, hardMedium, part, pc64, rehash, requestFor, sha } from './test-data.mjs';

const directory = process.env.PCJS_CONSTRUCTION_TEST_DIR;
const parity = fixture('b4-parity');
const bundleName = 'pcx86.js';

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
  timeout: 60_000,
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
    BACKTRACK: false, I386: true, PAGEBLOCKS: true, TYPEDARRAYS: true });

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

  await t.test('FDC DMA write exports exact bytes and a refused replacement leaves the old medium', async () => {
    const request = requestFor(curated(fixture('ibm-pc-5150')));
    request.media.floppies[0] = { ...floppyMedium(request.definition), readOnly: false };
    const bios = request.firmware.find(row => row.role === 'bios');
    const rom = new Uint8Array(bios.buffer);
    rom.set([0xea, 0, 0, 0, 0xfe], 0x1ff0);
    // Channel 2 sends one sector from DS:1000; drain the seven-byte FDC result.
    rom.set([0x30, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0, 0x10, 0x42,
      0xe6, 0x0c, 0xe6, 0x04, 0xb0, 0x10, 0xe6, 0x04,
      0xb0, 0xff, 0xe6, 0x05, 0xb0, 1, 0xe6, 0x05,
      0x30, 0xc0, 0xe6, 0x81, 0xb0, 0x4a, 0xe6, 0x0b, 0xb0, 2, 0xe6, 0x0a,
      0xba, 0xf2, 3, 0xb0, 0x1c, 0xee, 0xba, 0xf5, 3,
      ...[0x45, 0, 0, 0, 1, 2, 1, 0x2a, 0xff].flatMap(value => [0xb0, value, 0xee]),
      0xba, 0xf4, 3, 0xec, 0x24, 0xc0, 0x3c, 0xc0, 0x75, 0xf9,
      0x42, ...Array(7).fill(0xec), 0xeb, 0xfe]);
    bios.decoded.sha256 = bios.originalSha256 = sha(rom);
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
        return { progress, refusal, preserved, exports: result.exports?.map(({ id, image }) =>
          [id, image.byteLength, new Uint8Array(image)[0]]) };
      } finally {
        await vm.command('dispose');
      }
    }, wire(request));
    assert.equal(result.progress.busy, false);
    assert.equal(result.progress.floppies[0].changed, true);
    assert.equal(result.refusal, 'media-geometry');
    assert.equal(result.preserved.floppies[0].id, 'synthetic-floppy-a');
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
