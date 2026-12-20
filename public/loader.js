// Loads all characters and scripts in the browser (the host's phone).
// The list of character files is made automatically by tools/build.js.
import { registerCharacters } from './engine/register.js';

export async function loadAll() {
  const files = await (await fetch('characters/manifest.json', { cache: 'no-cache' })).json();
  const scripts = await (await fetch('scripts.json', { cache: 'no-cache' })).json();
  const mods = await Promise.all(files.map((file) => import(`./characters/${file}`)));
  const characters = {};
  files.forEach((file, i) => registerCharacters(characters, mods[i], file));
  return { characters, scripts };
}
