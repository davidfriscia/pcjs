// Compiled only by the unpackaged local guest test recipe.
{
    const step = CPUx86.prototype.stepCPU;
    let first = null;
    CPUx86.prototype.stepCPU = function(cycles) {
        if (!first && fdc?.chipset.abCMOSData) first = {
            'cycles': this.getCycles(),
            'address': this.regLIP >>> 0,
            'cmos': Array.from(fdc.chipset.abCMOSData, byte => byte ?? 0xff),
        };
        return step.call(this, cycles);
    };
    window['pcjsGuestTest'] = {
        'first': () => first,
        'cmos': () => Array.from(fdc.chipset.abCMOSData, byte => byte ?? 0xff),
        'text': () => {
            const bus = cmp.bus;
            const columns = bus.getByteDirect(0x44a) === 40 ? 40 : 80;
            const base = video.addrBuffer + (bus.getByteDirect(0x44e) | bus.getByteDirect(0x44f) << 8);
            return Array.from({ length: 25 }, (_, row) => Array.from({ length: columns }, (_, column) =>
                String.fromCharCode(bus.getByteDirect(base + 2 * (row * columns + column)))).join('').trimEnd()).join('\n');
        },
        'failPower': () => {
            ChipSet.prototype.powerUp = function() { throw Error('Test power failure'); };
        },
        'mediaBusy': busy => {
            if (busy) fdc.regStatus |= FDC.REG_STATUS.BUSY;
            else fdc.regStatus &= ~FDC.REG_STATUS.BUSY;
        },
    };
}
