import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { constructionProfile, checkCapabilities } from './prepare.mjs';
import { verifyDefinition } from './definition.mjs';

const [compiledPath, publishedPath, baselinePath, evidencePath] = process.argv.slice(2);
assert(publishedPath && process.argv.length <= 6,
  'Usage: node measure-coverage.mjs <compiler-json> <published-b1-json> [b2-coverage-json [browser-tap]]');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const { revision, compiler, counts, results } = await read(compiledPath);
const published = await read(publishedPath);
assert.equal(revision, published.revision);
assert.equal(compiler, published.compiler);
assert.deepEqual(counts, published.counts);
assert.deepEqual(results.map(({ definition, excluded, ...row }) => row), published.results);
const baseline = baselinePath && await read(baselinePath);
if (baseline) {
  assert.equal(baseline.revision, revision);
  assert.equal(baseline.compiler, compiler);
}
const previous = new Map(baseline?.rows.map(row => [row.source, row]));
const tap = evidencePath ? await readFile(evidencePath, 'utf8') : '';
if (evidencePath) {
  assert(baseline, 'Compiled evidence requires the B2 baseline.');
  assert.match(tap, /^# fail 0$/m, 'The combined test run did not pass.');
  assert.match(tap, /^# skipped 0$/m, 'The combined test run skipped tests.');
}
const powered = new Set(Array.from(tap.matchAll(/^\s+ok \d+ - inventory: ([\w./-]+)\r?$/gm), ([, source]) => source));
const profile = constructionProfile();
const capabilities = new Set(profile.capabilities);
const rows = [];
for (const row of results) {
  const { root: source, family, definition, digest, issues } = row;
  const output = { source, family, projection: row.status, digest: digest ?? null, issues,
    contractValid: definition ? true : null,
    qualification: { realFirmwareInitialized: 'not evaluated', L2: 'not evaluated', L3: 'not evaluated',
      operationallyLaunchable: false } };
  rows.push(output);
  if (!definition) {
    assert.equal(digest, undefined, `Missing full definition for ${source}`);
    output.constructionEvidence = 'no complete definition';
    output.remainingBlockers = issues.map(issue => issue.code);
    continue;
  }
  await verifyDefinition(definition);
  assert.equal(definition.digest, digest);
  const parts = type => definition.components.filter(part => part.type === type);
  let denial;
  try {
    checkCapabilities(definition);
  } catch (error) {
    if (error.category !== 'capability') throw error;
    denial = error;
  }
  const missing = definition.capabilities.filter(capability => !capabilities.has(capability));
  Object.assign(output, {
    hardware: {
      cpu: parts('cpu')[0].model,
      bus: parts('bus')[0].addressBits,
      video: parts('video').map(part => part.model),
      memory: parts('ram').map(part => part.role),
      disk: parts('hdc').map(part => part.table),
      peripherals: definition.capabilities.filter(capability => capability.startsWith('peripheral.') || capability === 'chipset.speaker'),
    },
    required: definition.capabilities,
    assets: definition.firmware,
    [baseline ? 'b3' : 'b2']: {
      admitted: !denial, missing,
      firstParameterDenial: denial && !missing.length ? denial.message : null,
      operations: denial ? [] : [...profile.operations, ...Object.entries(profile.conditionalOperations ?? {})
        .filter(([, capability]) => definition.capabilities.includes(capability)).map(([name]) => name)],
    },
  });
  if (baseline) {
    const before = previous.get(source);
    assert.equal(before?.digest, digest, `Baseline digest mismatch: ${source}`);
    output.b2 = before.b2;
    output.media = {
      floppies: parts('fdc')[0].slots.map(({ id, capacityKiB }) => [id, capacityKiB]),
      hardDisks: parts('hdc').map(({ table, slots }) => ({ table, constraints: slots.map(slot => slot.constraint) })),
      selectableHardDiskPositions: parts('hdc').length && !denial ? [0] : [],
      fixedDiskExchange: false,
      captureRequiresStoppedCPU: true,
    };
    output.constructionEvidence = powered.has(source) ? 'compiled synthetic firmware; empty media; powered and disposed' :
      'not executed';
    output.remainingBlockers = denial ? (missing.length ? missing : [denial.message]) :
      ['authorized real firmware initialization', 'guest and media qualification', 'verified production runtime/adapter pair'];
  }
}
if (evidencePath) assert.deepEqual(powered, new Set(rows.filter(row => row.b3?.admitted).map(row => row.source)),
  'Compiled evidence must cover exactly the admitted roots.');
const summary = JSON.stringify({ revision, compiler, counts, constructionProfile: profile }, null, 2);
console.log(`${summary.slice(0, -2)},\n  "rows": [\n${rows.map(row => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]\n}`);
