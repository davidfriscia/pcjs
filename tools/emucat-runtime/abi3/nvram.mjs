import { sha256Bytes } from '../construction/definition.mjs';

export const nvramCodec = 'pcx86-at-cmos-v1';
export const generatedNvramVideo = [
    { 'model': 'ega', 'optionRomSha256': 'bf1583dd387d6e078ab3f5039bcb3f7020a66a63d5f0e57039883c5081dbbf9c' },
    { 'model': 'vga', 'optionRomSha256': '14b8506381837caa7b1b99be671fa5fac650cc74cf1de28b2d13ad1101f51a3d' },
];
export const ibmRev3 = '872febf7d7034bfadf72ed1936e06600eca72456b9ded41d15b7a284de20337d';
export const compaqRevF = '834ce0ae3865e1be69c81eaedf32e7d663b4927c29dcea38748659bf15da4d43';
const reviewedNvram = [
    ['b9dab88ea3768d788dbac6feaa95b29f1610291742b0fc7e8fdcab99cdb46b2f', 'deskpro386', compaqRevF],
    ['ccef5f4323bb5d3f77800af5fa0df98bf801d1c5ab51d9c89c0bdb7c02e1d398', '5170', ibmRev3],
];
const reviewedCga = '37527f661580e5a09710051cec67422abfadf31c61b841537a91e7f27be19304';

function reviewedIbmVideo(definition, chipset, bios, firmware) {
    if (definition['version'] !== 2 || chipset?.['model'] !== '5170' || chipset['monitor'] !== 'ega' ||
        bios?.['decoded']['sha256'] !== ibmRev3 || firmware.length !== 2) return false;
    const components = definition['components'];
    const displays = components.filter(part => part?.['type'] === 'video');
    const roms = components.filter(part => part?.['type'] === 'rom');
    if (displays.length !== 1 || roms.length !== 2) return false;
    const [video] = displays;
    const font = video['font'];
    if (font?.['kind'] !== 'option-rom') return false;
    const system = roms.find(part => part['role'] === 'bios');
    const rom = roms.find(part => part['id'] === font['rom'] && part['role'] === 'video-option');
    const option = firmware.find(part => part['role'] === 'video-option');
    return !!system && bios['consumer'] === system['id'] && bios['use'] === system['firmware'] &&
        !!rom && rom['notify']?.['video'] === video['id'] &&
        !!option && option['consumer'] === rom['id'] && option['use'] === rom['firmware'] &&
        generatedNvramVideo.some(entry => entry['model'] === video['model'] &&
            entry['optionRomSha256'] === option['decoded']['sha256']);
}

async function nvramDigest(definitionDigest, biosSha256, value) {
    return sha256Bytes(new TextEncoder().encode(`${nvramCodec}:${definitionDigest}:${biosSha256}:${value}`));
}

export async function nvramHooks(definition, firmware, record) {
    const refuse = code => { throw Object.assign(Error(code), { 'code': code }); };
    const definitionDigest = definition['digest'];
    const chipset = definition['components'].find(part => part['type'] === 'chipset');
    const model = chipset?.['model'];
    const bios = firmware.find(part => part['role'] === 'bios');
    const biosSha256 = bios?.['decoded']['sha256'];
    const font = firmware.find(part => part['role'] === 'video-font')?.['decoded']['sha256'];
    const supportedCga = firmware.length === 2 && font === reviewedCga && reviewedNvram.some(
        ([expected, board, bios]) => (definition['version'] === 2 || expected === definitionDigest) &&
            board === model && bios === biosSha256);
    if (!supportedCga && !reviewedIbmVideo(definition, chipset, bios, firmware)) {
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
