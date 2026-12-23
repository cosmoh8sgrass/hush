import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { createServer, type Plugin, type ResolvedConfig, type Rollup } from 'vite';
import { TRANSLATED } from '../src/i18n/pages';
import { PATHS } from '../src/lib/route';
import { evidence } from './evidence';
import { presetZips } from './presets';

/** Where the code of each page is. The start page is in the first script, so it stands for the page that most visitors open next. */
const PAGES: Record<(typeof PATHS)[keyof typeof PATHS], string> = {
  [PATHS.home]: 'Tool',
  [PATHS.quiet]: 'Tool',
  [PATHS.test]: 'Test',
  [PATHS.meter]: 'Meter',
  [PATHS.follow]: 'Follow',
  [PATHS.printer]: 'Printer',
  [PATHS.how]: 'How',
  [PATHS.proof]: 'Proof',
  [PATHS.compare]: 'Compare',
  [PATHS.twoFiles]: 'TwoFiles',
};
/** Not needed to run the page, or known to the worker as "./". It keeps the four-colour sample and the second half of the pair too, but only once they have been asked for. */
const NOT_KEPT = /^(samples\/(quad|box-1t-pla-quieter).*|og\.png|robots\.txt|_headers|sw\.js|index\.html)$/;

/** The start page as HTML. The rest of the site has no address of its own that a server could see: routes come after the `#`. */
async function startPage(root: string): Promise<string> {
  const server = await createServer({ root, configFile: false, plugins: [react(), evidence(join(root, '../../verify'))], server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error' });
  try {
    const { render } = (await server.ssrLoadModule('/src/prerender.tsx')) as typeof import('../src/prerender');
    return render();
  } finally {
    await server.close();
  }
}

/** The server that draws the start page knows a picture by its place in the source. The browser keeps what the document says, so it has to be the built file. */
export function withBuiltNames(page: string, files: (Rollup.OutputAsset | Rollup.OutputChunk)[]): string {
  return page.replace(/(?<=\ssrc(?:Set)?=")\/(src\/[^"\s,]+)/g, (_, source: string) => {
    const built = files.find((file) => file.type === 'asset' && file.originalFileNames.includes(source));
    if (!built) throw new Error(`The start page shows ${source}, which is not in the build.`);
    return `./${built.fileName}`;
  });
}

/**
 * For each address, each language but English, and each page in one of those, the files needed besides the first
 * script, so that `boot.js` can ask for them at once. A page and its texts are here together or the reader waits twice.
 */
function filesAhead(bundle: Rollup.OutputBundle): Record<string, string[]> {
  const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
  const needs = (chunk: Rollup.OutputChunk, seen = new Set<string>()): Set<string> => {
    if (chunk.isEntry || seen.has(chunk.fileName)) return seen;
    // Vite takes out the scripts that have nothing but styles in them.
    if (!Object.keys(chunk.modules).every((id) => id.endsWith('.css'))) seen.add(chunk.fileName);
    for (const css of chunk.viteMetadata?.importedCss ?? []) seen.add(css);
    for (const name of chunk.imports) needs(chunks.find((c) => c.fileName === name)!, seen);
    return seen;
  };
  const languages = ['de', 'zh'];
  const pages = Object.entries(PAGES);
  const parts = (path: string): readonly string[] => TRANSLATED[path === PATHS.home ? PATHS.quiet : path] ?? [];
  const modules: [string, string[]][] = [
    ...pages.map(([path, page]): [string, string[]] => [path, [`pages/${page}.tsx`]]),
    ...languages.map((language): [string, string[]] => [language, [`i18n/${language}.tsx`]]),
    ...languages.flatMap((language) => pages.map(([path]): [string, string[]] => [language + path, parts(path).map((part) => `i18n/${part}/${language}.tsx`)])),
  ];
  return Object.fromEntries(
    modules
      .filter(([, files]) => files.length > 0)
      .map(([key, files]) => {
        const found = files.map((module) => {
          const chunk = chunks.find((c) => c.facadeModuleId?.endsWith(`/src/${module}`));
          if (!chunk) throw new Error(`The build has no ${module}.`);
          return [...needs(chunk)];
        });
        return [key, [...new Set(found.flat())]];
      }),
  );
}

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

/**
 * What the build adds to a plain single-page app:
 *  - the start page inside `index.html`, so it is on the screen before the script has loaded;
 *  - `boot.js`, small enough to wait for, which stops that page from flashing where it should not;
 *  - the ZIP files of slicer presets;
 *  - `sw.js`, which keeps the site working without a connection.
 */
export function site(): Plugin {
  let config: ResolvedConfig;
  let page = '';
  let ahead: Record<string, string[]> = {};
  return {
    name: 'hush-site',
    apply: 'build',
    configResolved: (resolved) => {
      config = resolved;
    },
    async generateBundle(_, bundle) {
      ahead = filesAhead(bundle);
      const boot = readFileSync(join(config.root, 'build/boot.js'), 'utf8').replace("'__FILES__'", () => JSON.stringify(ahead));
      this.emitFile({ type: 'asset', name: 'boot.js', source: boot });
      for (const { fileName, bytes } of presetZips(join(config.root, '../../presets'))) this.emitFile({ type: 'asset', fileName, source: bytes });
    },
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle = {} }) {
        const files = Object.values(bundle);
        const boot = files.find((file) => file.type === 'asset' && file.names.includes('boot.js'))?.fileName;
        if (!boot) throw new Error('The build has no boot script.');
        const holder = '<div id="root"></div>';
        if (!html.includes(holder)) throw new Error(`index.html has no ${holder}`);
        return {
          html: html.replace(holder, () => `<div id="root">${withBuiltNames(page, files)}</div>`),
          tags: [{ tag: 'script', attrs: { src: `./${boot}` }, injectTo: 'head-prepend' }],
        };
      },
    },
    async buildStart() {
      page = await startPage(config.root);
    },
    closeBundle() {
      const dist = resolve(config.root, config.build.outDir);
      const kept = filesIn(dist).filter((file) => !NOT_KEPT.test(file));
      const missing = Object.values(ahead).flat().find((file) => !kept.includes(file));
      if (missing) throw new Error(`boot.js asks for ${missing}, which is not in the build.`);
      const version = createHash('sha256');
      for (const file of ['index.html', ...kept]) version.update(file).update(readFileSync(join(dist, file)));
      const worker = readFileSync(join(config.root, 'build/sw.js'), 'utf8')
        .replace("'__VERSION__'", JSON.stringify(version.digest('hex').slice(0, 12)))
        .replace("['__FILES__']", JSON.stringify(['./', ...kept]));
      writeFileSync(join(dist, 'sw.js'), worker);
    },
  };
}
