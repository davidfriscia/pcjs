import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { diskGeometry, requiredCapabilities, verifyDefinition } from '../construction/definition.mjs';
import { checkCapabilities } from '../construction/prepare.mjs';
import { fixture, floppyMedium, generatedRequestFor, hardMedium, part, rehash, requestFor, sha } from '../construction/test-data.mjs';
import { runtimeFiles } from './package.mjs';
import { wire } from './contract.mjs';
import { matchWire } from './validate.mjs';
import { rawNvramCodec, rawNvramDigest } from './raw-nvram.mjs';
import { diagnosticCOM, diagnosticFloppy, nativeMarks } from './m24-diagnostic.mjs';
import { generatedDiagnosticsRequest, program, rawCanaryRequest, readDiagnosticsFixture, readGuestVariants,
  writeFloppySector } from './guest-test-fixtures.mjs';

const guestTestDirectory = process.env.PCJS_ABI3_GUEST_TEST_DIR;
const directory = guestTestDirectory ?? process.env.PCJS_ABI3_TEST_DIR;
const inventoryFile = process.env.PCJS_CONSTRUCTION_INVENTORY;
const nvramFixtures = process.env.PCJS_ABI3_NVRAM_FIXTURES;
const recoveredNvram = process.env.PCJS_ABI3_RECOVERED_NVRAM;
const guestDos = process.env.PCJS_ABI3_RAW_GUEST_DOS;

function payload(request) {
  const media = ({ bytes, ...row }) => ({ ...row, length: bytes.byteLength, marker: new Uint8Array(bytes)[128] });
  return { definition: request.definition,
    firmware: request.firmware.map(({ buffer, ...row }) => ({ ...row, data: Array.from(new Uint8Array(buffer)) })),
    media: { floppies: request.media.floppies.map(row => row && media(row)),
      hardDisks: request.media.hardDisks.map(row => row && media(row)) } };
}

function bootFromFloppy() {
  // Read A: sector 1 into 0000:7C00 using the native FDC/DMA and transfer control to it.
  return [0x31, 0xc0, 0xe6, 0x0c, 0xe6, 0x04, 0xb0, 0x7c, 0xe6, 0x04,
    0xb0, 0xff, 0xe6, 0x05, 0xb0, 1, 0xe6, 0x05, 0x30, 0xc0, 0xe6, 0x81,
    0xb0, 0x46, 0xe6, 0x0b, 0xb0, 2, 0xe6, 0x0a,
    0xba, 0xf2, 3, 0xb0, 0x1c, 0xee, 0xba, 0xf5, 3,
    ...[0x46, 0, 0, 0, 1, 2, 1, 0x2a, 0xff].flatMap(value => [0xb0, value, 0xee]),
    0xba, 0xf4, 3, 0xec, 0x24, 0xc0, 0x3c, 0xc0, 0x75, 0xf9, 0x42, ...Array(7).fill(0xec),
    0xea, 0x00, 0x7c, 0x00, 0x00];
}

function deskproVideo(model) {
  const definition = fixture('deskpro-386');
  if (model !== 'vga') {
    const donor = fixture(model === 'ega' ? 'ibm-xt-ega' : 'ibm-pc-5150');
    const video = part(donor, 'video');
    const optionRom = donor.components.find(row => row.notify?.video === video.id);
    const removed = definition.components.filter(row => row.type === 'video' || row.role === 'video-option').map(row => row.id);
    const rows = [video, ...(optionRom ? [optionRom] : [])];
    definition.components = definition.components.filter(row => !removed.includes(row.id)).concat(rows);
    definition.firmware = definition.firmware.filter(row => !removed.includes(row.consumer))
      .concat(donor.firmware.filter(row => rows.some(part => part.id === row.consumer)));
    definition.defaults = definition.defaults.filter(row => !removed.includes(row.component));
    definition.source.closure.push(donor.source.closure.find(row => row.path === video.sourcePath));
    definition.source.closure.sort((a, b) => a.path < b.path ? -1 : 1);
    part(definition, 'chipset').monitor = 'color';
    definition.capabilities = requiredCapabilities(definition.components);
  }
  return definition;
}

async function ibmAtOptionRequest(model) {
  const definition = fixture('ibm-at-5170');
  const donor = fixture(model === 'ega' ? 'ibm-xt-ega' : 'deskpro-386');
  const display = part(donor, 'video');
  const option = donor.components.find(row => row.id === display.font.rom);
  definition.components.splice(definition.components.indexOf(part(definition, 'video')), 1, display, option);
  definition.firmware = definition.firmware.filter(row => row.role === 'bios')
    .concat(donor.firmware.find(row => row.id === option.firmware));
  part(definition, 'chipset').monitor = 'ega';
  definition.capabilities = requiredCapabilities(definition.components);
  const request = requestFor(definition);
  const roms = ['5170/rom/bios/1985-11-15/ATBIOS-REV3.rom',
    model === 'ega' ? 'video/ega/1984-09-13/IBM-EGA.rom' : 'video/vga/1986-10-27/IBM-VGA.rom'];
  for (const [index, path] of roms.entries()) {
    const bytes = await readFile(new URL(`../../../machines/pcx86/ibm/${path}`, import.meta.url));
    const row = request.firmware[index];
    assert.equal(bytes.length, row.decoded.bytes);
    row.buffer = Uint8Array.from(bytes).buffer;
    row.decoded.sha256 = row.originalSha256 = sha(bytes);
  }
  return generatedRequestFor(request);
}

function topology(actual, definition) {
  const parts = type => definition.components.filter(row => row.type === type);
  assert.deepEqual(actual.components, definition.components.map(({ id, type }) => ({ id, type })));
  assert.deepEqual(actual.cpu, { model: part(definition, 'cpu').model, hz: part(definition, 'cpu').hz, running: false });
  assert.equal(actual.busWidth, part(definition, 'bus').addressBits);
  for (const key of ['model', 'monitor', 'speaker', 'sw1', 'sw2'])
    assert.equal(actual.chipset[key], part(definition, 'chipset')[key] ?? null);
  assert.deepEqual(actual.memory.map(({ id, address, bytes, role, allocation }) => [id, address, bytes, role, allocation]),
    parts('ram').map(({ id, address, length, role, allocation }) => [id, address, length, role, allocation]));
  assert.deepEqual(actual.roms.map(({ id, address, bytes, aliases, notify, firmware }) => [id, address, bytes, aliases, notify, firmware]),
    parts('rom').map(({ id, address, length, aliases, notify, firmware }) => [id, address, length, aliases, notify ?? null, firmware]));
  assert.deepEqual(actual.displays.map(({ id, model, memoryBytes }) => [id, model, memoryBytes]),
    parts('video').map(({ id, model, memoryBytes }) => [id, model, memoryBytes]));
  assert.equal(actual.keyboard.model, part(definition, 'keyboard').model);
  assert.deepEqual(actual.peripherals.map(({ id, type, serial, adapter }) => [id, type, serial ?? adapter]),
    definition.components.filter(row => ['mouse', 'serial', 'parallel'].includes(row.type))
      .map(({ id, type, serial, adapter }) => [id, type, serial ?? adapter]));
  assert.equal(actual.floppy.id, part(definition, 'fdc').id);
  assert.deepEqual(actual.floppy.slots.map(({ selected, ...slot }) => slot),
    part(definition, 'fdc').slots.map(({ id, capacityKiB }) => ({ id, capacityKiB })));
  const hdc = part(definition, 'hdc');
  if (!hdc) assert.equal(actual.hardDisk, null);
  else {
    for (const key of ['id', 'model', 'interface', 'table']) assert.equal(actual.hardDisk[key], hdc[key]);
    assert.deepEqual(actual.hardDisk.slots.map(({ selected, ...slot }) => slot),
      hdc.slots.map(({ index, constraint }) => ({ index, constraint })));
  }
}

