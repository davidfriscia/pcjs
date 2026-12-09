/* Compiled into the existing engine hook closure for the non-release harness only. */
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
    'video': (p, id) => {
        const canvas = /** @type {HTMLCanvasElement} */ (document.createElement('canvas'));
        canvas.width = p['screenWidth'];
        canvas.height = p['screenHeight'];
        // The harness sends scancodes and does not expose fullscreen or pointer lock.
        Object.defineProperty(canvas, 'requestPointerLock', { value: null });
        const context = /** @type {CanvasRenderingContext2D|null} */ (canvas.getContext('2d'));
        if (!context) throw constructionError('device', 'display-unavailable', 'Canvas 2D is unavailable.', p);
        return new Videox86({
            'id': id, 'model': p['model'], 'memory': p['memoryBytes'],
            'screenWidth': canvas.width, 'screenHeight': canvas.height,
        }, canvas, context, undefined, undefined, []);
    },
    'keyboard': (p, id) => new Keyboardx86({ 'id': id, 'model': p['model'] }),
    'fdc': (p, id) => new FDC({ 'id': id }),
    'hdc': (p, id, plan) => new HDC({ 'id': id, 'type': p['model'],
        'drives': plan.hardDisks[0] ? [{ 'type': plan.hardDisks[0].type }] : [] }),
};

let genericDispose;
const failure = (code, message, part = undefined) => constructionError('device', code, message, part);
const genericExtended = new Set([0x1c, 0x1d, 0x35, 0x38, 0x47, 0x48, 0x49, 0x4b, 0x4d, 0x4f, 0x50, 0x51, 0x52, 0x53]);
const genericSpecial = new Map([
    ['225,29,69,225,157,197', []], ['224,70,224,198', []],
    ['224,42,224,55', [0xe0, 0xb7, 0xe0, 0xaa]], ['224,183,224,170', []],
]);

function genericKey(sequence) {
    if (!Array.isArray(sequence) || ![1, 2, 4, 6].includes(sequence.length) ||
        [...sequence].some(b => !Number.isInteger(b) || b < 0 || b > 255)) return null;
    const special = genericSpecial.get(sequence.join(','));
    if (special) return [sequence[1] === 0x2a || sequence[1] === 0xb7 ? 'print' : null, special.length ? special : null];
    const last = sequence[sequence.length - 1], code = last & 127;
    if (sequence.length === 1 && ((code >= 1 && code <= 0x53) || code === 0x57 || code === 0x58))
        return [code, last < 128 ? [code | 128] : null];
    if (sequence.length === 2 && sequence[0] === 0xe0 && genericExtended.has(code))
        return [`e${code}`, last < 128 ? [0xe0, code | 128] : null];
    return null;
}

