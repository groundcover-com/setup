// Bundles the CLI and its libraries into one file. `npx` ignores our lockfile, so otherwise people would get library
// versions that we never tested, and a hijacked one would run next to their cloud login.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const { engines } = JSON.parse(await readFile('package.json', 'utf8'));
const oldestNode = engines.node.replace('>=', '');

await rm('dist', { recursive: true, force: true });
const { metafile } = await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  platform: 'node',
  target: `node${oldestNode}`,
  format: 'esm',
  // undici uses `require`, which a module doesn't have. And `npx` only warns about an older Node, where undici crashes.
  banner: {
    js: `import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
if (process.versions.node.localeCompare('${oldestNode}', 'en', { numeric: true }) < 0) {
  console.error('This needs Node ${oldestNode} or newer, and this is Node ' + process.versions.node + '. Update Node, then run the same command again.');
  process.exit(1);
}`,
  },
  metafile: true,
});

// Their licenses ask to come along with every copy.
const libraries = new Set(Object.keys(metafile.inputs).flatMap((file) => file.match(/.*node_modules\/(@[^/]+\/)?[^/]+/)?.[0] ?? []));
const licenses = await Promise.all(
  [...libraries].sort().map(async (folder) => {
    const { name, version } = JSON.parse(await readFile(`${folder}/package.json`, 'utf8'));
    return `${name} ${version}\n\n${(await readFile(`${folder}/LICENSE`, 'utf8')).trim()}\n`;
  }),
);
await writeFile('dist/THIRD-PARTY-LICENSES.txt', licenses.join('\n---\n\n'));
