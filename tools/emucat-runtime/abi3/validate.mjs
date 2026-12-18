// The build supplies the closed, trusted schema; this is not a general JSON Schema interpreter.
export function matchWire(rule, value) {
  if (rule['anyOf'] && !rule['anyOf'].some(branch => matchWire(branch, value))) return false;
  if (rule['enum'] && !rule['enum'].includes(value)) return false;
  const binary = rule['x-pcjs-type'];
  if (binary === 'ArrayBuffer')
    return value instanceof ArrayBuffer && !value['resizable'] && value.byteLength > 0 &&
      value.byteLength <= rule['x-pcjs-maxBytes'];
  if (binary === 'Blob')
    return value instanceof Blob && value.type === rule['x-pcjs-mime'] && value.size > 0 && value.size <= rule['x-pcjs-maxBytes'];
  // The selected definition verifier owns shape, semantics, digest and bounds.
  if (rule['$ref']) return value?.['version'] === rule['x-pcjs-definitionVersion'];
  switch (rule['type']) {
  case 'object': {
    if (!value || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) return false;
    const fields = Object.keys(value), properties = rule['properties'];
    return rule['required'].every(key => Object.hasOwn(value, key)) &&
      fields.every(key => Object.hasOwn(properties, key) && matchWire(properties[key], value[key]));
  }
  case 'array':
    return Array.isArray(value) && value.length >= (rule['minItems'] ?? 0) && value.length <= rule['maxItems'] &&
      Object.keys(value).length === value.length &&
      [...value].every((item, i) => Object.hasOwn(value, String(i)) && matchWire(rule['prefixItems']?.[i] ?? rule['items'], item));
  case 'integer':
    return Number.isSafeInteger(value) && !Object.is(value, -0) && value >= rule['minimum'] && value <= rule['maximum'];
  case 'string':
    return typeof value === 'string' && value.length <= rule['maxLength'] && new RegExp(rule['pattern']).test(value);
  case 'boolean': return typeof value === 'boolean';
  case 'null': return value === null;
  default:
    // Array cardinality branches (no explicit type) are used by scan.
    return rule['maxItems'] === undefined ||
      (Array.isArray(value) && value.length >= rule['minItems'] && value.length <= rule['maxItems']);
  }
}
