// Engine checks and computer-vs-computer matches.
//   node tools/selfplay.js test
//   node tools/selfplay.js match hard normal 300 [seed] [--tables]
// --tables rewrites the win-probability tables in engine.js from the hands just played.
'use strict';
const fs = require('fs');
const path = require('path');
const ENGINE = path.join(__dirname, '..', 'engine.js');
const OFC = require(ENGINE);

function refEval(cards) {            // slow, obviously-correct evaluator used only to check eval5
  const ranks = cards.map(c => c >> 2).sort((a, b) => b - a);
  const suits = cards.map(c => c & 3);
  const counts = {};
  ranks.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
  const groups = Object.keys(counts).map(Number).sort((a, b) => counts[b] - counts[a] || b - a);
  const shape = groups.map(g => counts[g]).join('');
  const flush = suits.every(s => s === suits[0]);
  let straightTop = -1;
  if (groups.length === 5) {
    if (ranks[0] - ranks[4] === 4) straightTop = ranks[0];
    else if (ranks.join(',') === '12,3,2,1,0') straightTop = 3;
  }
  let cat;
  if (straightTop >= 0 && flush) cat = 8;
  else if (shape === '41') cat = 7;
  else if (shape === '32') cat = 6;
  else if (flush) cat = 5;
  else if (straightTop >= 0) cat = 4;
  else if (shape === '311') cat = 3;
  else if (shape === '221') cat = 2;
  else if (shape === '2111') cat = 1;
  else cat = 0;
  return [cat].concat(straightTop >= 0 ? [straightTop] : groups);
}
function cmp(a, b) { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; }

function runTests() {
  const rng = new OFC.RNG(777);
  function hand5() {
    const s = new Set();
    while (s.size < 5) s.add(rng.int(52));
    return [...s];
  }
  let bad = 0;
  const N = 300000;
  const seenCats = new Array(9).fill(0);
  for (let i = 0; i < N; i++) {
    const a = hand5(), b = hand5();
    const va = OFC.eval5(...a), vb = OFC.eval5(...b);
    seenCats[va >>> 26]++;
    const want = cmp(refEval(a), refEval(b)), got = Math.sign(va - vb);
    if (want !== got || (va >>> 26) !== refEval(a)[0]) {
      if (bad++ < 5) console.log('MISMATCH', a.map(OFC.cardStr), b.map(OFC.cardStr), want, got);
    }
  }
  console.log('eval5 vs reference:', bad === 0 ? 'ok' : bad + ' mismatches', 'categories seen', seenCats.join(' '));

  const C = s => '23456789TJQKA'.indexOf(s[0]) * 4 + 'shdc'.indexOf(s[1]);
  const H = s => s.trim().split(/\s+/).map(C);
  const checks = [
    ['wheel straight', OFC.eval5(...H('As 2h 3d 4c 5s')) >>> 26, 4],
    ['wheel loses to six-high', OFC.eval5(...H('As 2h 3d 4c 5s')) < OFC.eval5(...H('2s 3h 4d 5c 6s')), true],
    ['royal flush royalty bottom', OFC.royBot(OFC.eval5(...H('As Ks Qs Js Ts'))), 25],
    ['royal flush royalty middle', OFC.royMid(OFC.eval5(...H('As Ks Qs Js Ts'))), 50],
    ['full house middle', OFC.royMid(OFC.eval5(...H('9s 9h 9d 4c 4s'))), 12],
    ['trips middle', OFC.royMid(OFC.eval5(...H('9s 9h 9d 4c 5s'))), 2],
    ['flush bottom', OFC.royBot(OFC.eval5(...H('9s 2s Ks 4s 5s'))), 4],
    ['66 top', OFC.royTop(OFC.eval3(...H('6s 6h 2d'))), 1],
    ['55 top', OFC.royTop(OFC.eval3(...H('5s 5h 2d'))), 0],
    ['AA top', OFC.royTop(OFC.eval3(...H('As Ah 2d'))), 9],
    ['222 top', OFC.royTop(OFC.eval3(...H('2s 2h 2d'))), 10],
    ['AAA top', OFC.royTop(OFC.eval3(...H('As Ah Ad'))), 22],
    ['top pair beats middle high card (foul)', OFC.eval3(...H('2s 2h 3d')) > OFC.eval5(...H('As Kh Qd Jc 9s')), true],
    ['same pair, middle has more kickers', OFC.eval3(...H('Ks Kh Qd')) < OFC.eval5(...H('Kd Kc Qs 3c 2s')), true],
    ['same pair, top kicker higher (foul)', OFC.eval3(...H('Ks Kh Ad')) > OFC.eval5(...H('Kd Kc Qs 3c 2s')), true],
    ['top trips beat middle two pair (foul)', OFC.eval3(...H('2s 2h 2d')) > OFC.eval5(...H('Ad Ac Ks Kc 2c')), true],
    ['top trips lose to middle straight', OFC.eval3(...H('As Ah Ad')) < OFC.eval5(...H('2d 3c 4s 5c 6c')), true],
    ['QQ top is Fantasyland', OFC.eval3(...H('Qs Qh 2d')) >= OFC.QQ_MIN, true],
    ['JJ top is not', OFC.eval3(...H('Js Jh Ad')) >= OFC.QQ_MIN, false]
  ];
  let failed = 0;
  checks.forEach(([name, got, want]) => { if (got !== want) { failed++; console.log('FAIL', name, got, want); } });
  console.log('rule checks:', failed === 0 ? 'ok (' + checks.length + ')' : failed + ' failed');

  // Scoring: a full showdown worked out by hand.
  function st(b0, b1, fl) {
    const s = OFC.newHand(0, fl || [false, false], []);
    s.players[0].board = H(b0); s.players[1].board = H(b1);
    return OFC.showdown(s);
  }
  const r1 = st('Qs Qh 2d  9s 9h 9d 4c 5s  As Ks 7s 4s 2s', 'Kd 8c 3h  Td Tc 6s 6h 2c  Ah Ad Ac Jd Jc');
  // rows: top QQ > K high (+1), middle trips 9 > two pair (+1), bottom flush < full house (-1) => +1
  // royalties: mine QQ 7 + trips 2 + flush 4 = 13; theirs full house 6 => total 1 + 13 - 6 = 8
  const r2 = st('As Ah 2d  9s 8h 7d 4c 5s  Ks Kd 7s 4s 2s', 'Kh 8c 3h  Td Tc 6s 6h 2c  Qh Qd Qc Jd Jc');
  // I foul (AA over nine-high). They scoop 6 and keep full house 6 => -12
  const r3 = st('Ks Kh Kd  9s 9h 9d 4c 4s  As Ad Ac Ah 2s', '3d 8c 3h  Td Tc 6s 6h 2c  Qh Qd Qc Jd Jc', [true, false]);
  // scoop 6; mine KKK 21 + full house mid 12 + quads 10 = 43; theirs 6 => 43; stays in Fantasyland
  const sc = [
    ['showdown 1 total', r1.total, 8], ['showdown 1 FL', r1.nextFL[0], true],
    ['showdown 2 total', r2.total, -12], ['showdown 2 foul', r2.foul[0], true], ['showdown 2 no FL', r2.nextFL[0], false],
    ['showdown 3 total', r3.total, 43], ['showdown 3 stay', r3.nextFL[0], true]
  ];
  failed = 0;
  sc.forEach(([name, got, want]) => { if (got !== want) { failed++; console.log('FAIL', name, got, want); } });
  console.log('scoring checks:', failed === 0 ? 'ok (' + sc.length + ')' : failed + ' failed');
}

