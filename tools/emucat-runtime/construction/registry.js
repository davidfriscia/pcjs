/* Compiled into the pinned engine hook closure. */
// ISO 102 uses the same native enhanced keyboard; the extra physical key is admitted at the Set-1 boundary.
const nativeKeyboardModel = model => model === 'iso102' ? 'us101' : model;

function managedSoundOutput() {
    const Audio = window['AudioContext'] ?? window['webkitAudioContext'];
    const context = Audio ? new Audio() : null;
    const gain = context?.['createGain']();
    if (gain) gain['connect'](context['destination']);
    const sources = new Set();
    const unlock = context && document.createElement('button');
    let resume, wantsSound = false;
    const playback = () => ({ 'state': !context ? 'unavailable' : context['state'] === 'running' ? 'running' : 'blocked' });
    const updateUnlock = () => {
        if (unlock) unlock.hidden = !wantsSound || playback()['state'] !== 'blocked';
    };
    const resumeContext = () => context['resume']().catch(() => console.warn('Sound Blaster playback was blocked.'));
    if (unlock) {
        unlock.type = 'button';
        unlock.id = 'enable-audio';
        unlock.textContent = 'Enable guest audio';
        unlock.hidden = true;
        unlock.onclick = () => { void resumeContext(); };
        context['addEventListener']('statechange', updateUnlock);
        document.body.append(unlock);
    }
    const proxy = context && {
        get 'state'() { return context['state']; },
        get 'currentTime'() { return context['currentTime']; },
        'sampleRate': context['sampleRate'],
        'createBuffer': context['createBuffer'].bind(context),
        'createBufferSource'() {
            const source = context['createBufferSource']();
            return {
                set 'buffer'(value) { source['buffer'] = value; },
                'connect': () => source['connect'](gain),
                'start'(time) {
                    source['onended'] = () => {
                        sources.delete(source);
                        source['disconnect']();
                    };
                    source['start'](time);
                    sources.add(source);
                },
            };
        },
    };
    function flush() {
        for (const source of sources) {
            source['onended'] = null;
            source['stop']();
            source['disconnect']();
        }
        sources.clear();
    }
    return {
        proxy,
        flush,
        playback,
        async set(muted, volume) {
            wantsSound = !muted && volume > 0;
            if (gain) gain['gain']['value'] = muted ? 0 : volume / 100;
            if (wantsSound && context?.['state'] === 'suspended' && !resume) {
                resume = resumeContext()
                    .finally(() => { resume = undefined; });
            }
            if (resume && wantsSound)
                await Promise.race([resume, new Promise(resolve => setTimeout(resolve, 150))]);
            updateUnlock();
            return playback();
        },
        async close() {
            flush();
            unlock?.remove();
            context?.['removeEventListener']('statechange', updateUnlock);
            if (context && context['state'] !== 'closed') await context['close']();
        },
    };
}

const constructorRegistry = {
    'bus': p => p['addressBits'],
    'cpu': (p, id) => new CPUx86({ 'id': id, 'model': p['model'], 'cycles': p['hz'], 'autoStart': false }),
    'chipset': (p, id, plan) => new ChipSet({
        'id': id, 'model': p['model'], 'sw1': p['sw1'], 'sw2': p['sw2'], 'monitor': p['monitor'],
        'sound': p['speaker'], 'floppies': plan.floppyTypes
    }),
    'ram': (p, id) => new RAMx86({
        'id': id, 'addr': p['address'], 'size': p['allocation'] === 'fixed' ? p['length'] : 0, 'test': p['biosTest']
    }),
    'rom': (p, id) => new ROMx86({ 'id': id, 'addr': p['address'], 'size': p['length'], 'alias': p['aliases'] }),
    'video': (p, id, plan) => {
        const canvas = /** @type {HTMLCanvasElement} */ (document.createElement('canvas'));
        canvas.width = p['screenWidth'];
        canvas.height = p['screenHeight'];
        // ABI 3 renders here, but only the adapter can submit host input.
        if (plan.ownsBuffers) canvas.inert = true;
        Object.defineProperty(canvas, 'requestPointerLock', { value: null });
        const listen = canvas.addEventListener.bind(canvas);
        Object.defineProperty(canvas, 'addEventListener', { value: (name, listener, options) => listen(name, listener,
            { ...(typeof options === 'boolean' ? { capture: options } : options), signal: plan.listeners.signal }) });
        const context = /** @type {CanvasRenderingContext2D|null} */ (canvas.getContext('2d'));
        if (!context) throw constructionError('device', 'display-unavailable', 'Canvas 2D is unavailable.', p);
        return new Videox86({
            'id': id, 'model': p['model'], 'memory': p['memoryBytes'],
            'switches': p['switches'], 'irq': p['irq'] === null ? -1 : p['irq'],
            'screenWidth': canvas.width, 'screenHeight': canvas.height,
        }, canvas, context, undefined, undefined, []);
    },
    'keyboard': (p, id) => new Keyboardx86({ 'id': id, 'model': nativeKeyboardModel(p['model']) }),
    'serial': (p, id) => new SerialPort({ 'id': id, 'adapter': p['adapter'] }),
    'parallel': (p, id) => new ParallelPort({ 'id': id, 'adapter': p['adapter'] }),
    'mouse': (p, id) => new Mouse({ 'id': id, 'serial': `part-${p['serial']}`, 'scaleMouse': 1 }),
    'fdc': (p, id) => new FDC({ 'id': id }),
    'hdc': (p, id, plan) => new HDC({ 'id': id, 'type': p['model'],
        'drives': plan.hardDisks[0] ? [{ 'type': plan.hardDisks[0].type }] : [] }),
    'atapi': (p, id) => {
        const device = new HDC({ 'id': id, 'type': 'ATAPI', 'drives': [{ 'name': 'CD', 'type': 0 }] });
        device.emucatManagedOptical = true;
        return device;
    },
    'soundblaster': (p, id, plan) => {
        const output = plan.soundOutput = managedSoundOutput();
        const device = new SoundBlaster({ 'id': id, 'model': p['model'], 'port': p['port'],
            'irq': p['irq'], 'dma': p['dma'], 'volume': 0.5 });
        const init = device.initBus;
        device.initBus = function(cmp, bus, cpu, dbg) {
            const board = cmp.getMachineComponent('ChipSet');
            const getAudioContext = board.getAudioContext;
            board.getAudioContext = () => output.proxy;
            try {
                init.call(this, cmp, bus, cpu, dbg);
            } finally {
                board.getAudioContext = getAudioContext;
            }
        };
        return device;
    },
};

