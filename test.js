import { game, config, PUZZLES, FINAL_ROUND_PUZZLES, WHEEL, layout, ROUNDS, VOWEL_COST, MIN_WIN, BONUS_PRIZE } from './server.js';

let failures = 0;
const check = (label, ok) => {
  console.log(ok ? 'PASS' : 'FAIL', label);
  if (!ok) failures++;
};
const REJECT = 'INVALID_MOVE';
const random = { Shuffle: (a) => [...a].sort(() => Math.random() - 0.5) };

function newGame(n = 3) {
  const ctx = { numPlayers: n };
  const G = game.setup({ ctx, random });
  const g = {
    G,
    play: (name, id, ...a) => game.moves[name].move({ G, ctx, playerID: id, random }, ...a),
    view: (id) => game.playerView({ G, ctx, playerID: id }),
    over: () => game.endIf({ G, ctx }),
    // use a known puzzle so the checks are predictable
    puzzle: (text, cat = 'Test') => {
      G.text = text; G.cat = cat; G.rows = layout(text); G.revealed = {}; G.used = {};
    },
    // spin, make the wheel land on `value`, let the animation finish
    land: (value, id = G.turn) => {
      const r = g.play('spin', id);
      G.wheel.slot = WHEEL.indexOf(value);
      G.wheel.at = Date.now() - config.spinMs - 100;
      return r === REJECT ? r : g.play('settle', id, G.wheel.id);
    },
    cons: (id, value, letter) => { g.land(value, id); return g.play('guess', id, letter); },
  };
  return g;
}

