import { readFile } from 'node:fs/promises';
import * as Result from 'effect/Result';
import { describe, expect, it } from 'vitest';
import pets from './fixtures/pets.json' with { type: 'json' };
import { generate } from './generate.ts';

describe('generate', () => {
  it('writes the module the CLI tests run on', async () => {
    const generated = generate(pets, { source: 'pets.json' });
    expect(Result.getOrThrow(generated)).toBe(
      await readFile(new URL('./fixtures/pets.gen.ts', import.meta.url), 'utf8'),
    );
  });

  it('uses the OpenAPI 3.0 dialect for nullable schemas and escapes quoted operationIds', () => {
    const output = (openapi: string) =>
      Result.getOrThrow(
        generate(
          {
            openapi,
            info: { title: 'Items', version: '1.0.0' },
            paths: {
              '/items': {
                get: {
                  operationId: 'items."get"',
                  responses: {
                    '200': {
                      content: {
                        'application/json': {
                          schema: {
                            type: 'object',
                            properties: { nickname: { type: 'string', nullable: true } },
                            required: ['nickname'],
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          { source: 'items.json' },
        ),
      );
    const openApi30 = output('3.0.3');
    expect(openApi30).toContain('"items.\\"get\\"": {');
    expect(openApi30).toContain('"nickname": Schema.Union([Schema.String, Schema.Null])');
    expect(output('3.1.0')).toContain('"nickname": Schema.String');
  });
});