let genericDispose;
const failure = (code, message, part = undefined) => constructionError('device', code, message, part);
const genericExtended = new Set([0x1c, 0x1d, 0x35, 0x38, 0x47, 0x48, 0x49, 0x4b, 0x4d, 0x4f, 0x50, 0x51, 0x52, 0x53]);
const genericSpecial = new Map([
    ['225,29,69,225,157,197', []], ['224,70,224,198', []],
    ['224,42,224,55', [0xe0, 0xb7, 0xe0, 0xaa]], ['224,183,224,170', []],
]);

function genericKey(sequence, model) {
    if (!Array.isArray(sequence) || ![1, 2, 4, 6].includes(sequence.length) ||
        [...sequence].some(b => !Number.isInteger(b) || b < 0 || b > 255)) return null;
    const special = genericSpecial.get(sequence.join(','));
    if (special) return [sequence[1] === 0x2a || sequence[1] === 0xb7 ? 'print' : null, special.length ? special : null];
    const last = sequence[sequence.length - 1], code = last & 127;
    if (sequence.length === 1 && ((code >= 1 && code <= 0x53) || code === 0x57 || code === 0x58 ||
        (model === 'iso102' && code === 0x56)))
        return [code, last < 128 ? [code | 128] : null];
    if (sequence.length === 2 && sequence[0] === 0xe0 && genericExtended.has(code))
        return [`e${code}`, last < 128 ? [0xe0, code | 128] : null];
    return null;
}

