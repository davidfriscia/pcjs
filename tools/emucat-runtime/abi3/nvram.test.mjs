import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nvramHooks } from './nvram.mjs';
import { matchWire } from './validate.mjs';
import { wire } from './contract.mjs';

const compaq = ['deskpro386', 'b9dab88ea3768d788dbac6feaa95b29f1610291742b0fc7e8fdcab99cdb46b2f',
    '834ce0ae3865e1be69c81eaedf32e7d663b4927c29dcea38748659bf15da4d43'];
const ibm = ['5170', 'ccef5f4323bb5d3f77800af5fa0df98bf801d1c5ab51d9c89c0bdb7c02e1d398',
    '872febf7d7034bfadf72ed1936e06600eca72456b9ded41d15b7a284de20337d'];
function fixture([model, digest, sha256], record, version = 1) {
    return nvramHooks({ version, digest, components: [{ type: 'chipset', model }] }, [
        { role: 'bios', decoded: { sha256 } }, { role: 'video-font', decoded: {
            sha256: '37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304',
        } },
    ], record);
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
