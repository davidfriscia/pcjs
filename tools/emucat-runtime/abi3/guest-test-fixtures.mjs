import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requiredCapabilities } from '../construction/definition.mjs';
import { fixture, floppyMedium, generatedRequestFor, hardMedium, part, requestFor, sha } from '../construction/test-data.mjs';

export function program(request, bytes) {
    const bios = request.firmware.find(row => row.role === 'bios');
    const rom = new Uint8Array(bios.buffer);
    const segment = request.definition.components.find(row => row.role === 'bios').address >> 4;
    rom.set(bytes);
    rom.set([0xea, 0, 0, segment & 255, segment >> 8], rom.length - 16);
    bios.decoded.sha256 = bios.originalSha256 = sha(rom);
}

export function writeFloppySector(drive, dor, [cylinder, head, sector] = [0, 0, 1]) {
    // Channel 2 writes one sector from DS:1000; drain the seven-byte FDC result.
    return [0x31, 0xc0, 0x8e, 0xd8, 0xc6, 0x06, 0, 0x10, 0x42,
        0xe6, 0x0c, 0xe6, 0x04, 0xb0, 0x10, 0xe6, 0x04, 0xb0, 0xff, 0xe6, 0x05, 0xb0, 1, 0xe6, 0x05,
        0x30, 0xc0, 0xe6, 0x81, 0xb0, 0x4a, 0xe6, 0x0b, 0xb0, 2, 0xe6, 0x0a,
        0xba, 0xf2, 3, 0xb0, dor, 0xee, 0xba, 0xf5, 3,
        ...[0x45, drive | (head << 2), cylinder, head, sector, 2, sector, 0x2a, 0xff].flatMap(value => [0xb0, value, 0xee]),
        0xba, 0xf4, 3, 0xec, 0x24, 0xc0, 0x3c, 0xc0, 0x75, 0xf9, 0x42, ...Array(7).fill(0xec), 0xeb, 0xfe];
}

export function rawCanaryRequest(attached) {
    const definition = fixture('ibm-at-5170');
    if (!attached) {
        definition.components = definition.components.filter(row => row.type !== 'hdc');
        definition.capabilities = requiredCapabilities(definition.components);
    }
    const request = requestFor(definition);
    if (attached) request.media.hardDisks[0] = hardMedium(definition);
    const floppy = request.media.floppies[0] = floppyMedium(definition);
    floppy.readOnly = false;
    // On the attached lane write all 256 words of HDD sector 2 through native ATA PIO.
    const writeHardDisk = attached ? [0xba, 0xf2, 1, 0xb0, 1, 0xee, 0x42, 0xb0, 2, 0xee, 0x42, 0x30, 0xc0,
        0xee, 0x42, 0xee, 0x42, 0xb0, 0xa0, 0xee, 0x42, 0xb0, 0x30, 0xee, 0xba, 0xf0, 1,
        0xb9, 0, 1, 0xb8, 0x34, 0x12, 0xef, 0xe2, 0xfd] : [];
    // Copy the first observed CMOS byte, then corrupt the BIOS sum only for the 0x66 seed.
    program(request, [0xb0, 0x74, 0xe6, 0x70, 0xe4, 0x71, 0x88, 0xc4, 0xb0, 0x76,
        0xe6, 0x70, 0x88, 0xe0, 0xe6, 0x71, 0x3c, 0x66, 0x75, 8,
        0xb0, 0x11, 0xe6, 0x70, 0xb0, 0x53, 0xe6, 0x71, ...writeHardDisk, ...writeFloppySector(0, 0x1c, [0, 0, 2])]);
    return generatedRequestFor(request);
}

export const rawBindingFor = request => ({
    definitionDigest: request.definition.digest,
    deviceModel: part(request.definition, 'chipset').model,
    biosSha256: request.firmware.find(row => row.role === 'bios').decoded.sha256,
});

export async function readDiagnosticsFixture(directory, board) {
    return JSON.parse(await readFile(join(directory, `${board}-private-input.json`), 'utf8'));
}

export function generatedDiagnosticsRequest(request) {
    return generatedRequestFor({
        ...request,
        firmware: request.firmware.map(({ data, ...row }) => ({ ...row, buffer: Uint8Array.from(data).buffer })),
    });
}

export async function readGuestVariants(directory) {
    if (!directory) return [];
    const files = (await readdir(directory)).filter(name => /^[a-z0-9-]+\.json$/.test(name)).sort();
    return Promise.all(files.map(async name => ({ name: name.slice(0, -5),
        request: JSON.parse(await readFile(join(directory, name), 'utf8')) })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const requests = [rawCanaryRequest(true), rawCanaryRequest(false)];
    for (const board of ['ibm', 'compaq']) {
        if (process.env.PCJS_ABI3_NVRAM_FIXTURES)
            requests.push(generatedDiagnosticsRequest(await readDiagnosticsFixture(process.env.PCJS_ABI3_NVRAM_FIXTURES, board)));
    }
    for (const { request } of await readGuestVariants(process.env.PCJS_ABI3_RAW_VARIANTS)) requests.push(request);
    process.stdout.write(JSON.stringify(requests.map(rawBindingFor)) + '\n');
}
