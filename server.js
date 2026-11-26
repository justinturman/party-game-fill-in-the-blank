import { PUZZLES, FINAL_ROUND_PUZZLES, WHEEL, layout } from './bank.js';

export { PUZZLES, FINAL_ROUND_PUZZLES, WHEEL, layout };

const INVALID = 'INVALID_MOVE';

// Timings (tests shorten these)
export const config = {
  spinMs: 4800, // the wheel animation; the result is applied after this
  recapMs: 8000, // how long a solved puzzle is shown
  turnMs: 45000, // a player who stalls this long can be skipped
  bonusMs: 25000, // bonus round: time to solve
};

export const ROUNDS = 3;
export const VOWEL_COST = 250;
export const MIN_WIN = 1000; // a solved round is worth at least this
export const BONUS_PRIZE = 10000;

const VOWELS = 'AEIOU';
const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ';
const FREE = 'RSTLNE'; // given in the bonus round

// ---------- helpers ----------
const norm = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const lettersIn = (text) => [...new Set(text.match(/[A-Z]/g) || [])];
const count = (text, l) => (text.match(new RegExp(l, 'g')) || []).length;
const isSeat = (G, id) => typeof id === 'string' && G.ids.includes(id);
const money = (n) => '$' + n.toLocaleString('en-US');
const clock = (G, ms) => { G.deadline = Date.now() + ms; };
const say = (G, who, t) => { G.log = [...G.log, { who, t }].slice(-6); };
const allRevealed = (G) => lettersIn(G.text).every((l) => G.revealed[l]);

function nextTurn(G) {
  G.turn = G.ids[(G.ids.indexOf(G.turn) + 1) % G.ids.length];
  G.phase = 'spin';
  G.value = 0;
  clock(G, config.turnMs);
}

function loadPuzzle(G, [cat, text]) {
  G.cat = cat;
  G.text = text;
  G.rows = layout(text);
  G.revealed = {};
  G.used = {};
  G.log = [];
}

function startRound(G, r) {
  G.round = r;
  loadPuzzle(G, PUZZLES[G.puzzles[r - 1]]);
  G.ids.forEach((id) => { G.bank[id] = 0; });
  G.turn = G.ids[(r - 1) % G.ids.length]; // a different player starts each round
  G.phase = 'spin';
  G.value = 0;
  G.recap = null;
  G.wheel = null;
  clock(G, config.turnMs);
}

function winRound(G, id) {
  lettersIn(G.text).forEach((l) => { G.revealed[l] = true; });
  const won = G.bank[id];
  const award = Math.max(won, MIN_WIN);
  G.totals[id] += award;
  G.recap = { winner: id, award, answer: G.text, round: G.round, endAt: Date.now() };
  G.phase = 'roundEnd';
  say(G, id, `solved it! +${money(award)}`);
}

function startBonus(G) {
  const best = Math.max(...G.ids.map((id) => G.totals[id]));
  G.bonus = { player: G.ids.find((id) => G.totals[id] === best), picks: [], won: false };
  loadPuzzle(G, FINAL_ROUND_PUZZLES[G.finalPuzzle]); // the bonus round has its own puzzle list
  for (const l of FREE) { G.used[l] = true; G.revealed[l] = true; }
  G.recap = null;
  G.wheel = null;
  G.phase = 'bonusPick';
  clock(G, config.turnMs);
  say(G, G.bonus.player, 'plays the bonus round!');
}

function finish(G) {
  lettersIn(G.text).forEach((l) => { G.revealed[l] = true; });
  G.phase = 'gameover';
}

