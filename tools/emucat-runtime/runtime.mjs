const protocol = 1;
const adapter = 1;
const profileId = 'ibm-at-5170-rev3-cga';
const part = name => ({ id: `at-5170.${name}` });
const profile = {
  machine: { id: 'at-5170', resume: 0, diagnostics: 0 },
  computer: { ...part('computer'), name: 'IBM PC AT 5170 Rev 3', busWidth: 24 },
  cpu: { ...part('cpu'), model: 80286, cycles: 8_000_000, autoStart: false },
  chipset: { ...part('chipset'), model: 5170, floppies: [1200, 1200], monitor: 'color', sound: false },
  low: { ...part('low'), addr: 0, size: 640 * 1024, test: false },
  extended: { ...part('extended'), addr: 0x100000, size: 384 * 1024 },
  rom: { ...part('bios'), addr: 0xf0000, size: 65536, alias: 0xff0000 },
  video: { ...part('video'), model: 'cga', screenWidth: 1280, screenHeight: 800 },
  keyboard: { ...part('keyboard'), model: 'us101' },
  fdc: { ...part('fdc'), drives: '[1200,1200]' },
  hdc: { ...part('hdc'), type: 'AT', drives: '[{"type":2}]' },
};
const nullPayloadCommands = new Set([
  'start', 'pause', 'resume', 'reset', 'status', 'capture', 'dispose', 'releaseAll', 'screenshot',
]);
const extendedScan = new Set([0x1c, 0x1d, 0x35, 0x38, 0x47, 0x48, 0x49, 0x4b, 0x4d, 0x4f, 0x50, 0x51, 0x52, 0x53]);
const specialScan = new Map([
  ['225,29,69,225,157,197', []], // Pause and Break have no separately sent break.
  ['224,70,224,198', []],
  ['224,42,224,55', [0xe0, 0xb7, 0xe0, 0xaa]], // Print Screen
  ['224,183,224,170', []],
]);
const hasFields = (value, ...fields) => value !== null && typeof value === 'object' &&
  Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const buffer = (value, size) => value instanceof ArrayBuffer && !value.resizable && value.byteLength === size;
const floppy = value => value === null || (
  hasFields(value, 'id', 'bytes', 'capacity', 'readOnly') &&
  typeof value.id === 'string' && /^[a-z0-9-]{1,48}$/.test(value.id) &&
  (value.capacity === 360 || value.capacity === 1200) &&
  typeof value.readOnly === 'boolean' && buffer(value.bytes, value.capacity * 1024)
);

function scanInfo(bytes) {
  if (!Array.isArray(bytes) || ![1, 2, 4, 6].includes(bytes.length) ||
      [...bytes].some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) return null;
  const last = bytes.at(-1), code = last & 0x7f;
  const special = specialScan.get(bytes.join(','));
  if (special) return {
    key: bytes.length === 4 && bytes[1] !== 0x46 ? 'print' : null,
    release: special.length ? special : null,
  };
  if (bytes.length === 1 && ((code >= 1 && code <= 0x53) || code === 0x57 || code === 0x58)) {
    return { key: code, release: last < 128 ? [code | 128] : null };
  }
  if (bytes.length === 2 && bytes[0] === 0xe0 && extendedScan.has(code)) {
    return { key: `e${code}`, release: last < 128 ? [0xe0, code | 128] : null };
  }
  return null;
}

function validPayload(command, payload) {
  if (command === 'initialize') return hasFields(payload, 'bios', 'cga', 'image', 'bays') &&
    buffer(payload.bios, 65536) && buffer(payload.cga, 8192) && buffer(payload.image, 21_411_840) &&
    Array.isArray(payload.bays) && payload.bays.length === 2 && [...payload.bays].every(floppy) &&
    (!payload.bays[0] || !payload.bays[1] || payload.bays[0].id !== payload.bays[1].id);
  if (command === 'exchange') return hasFields(payload, 'bay', 'floppy') &&
    (payload.bay === 0 || payload.bay === 1) && floppy(payload.floppy);
  if (command === 'scan') return !!scanInfo(payload);
  return nullPayloadCommands.has(command) && payload === null;
}

const engine = window.emuCatPCx86;
const guest = document.querySelector('#guest');
const held = new Map();
let port, session, lastId = 0, busy = false, closed = false, animation = 0, initialized = false;

function status(output = engine.operate('status')) {
  const screen = engine.screen();
  return {
    state: output.state, busy: output.busy || engine.floppyBusy(), running: output.running,
    aborted: output.aborted, generation: output.generation,
    width: screen?.canvas.width ?? 0, height: screen?.canvas.height ?? 0,
    mode: screen && screen.mode >= 0 && screen.mode <= 6 ? screen.mode : null,
    leds: screen?.leds ?? null, drives: engine.floppies(),
  };
}

