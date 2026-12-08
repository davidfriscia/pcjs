import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { artifacts, pack, packageFiles, sha256, validateManifest } from './package-runtime.mjs';

const directory = process.env.PCJS_RUNTIME_TEST_DIR;
assert(directory, 'Set PCJS_RUNTIME_TEST_DIR to a built runtime directory');
const files = Object.fromEntries(await Promise.all(artifacts.map(async name => [name, await readFile(join(directory, name))])));
const manifest = JSON.parse(await readFile(join(directory, 'manifest.json')));

test('archive is canonical and manifest rejects corruption and non-runtime files', async () => {
  validateManifest(manifest, files);
  const { bytes, manifest: manifestBytes } = pack(manifest, files);
  assert.deepEqual(await readFile(join(directory, 'manifest.json')), manifestBytes);
  const outerName = `${manifest.release}.tar`;
  assert.deepEqual(await readFile(join(directory, outerName)), bytes);
  assert.equal(await readFile(join(directory, `${outerName}.sha256`), 'utf8'), `${sha256(bytes)}  ${outerName}\n`);
  assert.throws(() => validateManifest(manifest, { ...files, 'install.img': Buffer.from([1]) }));
  assert.throws(() => validateManifest(manifest, { ...files, 'pcx86.js': Buffer.from([1]) }));
  assert.throws(() => validateManifest({ ...manifest, bridgeProtocol: 1 }, files));
  assert.throws(() => validateManifest({ ...manifest, profiles: [] }, files));
});

function server(handler) {
  const instance = createServer(handler);
  return new Promise(resolve => instance.listen(0, '127.0.0.1', () =>
    resolve({ instance, origin: `http://127.0.0.1:${instance.address().port}` })));
}

