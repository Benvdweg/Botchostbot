// Loads all characters and scripts in the browser (the host's phone).
// The list of character files is made automatically by tools/build.js.
const TEAMS = ['townsfolk', 'outsider', 'minion', 'demon', 'fabled'];

export async function loadAll() {
  const files = await (await fetch('characters/manifest.json', { cache: 'no-cache' })).json();
  const scripts = await (await fetch('scripts.json', { cache: 'no-cache' })).json();
  const characters = {};
  await Promise.all(files.map(async (file) => {
    const mod = await import(`./characters/${file}`);
    const list = Array.isArray(mod.default) ? mod.default : [mod.default];
    for (const def of list) {
      if (!def) continue;
      def.id ??= file.replace(/\.js$/, '');
      if (!def.name || !TEAMS.includes(def.team)) throw new Error(`Bad character file: ${file}`);
      characters[def.id] = def;
    }
  }));
  return { characters, scripts };
}
