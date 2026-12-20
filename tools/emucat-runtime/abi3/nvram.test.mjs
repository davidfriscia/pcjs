import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nvramHooks } from './nvram.mjs';
import { matchWire } from './validate.mjs';
import { wire } from './contract.mjs';

const compaq = ['deskpro386', 'b9dab88ea3768d788dbac6feaa95b29f1610291742b0fc7e8fdcab99cdb46b2f',
    '834ce0ae3865e1be69c81eaedf32e7d663b4927c29dcea38748659bf15da4d43'];
const ibm = ['5170', 'ccef5f4323bb5d3f77800af5fa0df98bf801d1c5ab51d9c89c0bdb7c02e1d398',
    '872febf7d7034bfadf72ed1936e06600eca72456b9ded41d15b7a284de20337d'];
const ibmVideo = {
    ega: 'bf1583dd387d6e078ab3f5039bcb3f7020a66a63d5f0e57039883c5081dbbf9c',
    vga: '14b8506381837caa7b1b99be671fa5fac650cc74cf1de28b2d13ad1101f51a3d',
};
function fixture([model, digest, sha256], record, version = 1) {
    return nvramHooks({ version, digest, components: [{ type: 'chipset', model }] }, [
        { role: 'bios', decoded: { sha256 } }, { role: 'video-font', decoded: {
            sha256: '37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304',
        } },
    ], record);
}
function optionFixture(model) {
    const components = [
        { type: 'chipset', model: '5170', monitor: 'ega' },
        { type: 'video', id: 'display', model, font: { kind: 'option-rom', rom: 'videoRom' } },
        { type: 'rom', id: 'videoRom', role: 'video-option', firmware: 'videoUse', notify: { video: 'display' } },
        { type: 'rom', id: 'systemRom', role: 'bios', firmware: 'systemUse' },
    ];
    const firmware = [
        { use: 'videoUse', consumer: 'videoRom', role: 'video-option', decoded: { sha256: ibmVideo[model] } },
        { use: 'systemUse', consumer: 'systemRom', role: 'bios', decoded: { sha256: ibm[2] } },
    ];
    return [{ version: 2, digest: (model === 'ega' ? 'a' : 'b').repeat(64), components }, firmware];
}
function seed() {
    const abCMOSData = Array(64).fill(0);
    const chipset = { abCMOSData, updateCMOSChecksum() {
        const sum = abCMOSData.slice(0x10, 0x2e).reduce((total, value) => total + value);
        abCMOSData[0x2e] = sum >> 8;
        abCMOSData[0x2f] = sum & 255;
    } };
    abCMOSData[0x10] = 0x22;
    abCMOSData[0x12] = 0x50;
    abCMOSData[0x14] = 0x41;
    abCMOSData[0x15] = 0x80;
    abCMOSData[0x16] = 0x02;
    delete abCMOSData[0x33];
    chipset.updateCMOSChecksum();
    return chipset;
}

test('stores only the selected CGA width, independent of RTC and guest topology writes', async () => {
    const source = seed();
    const active = await fixture(compaq);
    assert.equal(await active.capture(source), null);
    source.abCMOSData[0x14] = 0x51;
    source.abCMOSData[0x18] = 5;
    source.updateCMOSChecksum();
    const record = await active.capture(source);
    source.abCMOSData[0] = 23;
    source.abCMOSData[0x0c] = 0xf0;
    source.abCMOSData[0x32] = 0x19;
    assert.deepEqual(await active.capture(source), record);
    assert(matchWire(wire.commands.capture.result, { state: 'disposed', exports: [], nvram: record }));
    const fresh = seed();
    (await fixture(compaq, record)).restore(fresh);
    assert.deepEqual(fresh.abCMOSData.slice(0x14, 0x19), [0x51, 0x80, 2, 0, 0]);
    assert.deepEqual(fresh.abCMOSData.slice(0x2e, 0x30), [1, 0x45]);
    assert.equal(fresh.abCMOSData[0x32], 0);
    assert.deepEqual(await active.capture(fresh), record);
    await assert.rejects(fixture(ibm, record), { code: 'nvram-invalid' });
    await assert.rejects(fixture(compaq, { ...record, value: 2 }), { code: 'nvram-invalid' });
    source.abCMOSData[0x18] = 0;
    await assert.rejects(active.capture(source), { code: 'nvram-checksum' });
});

