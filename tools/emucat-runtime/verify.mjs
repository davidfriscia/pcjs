import assert from 'node:assert/strict';
import { readFile, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { artifacts, pack, packageFiles, sha256 } from './package-runtime.mjs';

assert.equal(process.argv.length, 4, 'Usage: node verify.mjs <first-output> <second-output>');
const [first, second] = await Promise.all(process.argv.slice(2).map(path => realpath(path)));
assert.notEqual(first, second, 'Use two independent build outputs');

async function verify(path) {
  const manifestBytes = await readFile(join(path, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  const files = Object.fromEntries(await Promise.all(artifacts.map(async name => [name, await readFile(join(path, name))])));
  const canonical = pack(manifest, files);
  assert(manifestBytes.equals(canonical.manifest), `${path}: noncanonical manifest`);
  const name = `${manifest.release}.tar`;
  const digest = sha256(canonical.bytes);
  const entries = await readdir(path, { withFileTypes: true });
  assert(entries.every(entry => entry.isFile()), `${path}: all outputs must be regular files`);
  assert.deepEqual(entries.map(entry => entry.name).sort(), [...packageFiles, name, `${name}.sha256`].sort());
  assert((await readFile(join(path, name))).equals(canonical.bytes), `${path}: noncanonical archive`);
  assert.equal(await readFile(join(path, `${name}.sha256`), 'utf8'), `${digest}  ${name}\n`, `${path}: outer digest`);
  return { bytes: canonical.bytes, manifest: manifestBytes, files, name, digest };
}

const [a, b] = await Promise.all([verify(first), verify(second)]);
for (const name of artifacts) assert(a.files[name].equals(b.files[name]), `Nonreproducible artifact: ${name}`);
assert(a.manifest.equals(b.manifest), 'Nonreproducible manifest');
assert(a.bytes.equals(b.bytes), 'Nonreproducible archive');
console.log(`${a.name}: ${a.bytes.length} identical archive bytes; SHA-256 ${a.digest}`);