async function initializeConstruction(request) {
    if (genericDispose) throw failure('instance-in-use', 'Only one construction may be active per document.');
    genericDispose = dispose;
    let namespace = '', timeout, rejectReadiness, fdcPart, entries, executing = false;
    const held = new Map();
    function release() {
        if (held.size && cpu?.flags.running) floppyHooks['scan']([...held.values()].reverse().flat(), 0);
        held.clear();
        releaseKeys();
    }
    function dispose() {
        if (genericDispose !== dispose) return;
        try {
            clearTimeout(timeout);
            if (rejectReadiness) rejectReadiness(failure('device-readiness', 'Construction was cancelled.'));
            if (namespace) {
                if (cpu) {
                    // Stop even if key release or power-down later fails.
                    if (cpu.flags.running) cpu.stopCPU();
                    cpu.scheduleRunCPU = function() {};
                    if (cpu.idRunTimeout > 0) clearTimeout(cpu.idRunTimeout);
                    cpu.idRunTimeout = 0;
                }
                release();
                if (cmp?.flags.powered) cmp.powerOff(false, true);
            }
        } finally {
            if (namespace) {
                if (cpu) cpu.aTimers.length = 0;
                for (const component of Component.getComponents(`${namespace}.`) ?? []) component.fnReady = null;
                Component.destroyMachine(namespace);
            }
            cmp = cpu = hdc = fdc = kbd = video = disk = geometry = pending = active = null;
            namespace = '';
            rejectReadiness = entries = fdcPart = null;
            bayCount = generation = 0;
            aborted = false;
            state = 'created';
            genericDispose = undefined;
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
        result['width'] = video?.canvasBuffer?.width ?? 0;
        result['height'] = video?.canvasBuffer?.height ?? 0;
        result['mode'] = video?.nMode ?? null;
        result['leds'] = cpu.model === X86.MODEL_80286 ? floppyHooks['screen']()?.['leds'] ?? null : null;
        result['cmos'] = cmosReport();
        return result;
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
            cmos['extendedKiB'] !== memory.filter(row => row['address'] >= 0x100000)
                .reduce((total, row) => total + row['bytes'] / 1024, 0)))
            throw failure('bus-initialization', 'AT CMOS memory totals differ from the native RAM mappings.');
    }
    async function execute(name, payload) {
        switch (name) {
        case 'status': return nativeStatus();
        case 'display': return floppyHooks['screen']();
        case 'releaseAll':
            release();
            return nativeStatus();
        case 'start':
            try {
                operate('start');
                if (!cpu.flags.running) throw failure('bus-initialization', 'Native CPU did not start.');
                verifyPoweredMemory();
            } catch (error) {
                dispose();
                throw error;
            }
            return nativeStatus();
        case 'pause': case 'stop':
            if (name === 'stop' && state === 'paused') return nativeStatus();
            release();
            operate('pause');
            return nativeStatus();
        case 'resume':
            operate('resume');
            if (!cpu.flags.running) {
                dispose();
                throw failure('bus-initialization', 'Native CPU did not resume.');
            }
            return nativeStatus();
        case 'reset':
            if (floppyBusy() || status()['busy'] || aborted)
                throw failure('media-busy', 'Reset would interrupt a disk command or discard an aborted write.');
            if (state !== 'running' && state !== 'paused') throw failure('invalid-state', 'Construction is not powered.');
            release();
            try {
                operate('reset');
                verifyPoweredMemory();
            } catch (error) {
                dispose();
                throw error;
            }
            return nativeStatus();
        case 'scan': {
            const key = genericKey(payload);
            if (!key) throw failure('invalid-input', 'Expected a supported Set-1 scancode sequence.');
            const [id, up] = key;
            let reserve = up?.length ?? 0;
            for (const [heldId, sequence] of held) if (heldId !== id) reserve += sequence.length;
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
            const replacement = prepareFloppy(fdcPart, index, payload['medium']);
            const exports = floppyHooks['exchange'](index, replacement);
            return { ...nativeStatus(), 'exports': exports };
        }
        case 'screenshot': {
            const canvas = video.canvasBuffer;
            if (!canvas?.width || !canvas.height) throw failure('display-unavailable', 'No guest framebuffer is available.');
            const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            ensure();
            if (!png || png.size > 8388608) throw failure('display-unavailable', 'PNG encoding failed or exceeded the size limit.');
            return { ...nativeStatus(), 'png': png };
        }
        case 'capture': {
            if (state !== 'paused' || cpu.flags.running)
                throw failure('invalid-state', 'Stop or pause the powered CPU before capture.');
            if (floppyBusy() || status()['busy']) return nativeStatus();
            if (aborted) throw failure('capture-unstable', 'An incomplete hard disk write was aborted; stable capture refused.');
            const before = generation;
            const hard = capture();
            if (hard['busy']) return nativeStatus();
            let exports;
            try {
                exports = floppyHooks['captureFloppies']();
            } catch (cause) {
                const error = failure('capture-unstable', 'A floppy could not be captured as a stable RAW image.');
                error.cause = cause;
                throw error;
            }
            if (before !== generation || cpu.flags.running || floppyBusy())
                throw failure('capture-unstable', 'Media changed during capture.');
            dispose();
            return { 'state': 'disposed', 'exports': exports, ...(hard['image'] && { 'image': hard['image'] }) };
        }
        default:
            throw failure('invalid-input', 'Unknown construction operation.');
        }
    }
    async function command(name, payload = null) {
        if (name === 'dispose') {
            dispose();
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
        const plan = await prepareConstruction(request);
        if (genericDispose !== dispose) throw failure('device-readiness', 'Construction was cancelled.');
        const parts = plan.definition['components'];
        const find = type => parts.find(p => p['type'] === type);
        fdcPart = find('fdc');
        const hdcPart = find('hdc');
        const busPart = find('bus');
        plan.floppyTypes = fdcPart['slots'].map(s => s['capacityKiB']);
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
        const first = [find('cpu'), find('chipset')];
        for (const part of [...first, ...parts.filter(part => !first.includes(part))]) {
            const type = part['type'];
            // Native Bus/FPU/Computer IDs are reserved; never turn definition IDs into native role IDs.
            const id = `${namespace}.${type === 'bus' ? 'bus' : `part-${part['id']}`}`;
            const device = constructorRegistry[type](part, id, plan);
            devices.set(type, device);
            local.set(part['id'], device);
        }
        entries = parts.map(part => ({ part, device: local.get(part['id']) }));
        cpu = devices.get('cpu');
        video = devices.get('video');
        kbd = devices.get('keyboard');
        fdc = devices.get('fdc');
        hdc = devices.get('hdc');

        // Register every component before the suspended Computer invokes initBus in registration order.
        // ROMs and fonts stay unready until private bytes are mapped below.
        cmp = new Computer({ 'id': `${namespace}.computer`, 'busWidth': devices.get('bus') },
            { 'id': namespace, 'autoPower': false, 'diagnostics': 0, 'floppyDrives': plan.floppyTypes }, true);
        const board = find('chipset');
        const chipset = devices.get('chipset');
        if (cmp.bus.nBusWidth !== busPart['addressBits'] || cpu.model !== find('cpu')['model'] ||
            cpu.getBaseCyclesPerSecond() !== find('cpu')['hz'] || kbd.model.toLowerCase() !== find('keyboard')['model'] ||
            chipset.model !== ChipSet.MODELS[board['model']] || chipset.getDIPVideoMonitor() !== ChipSet.MONITOR.COLOR ||
            !!chipset.volumeInit !== board['speaker'] ||
            ['sw1', 'sw2'].some((bank, index) => board[bank] && chipset.aDIPSwitches[index][0] !== dip(board[bank])) ||
            fdc.chipset !== chipset || (hdc && hdc.chipset !== chipset))
            throw failure('bus-initialization', 'Native bus, CPU, keyboard or chipset wiring differs from the definition.');
        for (const { part, device } of entries) {
            if (part['type'] === 'rom') {
                device.abROM = Array.from(new Uint8Array(plan.buffers.get(part['firmware'])));
                device.sFilePath = 'private-firmware';
                device.copyROM();
                const original = cmp.bus.getMemoryBlocks(part['address'], part['length']);
                if (original.some(block => block.type !== Memoryx86.TYPE.ROM) ||
                    part['aliases'].some(address => cmp.bus.getMemoryBlocks(address, part['length'])
                        .some((block, index) => block !== original[index])))
                    throw failure('bus-initialization', 'Native ROM mapping or alias does not match the definition.', part);
            }
            if (part['type'] === 'video') {
                const font = part['font'];
                device.setFontData(Array.from(new Uint8Array(plan.buffers.get(font['firmware']))),
                    font['layout'] === 'cga-2k' ? [0] : [0x1800, 0]);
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
        if (hardSelection) {
            // Native HDC creates a local placeholder when provisioned; replace it only after geometry checks.
            if (hdc.aDrives[0].type !== hardSelection.type)
                throw failure('media-geometry', 'Native hard disk type does not match the selection.', hdcPart);
            attach(hardSelection.bytes);
        }
        const cmos = cmosReport();
        if (cmos && (cmos['floppyTypes'] !== 0x22 || cmos['hardDiskTypes'] !== (hardSelection ? hardSelection.type << 4 : 0)))
            throw failure('media-geometry', 'Native AT CMOS drive types differ from the selected topology.');
        for (const [index, selected] of plan.floppies.entries()) {
            if (selected) floppyHooks['exchange'](index, selected);
        }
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
            timeout = setTimeout(() => reject(failure('device-readiness', 'PCx86 components did not become ready.')), 10000);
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
            'keyboard': kbd.model.toLowerCase(),
            'floppy': { 'id': fdcPart['id'], 'slots': fdcPart['slots'], 'selected': floppyTopology },
            'hardDisk': hardTopology, 'operations': constructionProfile()['operations'],
        };
        state = 'ready';
        return { 'effective': structuredClone(effective), 'command': command };
    } catch (error) {
        dispose();
        throw error;
    }
}

delete window['emuCatPCx86'];
window.addEventListener('pagehide', () => { if (genericDispose) genericDispose(); });
window['emuCatPCx86ConstructionHarness'] = {
    'profile': () => ({ ...constructionProfile(), 'build': {
        'COMPILED': COMPILED, 'DEBUG': DEBUG, 'MAXDEBUG': MAXDEBUG, 'DEBUGGER': DEBUGGER,
        'BACKTRACK': BACKTRACK, 'I386': I386, 'PAGEBLOCKS': PAGEBLOCKS, 'TYPEDARRAYS': TYPEDARRAYS
    } }),
    'initialize': initializeConstruction,
    'disposeActive': () => { if (genericDispose) genericDispose(); },
    'registrySize': () => Component.getComponents().length,
};
