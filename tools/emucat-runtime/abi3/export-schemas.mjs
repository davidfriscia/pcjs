import assert from 'node:assert/strict';
import { manifestSchema, profileSchema, protocolSchema } from './contract.mjs';

const [schema] = process.argv.slice(2);
const schemas = { protocol: protocolSchema, profile: profileSchema, manifest: manifestSchema };
assert(process.argv.length === 3 && Object.hasOwn(schemas, schema), 'Usage: node export-schemas.mjs protocol|profile|manifest');
const output = schemas[schema]();
const lines = Object.entries(output).map(([key, value]) => {
  const json = key === '$defs' ? `{\n${Object.entries(value).map(([name, rule]) =>
    `    ${JSON.stringify(name)}: ${JSON.stringify(rule)}`).join(',\n')}\n  }` : JSON.stringify(value);
  return `  ${JSON.stringify(key)}: ${json}`;
});
process.stdout.write(`{\n${lines.join(',\n')}\n}\n`);
