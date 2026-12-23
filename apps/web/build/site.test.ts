import { describe, expect, it } from 'vitest';
import { withBuiltNames } from './site';

const built = [
  { type: 'chunk', fileName: 'assets/index-1a2b.js' },
  { type: 'asset', fileName: 'assets/result-3c4d.webp', originalFileNames: ['src/pages/home/product/result.webp'] },
  { type: 'asset', fileName: 'assets/result-phone-5e6f.webp', originalFileNames: ['src/pages/home/product/result-phone.webp'] },
] as Parameters<typeof withBuiltNames>[1];

describe('the start page in index.html', () => {
  it('shows its pictures under the names they have in the build', () => {
    const page = '<picture><source srcSet="/src/pages/home/product/result-phone.webp"/><img src="/src/pages/home/product/result.webp" alt="As in /src/ on GitHub"/></picture>';
    expect(withBuiltNames(page, built)).toBe('<picture><source srcSet="./assets/result-phone-5e6f.webp"/><img src="./assets/result-3c4d.webp" alt="As in /src/ on GitHub"/></picture>');
  });

  it('is not built with a picture that is missing', () => {
    expect(() => withBuiltNames('<img src="/src/pages/home/product/gone.webp"/>', built)).toThrow('gone.webp');
  });
});
