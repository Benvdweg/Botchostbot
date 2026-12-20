export default {
  name: 'Sentinel',
  team: 'fabled',
  ability: 'There might be 1 extra or 1 fewer Outsider in play.',
  modifyCounts(counts, { roll }) {
    const r = roll('sentinel');
    const change = r < 1 / 3 ? -1 : r < 2 / 3 ? 0 : 1;
    if (change < 0 && counts.outsider < 1) return;
    if (change > 0 && counts.townsfolk < 1) return;
    counts.outsider += change;
    counts.townsfolk -= change;
  },
};
