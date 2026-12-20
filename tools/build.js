// Builds the static site into _site/ (what GitHub Pages serves).
// Also checks every character file, so mistakes show up here instead of mid-game.
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadCharacters } from './load-characters.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, '_site');

/** The git commit being built (short), with '*' if there are uncommitted changes; '' without git. */
function commit() {
  const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  try {
    return git('rev-parse --short HEAD') + (git('status --porcelain') ? '*' : '');
  } catch {
    return process.env.GITHUB_SHA?.slice(0, 7) ?? '';
  }
}

export async function build() {
  const characters = await loadCharacters();
  const scripts = [];
  for (const f of (await readdir(path.join(root, 'scripts'))).filter((x) => x.endsWith('.json')).sort()) {
    const s = JSON.parse(await readFile(path.join(root, 'scripts', f), 'utf8'));
    const missing = s.characters.filter((id) => !characters[id]);
    if (missing.length) console.warn(`⚠️  scripts/${f}: unknown characters ${missing.join(', ')}`);
    scripts.push({ id: path.basename(f, '.json'), name: s.name ?? f, characters: s.characters.filter((id) => characters[id]) });
  }

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(path.join(root, 'public'), out, { recursive: true });
  await cp(path.join(root, 'engine'), path.join(out, 'engine'), { recursive: true });
  await cp(path.join(root, 'characters'), path.join(out, 'characters'), { recursive: true });
  const files = (await readdir(path.join(root, 'characters'))).filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort();
  await writeFile(path.join(out, 'characters', 'manifest.json'), JSON.stringify(files));
  await writeFile(path.join(out, 'scripts.json'), JSON.stringify(scripts));
  await writeFile(path.join(out, '.nojekyll'), '');
  // Stamp the version into the code, so the page shows which build it is running (and a stale cached page shows the old one).
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const stamp = { version, commit: commit(), built: new Date().toISOString() };
  await writeFile(path.join(out, 'version.js'), `export const VERSION = ${JSON.stringify(stamp)};
`);
  console.log(`Built _site/ with ${Object.keys(characters).length} characters and ${scripts.length} script(s).`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await build();
