/* Included inside the pinned PCx86 Closure compilation unit. */
(() => {
    const driveMode = DiskAPI.MODE.PRELOAD;
    let state = "created";
    let cmp, cpu, hdc, fdc, kbd, video, disk, geometry, bayCount = 0, pending, aborted, active, generation;

    WebLib.getURLParm = function() { return undefined; };
    WebLib.getResource = function() { throw Error("Runtime resource loading is disabled"); };
    WebLib.getRange = function() { throw Error("Runtime range loading is disabled"); };
    WebLib.hasLocalStorage = function() { return false; };
    WebLib.reloadPage = function() { throw Error("Runtime navigation is disabled"); };
    Computer.prototype.queryUserID = function() { return ""; };

    const write = Disk.prototype.write;
    Disk.prototype.write = function(sector, i, b) {
        const previous = this === disk && i >= 0 ? this.read(sector, i) : -1;
        const ok = write.call(this, sector, i, b);
        if (previous >= 0 && previous !== b && ok) {
            generation++;
            if (!active) aborted = true;
        }
        return ok;
    };

    function abortTransfer() {
        if (active && active.generation !== generation) aborted = true;
        active = null;
    }
    const doATC = HDC.prototype.doATC;
    HDC.prototype.doATC = function() {
        if (this === hdc) abortTransfer();
        doATC.call(this);
        if (this === hdc && this.drive && this.drive.disk === disk && !this.drive.useBuffer &&
            (this.regCommand & 0xfc) === HDC.ATC.COMMAND.WRITE_DATA && (this.regStatus & HDC.ATC.STATUS.DATA_REQ)) {
            active = { generation };
        }
    };
    const outByte = HDC.prototype.outATCByte;
    HDC.prototype.outATCByte = function(port, b, from) {
        outByte.call(this, port, b, from);
        if (this === hdc && active) {
            if (!this.drive || (this.regStatus & HDC.ATC.STATUS.ERROR)) abortTransfer();
            else if (this.drive.nBytes === 0) active = null;
        }
    };
    const outFDR = HDC.prototype.outATCFDR;
    HDC.prototype.outATCFDR = function(port, b, from) {
        if (this === hdc && (b & HDC.ATC.FDR.RESET)) abortTransfer();
        outFDR.call(this, port, b, from);
    };
    HDC.aATCPortOutputPrimary[0x3f6] = HDC.prototype.outATCFDR;
    const reset = HDC.prototype.reset;
    HDC.prototype.reset = function() {
        if (this === hdc) abortTransfer();
        reset.call(this);
    };

    const doXTC = HDC.prototype.doXTC;
    HDC.prototype.doXTC = function() {
        if (this === hdc) abortTransfer();
        doXTC.call(this);
    };
    const outXTCReset = HDC.prototype.outXTCReset;
    HDC.prototype.outXTCReset = function(port, value, from) {
        if (this === hdc) abortTransfer();
        outXTCReset.call(this, port, value, from);
    };
    HDC.aXTCPortOutput[0x321] = HDC.prototype.outXTCReset;
    const xtWrite = HDC.prototype.doWrite;
    HDC.prototype.doWrite = function(drive, done) {
        if (this !== hdc || !disk || drive.disk !== disk) {
            xtWrite.call(this, drive, done);
            return;
        }
        const transfer = active = { generation, xt: true, written: 0 };
        xtWrite.call(this, drive, status => {
            if (active === transfer) {
                if ((status & HDC.XTC.DATA.STATUS.ERROR) || transfer.written !== drive.nBytes) abortTransfer();
                else active = null;
            }
            done(status);
        });
    };
    const dmaWrite = HDC.prototype.doDMAWrite;
    HDC.prototype.doDMAWrite = function(drive, value) {
        const result = dmaWrite.call(this, drive, value);
        if (this === hdc && active && active.xt && drive.disk === disk && result >= 0) active.written++;
        return result;
    };

    function status() {
        const flags = hdc ? hdc.regStatus : 0;
        const mounting = !!(pending || hdc?.aDrives?.some(d => d.fBusy) || fdc?.aDrives?.some(d => d.fBusy));
        const channel = hdc && !hdc.fATC && hdc.chipset?.aDMACs[0]?.aChannels[ChipSet.DMA_HDC];
        const transferring = hdc && (hdc.fATC ?
            ((flags & (HDC.ATC.STATUS.BUSY | HDC.ATC.STATUS.DATA_REQ)) || (hdc.regFDR & HDC.ATC.FDR.RESET)) :
            ((flags & HDC.XTC.STATUS.BUSY) || (channel?.component === hdc && (channel.fRequest || channel.nWait))));
        return { 'state': state, 'generation': generation || 0, 'mounting': mounting,
            'busy': !!(mounting || active || transferring),
            'aborted': !!aborted, 'flags': flags || 0, 'byte': hdc && hdc.drive ? hdc.drive.iByte || 0 : 0,
            'remaining': hdc && hdc.drive ? hdc.drive.nBytes || 0 : 0, 'running': !!(cpu && cpu.flags.running) };
    }

    function assertDiskShape(value, expected) {
        if (value.isRemote() || !value.info().every((n, i) => n === expected[i])) throw Error("Unexpected disk geometry");
    }

    function diskLength(shape) { return shape.reduce((length, value) => length * value, 1); }

    function loadRaw(device, drive, image, shape, exactDriveGeometry = false) {
        const header = new DataView(image);
        // The legacy decoder consults a PCjs MBR geometry before its byte-length table.
        if (image.byteLength !== diskLength(shape) ||
            (header.getUint32(0x199, true) === 0x534a4350 && header.getUint16(0x19e, true) &&
             (header.getUint16(0x19e, true) !== shape[0] || header.getUint8(0x1a0) !== shape[1] ||
              header.getUint8(0x1ac) !== shape[2] || shape[3] !== 512))) {
            throw Error("Image does not match the approved RAW geometry");
        }
        const next = new Disk(device, drive, driveMode);
        next.buildDisk(image, false, undefined, exactDriveGeometry);
        assertDiskShape(next, shape);
        return next;
    }

    function capture() {
        const result = status();
        if (result['busy']) return result;
        if (aborted) throw Error("An incomplete hard disk write was aborted; stable capture refused");
        if (!disk) return result;
        assertDiskShape(disk, geometry);
        const start = performance.now();
        const image = new Uint8Array(diskLength(geometry));
        const view = new DataView(image.buffer);
        let offset = 0;
        for (let c = 0; c < geometry[0]; c++) {
            for (let h = 0; h < geometry[1]; h++) {
                const track = disk.diskData[c][h];
                if (track.length !== geometry[2]) throw Error("Track size mismatch");
                for (let s = 0; s < geometry[2]; s++) {
                    const sector = track[s];
                    if (sector[Disk.SECTOR.ID] !== s + 1 || sector[Disk.SECTOR.LENGTH] !== 512) throw Error("Sector geometry mismatch");
                    const words = sector[Disk.SECTOR.DATA];
                    for (let word = 0; word < 128; word++, offset += 4) {
                        view.setInt32(offset, word < words.length ? words[word] : sector[Disk.SECTOR.PATTERN], true);
                    }
                }
            }
        }
        result['image'] = image.buffer;
        result['captureMs'] = performance.now() - start;
        return result;
    }

    function attach(image, exactDriveGeometry = false) {
        const drive = hdc.aDrives[0];
        if (!drive || hdc.fATAPI || ![drive.nCylinders, drive.nHeads, drive.nSectors, drive.cbSector]
            .every((value, index) => value === geometry[index])) throw Error("Hard disk controller geometry mismatch");
        disk = drive.disk = loadRaw(hdc, drive, image, geometry, exactDriveGeometry);
    }

    function create(profile, firmware, image) {
        if (state !== "created") throw Error("Invalid initialization");
        state = "initializing";
        pending = true;
        generation = 0;
        geometry = profile['geometry'];
        cpu = new CPUx86(profile['cpu']);
        new ChipSet(profile['chipset']);
        profile['ram'].forEach(mapping => new RAMx86(mapping));
        const roms = profile['roms'].map(entry => {
            const rom = new ROMx86(entry['mapping']);
            rom.abROM = Array.from(new Uint8Array(firmware[entry['role']]));
            rom.sFilePath = "runtime-" + entry['role'];
            return rom;
        });
        kbd = new Keyboardx86(profile['keyboard']);
        const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("screen"));
        const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("keys"));
        canvas.width = profile['video']['screenWidth'];
        canvas.height = profile['video']['screenHeight'];
        const context = canvas.getContext("2d");
        if (!(context instanceof CanvasRenderingContext2D) || !(canvas.parentElement instanceof HTMLElement)) {
            throw Error("Canvas 2D is unavailable");
        }
        video = new Videox86(profile['video'], canvas, context, input, canvas.parentElement, []);
        video.setFontData(Array.from(new Uint8Array(firmware['font'])), [0x1800, 0x0000]);
        video.setReady();
        fdc = new FDC(profile['fdc']);
        if (profile['hdc']) hdc = new HDC(profile['hdc']);
        cmp = new Computer(profile['computer'], profile['machine'], true);
        bayCount = fdc.nDrives;
        roms.forEach(rom => rom.copyROM());
        if (image) attach(image);
        pending = false;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                if (state === "initializing") state = "error";
                reject(Error("PCx86 components did not become ready"));
            }, 10000);
            cmp.wait(function() {
                clearTimeout(timeout);
                if (state !== "initializing") {
                    reject(Error("PCx86 initialization was cancelled"));
                    return;
                }
                state = "ready";
                resolve(status());
            });
        });
    }

    function releaseKeys() { if (kbd) kbd.clearActiveKeys(); }
    function operate(command, beforeStart = undefined) {
        if (command === "status") return status();
        if (command === "dispose") {
            releaseKeys();
            if (cpu && cpu.flags.running) cpu.stopCPU();
            if (cmp && cmp.flags.powered) cmp.powerOff(false, true);
            pending = false;
            state = "disposed";
            return status();
        }
        if (!cmp || !["ready", "running", "paused"].includes(state)) throw Error("Runtime is not ready");
        if (command === "capture") return capture();
        switch (command) {
        case "start":
            if (state !== "ready") throw Error("Runtime must be ready to start");
            cmp.powerOn(Computer.RESUME_NONE);
            if (!cmp.flags.powered) throw Error("PCx86 power-on failed");
            if (beforeStart) {
                if (cpu.flags.running) throw Error("PCx86 started before hardware initialization completed");
                beforeStart();
            }
            cpu.startCPU();
            state = "running";
            break;
        case "pause":
            if (state !== "running") throw Error("Runtime is not running");
            releaseKeys();
            cpu.stopCPU();
            state = "paused";
            break;
        case "resume":
            if (state !== "paused") throw Error("Runtime must be paused to resume");
            cpu.startCPU();
            state = "running";
            break;
        case "reset":
            if (state !== "running" && state !== "paused") throw Error("Runtime is not powered");
            if (status()['busy'] || aborted) throw Error("Reset would interrupt a disk command");
            cpu.flags.autoStart = cpu.flags.running;
            cmp.reset();
            cpu.autoStart();
            break;
        default: throw Error("Unsupported PCx86 operation");
        }
        return status();
    }

    const floppyMeta = new WeakMap();
    const floppyDMA = () => fdc.chipset.aDMACs[0].aChannels[ChipSet.DMA_FDC];
    const floppyBusy = () => {
        if (!bayCount) return false;
        const dma = floppyDMA();
        return !!((fdc.regStatus & FDC.REG_STATUS.BUSY) || fdc.regDataTotal ||
            dma.fRequest || dma.nWait || fdc.aDrives.some(d => d.fBusy));
    };
    const sectorWrite = Disk.prototype.write;
    Disk.prototype.write = function(sector, offset, value) {
        const meta = floppyMeta.get(this);
        const previous = meta && offset >= 0 ? this.read(sector, offset) : -1;
        const ok = sectorWrite.call(this, sector, offset, value);
        if (ok && meta && previous >= 0 && previous !== value) meta.generation++;
        return ok;
    };
    function trackFloppyWrite(original, formatting) {
        return function(drive, done) {
            if (formatting && drive.disk && (!drive.fWritable || drive.disk.fWriteProtected)) {
                drive.resCode = FDC.REG_DATA.RES.NOT_WRITABLE | FDC.REG_DATA.RES.INCOMPLETE;
                done();
                return;
            }
            const meta = floppyMeta.get(drive.disk);
            const generation = meta && meta.generation;
            if (meta) meta.active = generation;
            original.call(this, drive, (interrupt) => {
                if (meta) {
                    const partial = formatting ? drive.cSectorsFormatted !== drive.bSectorEnd :
                        drive.iByte !== drive.nBytes;
                    if ((drive.resCode || partial) && meta.generation !== generation)
                        meta.uncertain = true;
                    meta.active = undefined;
                }
                done(interrupt);
            });
        };
    }
    FDC.prototype.doFormat = trackFloppyWrite(FDC.prototype.doFormat, true);
    FDC.prototype.doWrite = trackFloppyWrite(FDC.prototype.doWrite, false);
    function markFloppyAbort() {
        for (const drive of fdc.aDrives) {
            const meta = floppyMeta.get(drive.disk);
            if (meta && meta.active !== undefined) {
                if (meta.active !== meta.generation) meta.uncertain = true;
                meta.active = undefined;
            }
        }
    }
    const isFloppyDMA = (chipset, channel) =>
        fdc && chipset === fdc.chipset && channel.component === fdc &&
        channel.controller.nChannelBase + channel.iChannel === ChipSet.DMA_FDC;
    const isXTWriteDMA = (chipset, channel) =>
        active && active.xt && hdc && chipset === hdc.chipset && channel.component === hdc &&
        channel.controller.nChannelBase + channel.iChannel === ChipSet.DMA_HDC;
    const endDMARequest = ChipSet.prototype.endDMARequest;
    ChipSet.prototype.endDMARequest = function(channel) {
        if (isFloppyDMA(this, channel)) markFloppyAbort();
        if (isXTWriteDMA(this, channel)) abortTransfer();
        return endDMARequest.call(this, channel);
    };
    const finishDMA = ChipSet.prototype.finishDMA;
    ChipSet.prototype.finishDMA = function(channel) {
        if (channel.fError && isXTWriteDMA(this, channel)) abortTransfer();
        if (channel.fError && isFloppyDMA(this, channel)) {
            const drive = channel.obj;
            // The AT BIOS overstates the FORMAT DMA count. PCx86 ends the
            // request via EOP once the FDC has consumed every sector descriptor.
            if (!drive.bFormatting || drive.resCode || drive.cbFormat !== 0 ||
                drive.cSectorsFormatted !== drive.bSectorEnd) markFloppyAbort();
        }
        return finishDMA.call(this, channel);
    };
    const floppyDrives = () => fdc.aDrives.slice(0, bayCount).map(drive => {
        const disk = drive.disk;
        const meta = floppyMeta.get(disk);
        return !disk ? null : {
            'id': meta.id,
            'changed': !!(meta && meta.generation),
            'uncertain': !!(meta && meta.uncertain)
        };
    });
    function exportFloppy(drive) {
        const disk = drive.disk;
        const meta = floppyMeta.get(disk);
        if (!meta) return null;
        if (meta.uncertain || meta.active !== undefined) throw Error("Floppy has an interrupted write; safe export refused.");
        if (!meta.generation) return null;
        assertDiskShape(disk, meta.geometry);
        const [cylinders, heads, sectors] = meta.geometry;
        for (let c = 0; c < cylinders; c++) {
            for (let h = 0; h < heads; h++) {
                const track = disk.diskData[c][h];
                if (track.length !== sectors || track.some((s, i) =>
                    !s || s[Disk.SECTOR.ID] !== i + 1 || s[Disk.SECTOR.LENGTH] !== 512)) {
                    throw Error("Floppy track is not representable as the approved RAW geometry.");
                }
            }
        }
        return {'id': meta.id, 'image': disk.encodeAsBinary().buffer};
    }
    const floppyHooks = {
        'floppies': () => bayCount ? floppyDrives() : [null, null],
        'floppyBusy': floppyBusy,
        'captureFloppies': () => fdc.aDrives.slice(0, bayCount).map(exportFloppy).filter(Boolean),
        'exchange': function(index, replacement, approvedShape) {
            if (floppyBusy()) throw Error("Floppy controller busy. Finish guest disk I/O, then retry.");
            const bay = fdc.aDrives[index];
            let next = null, expected = null;
            if (replacement) {
                expected = approvedShape || (replacement['capacity'] === 360 ? [40, 2, 9, 512] : [80, 2, 15, 512]);
                if (expected[0] > bay.nCylinders || expected[1] > bay.nHeads || expected[2] > bay.nSectors)
                    throw Error("Unsupported floppy drive geometry.");
                if (floppyDrives().some((entry, slot) =>
                    slot !== index && entry && entry['id'] === replacement['id']))
                    throw Error("Floppy ID is already mounted in the other drive.");
                next = loadRaw(fdc, bay, replacement['bytes'], expected);
                next.fWriteProtected = replacement['readOnly'];
                floppyMeta.set(next, {id: replacement['id'], geometry: expected, generation: 0});
            }
            const outgoing = exportFloppy(bay);
            bay.disk = next;
            bay.fLocal = false;
            bay.sDiskName = replacement ? replacement['id'] : "";
            bay.sDiskPath = "";
            bay.fChanged = true;
            bay.sector = bay.sectorPrev = null;
            if (expected) {
                bay.nDiskCylinders = expected[0];
                bay.nDiskHeads = expected[1];
                bay.nDiskSectors = expected[2];
            }
            return outgoing ? [outgoing] : [];
        },
        'scan': function(bytes, reserved) {
            if (!kbd || !cpu.flags.running) throw Error("Guest input is not available");
            if (!kbd.abBuffer || kbd.abBuffer.length + bytes.length + reserved > Keyboardx86.LIMIT.MAX_SCANCODES) {
                throw Error("Guest keyboard buffer is full");
            }
            bytes.forEach(byte => kbd.addScanCode(byte));
        },
        'screen': function() {
            if (!video || !video.canvasBuffer) return null;
            // The IBM AT BIOS Data Area records guest lock state even when the
            // emulated 8042 LED command does not complete a set/reset pair.
            const flags = kbd && kbd.bus && cmp.flags.powered ? kbd.bus.getByteDirect(0x417) : null;
            return {
                'canvas': video.canvasBuffer,
                'mode': video.nMode,
                'leds': flags === null ? null : (flags >> 4) & 0x07
            };
        }
    };

    window['emuCatPCx86'] = {
        'initialize': create,
        'operate': operate,
        'floppies': floppyHooks['floppies'],
        'floppyBusy': floppyHooks['floppyBusy'],
        'captureFloppies': floppyHooks['captureFloppies'],
        'exchange': floppyHooks['exchange'],
        'scan': floppyHooks['scan'],
        'screen': floppyHooks['screen']
    };
})();
