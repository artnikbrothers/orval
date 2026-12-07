import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vite-plus/test';

import { createTestContextSpec, type TestOverride } from '../test-utils';
import type {
  MutatorOperationContext,
  NormalizedMutator,
  OpenApiComponentsObject,
  OpenApiOperationObject,
} from '../types';
import { generateVerbOptions } from './verbs-options';

const pathRoute = '/photos/{photoId}';

const operation: OpenApiOperationObject = {
  operationId: 'getPhoto',
  tags: ['photos'],
  parameters: [
    {
      name: 'photoId',
      in: 'path',
      required: true,
      schema: { type: 'string' },
    },
  ],
  responses: {
    200: { $ref: '#/components/responses/Photo' },
  },
};

const components: OpenApiComponentsObject = {
  responses: {
    Photo: {
      description: 'The photo',
      headers: { ETag: { schema: { type: 'string' } } },
      content: {
        'image/png': { schema: { type: 'string', format: 'binary' } },
      },
    },
  },
};

describe('generateVerbOptions with override.mutatorForOperation', () => {
  let workspace: string;
  let mutatorPath: string;

  const mutator = (name: string): NormalizedMutator => ({
    path: mutatorPath,
    name,
    default: false,
  });

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), 'orval-mutator-fn-'));
    mutatorPath = path.join(workspace, 'fetch.ts');
    await writeFile(
      mutatorPath,
      [
        'export const apiFetch = <T>(url: string, init?: RequestInit): Promise<T> => fetch(url, init).then((res) => res.json());',
        'export const apiBlobFetch = <T>(url: string, init?: RequestInit): Promise<T> => fetch(url, init).then((res) => res.blob() as Promise<T>);',
        'export const apiTagFetch = <T>(url: string, init?: RequestInit): Promise<T> => fetch(url, init).then((res) => res.json());',
        'export const apiOperationFetch = <T>(url: string, init?: RequestInit): Promise<T> => fetch(url, init).then((res) => res.json());',
        '',
      ].join('\n'),
    );
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  const generate = async (
    override: TestOverride,
    target: OpenApiOperationObject = operation,
  ) => {
    const context = createTestContextSpec({
      workspace,
      spec: {
        paths: { [pathRoute]: { get: target } },
        components,
      },
      output: { target: path.join(workspace, 'generated', 'api.ts') },
      override,
    });
    const [verbOptions] = await generateVerbOptions({
      verb: 'get',
      route: '/photos/${photoId}',
      pathRoute,
      operation: target,
      context,
      output: context.output,
    });
    return verbOptions;
  };

  it('uses the mutator the function returns and passes the operation details', async () => {
    const mutatorForOperation = vi.fn(
      ({ responses }: MutatorOperationContext) =>
        Object.keys(responses['200']?.content ?? {}).includes('image/png')
          ? mutator('apiBlobFetch')
          : undefined,
    );

    const verbOptions = await generate({
      mutator: mutator('apiFetch'),
      mutatorForOperation,
    });

    expect(verbOptions.mutator?.name).toBe('apiBlobFetch');
    expect(mutatorForOperation).toHaveBeenCalledOnce();
    const [context] = mutatorForOperation.mock.calls[0];
    expect(context).toMatchObject({
      operationId: 'getPhoto',
      verb: 'get',
      path: pathRoute,
      tags: ['photos'],
      operation,
    });
    expect(context.responses['200']).toEqual(components.responses?.Photo);
  });

  it('falls back to the global mutator when the function returns undefined', async () => {
    const verbOptions = await generate({
      mutator: mutator('apiFetch'),
      mutatorForOperation: () => undefined,
    });

    expect(verbOptions.mutator?.name).toBe('apiFetch');
  });

  it('keeps a mutator set for the tag and skips the function', async () => {
    const mutatorForOperation = vi.fn(() => mutator('apiBlobFetch'));

    const verbOptions = await generate({
      mutator: mutator('apiFetch'),
      mutatorForOperation,
      tags: { photos: { mutator: mutator('apiTagFetch') } },
    });

    expect(verbOptions.mutator?.name).toBe('apiTagFetch');
    expect(mutatorForOperation).not.toHaveBeenCalled();
  });

  it('keeps a mutator set for the operation over the tag and the function', async () => {
    const mutatorForOperation = vi.fn(() => mutator('apiBlobFetch'));

    const verbOptions = await generate({
      mutator: mutator('apiFetch'),
      mutatorForOperation,
      tags: { photos: { mutator: mutator('apiTagFetch') } },
      operations: { getPhoto: { mutator: mutator('apiOperationFetch') } },
    });

    expect(verbOptions.mutator?.name).toBe('apiOperationFetch');
    expect(mutatorForOperation).not.toHaveBeenCalled();
  });

  it('fails with the operation id when the function throws', async () => {
    const reason = new Error('no mutator handles image/png');

    const result = generate({
      mutatorForOperation: () => {
        throw reason;
      },
    });

    await expect(result).rejects.toThrow(
      'override.mutatorForOperation failed for operation "getPhoto".',
    );
    await expect(result).rejects.toHaveProperty('cause', reason);
  });

  it('skips operations dropped by useDeprecatedOperations: false', async () => {
    const mutatorForOperation = vi.fn(() => mutator('apiBlobFetch'));

    const verbOptions = await generate(
      {
        mutator: mutator('apiFetch'),
        mutatorForOperation,
        useDeprecatedOperations: false,
      },
      { ...operation, deprecated: true },
    );

    expect(verbOptions.mutator?.name).toBe('apiFetch');
    expect(mutatorForOperation).not.toHaveBeenCalled();
  });
});
