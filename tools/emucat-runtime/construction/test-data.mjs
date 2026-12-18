import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonicalDefinition, requiredCapabilities } from './definition.mjs';

export const fixture = name => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url)));
export const part = (definition, type) => definition.components.find(component => component.type === type);
export const sha = data => createHash('sha256').update(data).digest('hex');
export const rehash = definition => ({ ...definition, digest: sha(canonicalDefinition(definition)) });

export function pc64() {
  const d = fixture('ibm-pc-5150');
  const root = d.source.root;
  d.source.root = root.replace('256kb', '64kb');
  d.source.closure[0] = { path: d.source.root, sha256: '43df2987d0ebe3a120eb8ce1c9e3a74eeb89ecc07eaa559ffdae5a16b3fff7b4' };
  for (const component of d.components) if (component.sourcePath === root) component.sourcePath = d.source.root;
  for (const entry of d.excluded) if (entry.path === root) entry.path = d.source.root;
  d.defaults.find(entry => entry.component === 'pc-cga-256k').component = 'pc-cga-64k';
  part(d, 'bus').id = 'pc-cga-64k';
  part(d, 'ram').length = 65536;
  part(d, 'ram').biosTest = true;
  d.defaults.splice(d.defaults.findIndex(row => row.component === 'ramLow') + 1, 0,
    { component: 'ramLow', field: 'biosTest', kind: 'engine-default' });
  part(d, 'chipset').sw2 = '11111000';
  const cpu = d.components.splice(d.components.indexOf(part(d, 'cpu')), 1)[0];
  d.components.splice(d.components.indexOf(part(d, 'keyboard')), 0, cpu);
  return rehash(d);
}

// This explicit test realization removes unsupported native features; it is not a new source projection.
export function curated(definition, keyboard = part(definition, 'keyboard').model) {
  const d = structuredClone(definition);
  d.components = d.components.filter(p => !['serial', 'parallel', 'mouse'].includes(p.type));
  d.defaults = d.defaults.filter(row => d.components.some(p => p.id === row.component) &&
    !(row.component === part(d, 'chipset').id && row.field === 'speaker'));
  part(d, 'chipset').speaker = false;
  part(d, 'keyboard').model = keyboard;
  d.capabilities = requiredCapabilities(d.components);
  return rehash(d);
}

export function firmwareRows(definition) {
  return definition.firmware.map(use => {
    const component = definition.components.find(p => p.id === use.consumer);
    const length = component.type === 'rom' ? component.length : component.font.layout === 'cga-2k' ? 2048 : 8192;
    const bytes = new Uint8Array(length);
    if (use.role === 'bios') bytes.set([0xeb, 0xfe], length - 16);
    return {
      use: use.id, assetId: `synthetic-${use.role}`, consumer: use.consumer, role: use.role, format: use.format,
      sourcePath: use.sourcePath, sourceRevision: definition.source.revision, originalSha256: sha(bytes),
      decoded: { bytes: length, sha256: sha(bytes) }, buffer: bytes.buffer,
    };
  });
}

export function requestFor(definition) {
  return { definition, firmware: firmwareRows(definition),
    media: { floppies: part(definition, 'fdc').slots.map(() => null), hardDisks: part(definition, 'hdc') ? [null, null] : [] } };
}

export function generatedRequestFor({ definition, firmware, media }) {
  const { schema, engine, components, capabilities } = definition;
  return {
    definition: rehash({
      schema, version: 2, engine, generation: { kind: 'board-recipe', recipe: { id: 'synthetic-board', revision: 1 } },
      components: components.map(({ sourcePath, ...component }) => component),
      firmware: firmware.map(({ use, consumer, role, decoded }) =>
        ({ id: use, consumer, role, required: true, encoding: 'raw', decoded })),
      capabilities,
    }),
    firmware: firmware.map(({ use, consumer, role, originalSha256, decoded, buffer }) =>
      ({ use, assetId: `fw-${sha(`raw:${decoded.sha256}`)}`, consumer, role, encoding: 'raw', originalSha256, decoded, buffer })),
    media,
  };
}

export function hardMedium(definition) {
  const hdc = part(definition, 'hdc');
  const { type: driveType, chs } = hdc.slots[0].constraint;
  return { id: 'synthetic-hard', controller: hdc.id, table: hdc.table, slot: 0, driveType, chs: [...chs],
    bytes: new ArrayBuffer(chs.reduce((product, n) => product * n, 1)) };
}

export function floppyMedium(definition, slot = 'A', capacityKiB = 360) {
  return { id: `synthetic-floppy-${slot.toLowerCase()}`, controller: part(definition, 'fdc').id, slot,
    capacityKiB, chs: [capacityKiB <= 360 ? 40 : 80, capacityKiB <= 180 ? 1 : 2,
      capacityKiB === 1440 ? 18 : capacityKiB === 1200 ? 15 : [160, 320].includes(capacityKiB) ? 8 : 9, 512],
    readOnly: true,
    bytes: new ArrayBuffer(capacityKiB * 1024) };
}
