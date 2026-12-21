import { same, sha256Bytes } from '../construction/definition.mjs';
import { compaqRevF, ibmRev3, nvramCodec, nvramHooks } from './nvram.mjs';

export const rawNvramCodec = 'pcx86-at-cmos-ram-v1';
export const rawNvramModels = ['5170', 'deskpro386'];
export const rawNvramErrors = ['nvram-invalid', 'nvram-checksum', 'nvram-topology'];
export const rawNvramBindingLimit = 32;

// Exact R1b guest-evidenced pilot definitions; see r1b-guest-evidence.md.
export const rawNvramBindings = [
    ...[
        '8f070e341e6ac2b2da6c71bb2570fbc2e8de2b056b1fc2638164f44a3710513c',
        '53d9d94c86b730183cef50f7a95296210ebe4669168566c96b3eb3c7422952fa',
        '131c91fb1729baf83facf0ef9be9a26517480aef619d14137189e3f017b2a710',
        '040703e0ba4076b7f68276943f4055d76dacfa6eaf847e8607cf2d4f0b681589',
    ].map(definitionDigest => ({ 'definitionDigest': definitionDigest, 'deviceModel': '5170', 'biosSha256': ibmRev3 })),
    ...[
        'aac46734bd298eb25cb310b27d1e669e778f581e16adc4d143149937c30235d7',
        'a7ffcbf830771c7a06f044ef0077261e46fa7cf9b222b89cb192d21180ca5138',
        '431184496f9c6cd8f4bfb19ccccc98c8ae69e302233c5ab47ba8a961ae5e137c',
    ].map(definitionDigest => ({ 'definitionDigest': definitionDigest, 'deviceModel': 'deskpro386', 'biosSha256': compaqRevF })),
];

const ramAddresses = Array.from({ length: 0x30 }, (_, i) => i + 0x10).filter(address => address !== 0x32);
export const rawNvramLength = ramAddresses.length;
const hexBytes = /^[0-9a-f]{94}$/;

function refuseRawNvram(code) {
    throw Object.assign(Error(code), { 'code': code });
}

export function rawNvramDigest(record) {
    const bytes = JSON.stringify([record['codec'], record['deviceModel'], record['definitionVersion'],
        record['definitionDigest'], record['biosSha256'], record['byteLength'], record['payloadHex']]);
    return sha256Bytes(new TextEncoder().encode(bytes));
}

function readBatteryRam(data, writing) {
    if (!Array.isArray(data) || Object.getPrototypeOf(data) !== Array.prototype || data.length !== 0x40)
        refuseRawNvram('nvram-invalid');
    return ramAddresses.map(address => {
        const entry = Object.getOwnPropertyDescriptor(data, address);
        if (!entry) {
            if (address in data || (writing && !Object.isExtensible(data))) refuseRawNvram('nvram-invalid');
            return 0xff; // The native bus returns 0xff for a hole.
        }
        const value = entry.value;
        if (typeof value !== 'number' || !Number.isInteger(value) || Object.is(value, -0) || value < 0 || value > 0xff ||
            (writing && !entry.writable))
            refuseRawNvram('nvram-invalid');
        return value;
    });
}

function verifyRawRam(bytes, seed, equipmentMask, extendedDrive) {
    for (const address of [0x10, 0x12, 0x15, 0x16, 0x17, 0x18, ...(extendedDrive ? [0x19] : [])]) {
        if (bytes[address - 0x10] !== seed[address - 0x10]) refuseRawNvram('nvram-topology');
    }
    if (((bytes[4] ^ seed[4]) & equipmentMask) ||
        (equipmentMask === 0xcf && (bytes[4] & 0x30) === 0x30)) refuseRawNvram('nvram-topology');
    let sum = 0;
    for (let i = 0; i < 0x1e; i++) sum += bytes[i];
    if (sum !== (bytes[0x1e] << 8 | bytes[0x1f])) refuseRawNvram('nvram-checksum');
}

export async function rawNvramHooks(definition, firmware, media, record, bindings) {
    const model = definition['components'].find(part => part['type'] === 'chipset')?.['model'];
    const definitionDigest = definition['digest'];
    const bios = firmware.find(row => row['role'] === 'bios');
    const biosSha256 = bios?.['decoded']['sha256'];
    const system = definition['components'].find(part => part['type'] === 'rom' && part['role'] === 'bios');
    if (definition['version'] !== 2 || !rawNvramModels.includes(model) || !system ||
        bios?.['use'] !== system['firmware'] || bios?.['consumer'] !== system['id'] ||
        !bindings.some(row => row['definitionDigest'] === definitionDigest && row['deviceModel'] === model &&
            row['biosSha256'] === biosSha256)) refuseRawNvram('nvram-invalid');

    const hdc = definition['components'].find(part => part['type'] === 'hdc');
    const constraint = hdc?.['slots'][0]?.['constraint'];
    const rows = media['hardDisks'];
    const primary = rows[0];
    if (definition['components'].some(part => part['type'] === 'atapi') ||
        (hdc ? hdc['interface'] !== 'at-pio' || rows.length !== 2 || rows[1] !== null ||
            hdc['slots'][1]?.['constraint'] !== null || !constraint || !primary ||
            primary['slot'] !== 0 || primary['controller'] !== hdc['id'] || primary['table'] !== hdc['table'] ||
            primary['driveType'] !== constraint['type'] || !same(primary['chs'], constraint['chs']) : rows.length !== 0))
        refuseRawNvram('nvram-topology');

    const identity = { 'codec': rawNvramCodec, 'deviceModel': model, 'definitionVersion': 2,
        'definitionDigest': definitionDigest, 'biosSha256': biosSha256, 'byteLength': rawNvramLength };
    const legacy = record?.['codec'] === nvramCodec ? await nvramHooks(definition, firmware, record) : null;
    let bytes;
    if (record !== undefined && !legacy) {
        if (!record || Object.keys(record).length !== 8 || !Object.keys(identity).every(key => record[key] === identity[key]) ||
            typeof record['payloadHex'] !== 'string' || record['payloadHex'].length !== rawNvramLength * 2 ||
            !hexBytes.test(record['payloadHex']) || record['sha256'] !== await rawNvramDigest(record))
            refuseRawNvram('nvram-invalid');
        bytes = record['payloadHex'].match(/../g).map(pair => parseInt(pair, 16));
    }
    const displays = definition['components'].filter(part => part['type'] === 'video');
    const equipmentMask = model === 'deskpro386' && biosSha256 === compaqRevF &&
        displays.length === 1 && displays[0]['model'] === 'cga' ? 0xcf : 0xff;
    const extendedDrive = constraint?.['type'] > 15;
    let seed, nativeChipset;
    return {
        'deviceModel': model,
        'restore': chipset => {
            const data = chipset.abCMOSData;
            seed = readBatteryRam(data, !!bytes);
            nativeChipset = chipset;
            if (bytes) {
                verifyRawRam(bytes, seed, equipmentMask, extendedDrive);
                for (const [i, address] of ramAddresses.entries()) data[address] = bytes[i];
            } else if (legacy) {
                legacy['restore'](chipset);
            }
        },
        'capture': async chipset => {
            if (chipset !== nativeChipset) refuseRawNvram('nvram-invalid');
            const current = readBatteryRam(chipset.abCMOSData, false);
            verifyRawRam(current, seed, equipmentMask, extendedDrive);
            const result = { ...identity, 'payloadHex': current.map(byte => byte.toString(16).padStart(2, '0')).join('') };
            return { ...result, 'sha256': await rawNvramDigest(result) };
        },
    };
}
