import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const baseline = '34b65f9abfff12ee6916f689bdafe6f1c33c3b9c';
export const releasePattern = /^pcx86-emucat-[a-z0-9][a-z0-9.-]{0,48}$/;
export const artifacts = ['LICENSE.txt', 'NOTICE.txt', 'pcx86.js', 'runtime.css', 'runtime.html', 'runtime.mjs'];
export const packageFiles = [...artifacts, 'manifest.json'].sort();
export const profiles = ['ibm-pc-5150-cga', 'ibm-xt-5160-cga', 'ibm-at-5170-rev3-cga'];
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const toolchain = {
  node: '22.22.3', npm: '10.9.8', platform: 'win32-x64',
  gulp: '5.0.1', gulpCli: '3.1.0', closure: '20260128.0.0', closureBackend: 'java',
  java: '21.0.11+9-LTS-211',
};
export const recipeId = 'pcjs-emucat-gulp-advanced-v2';
export const qualification = {
  inherited: 'PCx86 B2 AT qualification (historical only)',
  synthetic: 'tools/emucat-runtime/runtime.test.mjs',
  guest: 'See release qualification evidence for individual machine profiles',
};

function keys(object, names) {
  assert(object && typeof object === 'object' && !Array.isArray(object));
  assert.deepEqual(Object.keys(object).sort(), [...names].sort());
}

export function validateManifest(manifest, files) {
  keys(manifest, ['schemaVersion', 'engine', 'release', 'sourceRepository', 'sourceCommit', 'engineVersion',
    'bridgeProtocol', 'adapterCompatibility', 'profiles', 'toolchain', 'recipe', 'lockSha256', 'inputsSha256',
    'artifacts', 'qualification', 'license', 'notice']);
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.engine, 'pcx86');
  assert.equal(manifest.engineVersion, '2.30');
  assert.equal(manifest.bridgeProtocol, 2);
  assert.equal(manifest.adapterCompatibility, 2);
  assert.deepEqual(manifest.profiles, profiles);
  assert.match(manifest.release, releasePattern);
  assert.equal(manifest.sourceRepository, 'davidfriscia/pcjs');
  assert.match(manifest.sourceCommit, /^[a-f0-9]{40}$/);
  assert.deepEqual(manifest.toolchain, toolchain);
  keys(manifest.recipe, ['id', 'sha256']);
  assert.equal(manifest.recipe.id, recipeId);
  for (const digest of [manifest.recipe.sha256, manifest.lockSha256, manifest.inputsSha256]) {
    assert.match(digest, /^[a-f0-9]{64}$/);
  }
  assert.deepEqual(manifest.qualification, qualification);
  assert.equal(manifest.license, 'LICENSE.txt');
  assert.equal(manifest.notice, 'NOTICE.txt');
  keys(manifest.artifacts, artifacts);
  keys(files, artifacts);
  for (const name of artifacts) {
    const artifact = manifest.artifacts[name], bytes = files[name];
    keys(artifact, ['size', 'sha256']);
    assert(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 2 * 1024 * 1024, `Invalid size: ${name}`);
    assert.equal(artifact.size, bytes.length, name);
    assert.equal(artifact.sha256, sha256(bytes), name);
  }
}

export function pack(manifest, files) {
  validateManifest(manifest, files);
  return normalizedTar(manifest, files, packageFiles);
}

export function normalizedTar(manifest, files, names) {
  const contents = { ...files, 'manifest.json': Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`) };
  const blocks = [];
  for (const name of names) {
    const bytes = contents[name], header = Buffer.alloc(512);
    const octal = (value, offset, length) => header.write(value.toString(8).padStart(length - 1, '0'), offset, length - 1, 'ascii');
    header.write(name, 0, 'ascii');
    octal(0o644, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(bytes.length, 124, 12);
    octal(0, 136, 12);
    header.fill(32, 148, 156);
    header.write('0', 156, 'ascii');
    header.write('ustar\0' + '00', 257, 'ascii');
    header.write(header.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
    blocks.push(header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512));
  }
  return { bytes: Buffer.concat([...blocks, Buffer.alloc(1024)]), manifest: contents['manifest.json'] };
}
