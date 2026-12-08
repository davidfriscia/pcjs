const protocol = 2;
const adapter = 2;
const profiles = new Map([
  ['ibm-pc-5150-cga', {
    name: 'IBM PC 5150', chipset: { model: 5150, sw1: '01001001', sw2: '10011000' },
    busWidth: 20, cpu: 8088, cycles: 4_772_727, keyboard: 'us83', low: 0,
    roms: { basic: [0xf6000, 32768], bios: [0xfe000, 8192] },
    floppies: [360, 360], media: [360],
  }],
  ['ibm-xt-5160-cga', {
    name: 'IBM PC XT 5160', chipset: { model: 5160, sw1: '01001001' },
    busWidth: 20, cpu: 8088, cycles: 4_772_727, keyboard: 'us83', low: 640 * 1024,
    roms: { hdc: [0xc8000, 8192], basic: [0xf6000, 32768], bios: [0xfe000, 8192] },
    floppies: [360, 360], media: [360], disk: { controller: 'XT', type: 3, geometry: [306, 4, 17, 512] },
  }],
  ['ibm-at-5170-rev3-cga', {
    name: 'IBM PC AT 5170 Rev 3', chipset: { model: 5170, monitor: 'color' },
    busWidth: 24, cpu: 80286, cycles: 8_000_000, keyboard: 'us101', low: 640 * 1024, extended: 384 * 1024,
    roms: { bios: [0xf0000, 65536, 0xff0000] },
    floppies: [1200, 1200], media: [360, 1200], disk: { controller: 'AT', type: 2, geometry: [615, 4, 17, 512] },
  }],
]);

function engineProfile(id, profile, hasDisk) {
  const part = name => ({ id: `${id}.${name}` });
  const { disk } = profile;
  return {
    machine: { id, resume: 0, diagnostics: 0 },
    computer: { ...part('computer'), name: profile.name, busWidth: profile.busWidth },
    cpu: { ...part('cpu'), model: profile.cpu, cycles: profile.cycles, autoStart: false },
    chipset: { ...part('chipset'), ...profile.chipset, floppies: profile.floppies, sound: false },
    ram: [
      { ...part('low'), addr: 0, size: profile.low, test: false },
      ...(profile.extended ? [{ ...part('extended'), addr: 0x100000, size: profile.extended }] : []),
    ],
    roms: Object.entries(profile.roms).map(([role, [addr, size, alias]]) => ({
      role, mapping: { ...part(role === 'hdc' ? 'option-rom' : role), addr, size, alias },
    })),
    video: { ...part('video'), model: 'cga', screenWidth: 1280, screenHeight: 800 },
    keyboard: { ...part('keyboard'), model: profile.keyboard },
    fdc: { ...part('fdc'), drives: JSON.stringify(profile.floppies) },
    hdc: disk && { ...part('hdc'), type: disk.controller, drives: hasDisk ? [{ type: disk.type }] : [] },
    geometry: hasDisk ? disk.geometry : null,
  };
}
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
const floppy = (value, media) => value === null || (
  hasFields(value, 'id', 'bytes', 'capacity', 'readOnly') &&
  typeof value.id === 'string' && /^[a-z0-9-]{1,48}$/.test(value.id) &&
  media.includes(value.capacity) &&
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

function validInitialize(payload) {
  const fields = ['machine', 'firmware', 'bays'];
  if (!hasFields(payload, ...fields) && !hasFields(payload, ...fields, 'disk')) return false;
  const selected = profiles.get(payload.machine);
  if (!selected) return false;
  const { firmware, bays } = payload;
  return hasFields(firmware, 'font', ...Object.keys(selected.roms)) && buffer(firmware.font, 8192) &&
    Object.entries(selected.roms).every(([role, [, size]]) => buffer(firmware[role], size)) &&
    (!Object.hasOwn(payload, 'disk') || (selected.disk &&
      buffer(payload.disk, selected.disk.geometry.reduce((length, value) => length * value, 1)))) &&
    Array.isArray(bays) && bays.length === selected.floppies.length &&
    [...bays].every(value => floppy(value, selected.media)) &&
    new Set(bays.filter(Boolean).map(value => value.id)).size === bays.filter(Boolean).length;
}

function validPayload(command, payload) {
  if (command === 'initialize') return validInitialize(payload);
  if (command === 'exchange') return hasFields(payload, 'bay', 'floppy') &&
    !!selectedProfile && Number.isInteger(payload.bay) && payload.bay >= 0 &&
    payload.bay < selectedProfile.floppies.length && floppy(payload.floppy, selectedProfile.media);
  if (command === 'scan') return !!scanInfo(payload);
  return nullPayloadCommands.has(command) && payload === null;
}

const engine = window.emuCatPCx86;
const guest = document.querySelector('#guest');
const held = new Map();
let port, session, lastId = 0, busy = false, closed = false, animation = 0, selectedProfile;

function status(output = engine.operate('status')) {
  const screen = engine.screen();
  return {
    state: output.state, busy: output.busy || engine.floppyBusy(), running: output.running,
    aborted: output.aborted, generation: output.generation,
    width: screen?.canvas.width ?? 0, height: screen?.canvas.height ?? 0,
    mode: screen && screen.mode >= 0 && screen.mode <= 6 ? screen.mode : null,
    leds: selectedProfile?.cpu === 80286 ? screen?.leds ?? null : null, drives: engine.floppies(),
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
    if (selectedProfile) throw Error('This runtime has already been initialized.');
    selectedProfile = profiles.get(payload.machine);
    try {
      await engine.initialize(engineProfile(payload.machine, selectedProfile, !!payload.disk), payload.firmware, payload.disk);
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
    return { ...dispose(), ...(hdd.image ? { image: hdd.image } : {}), exports };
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
      port.postMessage({ type: 'pcjs-ready', protocol, adapter, session });
    }
    window.addEventListener('message', connect);
    window.addEventListener('blur', releaseAll);
    window.addEventListener('pagehide', disconnect, { once: true });
  }
}