async function initializeConstruction(request, ownsBuffers = false, nvram = null, authorizeRawNvram = undefined) {
    if (genericDispose) throw failure('instance-in-use', 'Only one construction may be active per document.');
    genericDispose = dispose;
    let namespace = '', timeout, rejectReadiness, fdcPart, keyboardModel, entries, mouse, mouseSerial, compaqRAM, speaker, executing = false;
    let displays = [], soundOutput, optical, verifyRawDevices;
    const rawNvram = !!authorizeRawNvram;
    const listeners = new AbortController();
    const held = new Map();
    function release() {
        try {
            if (held.size && cpu?.flags.running) floppyHooks['scan']([...held.values()].reverse().flat(), 0);
            if (mouse?.isActive()) {
                mouse.clickMouse(Mouse.BUTTON.LEFT, false);
                mouse.clickMouse(Mouse.BUTTON.RIGHT, false);
            }
        } finally {
            held.clear();
            releaseKeys();
        }
    }
    async function dispose() {
        if (genericDispose !== dispose) return;
        try {
            clearTimeout(timeout);
            listeners.abort();
            if (rejectReadiness) rejectReadiness(failure('device-readiness', 'Construction was cancelled.'));
            if (namespace) {
                try {
                    if (ownsBuffers) release();
                } finally {
                    if (cpu) {
                        // Stop even if input release or power-down fails.
                        if (cpu.flags.running) cpu.stopCPU();
                        cpu.scheduleRunCPU = function() {};
                        if (cpu.idRunTimeout > 0) clearTimeout(cpu.idRunTimeout);
                        cpu.idRunTimeout = 0;
                    }
                    if (!ownsBuffers) release();
                    if (cmp?.flags.powered) cmp.powerOff(false, true);
                }
            }
        } finally {
            const audio = speaker?.contextAudio;
            optical?.emucatOptical?.close();
            if (namespace) {
                if (cpu) cpu.aTimers.length = 0;
                for (const component of Component.getComponents(`${namespace}.`) ?? []) component.fnReady = null;
                Component.destroyMachine(namespace);
            }
            cmp = cpu = hdc = fdc = kbd = video = disk = geometry = pending = active = null;
            namespace = '';
            rejectReadiness = entries = fdcPart = mouse = mouseSerial = compaqRAM = speaker = null;
            displays = [];
            bayCount = generation = 0;
            aborted = false;
            state = 'created';
            genericDispose = undefined;
            try {
                await soundOutput?.close();
            } finally {
                if (audio && audio['state'] !== 'closed') await audio['close']();
            }
        }
    }
    const ensure = () => {
        if (genericDispose !== dispose || !['ready', 'running', 'paused'].includes(state))
            throw failure('invalid-state', 'Construction is not ready or has been disposed.');
    };
    function nativeStatus() {
        const result = status();
        result['busy'] = result['busy'] || floppyBusy();
        result['floppies'] = floppyDrives();
        result['floppyMotors'] = fdcPart['slots'].map((_, index) => !!(fdc.regOutput & (FDC.REG_OUTPUT.MOTOR_D0 << index)));
        result['width'] = video?.canvasBuffer?.width ?? 0;
        result['height'] = video?.canvasBuffer?.height ?? 0;
        result['mode'] = video?.nMode ?? null;
        result['displays'] = displays.map(({ part, device }) => displayState(part, device));
        result['leds'] = cpu.model >= X86.MODEL_80286 ? floppyHooks['screen']()?.['leds'] ?? null : null;
        result['cmos'] = cmosReport();
        if (ownsBuffers) result['mouseActive'] = !!(cpu.flags.running && mouse?.isActive());
        if (soundOutput) result['audio'] = soundOutput.playback();
        if (optical) result['optical'] = {
            'id': optical.emucatOptical?.id ?? null,
            'reading': !!(optical.emucatOptical &&
                (optical.regStatus & (HDC.ATC.STATUS.BUSY | HDC.ATC.STATUS.DATA_REQ))),
        };
        return result;
    }
    function opticalBusy() {
        return optical && !!(optical.regStatus & (HDC.ATC.STATUS.BUSY | HDC.ATC.STATUS.DATA_REQ));
    }
    function updateOpticalSlot() {
        if (optical) optical.mountDisc(0, optical.emucatOptical ? 'private-optical' : '', 'Private CD-ROM');
    }
    function displayState(part, device) {
        return { 'id': part['id'], 'adapter': device.nCard, 'monitor': device.nMonitorType ?? null,
            'mode': device.nMode ?? null, 'address': device.addrBuffer, 'apertureBytes': device.sizeBuffer,
            'width': device.canvasBuffer?.width ?? 0, 'height': device.canvasBuffer?.height ?? 0,
            ...(ownsBuffers && { 'presentationWidth': device.canvasScreen.width, 'presentationHeight': device.canvasScreen.height }) };
    }
    function selectDisplay(id) {
        if (id === null && displays.length === 1) return displays[0];
        const display = displays.find(row => row.part['id'] === id);
        if (!display) throw failure('invalid-input', 'Select a display by its exact component ID.');
        return display;
    }
    function pruneInactiveDisks() {
        const mounted = new Set([disk, ...fdc.aDrives.map(drive => drive.disk)]);
        const components = globals.pcjs['components'];
        for (let index = components.length - 1; index >= 0; index--) {
            const device = components[index];
            if (device instanceof Disk && device.idMachine === namespace && !mounted.has(device))
                components.splice(index, 1);
        }
    }
    function cmosReport() {
        const data = fdc.chipset.abCMOSData;
        if (!data) return null;
        const a = ChipSet.CMOS.ADDR;
        return { 'floppyTypes': data[a.FDRIVE], 'hardDiskTypes': data[a.HDRIVE],
            'baseKiB': data[a.BASEMEM_LO] | (data[a.BASEMEM_HI] << 8),
            'extendedKiB': data[a.EXTMEM_LO] | (data[a.EXTMEM_HI] << 8) };
    }
    function memoryReport() {
        return entries.filter(row => row.part['type'] === 'ram').map(({ part, device }) => {
            const size = device.fInstalled || device.fAllocated ? device.sizeRAM : device.chipset.getDIPMemorySize(true) * 1024;
            if (size !== part['length']) throw failure('bus-initialization', 'Effective native RAM differs from the definition.', part);
            if (cmp.flags.powered && (!device.fAllocated || cmp.bus.getMemoryBlocks(device.addrRAM, size)
                .some(block => block.type !== Memoryx86.TYPE.RAM)))
                throw failure('bus-initialization', 'Native RAM was not allocated after power-on.', part);
            return { 'id': part['id'], 'address': device.addrRAM, 'bytes': size, 'allocated': device.fAllocated };
        });
    }
    function verifyPoweredMemory() {
        const memory = memoryReport(), cmos = cmosReport();
        if (cmos && (cmos['baseKiB'] !== memory.find(row => row['address'] === 0)['bytes'] / 1024 ||
            cmos['extendedKiB'] !== memory.filter(row => row['address'] >= 0x100000 && row['id'] !== compaqRAM?.idComponent)
                .reduce((total, row) => total + row['bytes'] / 1024, 0)))
            throw failure('bus-initialization', 'AT CMOS memory totals differ from the native RAM mappings.');
        if (compaqRAM && (!compaqRAM.controller ||
            cmp.bus.getMemoryBlocks(0x80c00000, 4096)[0].type !== Memoryx86.TYPE.CTRL))
            throw failure('bus-initialization', 'Native COMPAQ controller register block was not allocated.');
        for (const { part, device } of displays) {
            const model = part['model'] === 'vdu' ?
                (part['memoryBytes'] === 4096 ? 'mda' : 'cga') : part['model'];
            const card = Videox86.MODEL[model][0];
            const native = card >= Videox86.CARD.EGA ? device.cardEGA : device.cardActive;
            const blocks = cmp.bus.getMemoryBlocks(device.addrBuffer, device.sizeBuffer);
            if (device.nCard !== card || native.cbMemory !== part['memoryBytes'] ||
                !device.sizeBuffer || blocks.some(block => block.type !== Memoryx86.TYPE.VIDEO))
                throw failure('bus-initialization', 'Effective native video card, VRAM or aperture differs from the definition.', part);
            if (card === Videox86.CARD.M24_OGC &&
                (native.nCard !== card || device.addrBuffer !== 0xb8000 || device.sizeBuffer !== 0x8000 ||
                    new Set(blocks).size !== 8 || device.abFontData?.length !== 4096 ||
                    device.nMonitorType !== ChipSet.MONITOR.COLOR || device.canvasScreen.width !== 640 ||
                    device.canvasScreen.height !== 400 || device.canvasBuffer.width !== 640 || device.canvasBuffer.height !== 400))
                throw failure('bus-initialization', 'Native M24 OGC video did not initialize with the reviewed aperture, ROM and display.', part);
        }
    }
    function verifyPowerAndWiring(beforeStart) {
        // Computer can log a component's power exception and continue powering the CPU.
        if (ownsBuffers && Component.getComponents(`${namespace}.`).some(device => !device.flags.initDone))
            throw failure('bus-initialization', 'A native component did not complete power-on.');
        if (!beforeStart && !cpu.flags.running) throw failure('bus-initialization', 'Native CPU did not start.');
        if (mouse && mouse.componentDevice !== mouseSerial)
            throw failure('bus-initialization', 'Native serial mouse did not bind to its declared adapter.');
        verifyPoweredMemory();
    }
    async function execute(name, payload) {
        switch (name) {
        case 'status': return nativeStatus();
        case 'display': {
            const { part, device } = selectDisplay(payload);
            return { ...displayState(part, device), 'canvas': ownsBuffers ? device.canvasScreen : device.canvasBuffer,
                'leds': floppyHooks['screen']()?.['leds'] ?? null };
        }
        case 'releaseAll':
            release();
            return nativeStatus();
        case 'start':
            try {
                const ogc = video.nCard === Videox86.CARD.M24_OGC;
                operate('start', nvram || ogc ? () => {
                    if (rawNvram || ogc) verifyPowerAndWiring(true);
                    if (rawNvram) verifyRawDevices(true);
                    nvram?.['restore'](fdc.chipset);
                } : undefined);
                updateOpticalSlot();
                if (!rawNvram) verifyPowerAndWiring(false);
                else if (!cpu.flags.running) throw failure('bus-initialization', 'Native CPU did not start.');
            } catch (error) {
                await dispose();
                throw error;
            }
            return nativeStatus();
        case 'pause': case 'stop':
            if (name === 'stop' && state === 'paused') return nativeStatus();
            release();
            operate('pause');
            soundOutput?.flush();
            return nativeStatus();
        case 'resume':
            operate('resume');
            if (!cpu.flags.running) {
                await dispose();
                throw failure('bus-initialization', 'Native CPU did not resume.');
            }
            return nativeStatus();
        case 'reset':
            if (opticalBusy() || floppyBusy() || status()['busy'] || aborted || (ownsBuffers && floppyDrives().some(row => row?.['uncertain'])))
                throw failure('media-busy', 'Reset would interrupt a disk command or discard an aborted write.');
            if (state !== 'running' && state !== 'paused') throw failure('invalid-state', 'Construction is not powered.');
            release();
            try {
                if (compaqRAM) compaqRAM.controller.restore([CompaqController.MAPPINGS.DEFAULT, CompaqController.RAMSETUP.DEFAULT]);
                operate('reset');
                updateOpticalSlot();
                soundOutput?.flush();
                verifyPoweredMemory();
            } catch (error) {
                await dispose();
                throw error;
            }
            return nativeStatus();
        case 'audio':
            if (!soundOutput) throw failure('invalid-state', 'No dedicated audio output is bound.');
            return soundOutput.set(payload['muted'], payload['volume']);
        case 'mountOptical':
            if (!optical) throw failure('invalid-state', 'No secondary ATAPI drive is bound.');
            if (opticalBusy()) throw failure('media-busy', 'The optical drive is transferring data.');
            optical.emucatOptical?.close();
            optical.emucatOptical = payload;
            updateOpticalSlot();
            return nativeStatus();
        case 'mouse': {
            if (!mouse?.isActive()) throw failure('invalid-state', 'The guest serial mouse is not active.');
            if (!Array.isArray(payload) || payload.length !== 3 || ![...payload].every(Number.isInteger) ||
                Math.abs(payload[0]) > mouseDelta || Math.abs(payload[1]) > mouseDelta || payload[2] < 0 || payload[2] > mouseButtons)
                throw failure('invalid-input', 'Expected bounded relative mouse movement and two button bits.');
            // Leave room for one motion packet, two button changes and their releases.
            if (mouseSerial.getReceiveCount() > mouseQueueBytes - 15 ||
                Math.abs(mouse.xDelta + payload[0]) > mouseDelta || Math.abs(mouse.yDelta + payload[1]) > mouseDelta)
                throw failure('input-backpressure', 'The guest serial mouse is not draining input.');
            mouse.clickMouse(Mouse.BUTTON.LEFT, !!(payload[2] & 1));
            mouse.clickMouse(Mouse.BUTTON.RIGHT, !!(payload[2] & 2));
            mouse.moveMouse(payload[0], payload[1]);
            return nativeStatus();
        }
        case 'scan': {
            const key = genericKey(payload, keyboardModel);
            if (!key) throw failure('invalid-input', 'Expected a supported Set-1 scancode sequence.');
            const [id, up] = key;
            let reserve = up?.length ?? 0;
            for (const [heldId, sequence] of held) if (heldId !== id) reserve += sequence.length;
            if (ownsBuffers && (!kbd.abBuffer || kbd.abBuffer.length + payload.length + reserve > Keyboardx86.LIMIT.MAX_SCANCODES))
                throw failure('input-backpressure', 'The guest keyboard is not draining input.');
            floppyHooks['scan'](payload, reserve);
            if (id !== null) {
                if (up) held.set(id, up);
                else held.delete(id);
            }
            return nativeStatus();
        }
        case 'exchange': {
            const slot = payload?.['slot'];
            const index = fdcPart['slots'].findIndex(value => value['id'] === slot);
            if (index < 0 || !payload || !own(payload, 'medium'))
                throw constructionError('media', 'media-geometry', 'Unknown exchange slot or missing selection.');
            if (floppyBusy()) throw failure('media-busy', 'Floppy exchange requires an idle controller.');
            const replacement = prepareFloppy(fdcPart, index, payload['medium'],
                ownsBuffers ? { transfer: { seen: new Set(), total: 0 } } : { legacy: true });
            if (ownsBuffers) {
                const selections = floppyDrives();
                if (replacement && selections.some((row, position) => position !== index && row?.['id'] === replacement['id']))
                    throw constructionError('media', 'media-geometry', 'The floppy identity is already mounted.');
                if (selections[index]?.['uncertain'])
                    throw failure('capture-unstable', 'The outgoing floppy has an interrupted write.');
            }
            try {
                const exports = floppyHooks['exchange'](index, replacement, replacement?.['chs']);
                return { ...nativeStatus(), 'exports': exports };
            } catch (error) {
                if (ownsBuffers) throw failure('capture-unstable', 'The floppy exchange could not preserve a stable outgoing image.');
                throw error;
            } finally {
                pruneInactiveDisks();
            }
        }
        case 'screenshot': {
            const { part, device } = selectDisplay(payload);
            const canvas = ownsBuffers ? device.canvasScreen : device.canvasBuffer;
            if (!canvas?.width || !canvas.height) throw failure('display-unavailable', 'No guest framebuffer is available.');
            const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            ensure();
            if (!png || png.size > screenshotBytes) throw failure('display-unavailable', 'PNG encoding failed or exceeded the size limit.');
            return { ...nativeStatus(), 'display': part['id'], 'png': png };
        }
        case 'capture': {
            if (state !== 'paused' || cpu.flags.running)
                throw failure('invalid-state', 'Stop or pause the powered CPU before capture.');
            if (floppyBusy() || status()['busy']) return nativeStatus();
            if (aborted) throw failure('capture-unstable', 'An incomplete hard disk write was aborted; stable capture refused.');
            const before = generation;
            const mounted = ownsBuffers ? fdc.aDrives.slice(0, bayCount).map(drive =>
                [drive.disk, floppyMeta.get(drive.disk)?.generation]) : [];
            let hard, exports, nvramRecord, nvramError;
            if (rawNvram) verifyRawDevices(false);
            try {
                hard = capture();
                if (hard['busy']) return nativeStatus();
                exports = floppyHooks['captureFloppies']();
            } catch (cause) {
                const error = failure('capture-unstable', 'A disk could not be captured as a stable RAW image.');
                error.cause = cause;
                throw error;
            }
            if (nvram) {
                try {
                    nvramRecord = await nvram['capture'](fdc.chipset);
                } catch (cause) {
                    if (!rawNvram) throw cause;
                    if (!['nvram-invalid', 'nvram-checksum', 'nvram-topology'].includes(cause?.['code'])) {
                        const error = failure('nvram-invalid', 'The NVRAM capture could not be completed.');
                        error.cause = cause;
                        throw error;
                    }
                    nvramError = cause['code'];
                }
            }
            ensure();
            if (before !== generation || cpu.flags.running || floppyBusy() || (rawNvram && status()['busy']) ||
                mounted.some(([disk, writes], index) =>
                disk !== fdc.aDrives[index].disk || writes !== floppyMeta.get(disk)?.generation))
                throw failure('capture-unstable', 'Media changed during capture.');
            if (rawNvram) verifyRawDevices(false);
            await dispose();
            return { 'state': 'disposed', 'exports': exports, ...(hard['image'] && { 'image': hard['image'] }),
                ...(nvramError ? { 'nvramError': nvramError } : nvram && { 'nvram': nvramRecord }) };
        }
        default:
            throw failure('invalid-input', 'Unknown construction operation.');
        }
    }
    async function command(name, payload = null) {
        if (name === 'dispose') {
            await dispose();
            return { 'state': 'disposed' };
        }
        ensure();
        if (executing) throw failure('operation-in-progress', 'Another construction operation is in progress.');
        executing = true;
        try {
            return await execute(name, payload);
        } finally {
            executing = false;
        }
    }
    try {
        const plan = await (ownsBuffers ? prepareTransferredConstruction : prepareConstruction)(request, listeners.signal);
        if (authorizeRawNvram) nvram = await authorizeRawNvram(plan.definition);
        if (genericDispose !== dispose) throw failure('device-readiness', 'Construction was cancelled.');
        const parts = plan.definition['components'];
        const find = type => parts.find(p => p['type'] === type);
        fdcPart = find('fdc');
        keyboardModel = find('keyboard')['model'];
        const hdcPart = find('hdc');
        const soundPart = find('soundblaster');
        const opticalPart = find('atapi');
        const busPart = find('bus');
        plan.floppyTypes = fdcPart['slots'].map(s => s['capacityKiB']);
        plan.listeners = listeners;
        plan.ownsBuffers = ownsBuffers;
        const hardSelection = plan.hardDisks[0] ?? null;
        geometry = hardSelection?.chs ?? null;
        // Equal-length random prefixes cannot collide with Component.destroyMachine's prefix lookup.
        namespace = `construction-${globalThis.crypto.randomUUID()}`;
        Component.addMachine(namespace);
        state = 'initializing';
        pending = true;
        generation = 0;
        const devices = new Map();
        const local = new Map();
        // Computer powers and resets by registration order. ChipSet clears CMOS memory totals before RAM adds them.
        const first = [find('cpu'), find('chipset'), ...(opticalPart && hdcPart ? [hdcPart] : [])];
        for (const part of [...first, ...parts.filter(part => !first.includes(part))]) {
            const type = part['type'];
            // Native Bus/FPU/Computer IDs are reserved; never turn definition IDs into native role IDs.
            const localId = type === 'bus' ? 'bus' : type === 'ram' && part['role'] === 'compaq-high' ?
                'ramCPQ' : `part-${part['id']}`;
            const id = `${namespace}.${localId}`;
            const device = constructorRegistry[type](part, id, plan);
            if (type === 'soundblaster') soundOutput = plan.soundOutput;
            devices.set(type, device);
            local.set(part['id'], device);
        }
        entries = parts.map(part => ({ part, device: local.get(part['id']) }));
        displays = entries.filter(row => row.part['type'] === 'video');
        cpu = devices.get('cpu');
        video = displays[0].device;
        kbd = devices.get('keyboard');
        fdc = devices.get('fdc');
        hdc = devices.get('hdc');
        optical = devices.get('atapi');
        mouse = devices.get('mouse');
        mouseSerial = mouse && local.get(find('mouse')['serial']);
        compaqRAM = entries.find(row => row.part['role'] === 'compaq-high')?.device;

        // Register every component before the suspended Computer invokes initBus in registration order.
        // ROMs and fonts stay unready until private bytes are mapped below.
        // An explicit early-board SW1 bypasses the chipset's floppy capacity defaults.
        // Use the native FDC head override without changing the historical DIP configuration.
        const floppyDrives = plan.floppyTypes.map(size => size === 180 ? { 'heads': 1 } : size);
        cmp = new Computer({ 'id': `${namespace}.computer`, 'busWidth': devices.get('bus') },
            { 'id': namespace, 'autoPower': false, 'diagnostics': 0, 'floppyDrives': floppyDrives }, true);
        const board = find('chipset');
        const chipset = devices.get('chipset');
        speaker = chipset;
        const sound = devices.get('soundblaster');
        if (soundPart && (sound.sModel !== soundPart['model'] || sound.portBase !== soundPart['port'] ||
            sound.nIRQ !== soundPart['irq'] || sound.nDMA !== soundPart['dma'] || sound.chipset !== chipset))
            throw failure('bus-initialization', 'Native Sound Blaster resources differ from the definition.', soundPart);
        if (cmp.bus.nBusWidth !== busPart['addressBits'] || cpu.model !== find('cpu')['model'] ||
            cpu.getBaseCyclesPerSecond() !== find('cpu')['hz'] || kbd.model.toLowerCase() !== nativeKeyboardModel(keyboardModel) ||
            chipset.model !== ChipSet.MODELS[board['model']] || chipset.getDIPVideoMonitor() !== monitors[board['monitor']] ||
            !!chipset.volumeInit !== board['speaker'] ||
            ['sw1', 'sw2'].some((bank, index) => board[bank] && chipset.aDIPSwitches[index][0] !== dip(board[bank])) ||
            kbd.chipset !== chipset || fdc.chipset !== chipset || (hdc && hdc.chipset !== chipset))
            throw failure('bus-initialization', 'Native bus, CPU, keyboard or chipset wiring differs from the definition.');
        for (const { part, device } of entries) {
            if (part['type'] === 'rom') {
                const bytes = Array.from(new Uint8Array(plan.buffers.get(part['firmware'])));
                device.abROM = bytes;
                device.sFilePath = 'private-firmware';
                device.copyROM();
                const original = cmp.bus.getMemoryBlocks(part['address'], part['length']);
                if (original.some(block => block.type !== Memoryx86.TYPE.ROM) ||
                    part['aliases'].some(address => cmp.bus.getMemoryBlocks(address, part['length'])
                        .some((block, index) => block !== original[index])))
                    throw failure('bus-initialization', 'Native ROM mapping or alias does not match the definition.', part);
                if (part['notify']) {
                    const target = local.get(part['notify']['video']);
                    target.onROMLoad(bytes, part['notify']['offsets']);
                    if (!same(target.aFontOffsets ?? [], part['notify']['offsets']))
                        throw failure('bus-initialization', 'Native video did not apply the ordered ROM font route.', part);
                }
            }
            if (part['type'] === 'video' && part['font']['kind'] === 'asset') {
                const font = part['font'];
                device.setFontData(Array.from(new Uint8Array(plan.buffers.get(font['firmware']))),
                    font['layout'] === 'ibm-cga-mda-8k' ? [0x1800, 0] : [0]);
                device.setReady();
            }
        }
        plan.buffers.clear();
        bayCount = fdc.nDrives;
        if (bayCount !== fdcPart['slots'].length ||
            fdcPart['slots'].some((slot, index) => {
                const drive = fdc.aDrives[index];
                return drive.disk || !same([drive.nCylinders, drive.nHeads, drive.nSectors, drive.cbSector],
                    floppyShapes[slot['capacityKiB']]);
            }))
            throw failure('media-geometry', 'Native floppy controller differs from the declared empty topology.', fdcPart);
        if (hdc && (DRIVE_CTRLS[hdc.iDriveCtrl] !== hdcPart['table'] ||
            hdc.aDrives.length !== (hardSelection ? 1 : 0) || hdc.fATAPI))
            throw failure('media-geometry', 'Native hard disk controller differs from the selected topology.', hdcPart);
        if (optical && (!optical.fATAPI || optical.nInterface !== 1 || optical.chipset !== chipset ||
            optical.aDrives.length !== 1 || optical.aDrives[0].type !== 0 || optical.aDrives[0].sDiskPath))
            throw failure('media-geometry', 'Native ATAPI drive differs from the declared empty topology.', opticalPart);
        if (hardSelection) {
            // Native HDC creates a local placeholder when provisioned; replace it only after geometry checks.
            const nativeShape = DRIVE_TYPES[hdc.iDriveCtrl][hardSelection.type];
            if (hdc.aDrives[0].type !== hardSelection.type || !nativeShape ||
                !same(hardSelection.chs, [nativeShape[0], nativeShape[1], nativeShape[2] || 17, nativeShape[3] || 512]))
                throw failure('media-geometry', 'Native hard disk type does not match the selection.', hdcPart);
            attach(hardSelection.bytes, true);
        }
        const floppyTypes = plan.floppyTypes.map(size => size === 1440 ? 4 : size === 1200 ? 2 : 1);
        const floppyCmos = (floppyTypes[0] << 4) | (floppyTypes[1] ?? 0);
        const hardType = hardSelection?.type ?? 0;
        function verifyCmosDriveTypes(cmos) {
            if (!cmos || cmos['floppyTypes'] !== floppyCmos || cmos['hardDiskTypes'] !== (Math.min(hardType, 15) << 4) ||
                (hardType > 15 && chipset.abCMOSData[ChipSet.CMOS.ADDR.EXTHDRIVE0] !== hardType))
                throw failure('media-geometry', 'Native AT CMOS drive types differ from the selected topology.');
        }
        const cmos = cmosReport();
        if (cmos) verifyCmosDriveTypes(cmos);
        if (rawNvram) {
            const primary = hardSelection && { type: hardSelection.type, chs: hardSelection.chs };
            const table = hdcPart?.['table'];
            verifyRawDevices = starting => {
                const drive = hdc?.aDrives[0];
                if (primary ? !hdc || !hdc.fATC || hdc.fATAPI || hdc.aDrives.length !== 1 ||
                    !drive || !disk || drive.disk !== disk || drive.type !== primary.type ||
                    DRIVE_CTRLS[hdc.iDriveCtrl] !== table || !same(disk.info(), primary.chs) ||
                    !same([drive.nCylinders, drive.nHeads, drive.nSectors, drive.cbSector], primary.chs) :
                    hdc || disk || geometry)
                    throw failure(starting ? 'media-geometry' : 'capture-unstable', 'Native HDD selection changed.');
                if (!cmp.flags.powered || !cpu.flags.powered || cpu.flags.running || !chipset.flags.powered ||
                    fdc.chipset !== chipset || chipset.model !== ChipSet.MODELS[nvram['deviceModel']])
                    throw failure(starting ? 'bus-initialization' : 'capture-unstable', 'Native CMOS device is not powered and paused.');
                if (starting) verifyCmosDriveTypes(cmosReport());
            };
        }
        for (const [index, selected] of plan.floppies.entries()) {
            if (selected) floppyHooks['exchange'](index, selected, selected['chs']);
        }
        pruneInactiveDisks();
        const floppyTopology = fdcPart['slots'].map((slot, index) => {
            const mounted = fdc.aDrives[index].disk;
            return mounted ? { 'id': plan.floppies[index]['id'], 'chs': mounted.info(),
                'readOnly': mounted.fWriteProtected } : null;
        });
        const hardTopology = hdcPart ? { 'id': hdcPart['id'], 'model': hdcPart['model'],
            'interface': hdcPart['interface'], 'table': DRIVE_CTRLS[hdc.iDriveCtrl],
            'slots': hdcPart['slots'].map(slot => ({ ...slot, 'selected': slot['index'] === 0 && hardSelection ?
                { 'id': hardSelection.id, 'type': hdc.aDrives[0].type, 'chs': disk.info() } : null })) } : null;
        plan.hardDisks.length = plan.floppies.length = 0;
        pending = false;
        await new Promise((resolve, reject) => {
            rejectReadiness = reject;
            timeout = setTimeout(() => reject(failure('device-readiness', 'PCx86 components did not become ready.')), nativeReadinessMs);
            cmp.wait(() => resolve(undefined));
        });
        clearTimeout(timeout);
        rejectReadiness = null;
        const effective = {
            'namespace': namespace, 'components': entries.map(({ part, device }) => ({
                'id': part['id'], 'type': part['type'], 'localId': part['type'] === 'bus' ? cmp.bus.id : device.id
            })),
            'registrationOrder': Component.getComponents(`${namespace}.`).map(component => component.id),
            'cpu': { 'model': cpu.model, 'hz': cpu.getBaseCyclesPerSecond(), 'running': !!cpu.flags.running },
            'busWidth': cmp.bus.nBusWidth, 'chipset': { 'model': chipset.model, 'monitor': board['monitor'],
                'switches': chipset.aDIPSwitches.map(bank => bank[1]), 'speaker': !!chipset.volumeInit, 'cmos': cmos },
            'roms': entries.filter(row => row.part['type'] === 'rom').map(({ part, device }) =>
                [part['role'], device.addrROM, device.sizeROM, device.addrAlias]),
            'memory': memoryReport(), 'video': { 'model': video.model, 'memoryBytes': video.cbMemory,
                'width': video.cxScreen, 'height': video.cyScreen, 'fontOffsets': video.aFontOffsets },
            'displays': displays.map(({ part, device }) => ({ ...displayState(part, device), 'model': part['model'],
                'memoryBytes': device.cbMemory, 'irq': device.nIRQ ?? null, 'switches': device.bEGASwitches,
                'fontOffsets': device.aFontOffsets })),
            'peripherals': entries.filter(({ part }) => ['serial', 'parallel', 'mouse'].includes(part['type']))
                .map(({ part, device }) => part['type'] === 'mouse' ? { 'id': part['id'], 'serial': part['serial'] } :
                    { 'id': part['id'], 'adapter': device.iAdapter, 'port': device.portBase, 'irq': device.nIRQ }),
            'keyboard': keyboardModel,
            'floppy': { 'id': fdcPart['id'], 'slots': fdcPart['slots'], 'selected': floppyTopology },
            'hardDisk': hardTopology, 'operations': [...operations, ...(mouse ? ['mouse'] : []), ...(sound ? ['audio'] : []),
                ...(optical ? ['mountOptical'] : [])],
            ...(sound && { 'soundblaster': { 'id': soundPart['id'], 'model': sound.sModel, 'port': sound.portBase,
                'irq': sound.nIRQ, 'dma': sound.nDMA } }),
            ...(optical && { 'optical': { 'id': opticalPart['id'], 'interface': 'secondary-pio',
                'drive': opticalPart['drive'] } }),
        };
        state = 'ready';
        return { 'effective': ownsBuffers ? effective : structuredClone(effective), 'command': command, 'release': release };
    } catch (error) {
        await dispose();
        throw error;
    }
}

/* Development harness exports. */
delete window['emuCatPCx86'];
window.addEventListener('pagehide', () => {
    genericDispose?.().catch(() => console.error('Native construction disposal failed.'));
});
window['emuCatPCx86ConstructionHarness'] = {
    'profile': () => ({ ...constructionProfile(), 'build': {
        'COMPILED': COMPILED, 'DEBUG': DEBUG, 'MAXDEBUG': MAXDEBUG, 'DEBUGGER': DEBUGGER,
        'BACKTRACK': BACKTRACK, 'I386': I386, 'PAGEBLOCKS': PAGEBLOCKS, 'DESKPRO386': DESKPRO386, 'TYPEDARRAYS': TYPEDARRAYS
    } }),
    'initialize': initializeConstruction,
    'disposeActive': () => genericDispose?.(),
    'registrySize': () => Component.getComponents().length,
};
