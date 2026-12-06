import * as Result from 'effect/Result';
import { describe, expect, it } from 'vitest';
import { fromOpenApi } from './manifest.ts';

const document = (paths: object, extra: object = {}) => ({
  openapi: '3.1.0',
  info: { title: 'Pets', version: '1.0.0' },
  paths,
  ...extra,
});

const PET = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'What the pet answers to' },
    kind: { type: 'string', enum: ['cat', 'dog'] },
    age: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['name', 'kind'],
};

const build = (input: unknown) => Result.getOrThrow(fromOpenApi(input));

/** The tagged error `fromOpenApi` fails with. */
const failureOf = (input: unknown) => {
  const result = fromOpenApi(input);
  return Result.isFailure(result)
    ? { _tag: result.failure._tag, message: result.failure.message }
    : undefined;
};

describe('fromOpenApi', () => {
  it('names a dotted operationId by its words, and a plain one under its first tag', () => {
    const manifest = build(
      document({
        '/pets/vaccines': { post: { operationId: 'pets.addVaccines' } },
        '/owners': { get: { operationId: 'listOwners', tags: ['Owners'] } },
        '/health': { get: { operationId: 'health' } },
      }),
    );
    expect(manifest.commands.map(({ name }) => name)).toEqual([
      ['pets', 'add-vaccines'],
      ['owners', 'list-owners'],
      ['health'],
    ]);
  });

  it('turns parameters and top-level body properties into flags, $refs inlined', () => {
    const manifest = build(
      document(
        {
          '/stores/{storeId}/pets': {
            parameters: [{ name: 'storeId', in: 'path', schema: { type: 'string' } }],
            post: {
              operationId: 'pets.create',
              parameters: [
                { name: 'Idempotency-Key', in: 'header', schema: { type: 'string' } },
                { name: 'Authorization', in: 'header', schema: { type: 'string' } },
                { name: 'dryRunUpstream', in: 'query', schema: { type: 'boolean' } },
              ],
              requestBody: {
                required: true,
                content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
              },
              responses: {
                '201': {
                  content: { 'application/json': { schema: { $ref: '#/components/schemas/Pet' } } },
                },
              },
            },
          },
        },
        { components: { schemas: { Pet: PET } } },
      ),
    );
    const [command] = manifest.commands;
    expect(command?.idempotencyHeader).toBe('Idempotency-Key');
    expect(command?.output).toEqual(PET);
    expect(command?.body).toEqual({ isRequired: true, schema: PET });
    expect(
      command?.parameters.map(({ flag, in: location, kind, choices, isRequired }) => ({
        flag,
        location,
        kind,
        choices,
        isRequired,
      })),
    ).toEqual([
      { flag: 'store-id', location: 'path', kind: 'string', choices: undefined, isRequired: true },
      {
        flag: 'idempotency-key',
        location: 'header',
        kind: 'string',
        choices: undefined,
        isRequired: false,
      },
      {
        flag: 'dry-run-upstream',
        location: 'query',
        kind: 'boolean',
        choices: undefined,
        isRequired: false,
      },
      { flag: 'name', location: 'body', kind: 'string', choices: undefined, isRequired: true },
      { flag: 'kind', location: 'body', kind: 'string', choices: ['cat', 'dog'], isRequired: true },
      { flag: 'age', location: 'body', kind: 'integer', choices: undefined, isRequired: false },
      { flag: 'tags', location: 'body', kind: 'json', choices: undefined, isRequired: false },
    ]);
    expect(command?.parameters.find(({ flag }) => flag === 'name')?.description).toBe(
      'What the pet answers to',
    );
  });

  it('marks only DELETE operations destructive', () => {
    const manifest = build(
      document({
        '/pets': {
          get: { operationId: 'pets.list' },
          delete: { operationId: 'pets.delete' },
        },
      }),
    );
    expect(
      manifest.commands.map(({ operationId, isDestructive }) => ({ operationId, isDestructive })),
    ).toEqual([
      { operationId: 'pets.list', isDestructive: false },
      { operationId: 'pets.delete', isDestructive: true },
    ]);
  });

  it.each([
    ['missing operationId', document({ '/pets': { get: {} } }), 'GET /pets has no operationId'],
    [
      'cookie parameter',
      document({
        '/pets': {
          get: {
            operationId: 'pets.list',
            parameters: [{ name: 'session', in: 'cookie', schema: { type: 'string' } }],
          },
        },
      }),
      'pets.list: cookie parameters are not supported',
    ],
    [
      'non-default parameter style',
      document({
        '/pets': {
          get: {
            operationId: 'pets.list',
            parameters: [{ name: 'ids', in: 'query', explode: false, schema: { type: 'array' } }],
          },
        },
      }),
      "pets.list: ids needs a parameter style clapio doesn't send",
    ],
    [
      'undeclared path parameter',
      document({ '/pets/{id}': { get: { operationId: 'pets.get' } } }),
      'pets.get: the path parameter {id} is not declared',
    ],
    [
      'non-JSON request body',
      document({
        '/pets': {
          post: {
            operationId: 'pets.upload',
            requestBody: { content: { 'multipart/form-data': { schema: { type: 'object' } } } },
          },
        },
      }),
      'pets.upload: only JSON request bodies are supported',
    ],
    [
      'reserved flag',
      document({
        '/pets': {
          post: {
            operationId: 'pets.create',
            requestBody: {
              content: { 'application/json': { schema: { properties: { body: {} } } } },
            },
          },
        },
      }),
      'pets.create: --body is reserved by clapio',
    ],
    [
      'duplicate flag across parameters',
      document({
        '/pets': {
          post: {
            operationId: 'pets.create',
            parameters: [{ name: 'storeId', in: 'query', schema: { type: 'string' } }],
            requestBody: {
              content: {
                'application/json': { schema: { properties: { store_id: { type: 'string' } } } },
              },
            },
          },
        },
      }),
      'pets.create: two parameters map to --store-id',
    ],
    [
      'reserved top-level command name',
      document({ '/commands': { get: { operationId: 'commands.list' } } }),
      'commands.list: the command name "commands" is reserved by clapio',
    ],
    [
      'duplicate command name',
      document({
        '/pets': { get: { operationId: 'pets.list' } },
        '/all-pets': { get: { operationId: 'list', tags: ['Pets'] } },
      }),
      'Two operations map to the command "pets list"',
    ],
    [
      'command and group clash',
      document({
        '/pets': { get: { operationId: 'pets' } },
        '/pets/all': { get: { operationId: 'pets.all' } },
      }),
      '"pets" is both a command and a command group',
    ],
    [
      'non-local $ref',
      document({
        '/pets': {
          get: {
            operationId: 'pets.list',
            parameters: [{ $ref: './other.json#/components/parameters/Limit' }],
          },
        },
      }),
      'Only local $refs are supported: ./other.json#/components/parameters/Limit',
    ],
    [
      'recursive schema $ref',
      document(
        {
          '/nodes': {
            get: {
              operationId: 'nodes.list',
              responses: {
                '200': {
                  content: {
                    'application/json': { schema: { $ref: '#/components/schemas/Node' } },
                  },
                },
              },
            },
          },
        },
        {
          components: {
            schemas: {
              Node: {
                properties: { children: { items: { $ref: '#/components/schemas/Node' } } },
              },
            },
          },
        },
      ),
      'Recursive schemas are not supported: #/components/schemas/Node',
    ],
  ])('refuses %s with UnsupportedOpenApiError', (_, input, message) => {
    expect(failureOf(input)).toEqual({ _tag: 'UnsupportedOpenApiError', message });
  });

  it('classifies scalar unions, const oneOfs, single-$ref allOfs, and skips readOnly fields', () => {
    const [command] = build(
      document(
        {
          '/models': {
            post: {
              operationId: 'models.pick',
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      properties: {
                        model: {
                          anyOf: [{ type: 'string' }, { type: 'string', enum: ['a', 'b'] }],
                        },
                        mode: {
                          oneOf: [{ const: 'fast' }, { const: 'safe' }],
                        },
                        nickname: { type: ['string', 'null'] },
                        mixed: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
                        status: {
                          allOf: [{ $ref: '#/components/schemas/Status' }],
                          description: 'd',
                        },
                        anything: {},
                        id: { type: 'string', readOnly: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        { components: { schemas: { Status: { type: 'string', enum: ['on', 'off'] } } } },
      ),
    ).commands;
    expect(command?.parameters.map(({ flag, kind, choices }) => ({ flag, kind, choices }))).toEqual(
      [
        { flag: 'model', kind: 'string', choices: undefined },
        { flag: 'mode', kind: 'string', choices: ['fast', 'safe'] },
        { flag: 'nickname', kind: 'string', choices: undefined },
        { flag: 'mixed', kind: 'json', choices: undefined },
        { flag: 'status', kind: 'string', choices: ['on', 'off'] },
        { flag: 'anything', kind: 'json', choices: undefined },
      ],
    );
  });

  it('keeps body flags optional when requestBody is optional, accepts +json media types, and defaults schemaless parameters to string', () => {
    const [command] = build(
      document({
        '/pets': {
          patch: {
            operationId: 'pets.patch',
            parameters: [{ name: 'trace', in: 'query' }],
            requestBody: {
              required: false,
              content: {
                'application/merge-patch+json; charset=utf-8': {
                  schema: {
                    type: 'object',
                    properties: { name: { type: 'string' } },
                    required: ['name'],
                  },
                },
              },
            },
          },
        },
      }),
    ).commands;
    expect(command?.body?.isRequired).toBe(false);
    expect(
      command?.parameters.map(({ flag, kind, isRequired }) => ({ flag, kind, isRequired })),
    ).toEqual([
      { flag: 'trace', kind: 'string', isRequired: false },
      { flag: 'name', kind: 'string', isRequired: false },
    ]);
  });

  it('never requires the idempotency key, and overrides a header whatever its case', () => {
    const [command] = build(
      document({
        '/pets': {
          parameters: [{ name: 'X-Tenant', in: 'header', schema: { type: 'string' } }],
          post: {
            operationId: 'pets.create',
            parameters: [
              { name: 'x-tenant', in: 'header', required: true, schema: { type: 'string' } },
              { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } },
            ],
            responses: {
              '2XX': { content: { 'application/json': { schema: { type: 'object' } } } },
            },
          },
        },
      }),
    ).commands;
    expect(command?.parameters.map(({ name, isRequired }) => ({ name, isRequired }))).toEqual([
      { name: 'x-tenant', isRequired: true },
      { name: 'Idempotency-Key', isRequired: false },
    ]);
    expect(command?.output).toEqual({ type: 'object' });
  });

  it('resolves $ref parameters, RFC 6901 escapes, diamond refs, and sibling keywords', () => {
    const [command] = build(
      document(
        {
          '/pets/{id}': {
            post: {
              operationId: 'pets.update',
              parameters: [{ $ref: '#/components/parameters/Id' }],
              requestBody: {
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      properties: {
                        escaped: { $ref: '#/components/schemas/a~1b~0c~01d' },
                        primary: { $ref: '#/components/schemas/Tag', description: 'Primary tag' },
                        secondary: { $ref: '#/components/schemas/Tag' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        {
          components: {
            parameters: { Id: { name: 'id', in: 'path', schema: { type: 'string' } } },
            schemas: {
              'a/b~c~1d': { type: 'integer' },
              Tag: { type: 'string', description: 'Default tag' },
            },
          },
        },
      ),
    ).commands;
    expect(
      command?.parameters.map(({ flag, kind, description }) => ({ flag, kind, description })),
    ).toEqual([
      { flag: 'id', kind: 'string', description: undefined },
      { flag: 'escaped', kind: 'integer', description: undefined },
      { flag: 'primary', kind: 'string', description: 'Primary tag' },
      { flag: 'secondary', kind: 'string', description: 'Default tag' },
    ]);
  });

  it('rejects malformed documents, dangling $refs, prototype keys, and wrong-shape $ref targets with InvalidOpenApiError', () => {
    const malformed = failureOf(document({ '/pets': { get: { operationId: 5 } } }));
    expect(malformed?._tag).toBe('InvalidOpenApiError');
    expect(malformed?.message).toContain('document:');

    expect(
      failureOf(
        document({
          '/pets': { get: { operationId: 'pets.list', parameters: [{ $ref: '#/nope' }] } },
        }),
      ),
    ).toEqual({ _tag: 'InvalidOpenApiError', message: 'Unresolvable $ref: #/nope' });

    expect(
      failureOf(
        document(
          {
            '/pets': {
              get: {
                operationId: 'pets.list',
                parameters: [{ $ref: '#/components/parameters/constructor' }],
              },
            },
          },
          { components: { parameters: {} } },
        ),
      ),
    ).toEqual({
      _tag: 'InvalidOpenApiError',
      message: 'Unresolvable $ref: #/components/parameters/constructor',
    });

    const wrongShape = failureOf(
      document(
        {
          '/pets': {
            get: {
              operationId: 'pets.list',
              parameters: [{ $ref: '#/components/parameters/Bad' }],
            },
          },
        },
        { components: { parameters: { Bad: { name: 'id' } } } },
      ),
    );
    expect(wrongShape?._tag).toBe('InvalidOpenApiError');
    expect(wrongShape?.message).toContain('#/components/parameters/Bad:');
  });
});