function releaseAll() {
  if (held.size && engine.operate('status').running) {
    engine.scan([...held.values()].reverse().flat(), 0);
  }
  held.clear();
}

function draw() {
  const canvas = engine.screen()?.canvas;
  if (canvas?.width && canvas.height && guest.firstElementChild !== canvas) guest.replaceChildren(canvas);
  animation = requestAnimationFrame(draw);
}

function dispose() {
  held.clear();
  cancelAnimationFrame(animation);
  const result = status(engine.operate('dispose'));
  guest.replaceChildren();
  return result;
}

function disconnect() {
  if (closed) return;
  closed = true;
  port?.close();
  if (port) dispose();
}

async function execute(command, payload) {
  if (command === 'initialize') {
    if (initialized) throw Error('This runtime has already been initialized.');
    initialized = true;
    try {
      await engine.initialize(profile, payload.image, payload.bios, payload.cga);
      if (closed) throw Error('Runtime frame closed.');
      payload.bays.forEach((medium, bay) => { if (medium) engine.exchange(bay, medium); });
      draw();
    } catch (error) {
      dispose();
      throw error;
    }
    return status();
  }
  if (command === 'status') return status();
  if (command === 'dispose') return dispose();
  const current = engine.operate('status').state;
  if (!['ready', 'running', 'paused'].includes(current)) throw Error('Runtime is not initialized.');
  if (command === 'scan') {
    const { key, release } = scanInfo(payload);
    const reserved = [...held].reduce((total, [heldKey, sequence]) =>
      heldKey === key ? total : total + sequence.length, release?.length ?? 0);
    engine.scan(payload, reserved);
    if (key !== null) {
      if (release) held.set(key, release);
      else held.delete(key);
    }
    return status();
  }
  if (command === 'releaseAll') {
    releaseAll();
    return status();
  }
  if (command === 'exchange') {
    const exports = engine.exchange(payload.bay, payload.floppy);
    return { ...status(), exports };
  }
  if (command === 'screenshot') {
    const canvas = engine.screen()?.canvas;
    if (!canvas?.width || !canvas.height) throw Error('No guest framebuffer is available.');
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png || png.size > 8_388_608) throw Error('PNG encoding failed or exceeded the size limit.');
    return { ...status(), png };
  }
  if (command === 'capture') {
    if (current === 'ready') throw Error('Runtime has not started.');
    if (engine.floppyBusy()) return status();
    // Capture and stop in one browser turn: no CPU timer can run between the two snapshots.
    const hdd = engine.operate('capture');
    if (hdd.busy) return status(hdd);
    const exports = engine.captureFloppies();
    return { ...dispose(), image: hdd.image, exports };
  }
  if (command === 'reset' && engine.floppyBusy()) throw Error('Reset refused: floppy controller busy.');
  if (command === 'pause' || command === 'reset') releaseAll();
  return status(engine.operate(command));
}

async function receive({ data }) {
  if (closed || !hasFields(data, 'id', 'session', 'command', 'payload') ||
      data.session !== session || !Number.isSafeInteger(data.id) || data.id <= lastId) return;
  const { id, command, payload } = data;
  lastId = id;
  const reply = (value, transfers = []) => { if (!closed) port.postMessage({ id, session, ...value }, transfers); };
  if (busy || !validPayload(command, payload)) {
    reply({ ok: false, error: busy ? 'Runtime command already in progress.' : 'Invalid runtime command or payload.' });
    return;
  }
  busy = true;
  try {
    const result = await execute(command, payload);
    reply({ ok: true, result }, [...(result.image ? [result.image] : []), ...(result.exports ?? []).map(item => item.image)]);
  } catch (error) {
    reply({ ok: false, error: String(error).slice(0, 300) });
  } finally {
    busy = false;
  }
}

if (window.parent !== window && document.referrer && engine) {
  const origin = new URL(document.referrer).origin;
  if (origin !== location.origin && /^https?:\/\//.test(origin)) {
    function connect(event) {
      const { data } = event;
      if (closed || event.source !== window.parent || event.origin !== origin || event.ports.length !== 1 ||
          !hasFields(data, 'type', 'protocol', 'session') || data.type !== 'pcjs-connect' ||
          data.protocol !== protocol || typeof data.session !== 'string' || !/^[0-9a-f]{32}$/.test(data.session)) return;
      window.removeEventListener('message', connect);
      session = data.session;
      port = event.ports[0];
      port.onmessage = receive;
      port.onmessageerror = disconnect;
      port.postMessage({ type: 'pcjs-ready', protocol, adapter, session, profile: profileId });
    }
    window.addEventListener('message', connect);
    window.addEventListener('blur', releaseAll);
    window.addEventListener('pagehide', disconnect, { once: true });
  }
}