// 'hard' or 'hard:deep=1,kFill=6,mult=4' (mult scales every sample count)
function parseLevel(spec) {
  const [name, rest] = spec.split(':');
  const L = JSON.parse(JSON.stringify(OFC.LEVELS[name]));
  (rest ? rest.split(',') : []).forEach(kv => {
    const [k, v] = kv.split('=');
    if (k === 'mult') {
      ['rounds3', 'rounds5'].forEach(r => L[r] && L[r].forEach(x => { x[0] = Math.max(1, Math.round(x[0] * Number(v))); }));
      if (L.lastN) L.lastN = Math.round(L.lastN * Number(v));
    } else L[k] = Number(v);
  });
  return L;
}

// opt.dup: every deck is played twice with the seats swapped and no Fantasyland carry-over,
// which removes most of the luck from the comparison. opt.forceFL: [bool, bool] every hand.
function match(specs, hands, seed, collect, opt) {
  opt = opt || {};
  const levels = specs.map(parseLevel);
  const rng = new OFC.RNG(seed);
  const stats = [0, 1].map(() => ({ pts: 0, fouls: 0, fl: 0, roy: 0, flHands: 0, ms: 0, moves: 0, maxMs: 0 }));
  const hist = { N: [0, 1, 2].map(() => new Float64Array(117)), F: [0, 1, 2].map(() => new Float64Array(117)) };
  let fl = [false, false], first = 0, lastDeck = null, sq = 0;
  for (let h = 0; h < hands; h++) {
    let deckNow;
    if (opt.dup && (h & 1)) deckNow = lastDeck.slice(); else deckNow = OFC.freshDeck(n => rng.int(n));
    lastDeck = deckNow.slice();
    const swap = opt.dup && (h & 1) ? 1 : 0;       // on the replay the levels trade seats
    if (opt.dup) { fl = [false, false]; first = (h >> 1) & 1; }
    if (opt.forceFL) fl = opt.forceFL.slice();
    const st = OFC.newHand(first, fl, deckNow);
    for (;;) {
      const p = OFC.deal(st);
      if (p < 0) break;
      const t0 = process.hrtime.bigint();
      const who = p ^ swap;
      const mv = OFC.aiMove(OFC.viewFor(st, p), levels[who], rng);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      stats[who].ms += ms; stats[who].moves++; if (ms > stats[who].maxMs) stats[who].maxMs = ms;
      OFC.commit(st, p, mv.placements, mv.discard);
    }
    const r = st.result;
    stats[swap].pts += r.total; stats[1 - swap].pts -= r.total;
    for (let p = 0; p < 2; p++) {
      const w = p ^ swap;
      if (r.foul[p]) stats[w].fouls++;
      if (st.players[p].fl) stats[w].flHands++;
      if (r.nextFL[p]) stats[w].fl++;
      stats[w].roy += r.roy[p];
      if (!r.foul[p]) {
        const info = OFC.boardInfo(st.players[p].board), tgt = st.players[p].fl ? hist.F : hist.N;
        for (let row = 0; row < 3; row++) tgt[row][OFC.bucket(info.v[row])]++;
      }
    }
    fl = r.nextFL; first = 1 - first;
    sq += r.total * r.total;
  }
  console.log('hands', hands, '| std error of pts/hand about', (Math.sqrt(sq / hands) / Math.sqrt(hands) * (opt.dup ? 0.6 : 1)).toFixed(2));
  for (let p = 0; p < 2; p++) {
    const s = stats[p];
    console.log(
      specs[p].padEnd(22),
      'pts/hand', (s.pts / hands).toFixed(2).padStart(6),
      '| foul', (100 * s.fouls / hands).toFixed(1).padStart(5) + '%',
      '| reaches FL', (100 * s.fl / hands).toFixed(1).padStart(5) + '%',
      '| royalties', (s.roy / hands).toFixed(2).padStart(5),
      '| ms/move', (s.ms / s.moves).toFixed(1).padStart(7), 'max', s.maxMs.toFixed(0),
      opt.dup ? '| with FL worth 11.6: ' + ((s.pts + 11.6 * (s.fl - stats[1 - p].fl)) / hands).toFixed(2) : ''
    );
  }
  if (collect) writeTables(hist);
  return { stats, hist };
}

