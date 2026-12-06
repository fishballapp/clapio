import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as Result from 'effect/Result';
import { describe, expect, it, onTestFinished } from 'vitest';
import pets from './fixtures/pets.json' with { type: 'json' };
import { generate } from './generate.ts';
import { isRecord } from './json.ts';

const execFileAsync = promisify(execFile);
const binPath = fileURLToPath(new URL('./bin.ts', import.meta.url));
const petsSpecPath = fileURLToPath(new URL('./fixtures/pets.json', import.meta.url));

const makeTempDir = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'clapio-bin-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
};

const runBin = async (args: ReadonlyArray<string>) => {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [binPath, ...args], {
      timeout: 10_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    if (!isRecord(error)) throw error;
    return {
      exitCode: typeof error.code === 'number' ? error.code : 1,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : '',
    };
  }
};

describe('clapio generate bin', () => {
  it('writes the generated module with a relative source path in its header', async () => {
    const directory = await makeTempDir();
    const outDir = path.join(directory, 'nested');
    await mkdir(outDir, { recursive: true });
    const outFile = path.join(outDir, 'api.gen.ts');

    const result = await runBin(['generate', petsSpecPath, '--out', outFile]);
    expect(result.exitCode).toBe(0);
    const written = await readFile(outFile, 'utf8');
    expect(written).toBe(
      Result.getOrThrow(generate(pets, { source: path.relative(outDir, petsSpecPath) })),
    );
  });

  it('exits non-zero without writing --out when the spec is not valid JSON or is unsupported', async () => {
    const directory = await makeTempDir();
    const badJsonPath = path.join(directory, 'bad.json');
    const badJsonOut = path.join(directory, 'bad.gen.ts');
    await writeFile(badJsonPath, '{not json');

    const invalidJson = await runBin(['generate', badJsonPath, '--out', badJsonOut]);
    expect(invalidJson.exitCode).toBe(1);
    expect(`${invalidJson.stdout}\n${invalidJson.stderr}`).toContain(`${badJsonPath} is not JSON`);
    await expect(access(badJsonOut)).rejects.toThrow(/ENOENT/);

    const unsupportedPath = path.join(directory, 'unsupported.json');
    const unsupportedOut = path.join(directory, 'unsupported.gen.ts');
    await writeFile(
      unsupportedPath,
      JSON.stringify({ ...pets, paths: { '/pets': { get: { summary: 'Missing id' } } } }),
    );

    const unsupported = await runBin(['generate', unsupportedPath, '--out', unsupportedOut]);
    expect(unsupported.exitCode).toBe(1);
    expect(`${unsupported.stdout}\n${unsupported.stderr}`).toContain(
      'GET /pets has no operationId',
    );
    await expect(access(unsupportedOut)).rejects.toThrow(/ENOENT/);
  });
});
