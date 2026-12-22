import schemaV1 from './fixtures/schema.json' with { type: 'json' };

const object = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const literal = (type, value) => ({ type, const: value });

export function generatedDefinitionSchema() {
  const { schema, engine, components, firmware, capabilities, digest } = schemaV1.properties;
  const uses = firmware.items.properties;
  return {
    $schema: schemaV1.$schema,
    ...object({
      schema,
      version: literal('number', 2),
      engine,
      generation: object({
        kind: literal('string', 'board-recipe'),
        recipe: object({
          id: { type: 'string', pattern: '^[a-z][a-z0-9-]{0,47}$' },
          revision: { type: 'integer', minimum: 1, maximum: 0x7fffffff },
        }),
      }),
      components: {
        ...components,
        items: { oneOf: components.items.oneOf.map(branch => {
          const { sourcePath, ...properties } = branch.properties;
          if (properties.type.const === 'fdc') {
            properties.slots = structuredClone(properties.slots);
            properties.slots.items.properties.capacityKiB = { type: 'number', enum: [180, 360, 1200, 1440] };
          }
          if (properties.type.const === 'video') {
            properties.model = { ...properties.model, enum: [...properties.model.enum, 'm24-ogc'] };
            properties.font = structuredClone(properties.font);
            properties.font.oneOf[0].properties.layout.enum.push('m24-ogc-4k');
          }
          return { ...branch, properties, required: branch.required.filter(key => key !== 'sourcePath') };
        }) },
      },
      firmware: { type: 'array', minItems: 1, maxItems: 14, items: object({
        id: uses.id, consumer: uses.consumer, role: uses.role, required: uses.required,
        encoding: literal('string', 'raw'), decoded: uses.decoded,
      }) },
      capabilities: {
        ...capabilities,
        items: { ...capabilities.items, enum: [...capabilities.items.enum, 'video.m24-ogc', 'video.font.m24-ogc-4k'] },
      },
      digest,
    }),
  };
}
