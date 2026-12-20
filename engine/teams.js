import { GameError } from './errors.js';

// How many of each team are in play for a given number of players.
// 3 and 4 players are only meant for testing.
export const TEAM_COUNTS = {
  3: { townsfolk: 2, outsider: 0, minion: 0, demon: 1 },
  4: { townsfolk: 2, outsider: 0, minion: 1, demon: 1 },
  5: { townsfolk: 3, outsider: 0, minion: 1, demon: 1 },
  6: { townsfolk: 3, outsider: 1, minion: 1, demon: 1 },
  7: { townsfolk: 5, outsider: 0, minion: 1, demon: 1 },
  8: { townsfolk: 5, outsider: 1, minion: 1, demon: 1 },
  9: { townsfolk: 5, outsider: 2, minion: 1, demon: 1 },
  10: { townsfolk: 7, outsider: 0, minion: 2, demon: 1 },
  11: { townsfolk: 7, outsider: 1, minion: 2, demon: 1 },
  12: { townsfolk: 7, outsider: 2, minion: 2, demon: 1 },
  13: { townsfolk: 9, outsider: 0, minion: 3, demon: 1 },
  14: { townsfolk: 9, outsider: 1, minion: 3, demon: 1 },
  15: { townsfolk: 9, outsider: 2, minion: 3, demon: 1 },
};

export const TEAMS = ['townsfolk', 'outsider', 'minion', 'demon'];
export const GOOD_TEAMS = ['townsfolk', 'outsider'];
export const EVIL_TEAMS = ['minion', 'demon'];

export function alignmentOfTeam(team) {
  return EVIL_TEAMS.includes(team) ? 'evil' : 'good';
}

export function countsFor(playerCount) {
  const n = Math.min(playerCount, 15);
  const c = TEAM_COUNTS[n];
  if (!c) throw new GameError(`Need at least 3 players (have ${playerCount}).`);
  // Above 15 players, extra players become townsfolk.
  return { ...c, townsfolk: c.townsfolk + Math.max(0, playerCount - 15) };
}
