import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Each literal triple targets bytes 0, 1, and 79 of a visible line, not a rescaled image.
export const nativeMarks = [
  [0, 0x81, 0x80, 0x01], [1, 0x42, 0x40, 0x02], [2, 0x24, 0x20, 0x03], [3, 0x18, 0x10, 0x80],
  [4, 0x82, 0x01, 0x81], [5, 0x44, 0x02, 0x40], [6, 0x28, 0x04, 0x20], [7, 0x11, 0x08, 0x10],
  [396, 0x96, 0x11, 0x08], [397, 0x69, 0x22, 0x04], [398, 0xc3, 0x44, 0x02], [399, 0x3c, 0x88, 0x01],
];

export function diagnosticCOM() {
  const code = [], failureCalls = [];
  const emit = (...bytes) => code.push(...bytes);
  const word = value => [value & 255, value >> 8];
  const movAX = value => emit(0xb8, ...word(value));
  const int = vector => emit(0xcd, vector);
  const out = (port, value) => emit(0xba, ...word(port), 0xb0, value, 0xee);
  const crtc = (register, value) => {
    // Alternate aliases are intentional; 3D4h/3D5h alone would not test address decode.
    out(0x3d2, register);
    out(0x3d3, value);
  };
  const requireEqual = () => {
    emit(0x74, 3, 0xe9, 0, 0);
    failureCalls.push(code.length - 2);
  };
  const setByte = (offset, value) => emit(0x26, 0xc6, 0x06, ...word(offset), value);
  const setWord = (offset, value) => emit(0x26, 0xc7, 0x06, ...word(offset), ...word(value));
  const checkByte = (offset, value) => {
    emit(0x26, 0x80, 0x3e, ...word(offset), value);
    requireEqual();
  };
  const checkWord = (offset, value) => {
    emit(0x26, 0x81, 0x3e, ...word(offset), ...word(value));
    requireEqual();
  };
  const segment = value => { movAX(value); emit(0x8e, 0xc0); };
  const mode = value => { movAX(value); int(0x10); };
  const modeQuery = value => {
    movAX(0x0f00);
    int(0x10);
    emit(0x3c, value);
    requireEqual();
    segment(0x0040);
    checkByte(0x49, value);
  };
  const key = () => { movAX(0); int(0x16); };
  const clearGraphics = () => {
    segment(0xb800);
    emit(0xfc, 0x31, 0xff, 0x31, 0xc0, 0xb9, 0, 0x40, 0xf3, 0xab);
  };
  const nativePattern = () => {
    clearGraphics();
    nativeMarks.forEach(([, first, next, right], index) => {
      const bank = index & 3;
      const row = [0x0000, 0x0050, 0x1ef0][index >> 2];
      const address = (bank << 13) + row;
      setWord(address, first | next << 8);
      setByte(address + 79, right);
    });
  };
  const text = value => {
    mode(value);
    modeQuery(value);
    segment(0xb800);
    setWord(0, 0x0f41);
    setWord(2, 0x1767);
    setWord(4, 0x0fdb);
    setWord(6, 0x0f20);
    crtc(10, 6);
    crtc(11, 7);
    crtc(14, 0);
    crtc(15, 3);
    key();
  };

  segment(0xb800);
  const sentinels = [0x3412, 0x9678, 0x2156, 0xc5a1];
  sentinels.forEach((value, i) => setWord((i << 13) + 0x100, value));
  sentinels.forEach((value, i) => checkWord((i << 13) + 0x100, value));
  for (const address of [0x1fff, 0x3fff, 0x5fff, 0x7ffe]) {
    setWord(address, 0xabcd);
    checkWord(address, 0xabcd);
    checkByte(address, 0xcd);
    checkByte(address + 1, 0xab);
  }
  setWord(0x7fff, 0x55ab);
  checkWord(0x7fff, 0xffab);
  checkByte(0x8000, 0xff);
  text(3);
  text(1);

  for (const compatibilityMode of [4, 6]) {
    mode(compatibilityMode);
    modeQuery(compatibilityMode);
    clearGraphics();
    out(0x3d9, compatibilityMode === 4 ? 0x20 : 0x0f);
    setByte(0, 0x80);
    setByte(0x2000, 0x02);
    key();
  }

  mode(0x40);
  modeQuery(0x40);
  nativePattern();
  key();

  mode(3);
  out(0x3d8, 0x16);
  [0x38, 0x28, 0x2d, 0x0a, 0x7f, 0x06, 0x64, 0x70, 0x02, 0x01, 0, 0, 0, 0].forEach((value, i) => crtc(i, value));
  out(0x3de, 1);
  nativePattern();
  emit(0xba, ...word(0x3da), 0xec, 0x24, 0xf0, 0x3c, 0xe0);
  requireEqual();
  // Bounded guest polling of both edges; a stuck status bit cannot hang the program.
  for (const [mask, set] of [[1, false], [1, true], [8, false], [8, true]]) {
    emit(0x31, 0xc9, 0xec, 0xa8, mask, set ? 0x75 : 0x74, 5, 0xe2, 0xf9, 0xe9, 0, 0);
    failureCalls.push(code.length - 2);
  }
  modeQuery(3);
  key();
  out(0x3d8, 0x1e);
  key();
  segment(0xb800);
  setByte(0x6000, 0x40);
  key();
  setByte(0x6000, 0x18);
  crtc(13, 1);
  key();

  mode(3);
  segment(0xb800);
  setWord(0x4000, 0x0f42);
  crtc(10, 0x20);
  out(0x3de, 8);
  key();
  out(0x3de, 0);
  mode(3);

  function exit(message, status) {
    emit(0x0e, 0x1f, 0xba, ...word(0x100 + code.length + 14), 0xb4, 9, 0xcd, 0x21);
    movAX(0x4c00 + status);
    int(0x21);
    emit(...Buffer.from(`${message}\r\n$`, 'ascii'));
  }
  exit('M24 OGC DIAGNOSTIC PASS', 0);
  const failure = code.length;
  mode(3);
  exit('M24 OGC DIAGNOSTIC FAIL', 1);
  for (const offset of failureCalls) code.splice(offset, 2, ...word(failure - offset - 2));
  return Uint8Array.from(code);
}

