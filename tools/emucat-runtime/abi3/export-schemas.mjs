import assert from 'node:assert/strict';
import { generatedDefinitionSchema } from '../construction/schema-v2.mjs';
import { manifestSchema, profileSchema, protocolSchema } from './contract.mjs';

const [schema] = process.argv.slice(2);
const schemas = { protocol: protocolSchema, profile: profileSchema, manifest: manifestSchema, constructionV2: generatedDefinitionSchema };
assert(process.argv.length === 3 && Object.hasOwn(schemas, schema),
  'Usage: node export-schemas.mjs protocol|profile|manifest|constructionV2');
const output = schemas[schema]();
const lines = Object.entries(output).map(([key, value]) => {
  const json = key === '$defs' || schema === 'constructionV2' && key === 'properties' ? `{\n${Object.entries(value).map(([name, rule]) =>
    `    ${JSON.stringify(name)}: ${JSON.stringify(rule)}`).join(',\n')}\n  }` : JSON.stringify(value);
  return `  ${JSON.stringify(key)}: ${json}`;
});
process.stdout.write(`{\n${lines.join(',\n')}\n}\n`);
