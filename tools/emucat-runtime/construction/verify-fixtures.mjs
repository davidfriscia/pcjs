import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const revision = '300eec922d697211a11bba1c9d95b5ad1d08b948';
const base = `https://raw.githubusercontent.com/davidfriscia/emucat/${revision}/packages/contracts/fixtures/pcx86-construction/`;
const directory = new URL('./fixtures/', import.meta.url);
const names = ['b4-parity.json', 'deskpro-386.json', 'ibm-at-5170.json', 'ibm-pc-5150.json', 'ibm-xt-5160.json',
  'ibm-xt-ega.json', 'pcjr-missing-firmware.json', 'schema.json', 'xt-ambiguous-override.json', 'xt-unsupported-fpu.json'];
assert.deepEqual((await readdir(directory)).sort(), names);
await Promise.all(names.map(async name => {
  const response = await fetch(new URL(name, base), { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, `Pinned vector unavailable: ${name}`);
  assert.deepEqual(await readFile(new URL(name, directory)), Buffer.from(await response.arrayBuffer()), name);
}));
console.log(`${names.length} files match EmuCat ${revision} byte for byte.`);
