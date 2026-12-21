/* Included in the same Closure unit as the native registry. No engine object crosses the port. */
function startProductionBridge(identity, wire, bindings) {
  const origin = new URLSearchParams(location.hash.slice(1));
  const parentOrigin = origin.get('parentOrigin'), session = origin.get('session');
  const frameParent = window.parent;
  const connectRule = wire['envelopes']['connect'];
  const expected = { ...identity, 'type': 'pcjs-connect', 'session': session };
  if (frameParent === window || !document.referrer || !/^https?:\/\//.test(parentOrigin ?? '') ||
      [...origin.keys()].length !== 2 || parentOrigin === location.origin ||
      new URL(document.referrer).origin !== parentOrigin || !matchWire(connectRule, expected)) return;

  const guest = document.getElementById('guest');
  const listeners = new AbortController();
  const deadlines = wire['deadlines'];
  let state = 'disconnected', port = null, sequence = 0, inFlight = false, timer;
  let machine = null, hardware = null, selection = null;

  async function retire() {
    if (state === 'disposed') return;
    state = 'disposed';
    clearTimeout(timer);
    listeners.abort();
    port?.close();
    port = null;
    guest.replaceChildren();
    machine = hardware = selection = null;
    try {
      await genericDispose?.();
    } catch {
      console.error('PCx86 runtime disposal failed.');
    }
  }

  const fault = (category, code, terminal = false) => ({ 'category': category, 'code': code, 'terminal': terminal });
  const messages = {
    'asset-integrity': 'Firmware authorization, decoded length or digest does not match.',
    'media-geometry': 'Media does not match the authorized slot, identity or exact geometry.',
    'media-busy': 'Native disk I/O is not idle.',
    'capture-unstable': 'Native disk state cannot be exported safely.',
    'nvram-invalid': 'The NVRAM record or guest configuration is not supported for this binding.',
    'nvram-checksum': 'The guest CMOS checksum is invalid; stable capture was refused.',
    'nvram-topology': 'CMOS or selected storage is incompatible with the authorized hardware.',
    'device-readiness': 'Native components did not become ready.',
    'bus-initialization': 'Native power or hardware verification failed.',
    'native-failure': 'The native operation failed.',
    'invalid-state': 'The command is unavailable in the current state.',
    'display-unavailable': 'The requested framebuffer cannot be presented or encoded.',
    'input-backpressure': 'The guest is not draining input.',
    'invalid-input': 'The command payload or selection is invalid.',
    'bad-envelope': 'The command envelope is invalid.',
    'wrong-session': 'The command does not belong to this session.',
    'out-of-order': 'The command ID is not the next consecutive ID.',
    'operation-in-progress': 'A command is already in progress.',
    'invalid-response': 'The native result could not be serialized safely.',
    'timeout': 'The operation exceeded its deadline; completion is uncertain.',
    'cancelled': 'The operation was cancelled.',
    'digest_mismatch': 'The construction definition digest does not match.',
    'capability-unavailable': 'The construction definition requires unsupported hardware parameters.',
  };
  function errorReply(id, error) {
    if (port && Number.isSafeInteger(id) && id > 0) {
      const body = { ...error, 'message': messages[error['code']] ?? 'The construction definition is invalid.' };
      if (matchWire(wire['error'], body)) port.postMessage({ 'id': id, 'session': session, 'ok': false, 'error': body });
    }
    if (error['terminal']) void retire();
  }

  function publicDisplay(row) {
    return { 'id': row['id'], 'adapter': row['adapter'], 'monitor': row['monitor'], 'mode': row['mode'],
      'address': row['address'] ?? null, 'apertureBytes': row['apertureBytes'] ?? 0,
      'width': row['width'], 'height': row['height'],
      'presentationWidth': row['presentationWidth'], 'presentationHeight': row['presentationHeight'] };
  }
  function effectiveHardware(definition, native) {
    const parts = definition['components'];
    const of = type => parts.filter(part => part['type'] === type);
    const board = of('chipset')[0];
    return {
      'components': parts.map(part => ({ 'id': part['id'], 'type': part['type'] })),
      'cpu': native['cpu'], 'busWidth': native['busWidth'],
      'chipset': { 'id': board['id'], 'model': board['model'],
        'monitor': native['chipset']['monitor'], 'sw1': board['sw1'] ?? null, 'sw2': board['sw2'] ?? null,
        'speaker': native['chipset']['speaker'], 'cmos': native['chipset']['cmos'] },
      'memory': native['memory'].map((row, i) => ({ ...row, 'role': of('ram')[i]['role'], 'allocation': of('ram')[i]['allocation'] })),
      'roms': native['roms'].map(([role, address, bytes], i) => {
        const part = of('rom')[i];
        return { 'id': part['id'], 'role': role, 'address': address, 'bytes': bytes, 'aliases': part['aliases'],
          'firmware': part['firmware'], 'notify': part['notify'] ?? null };
      }),
      'keyboard': { 'id': of('keyboard')[0]['id'], 'model': native['keyboard'] },
      'displays': native['displays'].map(row => ({ ...publicDisplay(row), 'model': row['model'], 'memoryBytes': row['memoryBytes'],
        'irq': row['irq'], 'switches': row['switches'] ?? null, 'fontOffsets': row['fontOffsets'] ?? [] })),
      'peripherals': native['peripherals'].map(row => ({ ...row, 'type': parts.find(part => part['id'] === row['id'])['type'] })),
      'floppy': { 'id': native['floppy']['id'], 'slots': native['floppy']['slots'].map((slot, i) => ({
        'id': slot['id'], 'capacityKiB': slot['capacityKiB'], 'selected': native['floppy']['selected'][i],
      })) },
      'hardDisk': native['hardDisk'] && { ...native['hardDisk'], 'slots': native['hardDisk']['slots'].map(slot => ({
        'index': slot['index'], 'constraint': slot['constraint'],
        'selected': slot['selected'] && { ...slot['selected'], 'readOnly': false },
      })) },
      ...(native['soundblaster'] && { 'soundblaster': native['soundblaster'] }),
      ...(native['optical'] && { 'optical': native['optical'] }),
    };
  }
  function publicStatus(result) {
    return { 'state': result['state'], 'running': result['running'], 'busy': result['busy'], 'aborted': result['aborted'],
      'generation': result['generation'], 'displays': result['displays'].map(publicDisplay), 'leds': result['leds'],
      'cmos': result['cmos'], 'activeDisplay': selection, 'mouseActive': result['mouseActive'],
      'floppies': hardware['floppy']['slots'].map((slot, index) => {
        const row = result['floppies'][index];
        if ((row?.['id'] ?? null) !== (slot['selected']?.['id'] ?? null)) throw fault('protocol', 'invalid-response', true);
        return { 'slot': slot['id'], 'motor': result['floppyMotors'][index], 'selected': slot['selected'],
          'changed': row?.['changed'] ?? false, 'uncertain': row?.['uncertain'] ?? false };
      }), ...(result['optical'] && { 'optical': result['optical'] }),
      ...(result['audio'] && { 'audio': result['audio'] }) };
  }
  function opticalSource(descriptor, reader) {
    let id = 0, pending, timer, closed = false;
    function finish(bytes) {
      clearTimeout(timer);
      const request = pending;
      pending = null;
      request?.resolve(bytes);
    }
    reader.onmessage = event => {
      event.ports.forEach(extra => extra.close());
      const block = event.data;
      if (!pending || block?.['id'] !== pending.id) return;
      finish(!event.ports.length && matchWire(wire['optical']['block'], block) &&
        block['bytes']?.byteLength === pending.length ? block['bytes'] : null);
    };
    reader.onmessageerror = () => finish(null);
    reader.start();
    return {
      id: descriptor['id'], size: descriptor['size'],
      read(offset, length) {
        const request = { 'id': ++id, 'offset': offset, 'length': length };
        if (closed || pending || !matchWire(wire['optical']['read'], request) ||
            offset % 2048 || length % 2048 || offset > descriptor['size'] - length)
          return Promise.resolve(null);
        return new Promise(resolve => {
          pending = { id, length, resolve };
          timer = setTimeout(() => finish(null), 8000);
          try {
            reader.postMessage(request);
          } catch {
            finish(null);
          }
        });
      },
      cancel: () => finish(null),
      close() {
        closed = true;
        finish(null);
        reader.close();
      },
    };
  }
  function exportMedia(result, bay = undefined) {
    const floppy = hardware['floppy'];
    const seen = new Set();
    const invalid = () => { throw fault('media', 'capture-unstable', true); };
    const exports = result['exports'].map(row => {
      const slot = bay ?? floppy['slots'].find(item => item['selected']?.['id'] === row['id']);
      if (!slot || slot['selected']?.['id'] !== row['id'] || slot['selected']['readOnly'] || seen.has(slot['id'])) invalid();
      seen.add(slot['id']);
      return { 'controller': floppy['id'], 'slot': slot['id'], 'id': row['id'],
        'chs': slot['selected']['chs'], 'bytes': row['image'] };
    });
    const disk = hardware['hardDisk'], primary = disk?.['slots'][0]['selected'];
    if (bay === undefined) {
      if (!!primary !== !!result['image']) invalid();
      if (primary) exports.push({ 'controller': disk['id'], 'slot': 0, 'id': primary['id'],
        'chs': primary['chs'], 'bytes': result['image'] });
    }
    let size = 0;
    for (const row of exports) {
      const bytes = row['bytes'];
      if (!(bytes instanceof ArrayBuffer) || bytes['resizable'] || seen.has(bytes) ||
          bytes.byteLength !== row['chs'].reduce((total, n) => total * n, 1)) invalid();
      seen.add(bytes);
      size += bytes.byteLength;
    }
    if (size > budgets['captureBytes']) invalid();
    return exports;
  }
  function present(row) {
    selection = row['id'];
    guest.replaceChildren(row['canvas']);
  }
  async function run(name, payload, reader = undefined) {
    if (name === 'initialize') {
      state = 'initializing';
      const { 'definition': definition, 'firmware': firmware, 'media': media, 'nvram': record } = payload;
      const rawMode = payload['nvramMode'] === rawNvramCodec;
      const nvram = rawMode ? null : await nvramHooks(definition, firmware, record);
      if (state !== 'initializing') return null;
      const native = await initializeConstruction({ 'definition': definition, 'firmware': firmware, 'media': media }, true, nvram,
        rawMode ? verified => rawNvramHooks(verified, firmware, media, record, bindings) : undefined);
      if (state !== 'initializing') return null;
      machine = native;
      hardware = effectiveHardware(payload['definition'], machine['effective']);
      if (hardware['displays'].length === 1) {
        const screen = await machine['command']('display', null);
        if (state !== 'initializing') return null;
        present(screen);
      }
      state = 'ready';
      const supported = machine['effective']['operations'].map(command => ({ 'command': command,
        'states': wire['commands'][command]['states'].filter(state => state !== 'transport-ready'),
        'conditional': command === 'mouse' ? 'peripheral.mouse' : command === 'audio' ? 'audio.soundblaster.sb2' :
          command === 'mountOptical' ? 'optical.atapi.secondary-pio' : null }));
      return { 'state': state, 'effective': hardware, 'definitionDigest': definition['digest'], 'operations': supported,
        ...(rawMode || nvram ? { 'nvramCodec': rawMode ? rawNvramCodec : nvramCodec } : {}) };
    }
    if (name === 'dispose') {
      await genericDispose?.();
      return { 'state': 'disposed' };
    }
    if (!machine) return { 'state': 'transport-ready' };
    if (name === 'mountOptical') {
      const source = payload && opticalSource(payload, reader);
      try {
        return publicStatus(await machine['command'](name, source));
      } catch (error) {
        source?.close();
        throw error;
      }
    }
    let nativePayload = payload;
    let bay;
    if (name === 'exchange') {
      bay = hardware['floppy']['slots'].find(row => row['id'] === payload['slot']);
      if (!bay || payload['controller'] !== hardware['floppy']['id']) throw fault('media', 'media-geometry');
    } else if (name === 'display' || name === 'screenshot') {
      nativePayload = payload['display'];
    } else if (name === 'mouse') {
      if (!machine['effective']['operations'].includes('mouse')) throw fault('capability', 'capability-unavailable');
      nativePayload = [payload['dx'], payload['dy'], payload['buttons']];
    }
    const result = await machine['command'](name, nativePayload);
    if (state === 'disposed') return null;
    switch (name) {
    case 'display':
      present(result);
      return publicDisplay(result);
    case 'screenshot':
      return { 'display': result['display'], 'png': result['png'] };
    case 'audio':
      return result;
    case 'exchange': {
      const exports = exportMedia(result, bay);
      const incoming = payload['medium'];
      bay['selected'] = incoming && { 'id': incoming['id'], 'chs': incoming['chs'], 'readOnly': incoming['readOnly'] };
      return { 'status': publicStatus(result), 'exports': exports };
    }
    case 'capture':
      if (result['busy']) throw fault('media', 'media-busy');
      return { 'state': 'disposed', 'exports': exportMedia(result),
        ...(Object.hasOwn(result, 'nvram') && { 'nvram': result['nvram'] }),
        ...(Object.hasOwn(result, 'nvramError') && { 'nvramError': result['nvramError'] }) };
    default:
      state = result['state'];
      return publicStatus(result);
    }
  }
  async function receive(event) {
    if (!port) return;
    const data = event.data, id = data?.['id'];
    const closeUnexpected = () => event.ports.forEach(extra => extra.close());
    const end = (code, responseId = id) => {
      closeUnexpected();
      errorReply(responseId, fault('protocol', code, true));
    };
    const opticalPort = data?.['command'] === 'mountOptical' && data['payload'] !== null;
    if (event.ports.length !== (opticalPort ? 1 : 0) || !matchWire(wire['envelopes']['request'], data)) {
      return end('bad-envelope', null);
    }
    if (data['session'] !== session) return end('wrong-session', null);
    if (id !== sequence + 1) return end('out-of-order');
    if (inFlight) return end('operation-in-progress');
    sequence = id;
    const name = data['command'], payload = data['payload'];
    const spec = Object.hasOwn(wire['commands'], name) && wire['commands'][name];
    if (!spec) return end('bad-envelope');
    if (!spec['states'].includes(state)) {
      closeUnexpected();
      return errorReply(id, fault('lifecycle', 'invalid-state'));
    }
    if (!matchWire(spec['payload'], payload) || (opticalPort && payload['size'] % 2048 !== 0)) {
      closeUnexpected();
      if (name !== 'initialize') return errorReply(id, fault('protocol', 'invalid-input'));
      const version = payload?.['definition']?.['version'];
      const fields = spec['payload']['anyOf'].find(branch =>
        branch['properties']['definition']['x-pcjs-definitionVersion'] === version)?.['properties'];
      if (!fields && payload && Object.hasOwn(payload, 'definition'))
        return errorReply(id, fault('structure', 'schema_version', true));
      if (fields && Object.hasOwn(payload, 'firmware') && !matchWire(fields['firmware'], payload['firmware']))
        return errorReply(id, fault('asset', 'asset-integrity', true));
      if (fields && Object.hasOwn(payload, 'media') && !matchWire(fields['media'], payload['media']))
        return errorReply(id, fault('media', 'media-geometry', true));
      return errorReply(id, fault('structure', 'invalid_field', true));
    }

    inFlight = true;
    const ms = deadlines[name === 'initialize' ? 'initialize' : 'command'];
    const deadline = performance.now() + ms;
    const expire = () => errorReply(id, fault('lifecycle', 'timeout', true));
    timer = setTimeout(expire, ms);
    try {
      const result = await run(name, payload, event.ports[0]);
      if (!port) return;
      if (performance.now() >= deadline) return expire();
      if (!matchWire(spec['result'], result)) return end('invalid-response');
      const transfers = result['exports']?.map(row => row['bytes']) ?? [];
      port.postMessage({ 'id': id, 'session': session, 'ok': true, 'result': result }, transfers);
      if (result['state'] === 'disposed') void retire();
    } catch (error) {
      if (!port) return;
      if (performance.now() >= deadline) return expire();
      const code = error?.['code'];
      const category = Object.keys(wire['codes']).find(key => wire['codes'][key].includes(code));
      const terminal = !!error?.['terminal'] || name === 'initialize' || name === 'start' || name === 'dispose' ||
        (name === 'reset' && code !== 'media-busy') || code === 'bus-initialization' || !category;
      errorReply(id, category ? fault(category, code, terminal) : fault('device', 'native-failure', terminal));
    } finally {
      clearTimeout(timer);
      inFlight = false;
    }
  }
  function connect(event) {
    const data = event.data;
    if (event.source !== frameParent || event.origin !== parentOrigin || event.ports.length !== 1 ||
        !matchWire(connectRule, data) || !Object.keys(expected).every(key => data[key] === expected[key])) {
      event.ports.forEach(extra => extra.close());
      return;
    }
    window.removeEventListener('message', connect);
    clearTimeout(timer);
    state = 'transport-ready';
    port = event.ports[0];
    const options = { signal: listeners.signal };
    port.addEventListener('message', receive, options);
    port.addEventListener('messageerror', retire, options);
    port.addEventListener('close', retire, options);
    port.start();
    port.postMessage({ ...data, 'type': 'pcjs-ready' });
  }
  function blur() {
    Promise.resolve().then(() => machine?.['release']()).catch(() => {
      console.error('PCx86 runtime could not release guest input.');
      void retire();
    });
  }
  timer = setTimeout(retire, deadlines['connection']);
  window.addEventListener('message', connect, { signal: listeners.signal });
  window.addEventListener('pagehide', retire, { signal: listeners.signal });
  window.addEventListener('blur', blur, { signal: listeners.signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) blur();
  }, { signal: listeners.signal });
}