test('compiled frame uses a single cross-origin port and synthetic bytes only', { timeout: 60_000 }, async t => {
  let runtime, app;
  app = await server((request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html', 'Referrer-Policy': 'origin' });
    response.end(`<iframe sandbox="allow-scripts allow-same-origin" src="${runtime.origin}/runtime.html"></iframe>`);
  });
  t.after(() => app.instance.close());
  const network = [];
  runtime = await server((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname.slice(1);
    network.push(path);
    if (!packageFiles.includes(path) || !files[path]) return response.writeHead(404).end();
    const type = path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript';
    response.writeHead(200, {
      'Content-Type': type,
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; frame-src 'none'; frame-ancestors ${app.origin}; form-action 'none'; base-uri 'none'`,
    });
    response.end(files[path]);
  });
  t.after(() => runtime.instance.close());
  const browser = await chromium.launch(process.env.PCJS_CHROMIUM_PATH ? { executablePath: process.env.PCJS_CHROMIUM_PATH } : {});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.exposeFunction('navigateRuntime', async () => {
    const frame = page.frames().find(candidate => candidate.url() === `${runtime.origin}/runtime.html`);
    await frame.evaluate(() => location.replace('?self-navigation'));
  });
  await page.goto(app.origin);
  const result = await page.evaluate(async origin => {
    const frame = document.querySelector('iframe');
    let session = '0123456789abcdef0123456789abcdef';
    function start(protocol, target = origin) {
      const { port1, port2 } = new MessageChannel();
      frame.contentWindow.postMessage({ type: 'pcjs-connect', protocol, session }, target, [port2]);
      return port1;
    }
    function receive(port, timeout = 3000) {
      return new Promise(resolve => {
        const done = value => { clearTimeout(timer); resolve(value); };
        const timer = setTimeout(() => { port.onmessage = null; done(null); }, timeout);
        port.onmessage = ({ data }) => done(data);
      });
    }
    const bad = start(1);
    const refusedProtocol = (await receive(bad, 150)) === null;
    bad.close();
    let port = start(2);
    const ready = await receive(port);
    let id = 0;
    async function command(command, payload = null, transfer = []) {
      port.postMessage({ id: ++id, session, command, payload }, transfer);
      const response = await receive(port, 7500);
      if (response?.id !== id || response?.session !== session) throw Error(`Invalid response to ${command}`);
      return response;
    }
    async function run(name, payload, transfers) {
      const response = await command(name, payload, transfers);
      if (!response.ok) throw Error(`${name}: ${response.error}`);
      return response.result;
    }
    const at = (bios, disk) => ({
      machine: 'ibm-at-5170-rev3-cga', firmware: { bios, font: new ArrayBuffer(8192) },
      bays: [null, null], ...(disk ? { disk } : {}),
    });
    const early = (machine, disk) => {
      const bios = new Uint8Array(8192);
      bios.set([0xeb, 0xfe], 0x1ff0);
      return {
        machine, firmware: {
          bios: bios.buffer, basic: new ArrayBuffer(32768), font: new ArrayBuffer(8192),
          ...(machine === 'ibm-xt-5160-cga' ? { hdc: new ArrayBuffer(8192) } : {}),
        },
        bays: [null, null], ...(disk ? { disk } : {}),
      };
    };
    async function newFrame(nonce) {
      const load = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      port.close();
      frame.src = `${origin}/runtime.html?${nonce}`;
      await load;
      session = nonce.repeat(32);
      id = 0;
      port = start(2);
      return receive(port);
    }
    const invalid = await command('initialize', { url: 'https://invalid.example' });
    const bios = new Uint8Array(65536), image = new Uint8Array(21_411_840);
    // Synthetic x86 reset-vector program: loop forever without any guest software.
    bios.set([0xeb, 0xfe], 0xfff0);
    image[128] = 42;
    const boot = { id: 'synthetic-floppy', bytes: new ArrayBuffer(368640), capacity: 360, readOnly: true };
    const atPayload = at(bios.buffer, image.buffer);
    atPayload.bays[0] = boot;
    const initialized = await run('initialize', atPayload,
      [bios.buffer, atPayload.firmware.font, image.buffer, boot.bytes]);
    const started = await run('start');
    const badScan = await command('scan', [0xe0, 0xff]);
    await run('scan', [0x1e]);
    await run('scan', [0xe0, 0x4d]);
    await run('releaseAll');
    const png = (await run('screenshot')).png;
    const pause = await run('pause');
    const resume = await run('resume');
    const reset = await run('reset');
    const badMedium = await command('exchange', {
      bay: 0, floppy: { id: 'bad-medium', bytes: new ArrayBuffer(16), capacity: 360, readOnly: true },
    });
    const badGeometry = new DataView(new ArrayBuffer(368640));
    badGeometry.setUint32(0x199, 0x534a4350, true);
    badGeometry.setUint16(0x19e, 40, true);
    badGeometry.setUint8(0x1a0, 1);
    badGeometry.setUint8(0x1ac, 18);
    const rejectedGeometry = await command('exchange', {
      bay: 0, floppy: { id: 'wrong-geometry', bytes: badGeometry.buffer, capacity: 360, readOnly: true },
    });
    const preserved = await run('status');
    const eject = await run('exchange', { bay: 0, floppy: null });
    const captured = await run('capture');
    const disposed = await run('dispose');
    const nextLoad = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    await window.navigateRuntime();
    await nextLoad;
    port.postMessage({ id: ++id, session, command: 'status', payload: null });
    const oldPortClosed = (await receive(port, 150)) === null;
    port.close();
    const selfChannel = start(2);
    const refusedSelfReconnect = (await receive(selfChannel, 150)) === null;
    selfChannel.close();
    const newLoad = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    frame.src += '?new-document';
    await newLoad;
    session = 'abcdef0123456789abcdef0123456789';
    id = 0;
    port = start(2);
    const reconnected = await receive(port);

    // Begin an AT PIO sector write from the synthetic guest and leave it incomplete.
    const busyRom = new Uint8Array(65536);
    busyRom.set([0xea, 0x00, 0x00, 0x00, 0xf0], 0xfff0);
    busyRom.set([
      0xba, 0xf2, 0x01, 0xb0, 0x01, 0xee,       // sector count
      0x42, 0xee,                               // sector number
      0x42, 0x30, 0xc0, 0xee, 0x42, 0xee,       // cylinder lo/hi
      0x42, 0xb0, 0xa0, 0xee, 0x42, 0xb0, 0x30, 0xee,
      0xba, 0xf0, 0x01, 0xb8, 0x34, 0x12, 0xef, // write one word, not the full sector
      0xeb, 0xfe,
    ]);
    await run('initialize', at(busyRom.buffer, new ArrayBuffer(21_411_840)));
    await run('start');
    let controller = await run('status');
    for (let tries = 0; tries < 60 && !controller.generation; tries++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      controller = await run('status');
    }
    const refusedReset = await command('reset');
    const busyCapture = await run('capture');
    await run('dispose');

    await newFrame('1');
    const pc = early('ibm-pc-5150-cga');
    const wrongMachine = await command('initialize', { ...pc, machine: 'not-a-machine' });
    const pcWithDisk = await command('initialize', { ...pc, disk: new ArrayBuffer(10_653_696) });
    const pcWrongRom = await command('initialize', { ...pc, firmware: { ...pc.firmware, basic: new ArrayBuffer(8) } });
    const hdFloppy = { id: 'hd', bytes: new ArrayBuffer(1_228_800), capacity: 1200, readOnly: true };
    const pcWrongFloppy = await command('initialize', { ...pc, bays: [hdFloppy, null] });
    await run('initialize', pc);
    const pcStarted = await run('start');
    const pcWrongExchange = await command('exchange', { bay: 0, floppy: hdFloppy });
    const pcCaptured = await run('capture');

    await newFrame('2');
    const xtImage = new Uint8Array(10_653_696);
    xtImage[128] = 67;
    const xt = early('ibm-xt-5160-cga', xtImage.buffer);
    const xtWrongDisk = await command('initialize', { ...xt, disk: new ArrayBuffer(21_411_840) });
    await run('initialize', xt);
    await run('start');
    const xtCaptured = await run('capture');

    await newFrame('3');
    const xtBusy = early('ibm-xt-5160-cga', new ArrayBuffer(10_653_696));
    const xtRom = new Uint8Array(xtBusy.firmware.bios);
    xtRom.set([0xea, 0x00, 0x00, 0x00, 0xfe], 0x1ff0);
    xtRom.set([
      0xba, 0x22, 0x03, 0x30, 0xc0, 0xee,       // select XTC, leave DMA channel 3 masked
      0xba, 0x20, 0x03, 0xb0, 0x0a, 0xee,       // WRITE DATA, CHS 0:0:0, one sector
      0x30, 0xc0, 0xee, 0xee, 0xee, 0xb0, 0x01, 0xee, 0x30, 0xc0, 0xee,
      0xeb, 0xfe,
    ]);
    await run('initialize', xtBusy);
    await run('start');
    let xtController = await run('status');
    for (let tries = 0; tries < 20 && !xtController.busy; tries++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      xtController = await run('status');
    }
    const xtBusyCapture = await run('capture');
    const xtBusyReset = await command('reset');
    await run('dispose');

    const emptyAtRom = new Uint8Array(65536);
    emptyAtRom.set([0xeb, 0xfe], 0xfff0);
    for (const [nonce, config] of [['4', early('ibm-xt-5160-cga')], ['5', at(emptyAtRom.buffer)]]) {
      await newFrame(nonce);
      await run('initialize', config);
      await run('start');
      const result = await run('capture');
      if (result.state !== 'disposed' || Object.hasOwn(result, 'image')) throw Error(`Nonempty capture: ${config.machine}`);
    }

    const xtTransfers = [];
    for (const [nonce, dmaCount] of [['6', 511], ['7', 255]]) {
      await newFrame(nonce);
      const config = early('ibm-xt-5160-cga', new ArrayBuffer(10_653_696));
      const rom = new Uint8Array(config.firmware.bios);
      rom.set([0xea, 0x00, 0x00, 0x00, 0xfe], 0x1ff0);
      rom.set([
        0x30, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0x00, 0x10, 0x42, // DS:1000 = 0x42
        0xe6, 0x0c, 0xe6, 0x06, 0xb0, 0x10, 0xe6, 0x06, // channel 3 address 0x1000
        0xb0, dmaCount & 0xff, 0xe6, 0x07, 0xb0, dmaCount >> 8, 0xe6, 0x07,
        0x30, 0xc0, 0xe6, 0x82, 0xb0, 0x4b, 0xe6, 0x0b, 0xb0, 0x03, 0xe6, 0x0a,
        0xba, 0x22, 0x03, 0x30, 0xc0, 0xee,       // select XTC
        0xba, 0x20, 0x03, 0xb0, 0x0a, 0xee,       // WRITE DATA, CHS 0:0:0, one sector
        0x30, 0xc0, 0xee, 0xee, 0xee, 0xb0, 0x01, 0xee, 0x30, 0xc0, 0xee,
        0x42, 0xec, 0xa8, 0x20, 0x74, 0xfb,       // wait for XTC result, then drain it
        0x4a, 0xec, 0xeb, 0xfe,
      ]);
      await run('initialize', config);
      await run('start');
      let status = await run('status');
      for (let tries = 0; tries < 40 && (status.busy || !status.generation); tries++) {
        await new Promise(resolve => setTimeout(resolve, 25));
        status = await run('status');
      }
      const response = await command('capture');
      xtTransfers.push({
        busy: status.busy, aborted: status.aborted, generation: status.generation,
        captured: response.ok && response.result.state === 'disposed',
        first: response.result?.image && new Uint8Array(response.result.image)[0],
        error: response.error,
      });
      await run('dispose');
    }
    port.close();
    return {
      refusedProtocol, ready, invalid: invalid.ok, badScan: badScan.ok, initialized, started, pause, resume, reset, eject,
      badMedium: badMedium.ok, preserved: preserved.drives[0]?.id,
      rejectedGeometry: rejectedGeometry.error,
      png: [png.type, png.size], captured: [captured.state, new Uint8Array(captured.image)[128], captured.image.byteLength],
      disposed: disposed.state, oldPortClosed, refusedSelfReconnect, reconnected,
      controller, refusedReset: refusedReset.ok, busyCapture,
      wrongMachine: wrongMachine.ok, pcWithDisk: pcWithDisk.ok, pcWrongRom: pcWrongRom.ok,
      pcWrongFloppy: pcWrongFloppy.ok, pcStarted, pcWrongExchange: pcWrongExchange.ok, pcCaptured,
      xtWrongDisk: xtWrongDisk.ok, xtCaptured: [xtCaptured.state, new Uint8Array(xtCaptured.image)[128], xtCaptured.image.byteLength],
      xtBusyCapture, xtBusyReset: xtBusyReset.ok, xtTransfers,
    };
  }, runtime.origin);
  assert(result.refusedProtocol);
  assert.deepEqual(result.ready, {
    type: 'pcjs-ready', protocol: 2, adapter: 2, session: '0123456789abcdef0123456789abcdef',
  });
  assert.equal(result.invalid, false);
  assert.equal(result.badScan, false);
  assert.equal(result.initialized.state, 'ready');
  assert.deepEqual(result.initialized.drives, [{ id: 'synthetic-floppy', changed: false, uncertain: false }, null]);
  assert(result.started.running);
  assert(result.started.width > 0 && result.started.height > 0);
  assert.equal(result.pause.state, 'paused');
  assert(result.resume.running);
  assert(result.reset.running);
  assert.equal(result.badMedium, false);
  assert.match(result.rejectedGeometry, /approved RAW geometry/);
  assert.equal(result.preserved, 'synthetic-floppy');
  assert.deepEqual(result.eject.drives, [null, null]);
  assert.deepEqual(result.eject.exports, []);
  assert.equal(result.png[0], 'image/png');
  assert(result.png[1] > 0);
  assert.deepEqual(result.captured, ['disposed', 42, 21_411_840]);
  assert.equal(result.disposed, 'disposed');
  assert(result.oldPortClosed);
  assert(result.refusedSelfReconnect);
  assert.deepEqual(result.reconnected, { ...result.ready, session: 'abcdef0123456789abcdef0123456789' });
  assert(result.controller.generation > 0);
  assert.equal(result.refusedReset, false);
  assert(result.busyCapture.busy && result.busyCapture.running);
  assert.equal(result.busyCapture.image, undefined);
  assert.equal(result.busyCapture.exports, undefined);
  for (const invalid of ['wrongMachine', 'pcWithDisk', 'pcWrongRom', 'pcWrongFloppy', 'pcWrongExchange', 'xtWrongDisk']) {
    assert.equal(result[invalid], false, invalid);
  }
  assert(result.pcStarted.running);
  assert.equal(result.pcStarted.leds, null);
  assert.equal(result.pcCaptured.state, 'disposed');
  assert(!Object.hasOwn(result.pcCaptured, 'image'));
  assert.deepEqual(result.pcCaptured.exports, []);
  assert.deepEqual(result.xtCaptured, ['disposed', 67, 10_653_696]);
  assert(result.xtBusyCapture.running && result.xtBusyCapture.busy);
  assert(!Object.hasOwn(result.xtBusyCapture, 'image'));
  assert.equal(result.xtBusyReset, false);
  assert.deepEqual(result.xtTransfers[0], {
    busy: false, aborted: false, generation: 1, captured: true, first: 0x42, error: undefined,
  });
  assert.deepEqual(result.xtTransfers[1], {
    busy: false, aborted: true, generation: 1, captured: false, first: undefined,
    error: 'Error: An incomplete hard disk write was aborted; stable capture refused',
  });
  assert.deepEqual(errors, []);
  assert.deepEqual([...new Set(network)].sort(), ['pcx86.js', 'runtime.css', 'runtime.html', 'runtime.mjs']);
});