function writeTables(hist) {
  function winProb(h) {
    return h.map(row => {
      const total = row.reduce((a, b) => a + b, 0);
      let below = 0;
      return Array.from(row, c => { const p = (below + 0.5 * c) / total; below += c; return Math.round(p * 1000) / 1000; });
    });
  }
  const src = fs.readFileSync(ENGINE, 'utf8');
  const block = '// TABLES-BEGIN (rewritten by tools/selfplay.js --tables)\n' +
    '  var TBL_N_DATA = ' + JSON.stringify(winProb(hist.N)) + ';\n' +
    '  var TBL_F_DATA = ' + JSON.stringify(winProb(hist.F)) + ';\n' +
    '  // TABLES-END';
  const out = src.replace(/\/\/ TABLES-BEGIN[\s\S]*?\/\/ TABLES-END/, block);
  fs.writeFileSync(ENGINE, out);
  console.log('tables written; ordinary hands sampled', hist.N[0].reduce((a, b) => a + b, 0),
    'Fantasyland hands sampled', hist.F[0].reduce((a, b) => a + b, 0));
}

const args = process.argv.slice(2);
if (args[0] === 'test') runTests();
else if (args[0] === 'match') {
  match([args[1], args[2]], Number(args[3] || 200), Number(args[4] || 1), args.includes('--tables'), {
    dup: args.includes('--dup'),
    forceFL: args.includes('--fl0') ? [true, false] : args.includes('--flboth') ? [true, true] : null
  });
} else if (args[0] === 'tables') {
  // ordinary hands for the first table, forced Fantasyland hands for the second
  const a = match([args[1] || 'hard', args[1] || 'hard'], Number(args[2] || 500), 11, false, { dup: true });
  const b = match(['hard', 'hard'], Number(args[3] || 400), 12, false, { forceFL: [true, true] });
  writeTables({ N: a.hist.N, F: b.hist.F });
} else console.log('usage: selfplay.js test | match <levelA> <levelB> <hands> [seed] [--tables]');

module.exports = { match };
