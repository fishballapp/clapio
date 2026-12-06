import { describe, expect, it } from 'vitest';
import type { Command } from './manifest.ts';
import { responseFailure } from './output.ts';
import type { HttpRequest } from './request.ts';

const createPet: Command = {
  name: ['pets', 'create'],
  operationId: 'pets.create',
  method: 'post',
  path: '/pets',
  parameters: [],
  isDestructive: false,
  idempotencyHeader: 'idempotency-key',
};
const request: HttpRequest = {
  method: 'POST',
  url: '/pets',
  headers: { 'idempotency-key': 'key_1' },
};

describe('responseFailure', () => {
  it('keeps code and message strings when the API sends other types', () => {
    expect(
      responseFailure({
        command: createPet,
        request,
        status: 400,
        text: '{"code":400,"detail":"x"}',
      }),
    ).toEqual({
      code: 'HttpError',
      message: '{"code":400,"detail":"x"}',
      detail: 'x',
      status: 400,
      idempotencyKey: 'key_1',
    });
  });

  it('carries a body that is not JSON or not a JSON object as its message, and defaults empty bodies', () => {
    expect(
      responseFailure({ command: createPet, request, status: 502, text: 'Bad gateway' }),
    ).toEqual({
      code: 'HttpError',
      message: 'Bad gateway',
      status: 502,
      idempotencyKey: 'key_1',
    });
    expect(responseFailure({ command: createPet, request, status: 400, text: '["bad"]' })).toEqual({
      code: 'HttpError',
      message: '["bad"]',
      status: 400,
      idempotencyKey: 'key_1',
    });
    expect(responseFailure({ command: createPet, request, status: 502, text: '' })).toEqual({
      code: 'HttpError',
      message: 'HTTP 502',
      status: 502,
      idempotencyKey: 'key_1',
    });
  });

  it('preserves the real HTTP status and sent idempotency key over API body fields, and omits key when absent', () => {
    expect(
      responseFailure({
        command: createPet,
        request,
        status: 422,
        text: '{"code":"Bad","message":"nope","status":200,"idempotencyKey":"spoofed"}',
      }),
    ).toEqual({
      code: 'Bad',
      message: 'nope',
      status: 422,
      idempotencyKey: 'key_1',
    });
    const { idempotencyHeader: _, ...listPets } = createPet;
    expect(
      responseFailure({
        command: listPets,
        request: { method: 'GET', url: '/pets', headers: {} },
        status: 500,
        text: 'boom',
      }),
    ).toEqual({
      code: 'HttpError',
      message: 'boom',
      status: 500,
    });
  });
});
