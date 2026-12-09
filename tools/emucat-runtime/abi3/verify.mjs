import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sha256 } from '../package-runtime.mjs';
import { packageNames, packAbi3, runtimeFiles } from './package.mjs';

export async function verifyDirectory(directory, expectedSha256, expectedSize) {
  const manifestBytes = await readFile(join(directory, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes);
  assert.match(manifest.release, /^pcx86-emucat-abi3-[a-z0-9][a-z0-9.-]{0,48}$/);
  const archiveName = `${manifest.release}.tar`;
  const names = [...packageNames, archiveName, `${archiveName}.sha256`].sort();
  assert.deepEqual((await readdir(directory, { withFileTypes: true })).map(entry => {
    assert(entry.isFile(), `Not a regular file: ${entry.name}`);
    return entry.name;
  }).sort(), names);
  const archive = await readFile(join(directory, archiveName));
  assert.equal(archive.length, expectedSize);
  assert.equal(sha256(archive), expectedSha256);
  assert.equal(await readFile(join(directory, `${archiveName}.sha256`), 'utf8'), `${expectedSha256}  ${archiveName}\n`);
  const files = Object.fromEntries(await Promise.all(runtimeFiles.map(async name => [name, await readFile(join(directory, name))])));
  const normalized = packAbi3(manifest, files);
  assert(archive.equals(normalized.bytes), 'Not the normalized archive or extracted files differ');
  assert(manifestBytes.equals(normalized.manifest), 'Not the normalized manifest');
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [directory, digest, bytes] = process.argv.slice(2);
  assert(process.argv.length === 5 && /^[a-f0-9]{64}$/.test(digest) && /^[1-9][0-9]*$/.test(bytes),
    'Usage: node verify.mjs <output-directory> <trusted-archive-sha256> <trusted-archive-bytes>');
  const manifest = await verifyDirectory(directory, digest, Number(bytes));
  console.log(`${manifest.release}: verified ${manifest.sourceCommit} / ${manifest.constructionProfile.sha256}`);
}
