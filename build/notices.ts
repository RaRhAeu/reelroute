import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const FILE_NAME = 'THIRD-PARTY-NOTICES.txt';
const HEADER_FILE = join(dirname(fileURLToPath(import.meta.url)), 'notices-header.txt');
const LICENSE_FILE = /^(licen[sc]e|copying|notice)/i;
const RULE = '='.repeat(72);
const SUBRULE = '-'.repeat(72);

interface Manifest {
  name: string;
  version: string;
  license?: string;
  homepage?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
}

interface Package {
  directory: string;
  manifest: Manifest;
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest;
}

function locate(name: string, from: string): string | null {
  let directory = from;
  for (;;) {
    const candidate = join(directory, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

function collect(root: string): Package[] {
  const found = new Map<string, Package>();
  const queue: Array<{ name: string; from: string }> = Object.keys(readManifest(root).dependencies ?? {}).map((name) => ({ name, from: root }));
  while (queue.length > 0) {
    const { name, from } = queue.shift() as { name: string; from: string };
    const directory = locate(name, from);
    if (!directory || found.has(directory)) continue;
    const manifest = readManifest(directory);
    found.set(directory, { directory, manifest });
    for (const dependency of Object.keys(manifest.dependencies ?? {})) queue.push({ name: dependency, from: directory });
  }
  return [...found.values()].sort((a, b) => a.manifest.name.localeCompare(b.manifest.name) || a.manifest.version.localeCompare(b.manifest.version));
}

function source(manifest: Manifest): string {
  const repository = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  return (repository ?? manifest.homepage ?? `https://www.npmjs.com/package/${manifest.name}`).replace(/^git\+/, '').replace(/\.git$/, '');
}

function licenseText(directory: string): string {
  const texts = readdirSync(directory)
    .filter((file) => LICENSE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(join(directory, file), 'utf8').trim());
  return texts.length > 0 ? texts.join(`\n\n${SUBRULE}\n\n`) : 'No licence file is shipped with this package; see the source link above.';
}

function render(root: string): string {
  const sections = collect(root).map(({ directory, manifest }) =>
    [
      RULE,
      `${manifest.name} ${manifest.version}`,
      `Licence: ${manifest.license ?? 'see below'}`,
      `Source: ${source(manifest)}`,
      SUBRULE,
      licenseText(directory),
    ].join('\n'),
  );
  return `${readFileSync(HEADER_FILE, 'utf8').trim()}\n\n${sections.join('\n\n')}\n`;
}

export function thirdPartyNotices(): Plugin {
  let root = process.cwd();
  return {
    name: 'third-party-notices',
    configResolved(config) {
      root = config.root;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== `/${FILE_NAME}`) {
          next();
          return;
        }
        response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        response.end(render(root));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: FILE_NAME, source: render(root) });
    },
  };
}