// ---------- the game ----------
export const game = {
  name: 'fill-in-the-blank',
  minPlayers: 2,
  maxPlayers: 4,

  setup: ({ ctx, random }) => {
    const ids = Array.from({ length: ctx.numPlayers }, (_, i) => String(i));
    const G = {
      ids,
      puzzles: random.Shuffle(PUZZLES.map((_, i) => i)).slice(0, ROUNDS),
      finalPuzzle: random.Shuffle(FINAL_ROUND_PUZZLES.map((_, i) => i))[0],
      totals: Object.fromEntries(ids.map((id) => [id, 0])),
      bank: {},
      round: 1,
      mv: 0, // counts accepted moves, so phones can tell theirs got through
      spins: 0,
      bonus: null,
    };
    startRound(G, 1);
    return G;
  },

  turn: { activePlayers: { all: null } },

  moves: {
    // Spin the wheel. The slot is picked here, by the server.
    spin: {
      client: false,
      move: ({ G, random, playerID }) => {
        if (G.phase !== 'spin' || playerID !== G.turn) return INVALID;
        G.spins += 1;
        G.wheel = { id: G.spins, slot: random.Shuffle(WHEEL.map((_, i) => i))[0], at: Date.now() };
        G.phase = 'landed';
        G.mv += 1;
      },
    },

    // Once the wheel has stopped, apply what it landed on. Anyone can
    // do this, so a slow or missing player never stalls the table.
    settle: {
      client: false,
      move: ({ G, playerID }, id) => {
        if (G.phase !== 'landed' || !isSeat(G, playerID) || id !== G.wheel.id) return INVALID;
        if (Date.now() - G.wheel.at < config.spinMs) return INVALID;
        const v = WHEEL[G.wheel.slot];
        if (typeof v === 'number') {
          G.value = v;
          G.phase = 'guess';
          clock(G, config.turnMs);
        } else if (v === 'BANKRUPT') {
          say(G, G.turn, 'went BANKRUPT!');
          G.bank[G.turn] = 0;
          nextTurn(G);
        } else {
          say(G, G.turn, 'lost a turn.');
          nextTurn(G);
        }
        G.mv += 1;
      },
    },

    // Call a consonant after landing on a dollar amount
    guess: {
      client: false,
      move: ({ G, playerID }, letter) => {
        if (G.phase !== 'guess' || playerID !== G.turn) return INVALID;
        if (typeof letter !== 'string' || letter.length !== 1 || !CONSONANTS.includes(letter) || G.used[letter]) return INVALID;
        G.used[letter] = true;
        const c = count(G.text, letter);
        G.mv += 1;
        if (c === 0) {
          say(G, playerID, `called ${letter}. None!`);
          nextTurn(G);
          return;
        }
        G.revealed[letter] = true;
        G.bank[playerID] += G.value * c;
        say(G, playerID, `called ${letter}: ${c} found, +${money(G.value * c)}`);
        if (allRevealed(G)) { winRound(G, playerID); return; }
        G.phase = 'spin';
        G.value = 0;
        clock(G, config.turnMs);
      },
    },

    // Buy a vowel instead of spinning
    vowel: {
      client: false,
      move: ({ G, playerID }, letter) => {
        if (G.phase !== 'spin' || playerID !== G.turn) return INVALID;
        if (typeof letter !== 'string' || letter.length !== 1 || !VOWELS.includes(letter) || G.used[letter]) return INVALID;
        if (G.bank[playerID] < VOWEL_COST) return INVALID;
        G.used[letter] = true;
        G.bank[playerID] -= VOWEL_COST;
        const c = count(G.text, letter);
        G.mv += 1;
        if (c === 0) {
          say(G, playerID, `bought ${letter}. None!`);
          nextTurn(G);
          return;
        }
        G.revealed[letter] = true;
        say(G, playerID, `bought ${letter}: ${c} found`);
        if (allRevealed(G)) { winRound(G, playerID); return; }
        clock(G, config.turnMs);
      },
    },

    // Try to solve the puzzle (instead of spinning)
    solve: {
      client: false,
      move: ({ G, playerID }, text) => {
        if (G.phase !== 'spin' || playerID !== G.turn) return INVALID;
        if (typeof text !== 'string' || text.length > 80) return INVALID;
        G.mv += 1;
        if (norm(text) === norm(G.text)) { winRound(G, playerID); return; }
        say(G, playerID, 'tried to solve it. Not quite!');
        nextTurn(G);
      },
    },

    // Anyone can skip a player who has run out the clock
    skipTurn: {
      client: false,
      move: ({ G, playerID }) => {
        if (G.phase !== 'spin' && G.phase !== 'guess') return INVALID;
        if (!isSeat(G, playerID) || playerID === G.turn) return INVALID;
        if (Date.now() < G.deadline) return INVALID;
        say(G, G.turn, 'ran out of time.');
        nextTurn(G);
        G.mv += 1;
      },
    },

    // Move on from a solved puzzle
    nextRound: {
      client: false,
      move: ({ G, playerID }, round) => {
        if (G.phase !== 'roundEnd' || !isSeat(G, playerID) || round !== G.round) return INVALID;
        if (Date.now() - G.recap.endAt < config.recapMs) return INVALID;
        if (G.round < ROUNDS) startRound(G, G.round + 1);
        else startBonus(G);
        G.mv += 1;
      },
    },

    // Bonus round: the leader picks 3 more consonants and 1 vowel
    bonusPick: {
      client: false,
      move: ({ G, playerID }, letter) => {
        if (G.phase !== 'bonusPick' || playerID !== G.bonus.player) return INVALID;
        if (typeof letter !== 'string' || letter.length !== 1 || !/[A-Z]/.test(letter) || G.used[letter]) return INVALID;
        const vowel = VOWELS.includes(letter);
        const vowels = G.bonus.picks.filter((l) => VOWELS.includes(l)).length;
        if (vowel ? vowels >= 1 : G.bonus.picks.length - vowels >= 3) return INVALID;
        G.used[letter] = true;
        G.revealed[letter] = true;
        G.bonus.picks = [...G.bonus.picks, letter];
        G.mv += 1;
        if (G.bonus.picks.length === 4) {
          if (allRevealed(G)) {
            G.totals[G.bonus.player] += BONUS_PRIZE;
            G.bonus.won = true;
            say(G, G.bonus.player, `won the ${money(BONUS_PRIZE)} bonus!`);
            finish(G);
            return;
          }
          G.phase = 'bonusSolve';
          clock(G, config.bonusMs);
        }
      },
    },

    bonusSolve: {
      client: false,
      move: ({ G, playerID }, text) => {
        if (G.phase !== 'bonusSolve' || playerID !== G.bonus.player) return INVALID;
        if (typeof text !== 'string' || text.length > 80) return INVALID;
        if (Date.now() > G.deadline + 2000) return INVALID; // a little grace for slow connections
        G.mv += 1;
        if (norm(text) === norm(G.text)) {
          G.totals[playerID] += BONUS_PRIZE;
          G.bonus.won = true;
          say(G, playerID, `won the ${money(BONUS_PRIZE)} bonus!`);
          finish(G);
        } else {
          say(G, playerID, 'guessed wrong. Keep trying!');
        }
      },
    },

    // Anyone can end the bonus round once the clock has run out
    bonusEnd: {
      client: false,
      move: ({ G, playerID }) => {
        if ((G.phase !== 'bonusPick' && G.phase !== 'bonusSolve') || !isSeat(G, playerID)) return INVALID;
        if (Date.now() < G.deadline) return INVALID;
        say(G, G.bonus.player, 'ran out of time.');
        finish(G);
        G.mv += 1;
      },
    },
  },

  endIf: ({ G }) => {
    if (G.phase !== 'gameover') return undefined;
    const best = Math.max(...G.ids.map((id) => G.totals[id]));
    return { winners: G.ids.filter((id) => G.totals[id] === best), totals: G.totals, bonusWon: G.bonus.won };
  },

  // The puzzle's answer is never sent while it is still hidden. Only the
  // board, with unrevealed letters blanked out.
  playerView: ({ G, playerID }) => {
    const live = ['spin', 'guess', 'bonusPick', 'bonusSolve'].includes(G.phase);
    const elapsed = G.wheel ? Date.now() - G.wheel.at : 0;
    return {
      phase: G.phase,
      you: playerID === undefined ? null : playerID,
      ids: G.ids,
      round: G.round,
      rounds: ROUNDS,
      cat: G.cat,
      board: G.rows.map((row) =>
        [...row].map((ch) => (/[A-Z]/.test(ch) && !G.revealed[ch] ? '_' : ch)).join('')),
      turn: G.turn,
      totals: G.totals,
      bank: G.bank,
      value: G.value,
      used: Object.keys(G.used),
      vowelCost: VOWEL_COST,
      left: live ? Math.max(0, G.deadline - Date.now()) : null,
      log: G.log,
      slots: WHEEL,
      wheel: G.wheel ? { id: G.wheel.id, slot: G.wheel.slot, elapsed, total: config.spinMs } : null,
      mv: G.mv,
      recap: G.recap
        ? { winner: G.recap.winner, award: G.recap.award, answer: G.recap.answer, round: G.recap.round,
            elapsed: Date.now() - G.recap.endAt, total: config.recapMs }
        : null,
      bonus: G.bonus
        ? { player: G.bonus.player, picks: G.bonus.picks, won: G.bonus.won, prize: BONUS_PRIZE, free: FREE }
        : null,
    };
  },
};