test('generated AT and DeskPro records are codec- and definition-specific', async () => {
    for (const [model, , bios] of [ibm, compaq]) {
        const definition = [model, 'a'.repeat(64), bios];
        assert.equal(await fixture(definition), null);
        const active = await fixture(definition, undefined, 2);
        const source = seed();
        if (model === '5170') source.abCMOSData[0x33] = 0xbf;
        else source.abCMOSData[0x14] |= 0x20;
        source.updateCMOSChecksum();
        const saved = await active.capture(source);
        const cold = seed();
        (await fixture(definition, saved, 2)).restore(cold);
        assert.deepEqual(await active.capture(cold), saved);
        await assert.rejects(fixture([model, 'b'.repeat(64), bios], saved, 2), { code: 'nvram-invalid' });
        await assert.rejects(fixture([model, definition[1], '0'.repeat(64)], saved, 2), { code: 'nvram-invalid' });
    }
});

test('preserves only the IBM Setup-completion bit and refuses mismatched firmware or non-CMOS hardware', async () => {
    const source = seed();
    const active = await fixture(ibm);
    assert.equal(await active.capture(source), null);
    source.abCMOSData[0x33] = 0x1f;
    const record = await active.capture(source);
    const fresh = seed();
    (await fixture(ibm, record)).restore(fresh);
    assert.equal(fresh.abCMOSData[0x33], 0xbf);
    assert.deepEqual(await active.capture(fresh), record);
    assert.equal(await fixture(['5160', ibm[1], ibm[2]]), null);
    await assert.rejects(fixture([ibm[0], ibm[1], '0'.repeat(64)], record), { code: 'nvram-invalid' });
});

test('IBM Rev 3 EGA and VGA restore only the Setup-completion bit', async () => {
    for (const [model, other] of [['ega', 'vga'], ['vga', 'ega']]) {
        const args = optionFixture(model);
        const active = await nvramHooks(...args);
        const source = seed();
        assert.equal(await active.capture(source), null);
        source.abCMOSData[0x33] = 0x05;
        source.abCMOSData[0x15] = 0xff;
        source.updateCMOSChecksum();
        const saved = await active.capture(source);
        assert.equal(saved.value, 1);
        const cold = seed();
        cold.abCMOSData[0x33] = 0xd2;
        const expected = cold.abCMOSData.slice();
        expected[0x33] = 0x92;
        (await nvramHooks(...args, saved)).restore(cold);
        assert.deepEqual(cold.abCMOSData, expected);
        assert.deepEqual(await active.capture(cold), saved);
        await assert.rejects(nvramHooks(...optionFixture(other), saved), { code: 'nvram-invalid' });
        await assert.rejects(nvramHooks(...args, { ...saved, value: 2 }), { code: 'nvram-invalid' });
    }
});

test('generated IBM option ROM eligibility is limited to the exact board and single display route', async () => {
    const source = seed();
    source.abCMOSData[0x33] = 0xbf;
    const saved = await (await nvramHooks(...optionFixture('ega'))).capture(source);
    for (const [why, change] of Object.entries({
        'legacy v1 definition': d => { d.version = 1; d.digest = ibm[1]; },
        'DeskPro Rev F': (d, fw) => { d.components[0].model = compaq[0]; fw[1].decoded.sha256 = compaq[2]; },
        'wrong monitor': d => { d.components[0].monitor = 'color'; },
        'missing system BIOS': (d, fw) => fw.pop(),
        'wrong system BIOS': (d, fw) => { fw[1].decoded.sha256 = '0'.repeat(64); },
        'wrong BIOS consumer': (d, fw) => { fw[1].consumer = 'display'; },
        'wrong option ROM': (d, fw) => { fw[0].decoded.sha256 = '0'.repeat(64); },
        'video/ROM model mismatch': d => { d.components[1].model = 'vga'; },
        'two displays': d => d.components.push({ type: 'video', id: 'mono', model: 'mda' }),
        'extra option ROM': (d, fw) => fw.push({ role: 'expansion', decoded: { sha256: '0'.repeat(64) } }),
        'non-option font': d => { d.components[1].font.kind = 'asset'; },
        'unlinked font ROM': d => { d.components[1].font.rom = 'systemRom'; },
        'unlinked ROM notification': d => { d.components[2].notify.video = 'mono'; },
        'wrong option ROM role': (d, fw) => { fw[0].role = 'expansion'; },
        'wrong option ROM consumer': (d, fw) => { fw[0].consumer = 'display'; },
        'wrong option ROM use': (d, fw) => { fw[0].use = 'differentUse'; },
    })) {
        const args = optionFixture('ega');
        change(...args);
        assert.equal(await nvramHooks(...args), null, why);
        await assert.rejects(nvramHooks(...args, saved), { code: 'nvram-invalid' }, why);
    }
});
