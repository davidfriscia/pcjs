import { sha256Bytes } from '../construction/definition.mjs';

export const nvramCodec = 'pcx86-at-cmos-v1';
const reviewedNvram = [
    ['b9dab88ea3768d788dbac6feaa95b29f1610291742b0fc7e8fdcab99cdb46b2f', 'deskpro386',
        '834ce0ae3865e1be69c81eaedf32e7d663b4927c29dcea38748659bf15da4d43'],
    ['ccef5f4323bb5d3f77800af5fa0df98bf801d1c5ab51d9c89c0bdb7c02e1d398', '5170',
        '872febf7d7034bfadf72ed1936e06600eca72456b9ded41d15b7a284de20337d'],
];
const reviewedCga = '37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304';

async function nvramDigest(definitionDigest, biosSha256, value) {
    return sha256Bytes(new TextEncoder().encode(`${nvramCodec}:${definitionDigest}:${biosSha256}:${value}`));
}

export async function nvramHooks(definition, firmware, record) {
    const refuse = code => { throw Object.assign(Error(code), { 'code': code }); };
    if (definition['version'] === 2) {
        if (record !== undefined) refuse('nvram-invalid');
        return null;
    }
    const definitionDigest = definition['digest'];
    const model = definition['components'].find(part => part['type'] === 'chipset')?.['model'];
    const biosSha256 = firmware.find(part => part['role'] === 'bios')?.['decoded']['sha256'];
    const font = firmware.find(part => part['role'] === 'video-font')?.['decoded']['sha256'];
    const supported = firmware.length === 2 && font === reviewedCga && reviewedNvram.some(
        ([expected, board, bios]) => expected === definitionDigest && board === model && bios === biosSha256);
    if (!supported) {
        if (record !== undefined) refuse('nvram-invalid');
        return null;
    }
    const compaq = model === 'deskpro386';
    const value = record?.['value'];
    if (record && (record['codec'] !== nvramCodec || record['definitionDigest'] !== definitionDigest ||
        record['biosSha256'] !== biosSha256 || (value !== 1 && !(compaq && value === 2)) ||
        record['sha256'] !== await nvramDigest(definitionDigest, biosSha256, value)))
        refuse('nvram-invalid');
    return {
        'restore': chipset => {
            if (!record) return;
            const data = chipset.abCMOSData;
            if (compaq) {
                data[0x14] = (data[0x14] & ~0x30) | (value << 4);
                chipset.updateCMOSChecksum();
            } else {
                // An uninitialized CMOS byte reads as 0xff on the native guest port.
                data[0x33] = (data[0x33] ?? 0xff) & ~0x40;
            }
        },
        'capture': async chipset => {
            const data = chipset.abCMOSData;
            let sum = 0;
            for (let index = 0x10; index < 0x2e; index++) sum += data[index];
            if (sum !== (data[0x2e] * 256 + data[0x2f])) refuse('nvram-checksum');
            const selected = compaq ? (data[0x14] & 0x30) >> 4 : Number(!((data[0x33] ?? 0xff) & 0x40));
            if (selected === 3) refuse('nvram-invalid');
            return selected ? {
                'codec': nvramCodec, 'definitionDigest': definitionDigest, 'biosSha256': biosSha256,
                'value': selected, 'sha256': await nvramDigest(definitionDigest, biosSha256, selected),
            } : null;
        },
    };
}
