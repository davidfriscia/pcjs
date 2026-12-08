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
  assert.throws(() => validateManifest({ ...manifest, bridgeProtocol: 2 }, files));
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
    const bad = start(2);
    const refusedProtocol = (await receive(bad, 150)) === null;
    bad.close();
    let port = start(1);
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
    const invalid = await command('initialize', { url: 'https://invalid.example' });
    const bios = new Uint8Array(65536), cga = new ArrayBuffer(8192), image = new Uint8Array(21_411_840);
    // Synthetic x86 reset-vector program: loop forever without any guest software.
    bios.set([0xeb, 0xfe], 0xfff0);
    image[128] = 42;
    const boot = { id: 'synthetic-floppy', bytes: new ArrayBuffer(368640), capacity: 360, readOnly: true };
    const initialized = await run('initialize', { bios: bios.buffer, cga, image: image.buffer, bays: [boot, null] },
      [bios.buffer, cga, image.buffer, boot.bytes]);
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
    const selfChannel = start(1);
    const refusedSelfReconnect = (await receive(selfChannel, 150)) === null;
    selfChannel.close();
    const newLoad = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    frame.src += '?new-document';
    await newLoad;
    session = 'abcdef0123456789abcdef0123456789';
    id = 0;
    port = start(1);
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
    await run('initialize', { bios: busyRom.buffer, cga: new ArrayBuffer(8192), image: new ArrayBuffer(21_411_840), bays: [null, null] });
    await run('start');
    let controller = await run('status');
    for (let tries = 0; tries < 60 && !controller.generation; tries++) {
      await new Promise(resolve => setTimeout(resolve, 25));
      controller = await run('status');
    }
    const refusedReset = await command('reset');
    const busyCapture = await run('capture');
    await run('dispose');
    port.close();
    return {
      refusedProtocol, ready, invalid: invalid.ok, badScan: badScan.ok, initialized, started, pause, resume, reset, eject,
      badMedium: badMedium.ok, preserved: preserved.drives[0]?.id,
      png: [png.type, png.size], captured: [captured.state, new Uint8Array(captured.image)[128], captured.image.byteLength],
      disposed: disposed.state, oldPortClosed, refusedSelfReconnect, reconnected,
      controller, refusedReset: refusedReset.ok, busyCapture,
    };
  }, runtime.origin);
  assert(result.refusedProtocol);
  assert.deepEqual(result.ready, {
    type: 'pcjs-ready', protocol: 1, adapter: 1, session: '0123456789abcdef0123456789abcdef',
    profile: 'ibm-at-5170-rev3-cga',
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
  assert.deepEqual(errors, []);
  assert.deepEqual([...new Set(network)].sort(), ['pcx86.js', 'runtime.css', 'runtime.html', 'runtime.mjs']);
});
