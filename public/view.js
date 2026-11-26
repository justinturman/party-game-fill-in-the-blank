(function () {
  const root = document.getElementById('root');

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n).toLocaleString('en-US');
  const send = (name, ...args) => parent.postMessage({ type: 'move', name, args }, '*');
  const $ = (id) => document.getElementById(id);
  const put = (el, html) => { if (el && el.__h !== html) { el.__h = html; el.innerHTML = html; } };
  const nm = (names, id) => esc((names && names[id]) || 'Player ' + (Number(id) + 1));

  let last = null; // latest message from the platform
  let rx = 0; // when it arrived
  let myID = null;
  let layoutKey = null;
  let intent = null; // a move we keep re-sending until the server's state shows it landed
  let nudgeAt = 0;
  const ui = { mode: null }; // 'vowel' | 'solve'
  const started = {}; // 'w<id>' / 'r<round>' -> local start time of that animation or recap

  // ---------- clocks ----------
  function track(S) {
    if (S.wheel && started['w' + S.wheel.id] === undefined) started['w' + S.wheel.id] = Date.now() - S.wheel.elapsed;
    if (S.recap && started['r' + S.recap.round] === undefined) started['r' + S.recap.round] = Date.now() - S.recap.elapsed;
  }
  const wheelAge = (S) => (S.wheel ? Date.now() - started['w' + S.wheel.id] : 0);
  const wheelDone = (S) => !!S.wheel && wheelAge(S) >= S.wheel.total;
  const remaining = (S) => (S.left == null ? null : S.left - (Date.now() - rx));

  // ---------- shared pieces ----------
  function boardHTML(S) {
    return `<div class="board">${S.board.map((r) => `<div class="brow">${[...r].map((c) =>
      c === '#' ? '<i class="t off"></i>'
        : c === '_' ? '<i class="t hid"></i>'
          : /[A-Z0-9]/.test(c) ? `<i class="t on">${esc(c)}</i>`
            : `<i class="t pun">${esc(c)}</i>`).join('')}</div>`).join('')}</div>`;
  }

  function chipsHTML(S, names) {
    const bonus = S.phase.startsWith('bonus') || S.phase === 'gameover';
    return `<div class="chips">${S.ids.map((id) => `<div class="chip${id === S.turn && !bonus && S.phase !== 'roundEnd' ? ' turn' : ''}${bonus && S.bonus && id === S.bonus.player ? ' turn' : ''}${id === myID ? ' me' : ''}">
      <b>${nm(names, id)}</b>
      <span class="rb">${money(bonus ? S.totals[id] : S.bank[id])}</span>
      <small>${bonus ? 'total' : 'total ' + money(S.totals[id])}</small></div>`).join('')}</div>`;
  }

  function headerHTML(S) {
    const bonus = S.phase.startsWith('bonus') || (S.phase === 'gameover' && S.bonus);
    return `<div class="hdr"><span>${bonus ? '⭐ BONUS ROUND' : `Round ${S.round} of ${S.rounds}`}</span>
      <span class="cat">${esc(S.cat)}</span><span class="clk"></span></div>`;
  }

  function promptHTML(S, names) {
    const t = nm(names, S.turn);
    const bp = S.bonus ? nm(names, S.bonus.player) : '';
    let main = '';
    switch (S.phase) {
      case 'spin': main = `🎯 <b>${t}</b>: spin, buy a vowel, or solve!`; break;
      case 'landed': {
        if (!wheelDone(S)) { main = `🎡 <b>${t}</b> spins the wheel…`; break; }
        const v = S.slots[S.wheel.slot];
        main = v === 'BANKRUPT' ? `💥 <b>BANKRUPT!</b> ${t} loses the round bank`
          : v === 'LOSE' ? `⏭️ <b>Lose a turn</b>, ${t}`
            : `<b>${money(v)}</b> a letter! ${t}, call a consonant`;
        break;
      }
      case 'guess': main = `<b>${t}</b> landed on <b>${money(S.value)}</b>. Call a consonant!`; break;
      case 'roundEnd': main = `🎉 <b>${nm(names, S.recap.winner)}</b> solved it: <b>${esc(S.recap.answer)}</b> <span class="gold">+${money(S.recap.award)}</span>`; break;
      case 'bonusPick': main = `⭐ <b>${bp}</b> picks 3 consonants and a vowel. (${esc(S.bonus.free.split('').join(' '))} are free.)`; break;
      case 'bonusSolve': main = `⭐ <b>${bp}</b>, solve it before time runs out!`; break;
      default: main = '';
    }
    const l = S.log[S.log.length - 1];
    const lastLine = l && S.phase !== 'roundEnd' ? `<div class="last">${nm(names, l.who)} ${esc(l.t)}</div>` : '';
    return `<div class="main">${main}</div>${lastLine}`;
  }

  function overHTML(S, names) {
    const order = [...S.ids].sort((a, b) => S.totals[b] - S.totals[a]);
    const top = S.totals[order[0]];
    const winners = order.filter((id) => S.totals[id] === top);
    return `<div class="win"><h1>🏆 ${winners.map((id) => nm(names, id)).join(' & ')} ${winners.length > 1 ? 'tie!' : 'wins!'}</h1>
      <p>${S.bonus && S.bonus.won ? `⭐ <b>${nm(names, S.bonus.player)}</b> cracked the bonus round for ${money(S.bonus.prize)}!`
        : '⭐ The bonus puzzle got away this time.'}</p>
      <p class="dim">The bonus answer: ${esc(S.board.map((r) => r.replace(/#/g, ' ').trim()).filter(Boolean).join(' '))}</p>
      <div class="standings">${order.map((id) => `<div class="standing${S.totals[id] === top ? ' first' : ''}">
        <span>${S.totals[id] === top ? '👑 ' : ''}${nm(names, id)}</span><b>${money(S.totals[id])}</b></div>`).join('')}</div></div>`;
  }

  // ====================================================
  //  TV
  // ====================================================
  function wheelSVG(slots) {
    const n = slots.length, step = 360 / n, R = 140;
    const pt = (r, a) => { const d = (a * Math.PI) / 180; return [(r * Math.sin(d)).toFixed(2), (-r * Math.cos(d)).toFixed(2)]; };
    const pal = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa'];
    let w = '';
    slots.forEach((v, i) => {
      const [x0, y0] = pt(R, i * step), [x1, y1] = pt(R, (i + 1) * step);
      const dark = v === 'BANKRUPT', white = v === 'LOSE';
      const fill = dark ? '#111' : white ? '#eceff1' : pal[i % pal.length];
      const ink = dark ? '#fff' : white ? '#111' : (fill === '#fdd835' ? '#111' : '#fff');
      const label = dark ? 'BANKRUPT' : white ? 'LOSE A TURN' : money(v);
      w += `<path d="M0 0L${x0} ${y0}A${R} ${R} 0 0 1 ${x1} ${y1}Z" fill="${fill}" stroke="#fff" stroke-width="1.2"/>`;
      w += `<text transform="rotate(${i * step + step / 2}) translate(0 ${-R + 8}) rotate(-90)" text-anchor="end" dy="0.35em"
        font-family="sans-serif" font-weight="bold" font-size="${dark || white ? 8 : 11}" fill="${ink}">${label}</text>`;
    });
    return `<svg viewBox="-158 -158 316 316">
      <circle r="150" fill="#222" stroke="#ffd54f" stroke-width="5"/>
      <g id="wr">${w}</g>
      <circle r="16" fill="#ffd54f" stroke="#111" stroke-width="3"/>
      <path d="M-11 -160 L11 -160 L0 -132 Z" fill="#ffd54f" stroke="#111" stroke-width="2.5"/></svg>`;
  }

  function buildTV(S) {
    root.innerHTML = `<div id="th"></div><div id="tb"></div>
      <div class="tvmid"><div id="wheelwrap">${wheelSVG(S.slots)}</div>
      <div class="tvside"><div id="ts"></div><div id="tp" class="ticker"></div></div></div>`;
  }

  function renderTV(msg) {
    const S = msg.state.G, names = msg.names;
    if (S.phase === 'gameover') {
      if (layoutKey !== 'over') { layoutKey = 'over'; root.innerHTML = ''; root.__h = null; }
      put(root, headerHTML(S).replace('<span class="clk"></span>', '') + boardHTML(S) + overHTML(S, names));
      return;
    }
    if (layoutKey !== 'tv') { layoutKey = 'tv'; buildTV(S); }
    put($('th'), headerHTML(S));
    put($('tb'), boardHTML(S));
    put($('ts'), chipsHTML(S, names));
    put($('tp'), promptHTML(S, names));
  }

  // The wheel keeps turning toward its target between updates
  let angle = 0;
  const anim = {};
  function frame() {
    requestAnimationFrame(frame);
    if (!last || last.view !== 'public' || layoutKey !== 'tv' || !$('wr')) return;
    const S = last.state.G;
    if (S.wheel && started['w' + S.wheel.id] !== undefined) {
      const id = S.wheel.id;
      if (!anim[id]) {
        const target = -(S.wheel.slot + 0.5) * (360 / S.slots.length);
        const delta = (((target - angle) % 360) + 360) % 360;
        anim[id] = { from: angle, to: angle + 360 * 5 + delta };
      }
      const u = Math.min(1, Math.max(0, wheelAge(S) / S.wheel.total));
      angle = anim[id].from + (anim[id].to - anim[id].from) * (1 - Math.pow(1 - u, 3));
    }
    $('wr').setAttribute('transform', `rotate(${angle.toFixed(2)})`);
    // the result text appears when the wheel stops
    if (S.phase === 'landed') put($('tp'), promptHTML(S, last.names));
  }

  // ====================================================
  //  Phones
  // ====================================================
  const keys = (letters, S, act, off) => `<div class="keys">${[...letters].map((l) => {
    const used = S.used.includes(l) || (off && off(l));
    return `<button class="key${used ? ' used' : ''}" data-a="${act}" data-l="${l}" ${used ? 'disabled' : ''}>${l}</button>`;
  }).join('')}</div>`;

  function solveHTML(bonus) {
    return `<div class="actions"><p>${bonus ? 'Type the answer!' : 'Type your answer:'}</p>
      <input id="solveinp" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="80">
      <button class="big" data-a="${bonus ? 'bsolvego' : 'solvego'}">Submit</button>
      ${bonus ? '' : '<button class="secondary" data-a="back">Back</button>'}</div>`;
  }

  function ctlHTML(S, names) {
    if (S.phase === 'roundEnd' || S.phase === 'gameover') return '';
    const bonus = S.phase === 'bonusPick' || S.phase === 'bonusSolve';
    const mine = bonus ? S.bonus.player === myID : S.turn === myID;
    if (!mine) return `<p class="waiting">Waiting for <b>${nm(names, bonus ? S.bonus.player : S.turn)}</b>…</p>`;
    switch (S.phase) {
      case 'spin':
        if (ui.mode === 'vowel') {
          return `<p>Buy a vowel for ${money(S.vowelCost)}:</p>${keys('AEIOU', S, 'vowel')}
            <button class="secondary" data-a="back">Back</button>`;
        }
        return `<div class="actions"><button class="big" data-a="spin">🎡 SPIN THE WHEEL</button>
          <button data-a="vmode" ${S.bank[myID] >= S.vowelCost ? '' : 'disabled'}>Buy a vowel (${money(S.vowelCost)})</button>
          <button class="secondary" data-a="smode">Solve the puzzle</button></div>`;
      case 'landed':
        return `<p class="waiting">${wheelDone(S) ? promptHTML(S, names).split('<div class="last">')[0] : '🎡 Spinning…'}</p>`;
      case 'guess':
        return `<p>You landed on <b class="gold">${money(S.value)}</b>. Pick a consonant:</p>
          ${keys('BCDFGHJKLMNPQRSTVWXYZ', S, 'guess')}`;
      case 'bonusPick': {
        const vowels = S.bonus.picks.filter((l) => 'AEIOU'.includes(l)).length;
        const cons = S.bonus.picks.length - vowels;
        return `<p>Pick <b class="gold">${3 - cons}</b> more consonant${3 - cons === 1 ? '' : 's'} and <b class="gold">${1 - vowels}</b> vowel:</p>
          ${keys('BCDFGHJKLMNPQRSTVWXYZ', S, 'bpick', () => cons >= 3)}${keys('AEIOU', S, 'bpick', () => vowels >= 1)}`;
      }
      default: return '';
    }
  }

  function renderPhone(msg) {
    const S = msg.state.G, names = msg.names;
    if (layoutKey !== 'phone') {
      layoutKey = 'phone';
      root.innerHTML = '<div id="pt"></div><div id="ctl" class="ctl"></div>';
    }
    if (!(S.phase === 'spin' && S.turn === myID)) ui.mode = null;
    if (S.phase === 'gameover') {
      put($('pt'), overHTML(S, names) + boardHTML(S));
      $('ctl').innerHTML = ''; $('ctl').__h = null; $('ctl').dataset.k = '';
      return;
    }
    put($('pt'), headerHTML(S) + boardHTML(S) + chipsHTML(S, names) + `<div class="ticker">${promptHTML(S, names)}</div>`);

    // keep the answer box alive while someone is typing in it
    const ctl = $('ctl');
    const bonusSolving = S.phase === 'bonusSolve' && S.bonus.player === myID;
    if (bonusSolving || ui.mode === 'solve') {
      if (ctl.dataset.k !== 'solve') {
        ctl.dataset.k = 'solve'; ctl.__h = null;
        ctl.innerHTML = solveHTML(bonusSolving);
        setTimeout(() => { const i = $('solveinp'); if (i) i.focus(); }, 50);
      }
      return;
    }
    ctl.dataset.k = '';
    put(ctl, ctlHTML(S, names));
  }

  // ---------- sending moves (and re-sending until the server's state shows it landed) ----------
  function want(name, args) {
    intent = { name, args, mv: last.state.G.mv, at: 0, tries: 0 };
    pump();
  }
  function pump() {
    if (!intent || !last) return;
    const S = last.state.G;
    if (S.mv !== intent.mv || S.phase === 'gameover' || intent.tries >= 6) { intent = null; return; }
    if (Date.now() - intent.at >= 900) { intent.at = Date.now(); intent.tries++; send(intent.name, ...intent.args); }
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || !last || last.view !== 'player') return;
    const a = b.dataset.a, l = b.dataset.l;
    const text = () => ($('solveinp') ? $('solveinp').value : '');
    if (a === 'spin') want('spin', []);
    else if (a === 'vmode') { ui.mode = 'vowel'; render(last); }
    else if (a === 'smode') { ui.mode = 'solve'; render(last); }
    else if (a === 'back') { ui.mode = null; render(last); }
    else if (a === 'guess') want('guess', [l]);
    else if (a === 'vowel') { ui.mode = null; want('vowel', [l]); }
    else if (a === 'bpick') want('bonusPick', [l]);
    else if (a === 'solvego' && text().trim()) { const t = text(); ui.mode = null; want('solve', [t]); render(last); }
    else if (a === 'bsolvego' && text().trim()) { want('bonusSolve', [text()]); const i = $('solveinp'); if (i) i.select(); }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target || e.target.id !== 'solveinp') return;
    const btn = root.querySelector('[data-a="solvego"],[data-a="bsolvego"]');
    if (btn) btn.click();
  });

  // ====================================================
  //  Main
  // ====================================================
  function render(msg) {
    last = msg;
    rx = msg.__rx || rx;
    const S = msg.state.G;
    track(S);
    pump();
    if (msg.view === 'player') { myID = msg.playerID; renderPhone(msg); } else renderTV(msg);
  }

  window.addEventListener('message', (e) => {
    if (e.source !== parent) return;
    const msg = e.data;
    if (msg && msg.type === 'state' && msg.state && msg.state.G) { msg.__rx = Date.now(); render(msg); }
  });

  // the clock in the corner
  setInterval(() => {
    if (!last) return;
    const r = remaining(last.state.G);
    document.querySelectorAll('.clk').forEach((el) => {
      el.textContent = r == null ? '' : '⏱ ' + Math.max(0, Math.ceil(r / 1000));
      el.classList.toggle('low', r != null && r < 10000);
    });
  }, 250);

  // Nudges: the server only moves on when a phone asks it to
  setInterval(() => {
    if (!last || last.view !== 'player') return;
    const S = last.state.G;
    pump();
    if (S.phase === 'landed') renderPhone(last);
    if (S.phase === 'gameover' || Date.now() < nudgeAt) return;
    const slot = Math.max(0, S.ids.indexOf(myID)) * 400;
    const r = remaining(S);
    let go = null;
    if (S.phase === 'landed' && S.wheel && wheelAge(S) >= S.wheel.total + 300 + slot) go = ['settle', S.wheel.id];
    else if (S.phase === 'roundEnd' && S.recap && Date.now() - started['r' + S.recap.round] >= S.recap.total + slot) go = ['nextRound', S.recap.round];
    else if ((S.phase === 'spin' || S.phase === 'guess') && myID !== S.turn && r !== null && r <= -slot) go = ['skipTurn'];
    else if ((S.phase === 'bonusPick' || S.phase === 'bonusSolve') && r !== null && r <= -slot - 2500) go = ['bonusEnd'];
    if (go) { nudgeAt = Date.now() + 2500; send(...go); }
  }, 400);

  requestAnimationFrame(frame);
  parent.postMessage({ type: 'ready' }, '*');
})();
