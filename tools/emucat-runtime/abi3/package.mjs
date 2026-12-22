import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { abi3ConstructionVersions, engineBaseline } from '../construction/definition.mjs';
import { productionProfile } from '../construction/prepare.mjs';
import { normalizedTar, releasePattern, sha256, toolchain } from '../package-runtime.mjs';
import { manifestSchema } from './contract.mjs';
import { nvramCodec } from './nvram.mjs';
import { matchWire } from './validate.mjs';

export const runtimeFiles = ['LICENSE.txt', 'NOTICE.txt', 'pcx86.js', 'runtime.css', 'runtime.html'];
export const packageNames = [...runtimeFiles, 'manifest.json'].sort();
const sha = /^[a-f0-9]{64}$/;
const keys = (value, expected) => assert.deepEqual(Object.keys(value).sort(), [...expected].sort());

export function canonicalProfile(profile) {
  const { sha256: omitted, ...body } = profile;
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object')
      return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
  }
  return canonical(body);
}

export function digestProfile(options) {
  const profile = productionProfile(options);
  return { ...profile, sha256: sha256(canonicalProfile(profile)) };
}

export function verifyRawBindings(capability) {
  assert(matchWire(manifestSchema().properties.generatedRawNvram, capability), 'Invalid raw NVRAM capability');
  const digests = capability.bindings.map(entry => entry.definitionDigest);
  assert.equal(new Set(digests).size, digests.length, 'Duplicate raw NVRAM definition digest');
}

export function packAbi3(manifest, files) {
  keys(manifest, ['schemaVersion', 'engine', 'engineVersion', 'engineBaseline', 'sourceRepository', 'sourceCommit',
    'release', 'bridgeProtocol', 'adapterCompatibility', 'constructionVersions', 'constructionProfile', 'toolchain',
    'buildMode', 'recipe', 'lockSha256', 'inputsSha256', 'artifacts', 'license', 'notice',
    ...(Object.hasOwn(manifest, 'nvramCodec') ? ['nvramCodec'] : []),
    ...(Object.hasOwn(manifest, 'generatedNvram') ? ['generatedNvram'] : []),
    ...(Object.hasOwn(manifest, 'generatedNvramVideo') ? ['generatedNvramVideo'] : []),
    ...(Object.hasOwn(manifest, 'generatedRawNvram') ? ['generatedRawNvram'] : [])]);
  if (Object.hasOwn(manifest, 'nvramCodec')) assert.equal(manifest.nvramCodec, nvramCodec);
  if (Object.hasOwn(manifest, 'generatedNvram')) {
    assert.equal(manifest.generatedNvram, true);
    assert.equal(manifest.nvramCodec, nvramCodec);
    assert.deepEqual(manifest.constructionVersions, abi3ConstructionVersions);
  }
  if (Object.hasOwn(manifest, 'generatedNvramVideo')) {
    assert.equal(manifest.generatedNvram, true);
    const video = manifest.generatedNvramVideo;
    assert(matchWire(manifestSchema().properties.generatedNvramVideo, video), 'Invalid generated NVRAM video list');
    assert.equal(new Set(video.map(entry => entry.model)).size, video.length, 'Duplicate generated NVRAM video model');
  }
  if (Object.hasOwn(manifest, 'generatedRawNvram')) {
    assert.deepEqual(manifest.constructionVersions, abi3ConstructionVersions);
    verifyRawBindings(manifest.generatedRawNvram);
  }
  assert.equal(manifest.schemaVersion, 3);
  assert.equal(manifest.engine, 'pcx86');
  assert.equal(manifest.engineVersion, '2.30');
  assert.equal(manifest.engineBaseline, engineBaseline);
  assert.equal(manifest.sourceRepository, 'davidfriscia/pcjs');
  assert.match(manifest.sourceCommit, /^[a-f0-9]{40}$/);
  assert.match(manifest.release, releasePattern);
  assert.match(manifest.release, /^pcx86-emucat-abi3-/);
  assert.equal(manifest.bridgeProtocol, 3);
  assert.equal(manifest.adapterCompatibility, 3);
  assert([[1], abi3ConstructionVersions].some(versions =>
    isDeepStrictEqual(manifest.constructionVersions, versions)), 'Unrecognized construction versions');
  assert([digestProfile(), digestProfile({ ogc: false }), digestProfile({ shortFloppies: false }), digestProfile({ sound: false }),
    digestProfile({ iso102: false }), digestProfile({ legacy: true })].some(profile =>
    isDeepStrictEqual(manifest.constructionProfile, profile)), 'Unrecognized construction profile');
  assert.equal(manifest.constructionProfile.sha256, sha256(canonicalProfile(manifest.constructionProfile)));
  assert.equal(manifest.buildMode, manifest.release.endsWith('-preview') ? 'integration-preview' : 'production');
  keys(manifest.toolchain, Object.keys(toolchain));
  assert(Object.values(manifest.toolchain).every(item => typeof item === 'string' && item.length > 0 && item.length <= 80));
  assert.equal(manifest.toolchain.closure, toolchain.closure);
  assert.equal(manifest.toolchain.closureBackend, 'java');
  assert.equal(manifest.toolchain.gulp, toolchain.gulp);
  assert.equal(manifest.toolchain.gulpCli, toolchain.gulpCli);
  if (manifest.buildMode === 'production') assert(isDeepStrictEqual(manifest.toolchain, toolchain));
  else assert.equal(manifest.toolchain.platform, 'linux-x64');
  keys(manifest.recipe, ['id', 'sha256']);
  assert.equal(manifest.recipe.id, 'pcjs-emucat-gulp-advanced-v3');
  for (const digest of [manifest.recipe.sha256, manifest.lockSha256, manifest.inputsSha256]) assert.match(digest, sha);
  assert.equal(manifest.license, 'LICENSE.txt');
  assert.equal(manifest.notice, 'NOTICE.txt');
  keys(files, runtimeFiles);
  keys(manifest.artifacts, runtimeFiles);
  for (const [name, data] of Object.entries(files)) {
    assert(Buffer.isBuffer(data) && data.length > 0 && data.length <= 2 * 1024 * 1024, `Invalid artifact size: ${name}`);
    assert.deepEqual(manifest.artifacts[name], { size: data.length, sha256: sha256(data) }, name);
  }
  return normalizedTar(manifest, files, packageNames);
}
