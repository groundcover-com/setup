// Bundles the CLI and its libraries into one file. `npx` ignores our lockfile, so otherwise people would get library
// versions that we never tested, and a hijacked one would run next to their cloud login.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
const { metafile } = await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/cli.js',
  bundle: true,
  platform: 'node',
  target: 'node20.18',
  format: 'esm',
  // undici uses `require`, which a module doesn't have.
  banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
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