// ---- The content ----
{
  check('there are plenty of puzzles', PUZZLES.length >= 200);
  check('every puzzle fits the board', PUZZLES.every((p) => layout(p[1]) !== null));
  check('puzzles use only safe characters', PUZZLES.every((p) => /^[A-Z0-9 '.,!?&-]+$/.test(p[1])));
  check('no puzzle is listed twice', new Set(PUZZLES.map((p) => p[1])).size === PUZZLES.length);
  check('every puzzle has a category', PUZZLES.every((p) => p[0] && p[0].length < 24));
  const F = FINAL_ROUND_PUZZLES;
  check('there are final round puzzles', Array.isArray(F) && F.length >= 1);
  check('every final round puzzle fits the board', F.every((p) => layout(p[1]) !== null));
  check('final round puzzles use only safe characters', F.every((p) => /^[A-Z0-9 '.,!?&-]+$/.test(p[1])));
  check('final round puzzles each have a category', F.every((p) => p[0] && p[0].length < 24));
  check('no final round puzzle is listed twice', new Set(F.map((p) => p[1])).size === F.length);
  check('final round puzzles are not also regular puzzles', F.every((p) => !PUZZLES.some((q) => q[1] === p[1])));
  check('there are 24 wedges, with a Bankrupt and a Lose a Turn',
    WHEEL.length === 24 && WHEEL.includes('BANKRUPT') && WHEEL.includes('LOSE'));
  const rows = layout('HOME ALONE');
  check('short puzzles sit in the middle of the board', rows[0] === '#'.repeat(12) && rows[1].includes('HOME#ALONE'));
  check('the board is 12, 14, 14, 12 wide', layout('A PIECE OF CAKE').map((r) => r.length).join() === '12,14,14,12');
}

// ---- Setup and secrecy ----
{
  const g = newGame(3);
  check('game is 2 to 4 players', game.minPlayers === 2 && game.maxPlayers === 4);
  check('player 0 starts, and is about to spin', g.G.turn === '0' && g.G.phase === 'spin' && g.G.round === 1);
  check('everyone starts with nothing', g.G.ids.every((id) => g.G.totals[id] === 0 && g.G.bank[id] === 0));
  check('a game uses 3 different regular puzzles plus one final round puzzle',
    g.G.puzzles.length === ROUNDS && new Set(g.G.puzzles).size === ROUNDS && Number.isInteger(g.G.finalPuzzle) && !!FINAL_ROUND_PUZZLES[g.G.finalPuzzle]);
  g.puzzle('ORANGE TREE');
  const text = ['0', '1', '2', null].map((id) => JSON.stringify(g.view(id)));
  check('nobody is sent the answer', text.every((t) => !t.includes('ORANGE') && !t.includes('answer')));
  check('the puzzle list is never sent', text.every((t) => !t.includes('puzzles')));
  check('hidden letters are blanks on the board', g.view('1').board.join('').replace(/[_#]/g, '') === '');
  check('the clock is sent as time left', g.view('1').left > 0 && g.view('1').left <= config.turnMs);
}

// ---- Spinning ----
{
  const g = newGame(3);
  check('only the player whose turn it is can spin', g.play('spin', '1') === REJECT && g.play('spin', null) === REJECT);
  g.play('spin', '0');
  check('spinning starts the wheel', g.G.phase === 'landed' && g.G.wheel.slot >= 0 && g.G.wheel.slot < 24);
  check('no spinning twice', g.play('spin', '0') === REJECT);
  check('the result waits for the animation', g.play('settle', '1', g.G.wheel.id) === REJECT);
  check('everyone sees the wheel', ['0', '1', null].every((id) => g.view(id).wheel.slot === g.G.wheel.slot));
  g.G.wheel.slot = WHEEL.indexOf(650);
  g.G.wheel.at = Date.now() - config.spinMs - 1;
  check('a wrong wheel id is rejected', g.play('settle', '1', 99) === REJECT);
  check('a spectator cannot settle', g.play('settle', null, g.G.wheel.id) === REJECT);
  g.play('settle', '2', g.G.wheel.id);
  check('landing on a value lets the player call a consonant', g.G.phase === 'guess' && g.G.value === 650);
}

// ---- Calling consonants ----
{
  const g = newGame(3);
  g.puzzle('HOT POTATO');
  g.land(600, '0');
  check('only the spinner calls the letter', g.play('guess', '1', 'T') === REJECT);
  check('vowels cannot be called', g.play('guess', '0', 'O') === REJECT);
  check('nonsense letters are rejected', g.play('guess', '0', 'tt') === REJECT && g.play('guess', '0', '5') === REJECT && g.play('guess', '0', 'Q9') === REJECT);
  g.play('guess', '0', 'T');
  check('each match earns the wedge value', g.G.bank['0'] === 600 * 3);
  check('the letters appear on the board', g.view('1').board.join('').split('T').length - 1 === 3);
  check('the player keeps the turn after a hit', g.G.turn === '0' && g.G.phase === 'spin');
  g.land(500, '0');
  check('a used letter cannot be called again', g.play('guess', '0', 'T') === REJECT);
  g.play('guess', '0', 'Z');
  check('a miss passes the turn on', g.G.turn === '1' && g.G.phase === 'spin' && g.G.bank['0'] === 1800);
  check('the used letters are listed for everyone', g.view('2').used.includes('T') && g.view('2').used.includes('Z'));
}

// ---- Vowels ----
{
  const g = newGame(3);
  g.puzzle('HOT POTATO');
  check('you cannot buy a vowel with no money', g.play('vowel', '0', 'O') === REJECT);
  g.G.bank['0'] = 600;
  check('only the player whose turn it is can buy', g.play('vowel', '1', 'O') === REJECT);
  check('consonants cannot be bought', g.play('vowel', '0', 'T') === REJECT);
  g.play('vowel', '0', 'O');
  check('a vowel costs the set price and shows up', g.G.bank['0'] === 600 - VOWEL_COST && g.G.revealed.O === true && g.G.turn === '0');
  g.G.bank['0'] = 600;
  g.play('vowel', '0', 'E');
  check('a wrong vowel still costs money and loses the turn', g.G.bank['0'] === 600 - VOWEL_COST && g.G.turn === '1');
  g.land(500, '1');
  check('no buying a vowel in the middle of a spin', g.play('vowel', '1', 'I') === REJECT);
}

// ---- Wheel results ----
{
  const g = newGame(3);
  g.puzzle('HOT POTATO');
  g.G.bank['0'] = 1500; g.G.totals['0'] = 4000;
  g.land('BANKRUPT', '0');
  check('bankrupt wipes the round bank and ends the turn', g.G.bank['0'] === 0 && g.G.turn === '1');
  check('bankrupt does not touch banked winnings', g.G.totals['0'] === 4000);
  g.land('LOSE', '1');
  check('lose a turn passes the turn', g.G.turn === '2' && g.G.phase === 'spin');
  g.G.bank['2'] = 800;
  g.land('LOSE', '2');
  check('lose a turn keeps the round bank', g.G.bank['2'] === 800 && g.G.turn === '0');
}

// ---- Solving ----
{
  const g = newGame(3);
  g.puzzle('ORANGE TREE');
  g.cons('0', 700, 'R');
  check('a spectator or other player cannot solve', g.play('solve', '1', 'orange tree') === REJECT && g.play('solve', null, 'x') === REJECT);
  g.play('solve', '0', 'apple tree');
  check('a wrong answer passes the turn', g.G.turn === '1' && g.G.phase === 'spin' && g.G.totals['0'] === 0);
  g.G.bank['1'] = 2500;
  g.play('solve', '1', '  orange,   TREE! ');
  check('capitals, spaces and punctuation do not matter', g.G.phase === 'roundEnd' && g.G.recap.winner === '1');
  check('the winner banks the round bank', g.G.totals['1'] === 2500);
  check('the answer is shown to everyone', ['0', '1', null].every((id) => g.view(id).recap.answer === 'ORANGE TREE'));
  check('the board is fully revealed', !g.view('0').board.join('').includes('_'));
  check('no more guessing after the round is won', g.play('spin', '1') === REJECT && g.play('solve', '1', 'x') === REJECT);
}
{
  const g = newGame(2);
  g.puzzle('ORANGE TREE');
  g.play('solve', '0', 'orange tree');
  check('a quick solve is still worth the minimum', g.G.totals['0'] === MIN_WIN);
}
{
  const g = newGame(2);
  g.puzzle('AAB');
  g.cons('0', 500, 'B');
  g.G.bank['0'] = 700; g.play('vowel', '0', 'A');
  check('revealing the last letter wins the round', g.G.phase === 'roundEnd' && g.G.recap.winner === '0');
}

// ---- The clock ----
{
  const g = newGame(3);
  check('nobody can be skipped before time is up', g.play('skipTurn', '1') === REJECT);
  g.G.deadline = Date.now() - 1;
  check('you cannot skip yourself', g.play('skipTurn', '0') === REJECT);
  check('a spectator cannot skip', g.play('skipTurn', null) === REJECT);
  g.play('skipTurn', '2');
  check('another player can skip a stalled turn', g.G.turn === '1' && g.view('1').left > 0);
}

// ---- Moving between rounds ----
{
  const g = newGame(3);
  g.play('solve', '0', g.G.text);
  check('the next round waits for the recap', g.play('nextRound', '1', 1) === REJECT);
  g.G.recap.endAt = Date.now() - config.recapMs - 1;
  check('the wrong round number is rejected', g.play('nextRound', '1', 7) === REJECT);
  g.play('nextRound', '1', 1);
  check('round 2 starts fresh with a new puzzle and a new starter',
    g.G.round === 2 && g.G.turn === '1' && g.G.phase === 'spin' && g.G.bank['0'] === 0 && Object.keys(g.G.revealed).length === 0);
  check('the winnings carry over', g.G.totals['0'] === MIN_WIN);
  check('a repeated "next round" is ignored', g.play('nextRound', '2', 1) === REJECT);
}

// ---- The bonus round ----
function toBonus(totals = { 0: 3000, 1: 9000, 2: 5000 }) {
  const g = newGame(3);
  for (let r = 1; r <= ROUNDS; r++) {
    g.play('solve', g.G.turn, g.G.text);
    g.G.recap.endAt = Date.now() - config.recapMs - 1;
    g.play('nextRound', '0', r);
  }
  return g;
}
{
  const g = toBonus();
  check('the bonus round uses a final round puzzle, not a regular one',
    FINAL_ROUND_PUZZLES.some((p) => p[1] === g.G.text) && !PUZZLES.some((p) => p[1] === g.G.text));
  check('the bonus puzzle is the one picked at the start of the game',
    g.G.text === FINAL_ROUND_PUZZLES[g.G.finalPuzzle][1] && g.G.cat === FINAL_ROUND_PUZZLES[g.G.finalPuzzle][0]);
  check('regular rounds never use a final round puzzle',
    Array.from({ length: 30 }, () => newGame(2).G.text).every((x) => !FINAL_ROUND_PUZZLES.some((p) => p[1] === x)));
  check('the bonus puzzle stays secret until it is solved or time runs out',
    !JSON.stringify(g.view('0')).includes(g.G.text) && g.view('0').board.join('').includes('_'));
  check('after three rounds the leader plays the bonus', g.G.phase === 'bonusPick' && g.G.bonus.player !== undefined);
  const best = Math.max(...g.G.ids.map((id) => g.G.totals[id]));
  check('the bonus player has the top total', g.G.totals[g.G.bonus.player] === best);
  check('R S T L N E are free', 'RSTLNE'.split('').every((l) => g.G.used[l]));
  const p = g.G.bonus.player;
  const other = g.G.ids.find((id) => id !== p);
  g.puzzle('ZIGZAG ZEBRA PARTY');
  for (const l of 'RSTLNE') { g.G.used[l] = true; g.G.revealed[l] = true; }
  check('only the bonus player can pick', g.play('bonusPick', other, 'B') === REJECT && g.play('bonusPick', null, 'B') === REJECT);
  check('free letters cannot be picked again', g.play('bonusPick', p, 'R') === REJECT);
  g.play('bonusPick', p, 'B'); g.play('bonusPick', p, 'C'); g.play('bonusPick', p, 'D');
  check('only three consonants are allowed', g.play('bonusPick', p, 'F') === REJECT && g.G.phase === 'bonusPick');
  check('only one vowel is allowed', (g.play('bonusPick', p, 'A') !== REJECT) && g.G.phase === 'bonusSolve');
  check('the clock restarts for solving', g.view(p).left > 0 && g.view(p).left <= config.bonusMs);
  check('picking is over', g.play('bonusPick', p, 'G') === REJECT);
  check('nobody else can solve', g.play('bonusSolve', other, 'zigzag zebra party') === REJECT);
  check('the bonus cannot be ended early', g.play('bonusEnd', other) === REJECT);
  const before = g.G.totals[p];
  g.play('bonusSolve', p, 'wrong answer');
  check('a wrong guess keeps the bonus going', g.G.phase === 'bonusSolve');
  g.play('bonusSolve', p, 'ZigZag, Zebra Party');
  check('solving wins the bonus prize', g.G.phase === 'gameover' && g.G.totals[p] === before + BONUS_PRIZE && g.G.bonus.won);
  const res = g.over();
  check('the game ends with the top scorer as the winner', res.winners.includes(p) && res.bonusWon === true);
}
{
  const g = toBonus();
  const p = g.G.bonus.player;
  g.puzzle('ZIGZAG ZEBRA PARTY');
  for (const l of 'RSTLNE') { g.G.used[l] = true; g.G.revealed[l] = true; }
  ['B', 'C', 'D', 'A'].forEach((l) => g.play('bonusPick', p, l));
  const before = g.G.totals[p];
  g.G.deadline = Date.now() - 1;
  check('the bonus clock can end the game', g.play('bonusEnd', g.G.ids.find((id) => id !== p)) !== REJECT && g.G.phase === 'gameover');
  check('no prize when time runs out', g.G.totals[p] === before && !g.G.bonus.won);
  check('the answer is revealed at the end', !g.view(p).board.join('').includes('_'));
  check('nothing more can be done after the game', g.play('bonusSolve', p, 'x') === REJECT);
}
{
  const g = toBonus();
  g.G.deadline = Date.now() - 1;
  g.play('bonusEnd', '1');
  check('the bonus can also end while still picking', g.G.phase === 'gameover');
}

// ---- A winner is the top total ----
{
  const g = newGame(4);
  g.G.totals = { 0: 5000, 1: 7000, 2: 7000, 3: 100 };
  g.G.phase = 'gameover'; g.G.bonus = { won: false };
  const r = g.over();
  check('ties share the win', r.winners.length === 2 && r.winners.includes('1') && r.winners.includes('2'));
}

// ---- Every player count ----
{
  const ok = [2, 3, 4].every((n) => {
    const g = newGame(n);
    let id = g.G.turn, seen = new Set();
    for (let i = 0; i < n * 2; i++) { seen.add(g.G.turn); g.land('LOSE', g.G.turn); }
    return g.G.ids.length === n && seen.size === n;
  });
  check('turns rotate through every seat, for 2, 3 and 4 players', ok);
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);