async function serve(handler, cleanup) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  cleanup(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

test('packaged ABI 3 in a sandboxed, cross-origin Chrome frame', {
  skip: !directory && 'Set PCJS_ABI3_TEST_DIR to the packaged ABI 3 integration preview',
  timeout: process.env.PCJS_ABI3_RAW_VARIANTS ? 900_000 : nvramFixtures ? 600_000 : 240_000,
}, async t => {
  const manifest = JSON.parse(await readFile(join(directory, guestTestDirectory ? 'guest-test.json' : 'manifest.json'), 'utf8'));
  const identity = { protocol: 3, adapter: 3, release: manifest.release, profileSha256: manifest.constructionProfile.sha256 };
  const files = new Map(await Promise.all(runtimeFiles.map(async name => [name, await readFile(join(directory, name))])));
  const requests = [];
  const app = await serve((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Origin-Agent-Cluster', '?1');
    res.end('<!doctype html><title>ABI 3 test adapter</title>');
  }, t.after.bind(t));
  const runtime = await serve((req, res) => {
    requests.push(req.url);
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; " +
      `frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors ${app}`);
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Origin-Agent-Cluster', '?1');
    const name = req.url.slice(1);
    if (!files.has(name)) return res.writeHead(404).end();
    res.setHeader('Content-Type', { 'runtime.html': 'text/html', 'runtime.css': 'text/css',
      'pcx86.js': 'text/javascript' }[name] ?? 'text/plain');
    res.end(files.get(name));
  }, t.after.bind(t));
  const browser = await chromium.launch(process.env.PCJS_CHROMIUM_PATH ? { executablePath: process.env.PCJS_CHROMIUM_PATH } : {});
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const exceptions = [];
  page.on('pageerror', error => exceptions.push(String(error)));
  await page.goto(app);
  await page.evaluate(({ runtime, identity }) => {
    const getNonce = () => [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
    window.newFrame = async ({ sandbox = 'allow-scripts allow-same-origin', configuredOrigin = location.origin,
      audio = false } = {}) => {
      window.vm?.close();
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', sandbox);
      if (audio) iframe.allow = 'autoplay';
      iframe.referrerPolicy = 'origin';
      const session = getNonce();
      iframe.src = `${runtime}/runtime.html#${new URLSearchParams({ parentOrigin: configuredOrigin, session })}`;
      const loaded = new Promise(resolve => iframe.addEventListener('load', resolve, { once: true }));
      document.body.append(iframe);
      await loaded;
      const envelope = { type: 'pcjs-connect', ...identity, session };
      let id = 0, port;
      const reply = (channel, ms) => new Promise(resolve => {
        const done = value => {
          clearTimeout(timer);
          channel.removeEventListener('message', onmessage);
          resolve(value);
        };
        const onmessage = event => done(event.ports.length ? { unexpectedPorts: true } : event.data);
        const timer = setTimeout(() => done(null), ms);
        channel.addEventListener('message', onmessage);
      });
      const vm = {
        iframe, envelope,
        async connect({ delta = {}, count = 1, target = runtime, wait = 2000, source } = {}) {
          const channels = [new MessageChannel(), new MessageChannel()];
          const channel = channels[0].port1;
          channel.start();
          const expected = reply(channel, wait);
          const event = { ...envelope, ...delta };
          const ports = channels.slice(0, count).map(row => row.port2);
          if (source) source(iframe.contentWindow, event, target, ports);
          else iframe.contentWindow.postMessage(event, target, ports);
          const message = await expected;
          if (message?.type === 'pcjs-ready') port = channel;
          else channel.close();
          return message;
        },
        get port() { return port; },
        send(command, value = null, { overrides = {}, transfer = [], ms = 3000 } = {}) {
          const request = { id: ++id, session, command, payload: value, ...overrides };
          const response = reply(port, ms);
          port.postMessage(request, transfer);
          return response;
        },
        async command(command, value = null, options) {
          const message = await vm.send(command, value, { ms: 30_000, ...options });
          if (!message || message.id !== id || message.session !== session || typeof message.ok !== 'boolean')
            throw Error(`Invalid or late response for ${command}`);
          if (!message.ok) throw Object.assign(Error(message.error.message), message.error);
          return message.result;
        },
        async initialize(input, alter) {
          const inflate = ({ length, marker, data, ...rest }) => {
            const bytes = data ? Uint8Array.from(data) : new Uint8Array(length);
            if (marker !== undefined) bytes[128] = marker;
            return { ...rest, bytes: bytes.buffer };
          };
          const value = { definition: input.definition,
            firmware: input.firmware.map(({ data, ...row }) => ({ ...row, buffer: Uint8Array.from(data).buffer })),
            media: { floppies: input.media.floppies.map(row => row && inflate(row)),
              hardDisks: input.media.hardDisks.map(row => row && inflate(row)) } };
          alter?.(value);
          const transfer = [...new Set([...value.firmware.map(row => row.buffer),
            ...[...value.media.floppies, ...value.media.hardDisks].filter(Boolean).map(row => row.bytes)])]
            .filter(buffer => buffer instanceof ArrayBuffer && buffer.byteLength);
          const result = vm.command('initialize', value, { transfer, ms: 30_000 });
          if (transfer.some(buffer => buffer.byteLength !== 0)) throw Error('Ownership was not transferred');
          return result;
        },
        close() {
          port?.close();
          iframe.remove();
        },
      };
      window.vm = vm;
      return vm;
    };
  }, { runtime, identity });

  const ogcFixtures = process.env.PCJS_ABI3_OGC_FIXTURES;
  const ogcDos = process.env.PCJS_ABI3_OGC_DOS;
  if (ogcFixtures && ogcDos) await t.test('M24 OGC with private BIOS, GO380 and real DOS', async () => {
    const [bios, font, dos] = await Promise.all([
      readFile(join(ogcFixtures, 'bios-143.bin')), readFile(join(ogcFixtures, 'go380.bin')), readFile(ogcDos),
    ]);
    const graph = fixture('ibm-pc-5150');
    graph.components = graph.components.filter(p =>
      ['cpu', 'bus', 'chipset', 'ram', 'rom', 'video', 'keyboard', 'fdc'].includes(p.type) &&
      (p.type !== 'rom' || p.role === 'bios'));
    Object.assign(part(graph, 'cpu'), { model: 8086, hz: 8_000_000 });
    Object.assign(part(graph, 'chipset'), { model: 'att6300', monitor: 'color', sw1: '01001000', sw2: '11111001' });
    Object.assign(part(graph, 'ram'), { length: 640 * 1024, allocation: 'fixed' });
    Object.assign(part(graph, 'rom'), { address: 0xfc000, length: 16384, aliases: [] });
    const adapter = part(graph, 'video');
    Object.assign(adapter, { model: 'm24-ogc', memoryBytes: 32768, screenWidth: 640, screenHeight: 400 });
    adapter.font.layout = 'm24-ogc-4k';
    part(graph, 'keyboard').model = 'us83';
    const fdc = part(graph, 'fdc');
    fdc.slots = ['A', 'B'].map(id => ({ id, capacityKiB: 360, empty: 'no-medium' }));
    graph.capabilities = requiredCapabilities(graph.components);
    const media = { floppies: [floppyMedium(graph), { ...floppyMedium(graph, 'B'), readOnly: false }], hardDisks: [] };
    const specimen = generatedRequestFor({
      definition: graph, media,
      firmware: [[part(graph, 'rom').firmware, part(graph, 'rom').id, 'bios', bios],
        [adapter.font.firmware, adapter.id, 'video-font', font]].map(([use, consumer, role, data]) =>
        ({ use, consumer, role, originalSha256: sha(data), decoded: { bytes: data.length, sha256: sha(data) },
          buffer: Uint8Array.from(data).buffer })),
    });
    const verified = await verifyDefinition(specimen.definition);
    assert.throws(() => checkCapabilities(verified), { code: 'capability-unavailable' });
    checkCapabilities(verified, { ogc: true });
    const message = payload(specimen);
    const scratch = diagnosticFloppy();
    message.media.floppies[0].data = Array.from(dos);
    message.media.floppies[1].data = Array.from(scratch);
    delete message.media.floppies[0].marker;
    delete message.media.floppies[1].marker;
    const launch = async input => {
      const vm = await window.newFrame();
      await vm.connect();
      return vm.initialize(input);
    };
    if (!manifest.constructionProfile.capabilities.includes('video.m24-ogc')) {
      await assert.rejects(page.evaluate(launch, message), /field|construction|capability/i);
      assert.equal(await page.frames().find(child => child.url().startsWith(`${runtime}/runtime.html`))
        .locator('#guest canvas').count(), 0);
      return;
    }
    const ready = await page.evaluate(launch, message);
    topology(ready.effective, specimen.definition);
    assert.deepEqual(ready.effective.displays.map(d => [d.adapter, d.model, d.memoryBytes]), [[3, 'm24-ogc', 32768]]);
    const frame = page.frames().find(child => child.url().startsWith(`${runtime}/runtime.html`));
    await frame.evaluate(rows => {
      const alphabet = new Map();
      for (let i = 32; i <= 126; i++) alphabet.set(rows.slice(i * 16, (i + 1) * 16).join(','), String.fromCharCode(i));
      window.readOGCText = () => {
        const canvas = document.querySelector('#guest canvas');
        if (!canvas) return '';
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        const lines = [];
        for (let row = 0; row < 25; row++) {
          let line = '';
          for (let col = 0; col < 80; col++) {
            const pattern = [];
            for (let y = 0; y < 16; y++) {
              let bits = 0;
              for (let x = 0; x < 8; x++) {
                const p = ((row * 16 + y) * 640 + col * 8 + x) * 4;
                bits = (bits << 1) | Number(pixels[p] + pixels[p + 1] + pixels[p + 2] !== 0);
              }
              pattern.push(bits);
            }
            line += alphabet.get(pattern.join(',')) ?? '?';
          }
          lines.push(line.trimEnd());
        }
        return lines.join('\n');
      };
    }, Array.from(font));
    const command = (name, value = null) => page.evaluate(([name, value]) => window.vm.command(name, value), [name, value]);
    const status = () => command('status');
    const screenText = () => frame.evaluate(() => window.readOGCText());
    const waitText = async (re, timeout = 40_000) => {
      try {
        await frame.waitForFunction(source => new RegExp(source, 'i').test(window.readOGCText()), re, { timeout });
      } catch (error) {
        throw new Error(`Guest did not reach ${re}:\n${await screenText()}`, { cause: error });
      }
    };
    const keys = async (...scan) => {
      for (const make of scan) {
        await command('scan', [make]);
        await new Promise(resolve => setTimeout(resolve, 55));
        await command('scan', [make | 0x80]);
        await new Promise(resolve => setTimeout(resolve, 95));
      }
    };
    const typeDos = async text => {
      const scancodes = Object.fromEntries([
        ...[...'QWERTYUIOP'].map((char, i) => [char, 0x10 + i]),
        ...[...'ASDFGHJKL'].map((char, i) => [char, 0x1e + i]),
        ...[...'ZXCVBNM'].map((char, i) => [char, 0x2c + i]),
        [' ', 0x39], ['.', 0x34], ['2', 0x03], ['4', 0x05],
      ]);
      for (const char of text) {
        assert(scancodes[char], `No guest scan mapping for ${char}`);
        await keys(scancodes[char]);
      }
      await keys(28);
    };
    const waitMode = async (mode, width, height) => {
      const until = Date.now() + 8_000;
      let actual;
      do {
        const reply = await status();
        actual = reply.displays[0];
        if (actual.mode === mode && actual.width === width && actual.height === height) return actual;
        await new Promise(resolve => setTimeout(resolve, 75));
      } while (Date.now() < until);
      throw new Error(`Expected ${mode}:${width}×${height}, got ${JSON.stringify(actual)}:\n${await screenText()}`);
    };
    const pixels = (x, y, width, height) => frame.evaluate(rect => {
      const canvas = document.querySelector('#guest canvas');
      const { data } = canvas.getContext('2d').getImageData(...rect);
      return Array.from({ length: data.length / 4 }, (_, i) =>
        +(data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2] > 0));
    }, [x, y, width, height]);
    const glyph = (ch, scale) => Array.from(font.subarray(ch * 16, ch * 16 + 16), row =>
      Array.from({ length: 8 * scale }, (_, x) => (row >> (7 - Math.floor(x / scale))) & 1)).flat();
    async function guestPixels(shift = 0, upperBankChanged = false) {
      const actual = Uint8Array.from(await pixels(0, 0, 640, 400));
      const expected = new Uint8Array(actual.length);
      for (const [y, a, b, last] of nativeMarks) {
        for (const [start, byte] of [[0, y === 3 && upperBankChanged ? 0x40 : a], [8, b], [632, last]]) {
          for (let bit = 0; bit < 8; bit++) {
            const x = start + bit - shift;
            if (x >= 0) expected[y * 640 + x] = (byte >> (7 - bit)) & 1;
            else if (y >= 4) expected[(y - 4) * 640 + 640 + x] = (byte >> (7 - bit)) & 1;
          }
        }
      }
      assert.notDeepEqual(expected.subarray(0, 640), expected.subarray(640, 1280),
        'A line-doubled CGA raster cannot satisfy the oracle');
      assert(actual.every((value, i) => value === expected[i]),
        `Pixel mismatch at index ${actual.findIndex((value, i) => value !== expected[i])} (shift ${shift}).`);
    }

    await command('start');
    const prompt = drive => `(?:^|\\n)${drive}(?::[\\\\/]?)?>`;
    await waitText(`Enter (the )?(new |current )?date|${prompt('A')}`);
    if (/Enter (the )?(new |current )?date/i.test(await screenText())) await keys(28, 28);
    await waitText(prompt('A'));
    await typeDos('VER');
    await waitText(`${prompt('A')}VER`);
    await keys(0x30);
    // US83 Shift+semicolon enters the drive separator; dispatch a complete chord.
    await command('scan', [0x2a]);
    await keys(0x27);
    await command('scan', [0xaa]);
    await keys(28);
    await waitText(prompt('B'));
    await typeDos('M24DIAG');
    await frame.waitForFunction(() => window.readOGCText().startsWith('A'), null, { timeout: 8000 });
    assert.deepEqual(await pixels(0, 0, 8, 16), glyph(0x41, 1));
    assert.deepEqual(await pixels(24, 0, 8, 16), [...Array(96).fill(0), ...Array(32).fill(1)]);
    await keys(28);
    await waitMode(1, 320, 400);
    assert.deepEqual(await pixels(0, 0, 16, 16), glyph(0x41, 2));
    await keys(28);
    await waitMode(4, 320, 200);
    assert.deepEqual(await pixels(0, 0, 8, 4), [
      1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1,
    ]);
    await keys(28);
    await waitMode(6, 640, 200);
    assert.deepEqual(await pixels(0, 0, 8, 4), [
      1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0,
    ]);
    await keys(28);
    const native = await waitMode(0x40, 640, 400);
    assert.deepEqual([native.adapter, native.address, native.apertureBytes, native.presentationWidth, native.presentationHeight],
      [3, 0xb8000, 32768, 640, 400]);
    await guestPixels();
    await keys(28);
    await new Promise(resolve => setTimeout(resolve, 150));
    await waitMode(0x40, 640, 400);
    assert(!(await pixels(0, 0, 640, 400)).includes(1));
    await keys(28);
    await guestPixels();
    await keys(28);
    await guestPixels(0, true);
    await keys(28);
    await guestPixels(16);
    await keys(28);
    await waitMode(3, 640, 400);
    assert.deepEqual(await pixels(0, 0, 8, 16), glyph(0x42, 1));
    await keys(28);
    await waitText('M24 OGC DIAGNOSTIC PASS');
    await typeDos('COPY M24DIAG.COM CHECK.COM');
    await waitText('1 File\\(s\\) copied');
    await command('reset');
    await waitText(`Enter (the )?(new |current )?date|${prompt('A')}`);
    await command('stop');
    const exports = await page.evaluate(async () => {
      const result = await window.vm.command('capture');
      return result.exports.map(row => ({ slot: row.slot, data: Array.from(new Uint8Array(row.bytes)) }));
    });
    assert.deepEqual(exports.map(row => row.slot), ['B']);
    const copy = Buffer.from(exports[0].data);
    const entry = 5 * 512 + 32;
    assert.equal(copy.toString('ascii', entry, entry + 11), 'CHECK   COM');
    const length = copy.readUInt32LE(entry + 28);
    assert.equal(length, diagnosticCOM().length);
    let cluster = copy.readUInt16LE(entry + 26);
    const bytes = [];
    while (bytes.length < length) {
      assert(cluster >= 2 && cluster < 0xff8);
      const start = 12 * 512 + (cluster - 2) * 1024;
      bytes.push(...copy.subarray(start, start + 1024));
      const next = copy.readUInt16LE(512 + Math.floor(cluster * 3 / 2));
      cluster = cluster & 1 ? next >> 4 : next & 0x0fff;
    }
    assert.deepEqual(Uint8Array.from(bytes.slice(0, length)), diagnosticCOM());
    assert.equal(await frame.locator('#guest canvas').count(), 0);
    const restarted = await page.evaluate(launch, message);
    assert.equal(restarted.effective.displays[0].apertureBytes, 0);
    await command('start');
    await waitMode(3, 640, 400);
    await command('dispose');
  });
  if (process.env.PCJS_ABI3_OGC_ONLY) return;

  if (guestTestDirectory) {
    const child = () => page.frames().find(frame => frame.url().startsWith(`${runtime}/runtime.html`));
    const unwrap = ({ value, failure }) => {
      if (failure) throw Object.assign(Error(failure.message), failure);
      return value;
    };
    const launch = (input, mode, record, detached = false) => page.evaluate(async ({ input, mode, record, detached }) => {
      const vm = await window.newFrame();
      if (!await vm.connect()) throw Error('Guest test did not establish the isolated port');
      return vm.initialize(input, value => {
        if (mode) value.nvramMode = mode;
        if (record !== undefined) value.nvram = record;
        if (detached) value.media.hardDisks[0] = null;
      }).then(value => ({ value }), error => ({ failure: { message: error.message, code: error.code } }));
    }, { input, mode, record, detached }).then(unwrap);
    const command = (name, value = null) => page.evaluate(([name, value]) => window.vm.command(name, value)
      .then(value => ({ value }), error => ({ failure: { message: error.message, code: error.code, terminal: error.terminal } })),
    [name, value]).then(unwrap);
    const beforeFirst = () => child().evaluate(() => window.pcjsGuestTest.first());
    const battery = data => Buffer.from([...data.slice(0x10, 0x32), ...data.slice(0x33)]).toString('hex');
    const byte = (record, address) => Buffer.from(record.payloadHex, 'hex')[address - (address < 0x32 ? 0x10 : 0x11)];
    const markers = [[0x34, 0x59], [0x3f, 0x73]];
    const probe = new Uint8Array(368640);
    probe.set([...markers.flatMap(([address, value]) => [0xb0, address, 0xe6, 0x70, 0xb0, value, 0xe6, 0x71]),
      0xbb, 0, 0, ...Array.from('R1B WRITTEN', ch => [0xb8, ch.charCodeAt(0), 0x0e, 0xcd, 0x10]).flat(), 0xeb, 0xfe]);
    probe.set([0x55, 0xaa], 510);
    const putFloppy = (input, data, id) => ({ ...input, media: { ...input.media,
      floppies: input.media.floppies.map((_, i) => i ? null : {
        id, controller: part(input.definition, 'fdc').id, slot: 'A', readOnly: true,
        capacityKiB: 360, chs: [40, 2, 9, 512], data: Array.from(data),
      }) } });
    const captureCanary = () => page.evaluate(async () => {
      const { exports, ...result } = await window.vm.command('capture');
      return { result, exports: exports.map(row => ({ slot: row.slot, bytes: row.bytes.byteLength,
        first: new Uint8Array(row.bytes)[512] })) };
    });
    const timing = ms => new Promise(resolve => setTimeout(resolve, ms));
    const keys = async (...scan) => {
      for (const make of scan) {
        await command('scan', [make]);
        await timing(55);
        await command('scan', [make | 0x80]);
        await timing(95);
      }
    };
    const waitText = (pattern, timeout = 45_000) => child().waitForFunction(
      source => new RegExp(source, 'i').test(window.pcjsGuestTest.text()), pattern, { timeout });
    async function bootDos() {
      await waitText('Enter new date|(?:^|\\n)A(?::[\\\\/]?)?>\\s*$', 55_000);
      if (await child().evaluate(() => /Enter new date/i.test(window.pcjsGuestTest.text()))) {
        await keys(28);
        await waitText('Enter new time');
        await keys(28);
      }
      await waitText('(?:^|\\n)A(?::[\\\\/]?)?>\\s*$');
      await keys(47, 18, 19);
      await waitText('(?:^|\\n)A(?::[\\\\/]?)?>ver\\s*$', 5_000);
      await keys(28);
      await waitText('DOS Version\\s+3[.,]30', 8_000);
    }
    const captureRecord = async phase => {
      await page.waitForFunction(async () => !(await window.vm.command('status')).busy);
      await command('stop');
      const { result } = await captureCanary();
      assert(result.nvram, `${phase}: ${result.nvramError ?? 'no raw record'}`);
      assert.equal(result.nvram.sha256, await rawNvramDigest(result.nvram));
      return result.nvram;
    };
    async function runGuestSetup(board, input) {
      const initialized = await launch(input, rawNvramCodec);
      assert.equal(initialized.nvramCodec, rawNvramCodec);
      topology(initialized.effective, input.definition);
      await command('start');
      await child().waitForFunction(() => window.pcjsGuestTest.first());
      const initial = await beforeFirst();
      if (board === 'ibm') {
        await waitText('select an option|system checkout|set[ -]?up');
      } else {
        await timing(18_000);
        await keys(59); // Only the Initial COMPAQ diagnostics launch acknowledges POST.
        await timing(7_000);
        await keys(31, 18, 20, 22, 25, 28);
        await timing(3_000);
        for (const scan of [[28], [28], [28], [28], [49, 28], [7, 28], [3, 28], [28], [49, 28], [28]]) {
          await keys(...scan);
          await timing(1_250);
        }
        await timing(17_000);
      }
      const setup = await captureRecord('after Setup');
      const [address, mask, configured] = board === 'ibm' ? [0x33, 0x40, 0] : [0x14, 0x30, 0x10];
      assert.equal(byte(setup, address) & mask, configured);
      assert.notEqual(initial.cmos[address] & mask, configured);
      for (const [location, value] of markers) assert.notEqual(byte(setup, location), value);
      return setup;
    }
    async function bootProbe(input, seed) {
      await launch(putFloppy(input, probe, 'r1b-guest-probe'), rawNvramCodec, seed);
      await command('start');
      await waitText('R1B WRITTEN|304-Keyboard or System Unit Error|RESUME\\s*=\\s*"F1"');
      const evidence = await child().evaluate(() => {
        const text = window.pcjsGuestTest.text();
        return /R1B WRITTEN/.test(text) ? 'written' :
          /304-Keyboard or System Unit Error/i.test(text) ? 'POST 304' : 'POST requested F1';
      });
      assert.equal(evidence, 'written', 'POST must boot the probe without acknowledging a firmware warning');
      const written = await captureRecord('after guest port writes');
      for (const [address, value] of markers) assert.equal(byte(written, address), value);
      return written;
    }
    async function verifyColdDos(input, written) {
      const dos = await readFile(guestDos);
      assert.equal(dos.length, 368640, 'Use an authorized bootable 360 KiB DOS floppy');
      await launch(putFloppy(input, dos, 'r1b-private-dos'), rawNvramCodec, written);
      await command('start');
      await child().waitForFunction(() => window.pcjsGuestTest.first());
      const cold = await beforeFirst();
      assert.equal(cold.cycles, 0);
      assert(battery(cold.cmos) === written.payloadHex, 'Cold pre-POST bytes did not match the saved record');
      await bootDos();
      const actual = await child().evaluate(() => window.pcjsGuestTest.cmos());
      for (const [address, value] of markers) assert.equal(actual[address], value);
      const afterDos = await captureRecord('after cold DOS');
      for (const [address, value] of markers) assert.equal(byte(afterDos, address), value);
    }

    await t.test('raw CMOS runs before the first instruction and exports a dirty disk even on refusal', async () => {
      const request = rawCanaryRequest(true), input = payload(request);
      const canaryIdle = attached => page.waitForFunction(async attached => {
        const status = await window.vm.command('status');
        return !status.busy && status.floppies[0].changed && (!attached || status.generation > 0);
      }, attached);
      assert.equal((await launch(input)).nvramCodec, undefined);
      await command('start');
      await canaryIdle(true);
      await command('stop');
      assert(!Object.hasOwn((await captureCanary()).result, 'nvram'), 'Unnegotiated capture is unchanged');

      await assert.rejects(launch(input, rawNvramCodec, undefined, true), { code: 'nvram-topology' });
      assert.equal((await launch(input, rawNvramCodec)).nvramCodec, rawNvramCodec);
      assert.equal(await beforeFirst(), null);
      await command('start');
      await child().waitForFunction(() => window.pcjsGuestTest.first());
      const initial = await beforeFirst();
      assert.equal(initial.cycles, 0);
      await canaryIdle(true);
      await command('stop');
      const { result: { nvram: record } } = await captureCanary();
      assert.equal(record.sha256, await rawNvramDigest(record));
      assert.equal(record.payloadHex, battery(initial.cmos));
      assert.equal(initial.cmos[0x34], 0xff);

      const bytes = Buffer.from(record.payloadHex, 'hex');
      bytes[0x34 - 0x11] = 0x66;
      bytes[0x3f - 0x11] = 0x37;
      const saved = { ...record, payloadHex: bytes.toString('hex') };
      saved.sha256 = await rawNvramDigest(saved);
      await assert.rejects(launch(input, rawNvramCodec, { ...saved, sha256: '0'.repeat(64) }), { code: 'nvram-invalid' });
      assert.equal(await beforeFirst(), null);
      const wrong = { ...saved, payloadHex: `00${saved.payloadHex.slice(2)}` };
      wrong.sha256 = await rawNvramDigest(wrong);
      await launch(input, rawNvramCodec, wrong);
      await assert.rejects(command('start'), { code: 'nvram-topology' });
      assert.equal(await beforeFirst(), null);
      await launch(input, rawNvramCodec, saved);
      await child().evaluate(() => window.pcjsGuestTest.failPower());
      await assert.rejects(command('start'), { code: 'bus-initialization' });
      assert.equal(await beforeFirst(), null);

      await launch(input, rawNvramCodec, saved);
      await command('start');
      await child().waitForFunction(() => window.pcjsGuestTest.first());
      const first = await beforeFirst();
      assert.equal(first.cycles, 0);
      assert.equal(first.address, initial.address);
      assert.equal(battery(first.cmos), saved.payloadHex);
      for (const address of [0x01, 0x03, 0x05, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x32])
        assert.equal(first.cmos[address], initial.cmos[address]);
      await canaryIdle(true);
      await command('stop');
      await child().evaluate(() => window.pcjsGuestTest.mediaBusy(true));
      await assert.rejects(command('capture'), { code: 'media-busy', terminal: false });
      assert.equal((await command('status')).state, 'paused');
      await child().evaluate(() => window.pcjsGuestTest.mediaBusy(false));
      const failure = await captureCanary();
      assert.deepEqual(failure.result, { state: 'disposed', nvramError: 'nvram-checksum' });
      assert.deepEqual(failure.exports.find(row => row.slot === 'A'), { slot: 'A', bytes: 368640, first: 0x42 });
      assert.deepEqual(failure.exports.find(row => row.slot === 0), { slot: 0, bytes: 615 * 4 * 17 * 512, first: 0x34 });

      const diskless = payload(rawCanaryRequest(false));
      await launch(diskless, rawNvramCodec);
      await command('start');
      await canaryIdle(false);
      await command('stop');
      const noHdc = await captureCanary();
      assert.equal(noHdc.result.nvram.codec, rawNvramCodec);
      assert.deepEqual(noHdc.exports.map(row => row.slot), ['A']);
    });

    for (const board of process.env.PCJS_ABI3_RAW_VARIANTS_ONLY ? [] : ['ibm', 'compaq']) {
      await t.test(`raw CMOS cold replay in real ${board} CGA Setup and DOS`, {
        skip: (!nvramFixtures || !guestDos) && 'Set PCJS_ABI3_NVRAM_FIXTURES and PCJS_ABI3_RAW_GUEST_DOS to authorized test media',
      }, async t => {
        const fixture = await readDiagnosticsFixture(nvramFixtures, board);
        const request = generatedDiagnosticsRequest(fixture);
        const input = {
          ...payload({ ...request, media: { floppies: [null, null], hardDisks: [null, null] } }),
          media: Object.fromEntries(Object.entries(request.media).map(([controller, slots]) => [
            controller, slots.map(row => {
              if (!row) return null;
              const { bytes, ...rest } = row;
              return Array.isArray(bytes) ? { ...rest, data: bytes } : { ...rest, length: bytes };
            }),
          ])),
        };
        assert(manifest.generatedRawNvram.bindings.some(row =>
          row.definitionDigest === request.definition.digest), 'Guest fixture did not enroll in the test-only build');
        const setup = await runGuestSetup(board, input);
        t.diagnostic(`Setup changed the expected field and produced a checksum-valid raw record for ${setup.definitionDigest}`);

        const written = await bootProbe(input, setup);
        t.diagnostic('Booted guest wrote two non-legacy CMOS bytes; capture retained both.');
        await verifyColdDos(input, written);
      });
    }

    for (const { name, request } of await readGuestVariants(process.env.PCJS_ABI3_RAW_VARIANTS)) {
      await t.test(`exploratory raw guest ${name}`, { skip: !guestDos }, async t => {
        let setup;
        const recipe = request.definition.generation.recipe.id;
        if (recipe === 'ibm-at-cga' && nvramFixtures) {
          const diagnostics = await readFile(join(nvramFixtures, 'ibm-diagnostics.img'));
          assert.equal(diagnostics.length, 368640);
          setup = await runGuestSetup('ibm', putFloppy(request, diagnostics, 'r1b-private-ibm-setup'));
          t.diagnostic('IBM Diagnostics set the Setup-completed marker.');
        } else if (recipe === 'deskpro-cga' && part(request.definition, 'video').model === 'cga' && nvramFixtures) {
          const diagnostics = await readFile(join(nvramFixtures, 'compaq-setup.img'));
          assert.equal(diagnostics.length, 368640);
          setup = await runGuestSetup('compaq', putFloppy(request, diagnostics, 'r1b-private-compaq-setup'));
          t.diagnostic('COMPAQ SETUP selected 40 columns.');
        }
        const written = await bootProbe(request, setup);
        t.diagnostic(`The guest executed and captured both port-written markers for ${written.definitionDigest}.`);
        await verifyColdDos(request, written);
        if (name === 'deskpro-rev-f-cga' && setup) {
          const value = 2, codec = 'pcx86-at-cmos-v1';
          const { definitionDigest, biosSha256 } = setup;
          const legacy = { codec, definitionDigest, biosSha256, value,
            sha256: sha(`${codec}:${definitionDigest}:${biosSha256}:${value}`) };
          const adopted = await bootProbe(request, legacy);
          assert.equal(byte(adopted, 0x14) & 0x30, 0x20, 'Legacy seed selected the native 80-column width');
          await verifyColdDos(request, adopted);
          t.diagnostic('A separately selected legacy 80-column seed produced a raw capture and cold DOS boot.');
        }
      });
    }
    if (process.env.PCJS_ABI3_RAW_ONLY) return;
  }

  const pc = fixture('ibm-pc-5150');
  const input = payload(requestFor(pc));
  await t.test('renders an actual SB2 OPL waveform in the isolated frame and silences it without changing guest registers', {
    skip: process.env.PCJS_ABI3_DEVICE_ONLY === 'optical',
  }, async () => {
    const definition = fixture('deskpro-386');
    definition.components.push({ id: 'isa-audio', type: 'soundblaster', model: 'sb2',
      port: 0x220, irq: 7, dma: 1, sourcePath: definition.source.root });
    definition.capabilities = requiredCapabilities(definition.components);
    const request = requestFor(rehash(definition));
    const opl = [[0x20, 1], [0x23, 1], [0x40, 0x18], [0x43, 0],
      [0x60, 0xf2], [0x63, 0xf2], [0x80, 0x77], [0x83, 0x77], [0xa0, 0x98], [0xb0, 0x31]];
    program(request, [0xfa, ...opl.flatMap(([reg, value]) =>
      [0xba, 0x88, 0x03, 0xb0, reg, 0xee, 0x42, 0xb0, value, 0xee]), 0xeb, 0xfe]);
    await page.addInitScript(({ runtime }) => {
      if (location.origin !== runtime || !window.AudioContext) return;
      const create = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function() {
        const gain = create.call(this), context = this, connect = gain.connect.bind(gain);
        gain.connect = function(target) {
          if (target !== context.destination) return connect(target);
          const analyser = context.createAnalyser();
          analyser.fftSize = 1024;
          analyser.connect(target);
          window.readAudioPeak = () => {
            const samples = new Float32Array(analyser.fftSize);
            analyser.getFloatTimeDomainData(samples);
            return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
          };
          return connect(analyser);
        };
        return gain;
      };
    }, { runtime });
    const initialized = await page.evaluate(async (input) => {
      const vm = await window.newFrame({ audio: true });
      if (!await vm.connect()) throw Error('Audio frame did not establish the isolated port');
      return vm.initialize(input);
    }, payload(request));
    assert.deepEqual(initialized.effective.soundblaster, {
      id: 'isa-audio', model: 'sb2', port: 0x220, irq: 7, dma: 1,
    });
    assert.equal(initialized.operations.find(({ command }) => command === 'audio').conditional, 'audio.soundblaster.sb2');
    await page.evaluate(() => {
      const trigger = document.createElement('button');
      trigger.textContent = 'Start audio test guest';
      trigger.onclick = async () => {
        try {
          window.audioActivation = await window.vm.command('audio', { muted: false, volume: 100 });
          await window.vm.command('start');
        } catch (error) {
          window.audioActivation = { state: 'failed', message: error.message };
        }
      };
      document.body.prepend(trigger);
    });
    await page.getByText('Start audio test guest', { exact: true }).click();
    await page.waitForFunction(() => window.audioActivation, undefined, { timeout: 8000 });
    const guest = page.frames().find(frame => frame.url().startsWith(`${runtime}/`));
    const activation = await page.evaluate(() => window.audioActivation);
    assert.notEqual(activation.state, 'failed', activation.message);
    if (activation.state === 'blocked')
      await guest.getByRole('button', { name: 'Enable guest audio', exact: true }).click();
    await guest.waitForFunction(() => window.readAudioPeak?.() > 0.02, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('audio', { muted: true, volume: 100 }));
    await guest.waitForFunction(() => window.readAudioPeak?.() === 0, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('audio', { muted: false, volume: 50 }));
    await guest.waitForFunction(() => window.readAudioPeak?.() > 0.01, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('pause'));
    await guest.waitForFunction(() => window.readAudioPeak?.() === 0, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('reset'));
    await guest.waitForFunction(() => window.readAudioPeak?.() === 0, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('resume'));
    await guest.waitForFunction(() => window.readAudioPeak?.() > 0.01, undefined, { timeout: 8000 });
    await page.evaluate(() => window.vm.command('stop'));
    await guest.waitForFunction(() => window.readAudioPeak?.() === 0, undefined, { timeout: 8000 });
    await page.evaluate(async () => {
      await window.vm.command('dispose');
      document.querySelector('button').remove();
    });
  });
  await t.test('reads a secondary ATAPI sector over a private port and never exports optical media', async () => {
    const definition = fixture('ibm-at-5170');
    definition.components.push({ id: 'cdrom', type: 'atapi', interface: 'secondary-pio',
      drive: { index: 0, model: 'pcx86-cdrom', empty: 'no-medium' }, sourcePath: definition.source.root });
    definition.capabilities = requiredCapabilities(definition.components);
    const request = requestFor(rehash(definition));
    const packet = bytes => [0xba, 0x77, 0x01, 0xb0, 0xa0, 0xee, 0xba, 0x70, 0x01,
      ...[0, 2, 4, 6, 8, 10].flatMap(index => [0xb8, bytes[index] ?? 0, bytes[index + 1] ?? 0, 0xef])];
    program(request, [0xfa, ...packet([]),
      ...packet([0x28, 0, 0, 0x04, 0x93, 0xe0, 0, 0, 1]),
      0xba, 0x77, 0x01, 0xec, 0xa8, 0x80, 0x75, 0xfb,
      0xa8, 0x08, 0x74, 0xfe, 0xba, 0x70, 0x01, 0xb9, 0x00, 0x04, 0xed, 0xe2, 0xfd, 0xeb, 0xfe]);
    const result = await page.evaluate(async (input) => {
      const vm = await window.newFrame();
      if (!await vm.connect()) throw Error('Optical frame did not establish the isolated port');
      const initialized = await vm.initialize(input);
      const channel = new MessageChannel();
      const blocks = [];
      channel.port1.onmessage = ({ data }) => {
        blocks.push(data);
        const bytes = new Uint8Array(data.length).fill(0x5a).buffer;
        channel.port1.postMessage({ id: data.id, bytes }, [bytes]);
      };
      const mounted = await vm.command('mountOptical', { id: 'test-disc', size: 650 * 1024 ** 2 },
        { transfer: [channel.port2] });
      await vm.command('start');
      for (let i = 0; i < 80; i++) {
        const status = await vm.command('status');
        if (blocks.length && !status.optical.reading) break;
        if (i === 79) throw Error(`Guest failed to drain the optical packet: ${JSON.stringify(status)}`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const ejected = await vm.command('mountOptical');
      await vm.command('pause');
      const captured = await vm.command('capture');
      channel.port1.close();
      return { initialized: initialized.effective.optical, mounted: mounted.optical, ejected: ejected.optical,
        blocks, exports: captured.exports.map(({ id }) => id) };
    }, payload(request));
    assert.deepEqual(result.initialized, { id: 'cdrom', interface: 'secondary-pio',
      drive: { index: 0, model: 'pcx86-cdrom', empty: 'no-medium' } });
    assert.deepEqual(result.mounted, { id: 'test-disc', reading: false });
    assert.deepEqual(result.blocks, [{ id: 1, offset: 300000 * 2048, length: 2048 }]);
    assert.deepEqual(result.ejected, { id: null, reading: false });
    assert(!result.exports.includes('test-disc'));
  });
  if (process.env.PCJS_ABI3_DEVICE_ONLY) return;
  await t.test('compiled IBM Rev 3 EGA/VGA routes advertise NVRAM only with verified firmware', async () => {
    for (const model of ['ega', 'vga']) {
      const request = await ibmAtOptionRequest(model);
      const result = await page.evaluate(async input => {
        async function launch(alter) {
          const vm = await window.newFrame();
          if (!await vm.connect()) throw Error('Option ROM test could not establish the isolated port');
          try {
            const initialized = await vm.initialize(input, alter);
            await vm.command('dispose');
            return initialized;
          } finally {
            vm.close();
          }
        }
        const initialized = await launch();
        const tampered = await launch(value => {
          new Uint8Array(value.firmware.find(row => row.role === 'video-option').buffer)[0] ^= 1;
        }).then(() => null, error => error.code);
        return { initialized, tampered };
      }, payload(request));
      assert.equal(result.initialized.nvramCodec, 'pcx86-at-cmos-v1', model);
      assert.equal(result.initialized.definitionDigest, request.definition.digest);
      assert.equal(result.initialized.effective.chipset.monitor, 'ega');
      assert.equal(result.initialized.effective.displays[0].model, model);
      assert.equal(result.tampered, 'asset-integrity');
    }
  });
  for (const [board, version] of [['compaq', 1], ['ibm', 1], ['compaq', 2], ['ibm', 2]]) {
    await t.test(`selective NVRAM cold boot with private ${board} firmware and Setup (v${version})`, {
      skip: !nvramFixtures && 'Set PCJS_ABI3_NVRAM_FIXTURES to private exact-binding inputs',
    }, async () => {
      const request = JSON.parse(await readFile(join(nvramFixtures, `${board}-private-input.json`), 'utf8'));
      const convert = ({ bytes, ...row }) => ({ ...row, ...(Array.isArray(bytes) ? { data: bytes } : { length: bytes }) });
      const generated = version === 1 ? request : generatedRequestFor({
        ...request,
        firmware: request.firmware.map(({ data, ...row }) => ({ ...row, buffer: Uint8Array.from(data).buffer })),
      });
      if (version === 2) generated.firmware = generated.firmware.map(({ buffer, ...row }) => ({
        ...row, data: Array.from(new Uint8Array(buffer)),
      }));
      const guest = { ...generated, media: {
        floppies: request.media.floppies.map(row => row && convert(row)),
        hardDisks: request.media.hardDisks.map(row => row && convert(row)),
      } };
      const recovered = version === 1 && board === 'compaq' && recoveredNvram ?
        JSON.parse(await readFile(recoveredNvram, 'utf8')) : null;
      const results = await page.evaluate(async ({ board, guest, unsupported, recovered }) => {
        const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
        async function launch(record, selected = guest) {
          const vm = await window.newFrame();
          if (!await vm.connect()) throw Error('NVRAM test did not establish the isolated port');
          return vm.initialize(selected, value => { if (record) value.nvram = record; });
        }
        async function keys(...scan) {
          for (const make of scan) {
            await window.vm.command('scan', [make]);
            await delay(55);
            await window.vm.command('scan', [make | 0x80]);
            await delay(95);
          }
        }
        const initialized = await launch();
        const first = await window.vm.command('start');
        await delay(18_000);
        if (board === 'compaq') {
          await keys(59); // F1, wait for DOS, then SETUP.
          await delay(7_000);
          await keys(31, 18, 20, 22, 25, 28);
          await delay(3_000);
          for (const scan of [[28], [28], [28], [28], [49, 28], [7, 28], [3, 28], [28], [49, 28], [28]]) {
            await keys(...scan);
            await delay(1_250);
          }
          await delay(17_000);
        }
        await window.vm.command('stop');
        const saved = (await window.vm.command('capture')).nvram;
        if (!saved) throw Error('Real guest Setup did not produce a non-default NVRAM record');

        const invalid = await launch({ ...saved, sha256: '0'.repeat(64) })
          .then(() => null, error => error.code);
        const mismatch = await launch(saved, unsupported).then(() => null, error => error.code);
        const fresh = await launch(recovered ?? saved);
        const resumed = await window.vm.command('start');
        await delay(19_000);
        await window.vm.command('stop');
        const restored = (await window.vm.command('capture')).nvram;
        let columns80 = null;
        if (board === 'compaq') {
          const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(
            `${saved.codec}:${saved.definitionDigest}:${saved.biosSha256}:2`,
          ));
          const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
          await launch({ ...saved, value: 2, sha256: hash });
          const status = await window.vm.command('start');
          await delay(19_000);
          await window.vm.command('stop');
          const record = (await window.vm.command('capture')).nvram;
          columns80 = { status, record };
        }
        return { initialized, first, saved, invalid, mismatch, fresh, resumed, restored, columns80 };
      }, { board, guest, unsupported: input, recovered });
      assert.equal(results.initialized.nvramCodec, 'pcx86-at-cmos-v1');
      assert.equal(results.saved.value, 1);
      assert.equal(results.invalid, 'nvram-invalid');
      assert.equal(results.mismatch, 'nvram-invalid');
      assert.equal(results.fresh.nvramCodec, 'pcx86-at-cmos-v1');
      assert.deepEqual(results.resumed.cmos, results.first.cmos);
      assert.equal(results.resumed.cmos.baseKiB, 640);
      assert.equal(results.resumed.cmos.extendedKiB, 0);
      assert.deepEqual(results.restored, results.saved);
      if (recovered) assert.deepEqual(recovered, results.saved);
      if (board === 'compaq') {
        assert.equal(results.columns80?.record.value, 2);
        assert.deepEqual(results.columns80?.status.cmos, results.first.cmos);
      }
    });
  }
  await t.test('CSP, sandbox, authenticated parent, exact pairing and one-port acceptance', async () => {
    const results = await page.evaluate(async identity => {
      await window.newFrame({ configuredOrigin: 'http://127.0.0.1:1' });
      const wrongOriginConfig = await window.vm.connect({ wait: 150 });
      await window.newFrame({ sandbox: 'allow-scripts' });
      const opaqueOrigin = await window.vm.connect({ wait: 150 });
      const vm = await window.newFrame();
      const sibling = document.createElement('iframe');
      document.body.append(sibling);
      // Evaluate in the sibling's realm: origin matches, source window does not.
      const script = sibling.contentDocument.createElement('script');
      script.textContent = 'window.sendTo = (frame, msg, target, ports) => frame.postMessage(msg, target, ports);';
      sibling.contentDocument.body.append(script);
      const failures = [];
      for (const options of [
        { count: 0 }, { count: 2 }, { delta: { adapter: 2 } }, { delta: { protocol: 2 } },
        { delta: { release: `${identity.release}-bad` } }, { delta: { profileSha256: '0'.repeat(64) } },
        { delta: { session: 'f'.repeat(32) } }, { delta: { session: 'no' } }, { delta: { extra: true } },
        { target: location.origin }, { source: sibling.contentWindow.sendTo },
      ]) failures.push(await vm.connect({ ...options, wait: 140 }));
      sibling.remove();
      const ready = await vm.connect();
      const sandbox = [...vm.iframe.sandbox].sort();
      const isolated = vm.iframe.contentDocument === null;
      const duplicate = await vm.connect({ wait: 150 });
      const status = await vm.command('status');
      return { wrongOriginConfig, opaqueOrigin, failures, ready, expected: { ...vm.envelope, type: 'pcjs-ready' },
        sandbox, isolated, duplicate, status };
    }, identity);
    assert.equal(results.wrongOriginConfig, null);
    assert.equal(results.opaqueOrigin, null);
    assert(results.failures.every(row => row === null));
    assert.deepEqual(results.ready, results.expected);
    assert.deepEqual(results.status, { state: 'transport-ready' });
    assert.deepEqual(results.sandbox, ['allow-same-origin', 'allow-scripts']);
    assert.equal(results.duplicate, null);
    assert(results.isolated);
    const runtimeFrame = page.frames().find(frame => frame.url().startsWith(runtime));
    const isolation = await runtimeFrame.evaluate(async () => {
      let parentDenied = false;
      try { void parent.document; } catch { parentDenied = true; }
      const connected = await fetch('/denied').then(() => true, () => false);
      return { parentDenied, connected, harness: 'emuCatPCx86ConstructionHarness' in window, legacy: 'emuCatPCx86' in window };
    });
    assert.deepEqual(isolation, { parentDenied: true, connected: false, harness: false, legacy: false });
    const outsider = await browser.newPage();
    await outsider.goto('about:blank');
    const blocked = await outsider.evaluate(async url => {
      const iframe = document.createElement('iframe');
      iframe.src = url;
      const loaded = new Promise(resolve => iframe.onload = resolve);
      document.body.append(iframe);
      await loaded;
      return iframe.contentDocument === null;
    }, `${runtime}/runtime.html`);
    assert(blocked);
    assert(!outsider.frames().some(frame => frame.url().startsWith(runtime)), 'frame-ancestors did not block the outsider');
    await outsider.close();
  });

  await t.test('production initialization, ordered commands, rendering, input and logical stop', async () => {
    const result = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      const refuse = name => vm.command(name).catch(error => error.code);
      const beforeStart = await refuse('start');
      const ready = await vm.initialize(input);
      const repeatedInit = await refuse('initialize');
      const started = await vm.command('start');
      const sequence = [[0x2a], [0x1e], [0x9e], [0xaa]];
      for (const scan of sequence) await vm.command('scan', scan);
      const invalidScan = await vm.command('scan', [0xff]).catch(error => error.code);
      await vm.command('releaseAll');
      const screen = await vm.command('display', { display: null });
      const image = await vm.command('screenshot', { display: null });
      const pngHeader = await image.png.slice(0, 24).arrayBuffer();
      const png = [...new Uint8Array(pngHeader, 0, 8)];
      const dimensions = [new DataView(pngHeader).getUint32(16), new DataView(pngHeader).getUint32(20)];
      const paused = await vm.command('pause');
      const resumed = await vm.command('resume');
      const stopped = await vm.command('stop');
      const repeatedStop = await vm.command('stop');
      const reset = await vm.command('reset');
      return { beforeStart, ready, repeatedInit, started, invalidScan, screen, png, dimensions, paused, resumed, stopped, repeatedStop, reset };
    }, input);
    assert(matchWire(wire.commands.initialize.result, result.ready));
    topology(result.ready.effective, pc);
    assert.equal(result.beforeStart, 'invalid-state');
    assert.equal(result.repeatedInit, 'invalid-state');
    assert.equal(result.invalidScan, 'invalid-input');
    assert.equal(result.started.running, true);
    assert.equal(result.resumed.running, true);
    assert.equal(result.paused.running, false);
    assert.equal(result.stopped.state, 'paused');
    assert.deepEqual(result.repeatedStop, result.stopped);
    assert.equal(result.reset.state, 'paused');
    assert.deepEqual(result.png, [137, 80, 78, 71, 13, 10, 26, 10]);
    const presentation = [result.screen.presentationWidth, result.screen.presentationHeight];
    assert.deepEqual(result.dimensions, presentation);
    if (process.env.PCJS_ABI3_TOPOLOGY_EXAMPLE) await writeFile(process.env.PCJS_ABI3_TOPOLOGY_EXAMPLE,
      `${JSON.stringify(result.ready, null, 2)}\n`);
    const runtimeFrame = page.frames().find(frame => frame.url().startsWith(runtime));
    assert.deepEqual(await runtimeFrame.locator('#guest canvas').evaluate(canvas => [canvas.width, canvas.height]),
      presentation);
    assert.deepEqual(await page.evaluate(() => window.vm.command('dispose')), { state: 'disposed' });
  });

  await t.test('protocol faults are terminal; overlap and cancellation suppress late callbacks', async () => {
    const cases = await page.evaluate(async input => {
      const cases = [];
      for (const name of ['replay', 'skip', 'wrong-session', 'unknown', 'malformed', 'invalid-payload', 'overlap', 'cancel']) {
        const vm = await window.newFrame();
        await vm.connect();
        let result;
        switch (name) {
        case 'replay':
          await vm.command('status');
          result = await vm.send('status', null, { overrides: { id: 1 } });
          break;
        case 'skip': result = await vm.send('status', null, { overrides: { id: 5 } }); break;
        case 'wrong-session':
          result = await vm.send('status', null, { overrides: { session: '0'.repeat(32) }, ms: 140 });
          break;
        case 'unknown': result = await vm.send('unknown'); break;
        case 'malformed': result = await vm.send('status', null, { overrides: { extra: true }, ms: 140 }); break;
        case 'invalid-payload': result = await vm.send('status', {}); break;
        case 'overlap':
          await vm.initialize(input);
          await vm.command('start');
          // Canvas encoding completes asynchronously; both sends precede the response.
          result = await Promise.all([vm.send('screenshot', { display: null }), vm.send('status', null, { ms: 300 })]);
          break;
        case 'cancel': {
          const captured = vm.send('initialize', { ...input }, { ms: 140 });
          vm.close();
          result = await captured;
          break;
        }
        }
        const later = name === 'cancel' ? null : await vm.send('status', null, { ms: 140 });
        cases.push([name, result, later]);
      }
      return cases;
    }, input);
    const [[, replay, replayLate], [, skip], [, wrong], [, unknown], [, malformed], [, invalid, after], [, overlap], [, cancelled]] = cases;
    assert.equal(replay.error.code, 'out-of-order');
    assert.equal(replayLate, null);
    assert.equal(skip.error.terminal, true);
    assert.equal(wrong, null);
    assert.equal(unknown.error.code, 'bad-envelope');
    assert.equal(malformed, null);
    assert.equal(invalid.error.terminal, false);
    assert.equal(after.result.state, 'transport-ready');
    assert.equal(overlap[0].error.code, 'operation-in-progress');
    assert.equal(overlap[0].id, 4);
    assert.equal(cancelled, null);
  });

  await t.test('asset descriptors, decoded hashes, private buffers, and exact media geometry', async () => {
    const xt = fixture('ibm-xt-5160'), at = fixture('ibm-at-5170');
    const withDisk = requestFor(at);
    withDisk.media.hardDisks[0] = hardMedium(at);
    const withFloppy = requestFor(xt);
    withFloppy.media.floppies[0] = floppyMedium(xt);
    const errors = await page.evaluate(async ({ input, disk, floppy }) => {
      const cases = [
        [input, v => { v.definition.digest = '0'.repeat(64); }],
        [input, v => { v.firmware.pop(); }],
        [input, v => { v.firmware.push({ ...v.firmware[0] }); }],
        [input, v => { v.firmware[0].decoded.sha256 = '0'.repeat(64); }],
        [input, v => { v.firmware[0].buffer = new ArrayBuffer(524289); }],
        [input, v => { v.firmware[0].consumer = 'wrongConsumer'; }],
        [input, v => { v.firmware[0].buffer = new ArrayBuffer(8, { maxByteLength: 16 }); }],
        [floppy, v => { v.media.floppies[0].slot = 'B'; }],
        [disk, v => { v.media.hardDisks[0].table = 'COMPAQ'; }],
        [disk, v => { v.media.hardDisks[0].chs = [820, 3, 17, 512]; }],
        [disk, v => { v.media.hardDisks.reverse(); }],
      ];
      const results = [];
      for (const [base, modify] of cases) {
        const vm = await window.newFrame();
        await vm.connect();
        results.push(await vm.initialize(structuredClone(base), modify).then(() => null, error => [error.code, error.terminal]));
      }
      return results;
    }, { input, disk: payload(withDisk), floppy: payload(withFloppy) });
    assert.deepEqual(errors, ['digest_mismatch', ...Array(6).fill('asset-integrity'), ...Array(4).fill('media-geometry')]
      .map(reason => [reason, true]));
  });

  await t.test('COMPAQ maximum primary HDD and two 1440 KiB floppies; exchange, refused replacement, terminal capture', async () => {
    const d = fixture('deskpro-386');
    part(d, 'hdc').slots[0].constraint = { type: 35, chs: diskGeometry('COMPAQ', 35) };
    part(d, 'fdc').slots.forEach(slot => { slot.capacityKiB = 1440; });
    const request = requestFor(rehash(d));
    request.media.hardDisks[0] = hardMedium(request.definition);
    new Uint8Array(request.media.hardDisks[0].bytes)[128] = 0x95;
    request.media.floppies = ['A', 'B'].map(slot => floppyMedium(request.definition, slot, 1440));
    const result = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      const effective = (await vm.initialize(input)).effective;
      await vm.command('start');
      const controller = effective.floppy.id;
      const wrong = await vm.command('exchange', { controller: 'notFdc', slot: 'A', medium: null }).catch(e => e.code);
      const exchange = await vm.command('exchange', { controller, slot: 'A', medium: null });
      await vm.command('stop');
      const descriptor = await vm.command('capture', null, { ms: 30_000 });
      const exports = descriptor.exports.map(({ bytes, ...row }) => ({ ...row, size: bytes.byteLength,
        marker: new Uint8Array(bytes)[128] }));
      return { effective, wrong, exchange, state: descriptor.state, exports,
        late: await vm.send('status', null, { ms: 150 }) };
    }, payload(request));
    assert.equal(result.wrong, 'media-geometry');
    assert.deepEqual(result.exchange.exports, []);
    assert.equal(result.exchange.status.floppies[0].selected, null);
    assert.equal(result.exchange.status.floppies[1].selected.readOnly, true);
    assert.equal(result.state, 'disposed');
    assert.equal(result.late, null);
    assert.deepEqual(result.exports, [{ controller: part(d, 'hdc').id, slot: 0, id: 'synthetic-hard',
      chs: [966, 8, 34, 512], size: 134529024, marker: 0x95 }]);
  });

  for (const [drive, capacity] of [[180, 160], [180, 180], [360, 160], [360, 180], [360, 320], [360, 360]]) {
    await t.test(`generated 5150 ${drive} KiB drive boots, writes and exports exact ${capacity} KiB media`, async () => {
      const definition = fixture('ibm-pc-5150');
      const request = requestFor(definition);
      request.media.floppies[0] = floppyMedium(definition, 'A', capacity);
      program(request, bootFromFloppy());
      const boot = writeFloppySector(0, 0x1c, [0, 0, 2]);
      const generated = generatedRequestFor(request);
      part(generated.definition, 'fdc').slots[0].capacityKiB = drive;
      generated.definition = rehash(generated.definition);
      const result = await page.evaluate(async ({ input, boot }) => {
        const vm = await window.newFrame();
        await vm.connect();
        const { effective } = await vm.initialize(input);
        const { length, marker, ...initial } = input.media.floppies[0];
        const bytes = new ArrayBuffer(length);
        new Uint8Array(bytes).set(boot);
        new Uint8Array(bytes).set([0x55, 0xaa], 510);
        const medium = { ...initial, id: 'floppy-replacement', readOnly: false, bytes };
        await vm.command('exchange', { controller: initial.controller, slot: 'A', medium }, { transfer: [bytes] });
        await vm.command('start');
        for (let i = 0; i < 80; i++) {
          const status = await vm.command('status');
          if (status.floppies[0].changed && !status.busy) break;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        await vm.command('stop');
        const capture = await vm.command('capture');
        return { effective, exports: capture.exports.map(({ bytes, chs }) => ({
          chs, length: bytes.byteLength, first: new Uint8Array(bytes)[0], secondSector: new Uint8Array(bytes)[512],
        })) };
      }, { input: payload(generated), boot });
      assert.equal(result.effective.floppy.slots[0].capacityKiB, drive);
      assert.deepEqual(result.exports, [{ chs: request.media.floppies[0].chs, length: capacity * 1024,
        first: boot[0], secondSector: 0x42 }]);
    });
  }

  for (const [model, capacity] of [['cga', 1200], ['ega', 1200], ['vga', 1200], ['vga', 1440]]) {
    await t.test(`DeskPro ${model.toUpperCase()} ${capacity} KiB drive mounts, exchanges and writes 720 KiB media`, async () => {
      const definition = deskproVideo(model);
      part(definition, 'fdc').slots[0].capacityKiB = capacity;
      const request = requestFor(rehash(definition));
      request.media.floppies[0] = floppyMedium(definition, 'A', 720);
      program(request, writeFloppySector(0, 0x1c, [79, 1, 9]));
      const result = await page.evaluate(async input => {
        const vm = await window.newFrame();
        await vm.connect();
        const { effective } = await vm.initialize(input);
        const { length, marker, ...initial } = input.media.floppies[0];
        const send = chs => {
          const bytes = new ArrayBuffer(length);
          const medium = { ...initial, id: 'replacement-720', chs, readOnly: false, bytes };
          return vm.command('exchange', { controller: initial.controller, slot: 'A', medium }, { transfer: [bytes] });
        };
        const rejected = await send([40, 2, 18, 512]).then(() => null, error => error.code);
        const before = (await vm.command('status')).floppies[0].selected;
        const exchanged = await send(initial.chs);
        const running = await vm.command('start');
        for (let i = 0; i < 50; i++) {
          const status = await vm.command('status');
          if (status.floppies[0].changed && !status.busy) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        await vm.command('stop');
        const captured = await vm.command('capture');
        return { effective, running, rejected, before, exchanged,
          exports: captured.exports.map(({ bytes, ...row }) => ({ ...row, length: bytes.byteLength,
            tail: new Uint8Array(bytes)[bytes.byteLength - 512] })) };
      }, payload(request));
      const chs = [80, 2, 9, 512];
      assert.equal(result.effective.displays[0].model, model);
      assert.equal(result.effective.floppy.slots[0].capacityKiB, capacity);
      assert.equal(result.running.cmos.floppyTypes, capacity === 1440 ? 0x42 : 0x22);
      assert.deepEqual(result.effective.floppy.slots[0].selected, { id: 'synthetic-floppy-a', chs, readOnly: true });
      assert.equal(result.rejected, 'media-geometry');
      assert.deepEqual(result.before, result.effective.floppy.slots[0].selected);
      assert.deepEqual(result.exchanged.status.floppies[0].selected, { id: 'replacement-720', chs, readOnly: false });
      assert.deepEqual(result.exchanged.exports, []);
      assert.deepEqual(result.exports, [{ controller: part(definition, 'fdc').id, slot: 'A',
        id: 'replacement-720', chs, length: 737280, tail: 0x42 }]);
    });
  }

  await t.test('ISO 102 Set-1 bytes reach the guest; earlier models reject the extra physical key', async () => {
    const request = model => {
      const definition = deskproVideo('vga');
      part(definition, 'keyboard').model = model;
      definition.capabilities = requiredCapabilities(definition.components);
      return requestFor(rehash(definition));
    };
    for (const model of ['us84', 'us101']) {
      assert.deepEqual(await page.evaluate(async input => {
        const vm = await window.newFrame();
        await vm.connect();
        const { effective } = await vm.initialize(input);
        await vm.command('start');
        const refused = [];
        for (const byte of [0x56, 0xd6])
          refused.push(await vm.command('scan', [byte]).then(() => null, error => error.code));
        return { model: effective.keyboard.model, refused };
      }, payload(request(model))), { model, refused: ['invalid-input', 'invalid-input'] });
    }

    const input = request('iso102');
    input.media.floppies[0] = { ...floppyMedium(input.definition, 'A', 1200), readOnly: false };
    const scans = [[0x2b], [0xab], [0x56], [0xd6], [0xe0, 0x48], [0xe0, 0xc8],
      [0x48], [0xc8], [0x45], [0xc5], [0x56]];
    const expected = [...scans.flat(), 0xd6];
    // Poll port 64h and log bytes read from port 60h to DS:1000, then export them through FDC DMA.
    program(input, [0x31, 0xc0, 0x8e, 0xd8, 0x8e, 0xc0, 0xfc, 0xbf, 0, 0x10,
      0xb0, 0xae, 0xe6, 0x64, 0xb9, expected.length, 0,
      0xe4, 0x64, 0xa8, 1, 0x74, 0xfa, 0xe4, 0x60, 0xaa, 0xe2, 0xf5,
      0x30, 0xc0, ...writeFloppySector(0, 0x1c).slice(9)]);
    const result = await page.evaluate(async ({ input, scans, length }) => {
      const vm = await window.newFrame();
      await vm.connect();
      const { effective } = await vm.initialize(input);
      await vm.command('start');
      const refused = await vm.command('scan', [0xe0, 0x56]).then(() => null, error => error.code);
      for (const scan of scans) await vm.command('scan', scan);
      await vm.command('releaseAll');
      for (let i = 0; i < 50; i++) {
        const status = await vm.command('status');
        if (status.floppies[0].changed && !status.busy) break;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      await vm.command('stop');
      const { exports } = await vm.command('capture');
      return { model: effective.keyboard.model, refused,
        scans: exports[0] ? Array.from(new Uint8Array(exports[0].bytes, 0, length)) : null };
    }, { input: payload(input), scans, length: expected.length });
    assert.deepEqual(result, { model: 'iso102', refused: 'invalid-input', scans: expected });
  });

  await t.test('native AT PIO busy and XT DMA interrupted writes never yield successful exports', async () => {
    for (const model of ['ibm-at-5170', 'ibm-xt-5160']) {
      const at = model === 'ibm-at-5170';
      const request = requestFor(fixture(model));
      request.media.hardDisks[0] = hardMedium(request.definition);
      // AT writes one word of a sector; XT requests a sector with a short DMA count.
      program(request, at ? [0xba, 0xf2, 1, 0xb0, 1, 0xee, 0x42, 0xee, 0x42, 0x30, 0xc0, 0xee, 0x42, 0xee, 0x42,
        0xb0, 0xa0, 0xee, 0x42, 0xb0, 0x30, 0xee, 0xba, 0xf0, 1, 0xb8, 0x34, 0x12, 0xef, 0xeb, 0xfe] :
        [0x30, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0, 0x10, 0x42, 0xe6, 0x0c, 0xe6, 0x06, 0xb0, 0x10, 0xe6, 0x06,
          0xb0, 0xff, 0xe6, 0x07, 0xb0, 0, 0xe6, 0x07, 0x30, 0xc0, 0xe6, 0x82, 0xb0, 0x4b, 0xe6, 0x0b, 0xb0, 3, 0xe6, 0x0a,
          0xba, 0x22, 3, 0x30, 0xc0, 0xee, 0xba, 0x20, 3, 0xb0, 0x0a, 0xee, 0x30, 0xc0, 0xee, 0xee, 0xee, 0xb0, 1,
          0xee, 0x30, 0xc0, 0xee, 0x42, 0xec, 0xa8, 0x20, 0x74, 0xfb, 0x4a, 0xec, 0xeb, 0xfe]);
      const result = await page.evaluate(async ({ input, at }) => {
        const vm = await window.newFrame();
        await vm.connect();
        await vm.initialize(input);
        await vm.command('start');
        for (let i = 0; i < 50; i++) {
          const status = await vm.command('status');
          if (at ? status.busy : status.aborted) break;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        const stopped = await vm.command('stop');
        const refusal = await vm.send('capture');
        await vm.command('dispose');
        return { stopped, refusal };
      }, { input: payload(request), at });
      assert.equal(at ? result.stopped.busy : result.stopped.aborted, true);
      assert.equal(result.refusal.ok, false);
      assert.equal(result.refusal.error.code, at ? 'media-busy' : 'capture-unstable');
      assert.equal(result.refusal.error.terminal, false);
      assert(!Object.hasOwn(result.refusal, 'result'));
    }
  });

  await t.test('native serial mouse activates only after guest UART setup; bounded input and release', async () => {
    const request = requestFor(fixture('ibm-at-5170'));
    program(request, [0xba, 0xfc, 3, 0xb0, 0x0b, 0xee, 0xeb, 0xfe]);
    const result = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      const ready = await vm.initialize(input);
      await vm.command('start');
      for (let i = 0; i < 50; i++) {
        if ((await vm.command('status')).mouseActive) break;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      const moved = await vm.command('mouse', { dx: 5, dy: 6, buttons: 1 });
      const bounds = await vm.send('mouse', { dx: 128, dy: 0, buttons: 0 });
      let pressure;
      for (let i = 0; i < 32 && !pressure; i++) {
        const result = await vm.send('mouse', { dx: 0, dy: 0, buttons: i % 2 ? 0 : 3 });
        if (!result.ok) pressure = result.error.code;
      }
      await vm.command('releaseAll');
      await vm.command('dispose');
      return { supported: ready.operations.find(row => row.command === 'mouse'), moved, bounds, pressure };
    }, payload(request));
    assert.equal(result.supported.conditional, 'peripheral.mouse');
    assert.equal(result.moved.mouseActive, true);
    assert.equal(result.bounds.error.code, 'invalid-input');
    assert.equal(result.pressure, 'input-backpressure');
  });

  await t.test('four physical floppy positions and changed outgoing RAW through exchange', async () => {
    const definition = fixture('ibm-pc-5150');
    const fdc = part(definition, 'fdc'), board = part(definition, 'chipset');
    board.sw1 = board.sw1.slice(0, 6) + '00';
    fdc.slots.push({ ...fdc.slots[0], id: 'C' }, { ...fdc.slots[0], id: 'D' });
    const request = requestFor(rehash(definition));
    request.media.floppies[3] = { ...floppyMedium(definition, 'D'), readOnly: false };
    program(request, writeFloppySector(3, 0x8f));
    const result = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      const ready = await vm.initialize(input);
      await vm.command('start');
      for (let i = 0; i < 50; i++) {
        const status = await vm.command('status');
        if (status.floppies[3].changed && !status.busy) break;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      const stopped = await vm.command('stop');
      const { status, exports } = await vm.command('exchange', { controller: ready.effective.floppy.id, slot: 'D', medium: null });
      await vm.command('dispose');
      return { stopped, slots: status.floppies, exports: exports.map(({ bytes, ...row }) => ({ ...row, length: bytes.byteLength,
        marker: new Uint8Array(bytes)[0] })) };
    }, payload(request));
    assert.equal(result.stopped.floppies[3].motor, true);
    assert.equal(result.stopped.floppies[3].changed, true);
    assert.deepEqual(result.slots.map(({ slot, selected }) => [slot, selected]), ['A', 'B', 'C', 'D'].map(slot => [slot, null]));
    assert.deepEqual(result.exports, [{ controller: fdc.id, slot: 'D', id: 'synthetic-floppy-d', chs: [40, 2, 9, 512],
      length: 368640, marker: 0x42 }]);
  });

  await t.test('capture commits a changed floppy and primary HDD together, but never a read-only floppy write', async () => {
    const definition = fixture('ibm-xt-5160');
    for (const readOnly of [false, true]) {
      const request = requestFor(definition);
      request.media.floppies[0] = { ...floppyMedium(definition), readOnly };
      request.media.hardDisks[0] = hardMedium(definition);
      new Uint8Array(request.media.hardDisks[0].bytes)[128] = 0x76;
      program(request, writeFloppySector(0, 0x1c));
      const result = await page.evaluate(async input => {
        const vm = await window.newFrame();
        await vm.connect();
        await vm.initialize(input);
        await vm.command('start');
        for (let i = 0; i < 50; i++) {
          const status = await vm.command('status');
          if (status.floppies[0].motor && !status.busy) break;
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        const stopped = await vm.command('stop');
        const captured = await vm.command('capture');
        return { stopped, state: captured.state, exports: captured.exports.map(({ slot, bytes }) =>
          [slot, bytes.byteLength, new Uint8Array(bytes)[slot === 0 ? 128 : 0]]) };
      }, payload(request));
      assert.equal(result.state, 'disposed');
      assert.equal(result.stopped.floppies[0].changed, !readOnly);
      assert.deepEqual(result.exports, [...(readOnly ? [] : [['A', 368640, 0x42]]), [0, 10653696, 0x76]]);
    }
  });

  await t.test('dual display requires selection and switches visible canvases without reconstruction', async () => {
    const definition = fixture('ibm-pc-5150'), display = part(definition, 'video');
    const mono = { ...display, id: 'mono', model: 'mda', memoryBytes: 4096, font: { ...display.font, firmware: 'fw-mono' } };
    definition.components.splice(definition.components.indexOf(display) + 1, 0, mono);
    definition.firmware.push({ ...definition.firmware.find(row => row.id === display.font.firmware), id: 'fw-mono', consumer: 'mono' });
    definition.capabilities = requiredCapabilities(definition.components);
    await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      await vm.initialize(input);
    }, payload(requestFor(rehash(definition))));
    const frame = page.frames().find(frame => frame.url().startsWith(runtime));
    assert.equal(await frame.locator('#guest canvas').count(), 0);
    const result = await page.evaluate(async ids => {
      const vm = window.vm;
      const started = await vm.command('start');
      const ambiguous = await vm.send('display', { display: null });
      const displays = [];
      const png = [];
      for (const display of ids) {
        displays.push(await vm.command('display', { display }));
        const shot = await vm.command('screenshot', { display });
        png.push([shot.display, shot.png.type, shot.png.size]);
      }
      return { started, ambiguous, displays, png, active: (await vm.command('status')).activeDisplay };
    }, [display.id, mono.id]);
    assert.equal(result.started.activeDisplay, null);
    assert.equal(result.ambiguous.error.code, 'invalid-input');
    assert.deepEqual(result.displays.map(({ id, address }) => [id, address]), [[display.id, 0xb8000], ['mono', 0xb0000]]);
    assert.equal(result.active, 'mono');
    assert(result.png.every(([, type, length]) => type === 'image/png' && length > 0));
    assert.equal(await frame.locator('#guest canvas').count(), 1);
    await page.evaluate(() => window.vm.command('dispose'));
  });

  if (manifest.constructionVersions.includes(2)) await t.test('v2 wire rejects v1 firmware descriptors and unsupported versions', async () => {
    const request = payload(generatedRequestFor(requestFor(pc)));
    const errors = await page.evaluate(async ({ request, legacy }) => {
      const failures = [];
      for (const input of [{ ...request, firmware: legacy.firmware }, { ...request, definition: { ...request.definition, version: 3 } }]) {
        const vm = await window.newFrame();
        await vm.connect();
        failures.push(await vm.initialize(input).then(() => null, error => [error.code, error.terminal]));
      }
      return failures;
    }, { request, legacy: input });
    assert.deepEqual(errors, [['asset-integrity', true], ['schema_version', true]]);
  });

  for (const version of manifest.constructionVersions) await t.test(`native CGA text output is visible and the PNG matches (definition v${version})`, async () => {
    const request = requestFor(pc);
    // Select CGA text and fill B800:0000 with characters on a blue background.
    program(request, [0xba, 0xd8, 3, 0xb0, 0x29, 0xee, 0xb8, 0, 0xb8, 0x8e, 0xc0,
      0x31, 0xff, 0xb8, 0x41, 0x1f, 0xb9, 0xd0, 7, 0xfc, 0xf3, 0xab, 0xeb, 0xfe]);
    const selected = version === 2 ? generatedRequestFor(request) : request;
    const admitted = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      const result = await vm.initialize(input);
      await vm.command('start');
      return result;
    }, payload(selected));
    assert.equal(admitted.definitionDigest, selected.definition.digest);
    topology(admitted.effective, selected.definition);
    const frame = page.frames().find(frame => frame.url().startsWith(runtime));
    const color = () => {
      const canvas = document.querySelector('#guest canvas');
      return [...canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data];
    };
    await frame.waitForFunction(() => {
      const canvas = document.querySelector('#guest canvas');
      const [r, g, b] = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
      return r === 0 && g === 0 && b > 0;
    }, null, { timeout: 3_000 });
    await page.evaluate(() => window.vm.command('stop'));
    const visible = await frame.evaluate(color);
    const screenshot = await page.evaluate(async () => {
      const { png } = await window.vm.command('screenshot', { display: null });
      const bitmap = await createImageBitmap(png);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [...context.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data];
    });
    assert.deepEqual(screenshot, visible);
    await page.evaluate(() => window.vm.command('dispose'));
  });

  await t.test('partial initialization, pagehide and parent cancellation retire the document', async () => {
    await page.evaluate(async () => {
      const vm = await window.newFrame();
      await vm.connect();
    });
    let frame = page.frames().find(frame => frame.url().startsWith(runtime));
    await frame.evaluate(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    const result = await page.evaluate(input => window.vm.initialize(input).catch(error => [error.code, error.terminal]), input);
    assert.deepEqual(result, ['display-unavailable', true]);
    assert.equal(await frame.locator('#guest canvas').count(), 0);
    await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      await vm.initialize(input);
      await vm.command('start');
    }, input);
    const activeURL = await page.evaluate(() => window.vm.iframe.src);
    frame = page.frames().find(frame => frame.url() === activeURL);
    await frame.locator('#guest canvas').waitFor({ state: 'attached', timeout: 3_000 });
    // Closing a port alone is not observable in every browser. Exercise the runtime lifecycle
    // hook separately, then perform the adapter's mandatory close-and-remove cancellation.
    await frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await frame.locator('#guest canvas').waitFor({ state: 'detached', timeout: 3_000 });
    assert.equal(await page.evaluate(() => window.vm.send('status', null, { ms: 150 })), null);
    await Promise.all([
      page.waitForEvent('framedetached', { predicate: detached => detached === frame, timeout: 3_000 }),
      page.evaluate(() => window.vm.close()),
    ]);
  });

  await t.test('native power failure is terminal and drops the presentation', async () => {
    const activeURL = await page.evaluate(async input => {
      const vm = await window.newFrame();
      await vm.connect();
      await vm.initialize(input);
      return vm.iframe.src;
    }, input);
    const frame = page.frames().find(frame => frame.url() === activeURL);
    await frame.evaluate(() => {
      CanvasRenderingContext2D.prototype.createImageData = () => {
        window.nativePowerFault = true;
        throw new DOMException('Synthetic framebuffer allocation failure', 'QuotaExceededError');
      };
    });
    const reply = await page.evaluate(() => window.vm.send('start'));
    assert.equal(await frame.evaluate(() => window.nativePowerFault), true);
    assert.equal(reply?.error?.category, 'device');
    assert.equal(reply.error.code, 'bus-initialization');
    assert.equal(reply.error.terminal, true);
    assert.equal(JSON.stringify(reply).includes('Synthetic framebuffer'), false);
    await frame.locator('#guest canvas').waitFor({ state: 'detached', timeout: 3_000 });
    assert.equal(await page.evaluate(() => window.vm.send('status', null, { ms: 150 })), null);
  });

  await t.test('a port deserialization failure retires the live frame', async () => {
    const activeURL = await page.evaluate(async () => {
      const vm = await window.newFrame();
      return vm.iframe.src;
    });
    const frame = page.frames().find(frame => frame.url() === activeURL);
    await frame.evaluate(() => {
      const add = MessagePort.prototype.addEventListener;
      MessagePort.prototype.addEventListener = function(name, ...args) {
        if (name === 'messageerror') add.call(this, name, event => { window.portDeserializationFault = event.isTrusted; }, { once: true });
        return add.call(this, name, ...args);
      };
    });
    await page.evaluate(async input => {
      await window.vm.connect();
      await window.vm.initialize(input);
    }, input);
    await frame.locator('#guest canvas').waitFor({ state: 'attached', timeout: 3_000 });
    // Wasm modules can be cloned within an agent cluster, but not across these origins.
    await page.evaluate(() => {
      const module = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
      window.vm.port.postMessage(module);
    });
    await frame.locator('#guest canvas').waitFor({ state: 'detached', timeout: 3_000 });
    assert.equal(await frame.evaluate(() => window.portDeserializationFault), true);
    assert.equal(await page.evaluate(() => window.vm.send('status', null, { ms: 150 })), null);
  });

  await t.test('the independent native readiness deadline aborts initialization', async () => {
    const activeURL = await page.evaluate(async () => {
      const vm = await window.newFrame();
      await vm.connect();
      return vm.iframe.src;
    });
    const frame = page.frames().find(frame => frame.url() === activeURL);
    await frame.evaluate(ms => {
      const original = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => {
        if (delay !== ms) return original(callback, delay, ...args);
        // Synthetic assets normally become ready synchronously. Make the separate deadline win
        // before native readiness can complete, without exposing an engine hook in the preview.
        window.setTimeout = original;
        callback(...args);
        return original(() => {}, 0);
      };
    }, wire.deadlines.nativeReadiness);
    const reply = await page.evaluate(input =>
      window.vm.initialize(input).catch(error => ({ terminal: error.terminal, category: error.category, code: error.code })), input);
    assert.deepEqual(reply, { terminal: true, category: 'device', code: 'device-readiness' });
    assert.equal(await frame.locator('#guest canvas').count(), 0);
    assert.equal(await page.evaluate(() => window.vm.send('status', null, { ms: 150 })), null);
  });

  await t.test('host and runtime deadlines retire stale sessions and suppress late encodes', async () => {
    await page.clock.install();
    try {
      await page.evaluate(() => window.newFrame().then(() => undefined));
      await page.clock.fastForward(10_010);
      assert.equal(await page.evaluate(() => window.vm.connect({ wait: 150 })), null);
      await page.evaluate(async input => {
        const vm = await window.newFrame();
        await vm.connect();
        await vm.initialize(input);
        await vm.command('start');
        await vm.command('stop');
      }, input);
      const frame = page.frames().find(frame => frame.url().startsWith(runtime));
      await frame.evaluate(() => { HTMLCanvasElement.prototype.toBlob = callback => { window.finishPng = callback; }; });
      await page.evaluate(() => { window.timed = window.vm.send('screenshot', { display: null }, { ms: 60_000 }); });
      await frame.waitForFunction(() => typeof window.finishPng === 'function');
      await page.clock.fastForward(30_010);
      const reply = await page.evaluate(() => window.timed);
      assert.equal(reply.error.code, 'timeout');
      assert.equal(reply.error.terminal, true);
      await frame.evaluate(() => window.finishPng(new Blob(['late'], { type: 'image/png' })));
      assert.equal(await page.evaluate(() => window.vm.send('status', null, { ms: 150 })), null);
      assert.equal(await frame.locator('#guest canvas').count(), 0);
    } finally {
      await page.clock.resume();
    }
  });

  const inventory = inventoryFile && JSON.parse(await readFile(inventoryFile, 'utf8'));
  const baseline = JSON.parse(await readFile(new URL('../construction/b3-inventory-coverage.json', import.meta.url), 'utf8'));
  const report = [];
  const rows = inventory ? inventory.results.filter(row => row.definition) :
    ['ibm-pc-5150', 'ibm-xt-5160', 'ibm-at-5170', 'ibm-xt-ega', 'deskpro-386'].map(name => ({ root: name, definition: fixture(name) }));
  if (inventory) assert.equal(rows.length, baseline.rows.filter(row => row.digest).length);
  for (const { root, digest, definition } of rows) {
    const evidence = { source: root, digest: definition.digest, capability: false, handshake: false, initialization: false,
      topology: false, execution: false, disposal: false, failure: null };
    report.push(evidence);
    await t.test(`native wire: ${root}`, async () => {
      try {
        await verifyDefinition(definition);
        if (inventory) assert.equal(definition.digest, digest);
        if (inventory) assert.equal(definition.digest, baseline.rows.find(row => row.source === root).digest);
        checkCapabilities(definition);
        evidence.capability = true;
        const result = await page.evaluate(async input => {
          const vm = await window.newFrame();
          const outcome = {};
          try {
            outcome.handshake = (await vm.connect())?.type === 'pcjs-ready';
            outcome.initialization = await vm.initialize(input);
            outcome.start = await vm.command('start');
            outcome.stop = await vm.command('stop');
            outcome.disposal = await vm.command('dispose');
          } catch (error) {
            outcome.failure = error.code ?? error.message;
          } finally {
            vm.close();
          }
          return outcome;
        }, payload(requestFor(definition)));
        evidence.handshake = result.handshake === true;
        evidence.initialization = result.initialization?.state === 'ready' && result.initialization.definitionDigest === definition.digest;
        evidence.execution = result.start?.running === true && result.stop?.state === 'paused' && result.stop.running === false;
        evidence.disposal = result.disposal?.state === 'disposed';
        assert.equal(result.failure, undefined);
        assert(evidence.handshake && evidence.initialization && evidence.execution && evidence.disposal);
        topology(result.initialization.effective, definition);
        assert(result.initialization.effective.floppy.slots.every(slot => slot.selected === null));
        assert(result.initialization.effective.hardDisk?.slots.every(slot => slot.selected === null) ?? true);
        const expected = manifest.constructionProfile.operations.concat(Object.entries(manifest.constructionProfile.conditionalOperations)
          .filter(([, cap]) => definition.capabilities.includes(cap)).map(([name]) => name));
        assert.deepEqual(result.initialization.operations.map(row => row.command), expected);
        evidence.topology = true;
      } catch (error) {
        evidence.failure = error.message;
        throw error;
      }
    });
  }
  if (process.env.PCJS_ABI3_EVIDENCE) await writeFile(process.env.PCJS_ABI3_EVIDENCE,
    `${JSON.stringify({ release: manifest.release, sourceCommit: manifest.sourceCommit, profile: identity.profileSha256,
      historicalInventory: inventory?.revision ?? null, rows: report }, null, 2)}\n`);
  assert.deepEqual([...new Set(requests)].sort(), ['/pcx86.js', '/runtime.css', '/runtime.html']);
  assert.deepEqual(exceptions, []);
});
