// Node-side loader for characters/ (used by tests and the build).
// In the browser, public/loader.js does the same using characters/manifest.json.
import { readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { registerCharacters } from '../engine/register.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'characters');

export async function loadCharacters(folder = dir) {
  const files = (await readdir(folder)).filter((f) => f.endsWith('.js') && !f.startsWith('_')).sort();
  const characters = {};
  for (const file of files) registerCharacters(characters, await import(pathToFileURL(path.join(folder, file)).href), file);
  return characters;
}