export function diagnosticFloppy() {
  const disk = Buffer.alloc(360 * 1024);
  const com = diagnosticCOM();
  assert(com.length <= 2048);
  disk.set([0xeb, 0x3c, 0x90], 0);
  disk.write('OGCDIAG ', 3);
  disk.set([0, 2, 2, 1, 0, 2, 112, 0, 0xd0, 2, 0xfd, 2, 0, 9, 0, 2, 0], 11);
  disk.set([0x55, 0xaa], 510);
  const fat = [0xfd, 0xff, 0xff, com.length <= 1024 ? 0xff : 3, com.length <= 1024 ? 0x0f : 0xf0, 0xff];
  disk.set(fat, 512);
  disk.set(fat, 3 * 512);
  disk.write('M24DIAG COM', 5 * 512);
  disk[5 * 512 + 11] = 0x20;
  disk[5 * 512 + 26] = 2;
  disk.writeUInt32LE(com.length, 5 * 512 + 28);
  disk.set(com, 12 * 512);
  return disk;
}

// Bootable original media for observing the same BIOS-driven raster without a DOS installation.
export function diagnosticBootFloppy() {
  const image = Buffer.alloc(360 * 1024);
  const program = [
    0xfa, 0x31, 0xc0, 0x8e, 0xd0, 0xbc, 0, 0x7c, 0xfb, // SS:SP = 0000:7C00
    0xb8, 0x40, 0, 0xcd, 0x10,
    0xb8, 0, 0xb8, 0x8e, 0xc0, 0xfc, 0x31, 0xff, 0x31, 0xc0, 0xb9, 0, 0x40, 0xf3, 0xab,
  ];
  nativeMarks.forEach(([, first, next, right], i) => {
    const bank = (i & 3) * 0x2000;
    const base = bank + [0, 0x50, 0x1ef0][i >> 2];
    const end = base + 79;
    program.push(0x26, 0xc7, 0x06, base & 255, base >> 8, first, next,
      0x26, 0xc6, 0x06, end & 255, end >> 8, right);
  });
  program.push(0xfb, 0xf4, 0xeb, 0xfd);
  assert(program.length <= 510);
  image.set(program, 0);
  image.set([0x55, 0xaa], 510);
  return image;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const [format, destination] = process.argv.slice(2);
  const build = { '--com': diagnosticCOM, '--floppy': diagnosticFloppy, '--boot-floppy': diagnosticBootFloppy }[format];
  assert(destination && build, 'Usage: node m24-diagnostic.mjs --com|--floppy|--boot-floppy OUTPUT');
  await writeFile(destination, build(), { flag: 'wx' });
}
