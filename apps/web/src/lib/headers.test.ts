/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

/** The directives of the Content-Security-Policy that `public/_headers` sends with every page. */
function hostedPolicy(): Map<string, string> {
  const lines = read('../../public/_headers').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === '/*');
  const header = lines.slice(start + 1).find((line) => /^\s+Content-Security-Policy:/i.test(line));
  if (header === undefined) throw new Error('No Content-Security-Policy under /* in public/_headers.');
  const policy = header.slice(header.indexOf(':') + 1);
  return new Map(
    policy
      .split(';')
      .map((directive) => directive.trim())
      .filter((directive) => directive !== '')
      .map((directive) => {
        const [name = '', ...values] = directive.split(/\s+/);
        return [name, values.join(' ')] as const;
      }),
  );
}

describe('the hosted security policy', () => {
  it('lets the page fetch from its own site and nowhere else', () => {
    const policy = hostedPolicy();
    expect(policy.get('connect-src')).toBe("'self'");
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'none'");
  });
});
