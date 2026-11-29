import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openApiDocument } from './openapi.ts';

const ROUTES = fileURLToPath(new URL('../../../routes', import.meta.url));
const DOCUMENTED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** Every `METHOD path` the SvelteKit route files under /api/v1 export. */
function routedOperations(): string[] {
  const files = readdirSync(join(ROUTES, 'api', 'v1'), { recursive: true, encoding: 'utf8' });
  return files
    .filter((file) => file.endsWith('+server.ts'))
    .flatMap((file) => {
      const source = readFileSync(join(ROUTES, 'api', 'v1', file), 'utf8');
      const path = `/api/v1/${dirname(file).split(sep).join('/')}`
        .replace(/\/\.$/, '')
        .replace(/\[(\w+)\]/g, '{$1}');
      return [...source.matchAll(/^export const (\w+)\b/gm)]
        .map((match) => match[1] ?? '')
        .filter((method) => DOCUMENTED_METHODS.includes(method))
        .map((method) => `${method} ${path}`);
    })
    .sort();
}

function documentedOperations(document: ReturnType<typeof openApiDocument>): string[] {
  return Object.entries(document.paths ?? {})
    .flatMap(([path, item]) =>
      Object.keys(item ?? {})
        .filter((method) => DOCUMENTED_METHODS.includes(method.toUpperCase()))
        .map((method) => `${method.toUpperCase()} ${path}`),
    )
    .sort();
}

describe('the OpenAPI document', () => {
  const document = openApiDocument('https://tail.example.com');

  test('documents exactly the operations the /api/v1 routes serve', () => {
    const routed = routedOperations();
    expect(routed).toContain('POST /api/v1/intake');
    expect(documentedOperations(document)).toEqual(routed);
  });

  test('is OpenAPI 3.1 with shared schemas and bearer auth', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(document.servers).toEqual([{ url: 'https://tail.example.com' }]);
    expect(Object.keys(document.components?.schemas ?? {})).toEqual(
      expect.arrayContaining(['Issue', 'Project', 'Comment', 'Error', 'IntakeSubmission']),
    );
    expect(document.components?.securitySchemes?.bearer).toMatchObject({ scheme: 'bearer' });
  });

  test('every $ref points at a schema in the document', () => {
    const refs = [
      ...JSON.stringify(document).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g),
    ];
    const schemas = document.components?.schemas ?? {};
    for (const [, name] of refs) expect(schemas).toHaveProperty(name ?? '');
  });
});
