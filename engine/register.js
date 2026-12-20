// Checks a character file and adds its characters. Shared by the browser loader
// (public/loader.js) and the Node loader (tools/load-characters.js).
export const CHARACTER_TEAMS = ['townsfolk', 'outsider', 'minion', 'demon', 'fabled'];

/** mod: the imported module; file: its file name. Throws on a broken file. */
export function registerCharacters(characters, mod, file) {
  const list = Array.isArray(mod.default) ? mod.default : [mod.default];
  for (const def of list) {
    if (!def) continue;
    def.id ??= file.replace(/\.js$/, '');
    if (!def.name) throw new Error(`${file}: character needs a name`);
    if (!CHARACTER_TEAMS.includes(def.team)) throw new Error(`${file}: team must be one of ${CHARACTER_TEAMS.join(', ')}`);
    if (characters[def.id]) throw new Error(`${file}: duplicate character id "${def.id}"`);
    characters[def.id] = def;
  }
}
