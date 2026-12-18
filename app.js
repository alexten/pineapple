/* Pineapple poker: the game screen. Rules and the opponent live in engine.js. */
(function () {
  'use strict';
  var KEY = 'pineapple.v1', VERSION = '1.0.0';
  var RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  var LEVELS = ['easy', 'normal', 'hard'], LNAME = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
  var LDESC = {
    easy: 'Plays it safe, makes mistakes and never chases Fantasyland.',
    normal: 'Looks a little ahead. Solid, but beatable.',
    hard: 'Plays the rest of the hand out thousands of times before every move.'
  };
  var START = [0, 3, 8], SIZE = [3, 5, 5];
  var $ = function (id) { return document.getElementById(id); };

  // ------------------------------------------------------------ saved state
  function blankStats() {
    var s = {};
    LEVELS.forEach(function (l) { s[l] = { h: 0, p: 0, f: 0, fl: 0 }; });
    return s;
  }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.stats && LNAME[s.level]) return s;
    } catch (e) { /* first run or private mode */ }
    return { level: 'normal', stats: blankStats(), st: null, first: 0, nextFL: [false, false] };
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }

  var S = load();
  var pend = [];          // cards put on the board this turn, not yet confirmed: {card, row}
  var sel = null;         // the hand card that the next tap on a row will place
  var thinking = false, fresh = {}, token = 0, resetArmed = false;

  function randInt(n) {
    var a = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n;
    do { crypto.getRandomValues(a); } while (a[0] >= lim);
    return a[0] % n;
  }

  // ------------------------------------------------------------ the opponent runs off the main thread
  var worker = null, waiting = {}, reqId = 0;
  function startWorker() {
    try {
      worker = new Worker('worker.js');
      worker.onmessage = function (e) {
        var w = waiting[e.data.id]; delete waiting[e.data.id];
        if (w) w.cb(e.data.move);
      };
      worker.onerror = function () {
        worker = null;
        Object.keys(waiting).forEach(function (id) {
          var w = waiting[id]; delete waiting[id];
          w.cb(OFC.aiMove(w.view, w.level));
        });
      };
    } catch (e) { worker = null; }
  }
  function askAI(view, level, cb) {
    if (worker) {
      var id = ++reqId;
      waiting[id] = { cb: cb, view: view, level: level };
      worker.postMessage({ id: id, view: view, level: level });
    } else setTimeout(function () { cb(OFC.aiMove(view, level)); }, 30);
  }

  // ------------------------------------------------------------ game flow
  function startHand() {
    S.st = OFC.newHand(S.first, S.nextFL, OFC.freshDeck(randInt));
    S.first = 1 - S.first;
    fresh = {};
    advance();
  }
  function finish() {
    var st = S.st, r = st.result;
    if (st.counted) return;
    st.counted = true;
    var k = S.stats[S.level];
    k.h++; k.p += r.total;
    if (r.foul[0]) k.f++;
    if (r.nextFL[0] && !st.players[0].fl) k.fl++;
    S.nextFL = r.nextFL;
  }
  function advance() {
    var st = S.st;
    pend = []; sel = null; thinking = false;
    if (st.over) { finish(); save(); render(); return; }
    var p = OFC.deal(st);
    save();
    if (p === 0) { sel = st.players[0].hand[0]; render(); return; }
    thinking = true; render();
    var my = ++token, t0 = Date.now();
    askAI(OFC.viewFor(st, 1), S.level, function (move) {
      setTimeout(function () {
        if (my !== token) return;
        OFC.commit(st, 1, move.placements, move.discard);
        fresh = {};
        if (!st.players[1].fl) move.placements.forEach(function (x) { fresh[x.card] = 1; });
        advance();
      }, Math.max(0, 450 - (Date.now() - t0)));
    });
  }

  function myTurn() { return S.st && !S.st.over && !thinking && S.st.players[0].hand.length > 0; }
  function need() { var n = S.st.players[0].hand.length; return n === 3 ? 2 : n === 14 ? 13 : 5; }
  function rowFree(row) {
    var b = S.st.players[0].board, c = 0;
    for (var i = 0; i < SIZE[row]; i++) if (b[START[row] + i] >= 0) c++;
    pend.forEach(function (x) { if (x.row === row) c++; });
    return SIZE[row] - c;
  }
  function isPending(c) { return pend.some(function (x) { return x.card === c; }); }
  function autoSelect() {
    sel = null;
    if (pend.length >= need()) return;
    var hand = S.st.players[0].hand;
    for (var i = 0; i < hand.length; i++) if (!isPending(hand[i])) { sel = hand[i]; return; }
  }
  function place(row) {
    if (!myTurn() || sel == null || pend.length >= need() || rowFree(row) <= 0) return;
    pend.push({ card: sel, row: row });
    autoSelect(); render();
  }
  function unplace(card) {
    if (!myTurn()) return;
    pend = pend.filter(function (x) { return x.card !== card; });
    sel = card; render();
  }
  function confirmMove() {
    if (!myTurn() || pend.length !== need()) return;
    OFC.commit(S.st, 0, pend, null);
    fresh = {};
    advance();
  }

  // ------------------------------------------------------------ drawing
  function signed(n) { return n > 0 ? '+' + n : n < 0 ? '\u2212' + Math.abs(n) : '0'; }
  function cardHTML(c, cls, attrs) {
    var r = c >> 2, s = c & 3;
    return '<div class="card' + (s === 1 || s === 2 ? ' red' : '') + (cls ? ' ' + cls : '') + '"' + (attrs ? ' ' + attrs : '') + '>' +
      '<span class="rk' + (r === 8 ? ' ten' : '') + '">' + RANKS[r] + '</span>' +
      '<svg class="st" viewBox="0 0 100 100"><use href="#s' + s + '"/></svg></div>';
  }
  function miniHTML(c) {
    var s = c & 3;
    return '<span class="mini' + (s === 1 || s === 2 ? ' red' : '') + '">' + RANKS[c >> 2] +
      '<svg viewBox="0 0 100 100"><use href="#s' + s + '"/></svg></span>';
  }
  function rowRoyalty(board, row) {
    var b = board, s = START[row];
    for (var i = 0; i < SIZE[row]; i++) if (b[s + i] < 0) return 0;
    if (row === 0) return OFC.royTop(OFC.eval3(b[0], b[1], b[2]));
    var v = OFC.eval5(b[s], b[s + 1], b[s + 2], b[s + 3], b[s + 4]);
    return row === 1 ? OFC.royMid(v) : OFC.royBot(v);
  }
  function gutHTML(p, row) {
    var st = S.st, r = st.result, out = '', roy;
    if (st.over) {
      if (p === 0 && !(r.foul[0] && r.foul[1])) {
        var x = r.rows[row];
        out += '<span class="' + (x > 0 ? 'w' : x < 0 ? 'l' : 't') + '">' + signed(x) + '</span>';
      }
      roy = r.rowRoy[p][row];
    } else {
      if (p === 1 && st.players[1].fl) return '';
      roy = rowRoyalty(st.players[p].board, row);
    }
    if (roy) out += '<span class="roy">\u2605' + roy + '</span>';
    return out;
  }
  function infoHTML(p) {
    var st = S.st, pl = st.players[p];
    var h = p === 1 ? '<b>Computer</b><span>' + LNAME[S.level] + '</span>' : '<b>You</b>';
    if (pl.fl) h += '<span class="tag">Fantasyland</span>';
    if (p === 0 && pl.discards.length) h += '<span class="minis">' + pl.discards.map(miniHTML).join('') + '</span>';
    return '<div class="info">' + h + '</div>';
  }
  function boardHTML(p) {
    var st = S.st, pl = st.players[p], me = p === 0, html = '';
    var hidden = !me && pl.fl && !st.over;
    var canPlace = me && myTurn() && sel != null && pend.length < need();
    for (var row = 0; row < 3; row++) {
      var cells = '', filled = 0, i;
      for (i = 0; i < SIZE[row]; i++) {
        var c = pl.board[START[row] + i];
        if (c < 0) continue;
        filled++;
        cells += hidden ? '<div class="card back"></div>' : cardHTML(c, fresh[c] ? 'new' : '');
      }
      if (me) pend.forEach(function (x) {
        if (x.row === row) { cells += cardHTML(x.card, 'pend', 'data-pend="' + x.card + '"'); filled++; }
      });
      for (i = filled; i < SIZE[row]; i++) cells += '<div class="slot"></div>';
      html += '<div class="row' + (canPlace && filled < SIZE[row] ? ' open' : '') + '" data-row="' + row + '">' +
        '<div class="cards">' + cells + '</div>' + (row === 0 ? infoHTML(p) : '') +
        '<div class="gut">' + gutHTML(p, row) + '</div></div>';
    }
    if (st.over && st.result.foul[p]) html += '<div class="stamp">FOUL</div>';
    return html;
  }
  function resultHTML() {
    var r = S.st.result, t = r.total, line;
    if (r.foul[0] && r.foul[1]) line = 'Both hands fouled, no points.';
    else if (r.foul[0]) line = 'You fouled: \u22126' + (r.roy[1] ? ' and ' + r.roy[1] + ' in royalties' : '') + '.';
    else if (r.foul[1]) line = 'Computer fouled: +6' + (r.roy[0] ? ' and your ' + r.roy[0] + ' in royalties' : '') + '.';
    else line = 'Rows ' + signed(r.lines) + (r.scoop ? ', scoop ' + signed(r.scoop) : '') + ', royalties ' + r.roy[0] + ' vs ' + r.roy[1] + '.';
    if (r.nextFL[0]) line += '<br><b>You play the next hand in Fantasyland.</b>';
    if (r.nextFL[1]) line += '<br><b>Computer goes to Fantasyland.</b>';
    return '<div class="result"><div class="big ' + (t > 0 ? 'pos' : t < 0 ? 'neg' : 'zero') + '">' + signed(t) + '</div>' +
      '<div class="lines">' + line + '</div></div>';
  }
  function handHTML() {
    var st = S.st;
    if (st.over) return resultHTML();
    if (!myTurn()) return '<div class="wait">Computer is thinking<span class="dots"></span></div>';
    var full = pend.length >= need();
    var hand = st.players[0].hand.slice();
    if (hand.length === 14) hand.sort(function (a, b) { return (b >> 2) - (a >> 2) || (a & 3) - (b & 3); });
    return hand.map(function (c) {
      if (isPending(c)) return '<div class="ghost"></div>';
      return cardHTML(c, (c === sel ? 'sel' : '') + (full ? ' out' : ''), 'data-hand="' + c + '"');
    }).join('');
  }
  function barHTML() {
    var k = S.stats[S.level];
    return '<button class="pill" id="menu" type="button">' + LNAME[S.level] + ' <i>\u25BE</i></button>' +
      '<div class="score"><span>' + k.h + (k.h === 1 ? ' hand' : ' hands') + '</span>' +
      '<b class="' + (k.p > 0 ? 'pos' : k.p < 0 ? 'neg' : '') + '">' + signed(k.p) + '</b></div>';
  }

  // Picks the largest card size that fits the screen, in either orientation.
  function layout() {
    var app = $('app'), cs = getComputedStyle(app);
    var W = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var H = app.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var land = W > H * 1.15, gap = W < 500 ? 4 : 6, gut = 46, bar = 40, btn = 48;
    var fl = S.st && !S.st.over && S.st.players[0].hand.length === 14;
    var cw, ow, fw;
    for (cw = 124; cw > 30; cw--) {
      var ch = cw * 1.4;
      if (land) {
        ow = cw;
        fw = fl ? Math.min(cw, Math.floor((W - 16 - 190 - 20 - 13 * gap) / 14)) : cw;
        if (2 * (5 * cw + 4 * gap + gut) + 44 <= W &&
          bar + 3 * ch + 2 * gap + Math.max(fw * 1.4 + 10, btn) + 14 + 22 <= H) break;
      } else {
        ow = Math.round(cw * 0.72);
        fw = fl ? Math.min(cw, Math.floor((W - 16 - 6 * gap) / 7)) : cw;
        var tray = (fl ? 2 * fw * 1.4 + gap : fw * 1.4) + 80;
        if (5 * cw + 4 * gap + gut + 12 <= W &&
          bar + 3 * ow * 1.4 + 3 * ch + 4 * gap + tray + 20 <= H) break;
      }
    }
    if (!land) {            // a tall screen has room for a bigger opponent board
      var spare = H - (bar + 3 * cw * 1.4 + 4 * gap + (fl ? 2 * fw * 1.4 + gap : fw * 1.4) + 80 + 20);
      ow = Math.max(ow, Math.min(cw, Math.floor(spare / 4.2)));
    }
    var rs = document.documentElement.style;
    rs.setProperty('--cw', cw + 'px'); rs.setProperty('--ow', ow + 'px'); rs.setProperty('--fw', fw + 'px');
    rs.setProperty('--gap', gap + 'px'); rs.setProperty('--gut', gut + 'px');
    document.body.classList.toggle('land', land);
    return fl;
  }

  function render() {
    var st = S.st, fl = layout();
    $('bar').innerHTML = barHTML();
    $('opp').innerHTML = boardHTML(1);
    $('opp').className = 'board opp' + (st.over && st.result.foul[1] ? ' fouled' : '');
    $('me').innerHTML = boardHTML(0);
    $('me').className = 'board me' + (st.over && st.result.foul[0] ? ' fouled' : '');
    $('hand').innerHTML = handHTML();
    $('hand').className = fl ? 'fl' : '';
    var act = $('act');
    if (st.over) { act.textContent = 'Next hand'; act.disabled = false; }
    else if (!myTurn()) { act.textContent = 'Wait'; act.disabled = true; }
    else {
      var left = need() - pend.length;
      act.textContent = left > 0 ? 'Place ' + left + ' more' : 'Confirm';
      act.disabled = left > 0;
    }
    fresh = {};
  }

  // ------------------------------------------------------------ menu
  function sheetHTML() {
    var seg = LEVELS.map(function (l) {
      var k = S.stats[l];
      return '<button type="button" data-level="' + l + '" class="' + (l === S.level ? 'on' : '') + '">' + LNAME[l] +
        '<small>' + (k.h ? signed(k.p) + ' in ' + k.h : 'not played') + '</small></button>';
    }).join('');
    var k = S.stats[S.level];
    var stats = k.h ? ' So far: ' + (k.p / k.h).toFixed(1).replace('-', '\u2212') + ' points a hand, fouled ' +
      Math.round(100 * k.f / k.h) + '%, reached Fantasyland ' + k.fl + (k.fl === 1 ? ' time.' : ' times.') : '';
    return '<div class="panel">' +
      '<section><h2>Opponent</h2><div class="seg">' + seg + '</div>' +
      '<p class="note">' + LDESC[S.level] + stats + ' It never sees your discards or the cards still to come.</p></section>' +
      '<div class="btnrow"><button type="button" class="danger" id="reset">' + (resetArmed ? 'Tap again to erase' : 'Reset scores') + '</button>' +
      '<button type="button" class="primary" id="close">Back to the game</button></div>' +
      '<section class="rules"><h2>Rules</h2>' +
      '<p>Build three rows: 3 cards on top, 5 in the middle, 5 at the bottom. You start with 5 cards, then four times get 3, place 2 and discard 1.</p>' +
      '<p>The bottom must be at least as strong as the middle, and the middle at least as strong as the top. Otherwise the hand is fouled: it loses every row and earns nothing.</p>' +
      '<p>Each row won is 1 point; winning all three adds 3 more. Royalties come on top:</p>' +
      '<table><tr><th>Hand</th><th>Bottom</th><th>Middle</th></tr>' +
      '<tr><td>Three of a kind</td><td>\u2013</td><td>2</td></tr><tr><td>Straight</td><td>2</td><td>4</td></tr>' +
      '<tr><td>Flush</td><td>4</td><td>8</td></tr><tr><td>Full house</td><td>6</td><td>12</td></tr>' +
      '<tr><td>Four of a kind</td><td>10</td><td>20</td></tr><tr><td>Straight flush</td><td>15</td><td>30</td></tr>' +
      '<tr><td>Royal flush</td><td>25</td><td>50</td></tr></table>' +
      '<p>Top row: a pair of sixes is 1, sevens 2, and so on up to aces 9. Three of a kind is 10 for twos up to 22 for aces.</p>' +
      '<p>Fantasyland: finish with queens or better on top without fouling and you get all 14 cards of the next hand at once. You stay there with three of a kind on top or four of a kind or better at the bottom.</p></section>' +
      '<div class="ver">Pineapple ' + VERSION + '</div></div>';
  }
  function openSheet() { resetArmed = false; $('sheet').innerHTML = sheetHTML(); $('sheet').hidden = false; }
  function closeSheet() { $('sheet').hidden = true; render(); }

  // ------------------------------------------------------------ input
  $('app').addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('#menu')) { openSheet(); return; }
    if (t.closest('#act')) { if (S.st.over) startHand(); else confirmMove(); return; }
    var h = t.closest('[data-hand]');
    if (h) { if (myTurn() && pend.length < need()) { sel = +h.getAttribute('data-hand'); render(); } return; }
    var pd = t.closest('[data-pend]');
    if (pd) { unplace(+pd.getAttribute('data-pend')); return; }
    var row = t.closest('#me .row');
    if (row) place(+row.getAttribute('data-row'));
  });
  $('sheet').addEventListener('click', function (e) {
    var t = e.target, lv = t.closest('[data-level]');
    if (lv) { S.level = lv.getAttribute('data-level'); resetArmed = false; save(); $('sheet').innerHTML = sheetHTML(); return; }
    if (t.closest('#reset')) {
      if (!resetArmed) { resetArmed = true; $('sheet').innerHTML = sheetHTML(); return; }
      resetArmed = false; S.stats = blankStats(); S.nextFL = [false, false]; save();
      $('sheet').innerHTML = sheetHTML(); return;
    }
    if (t.closest('#close') || t === $('sheet')) closeSheet();
  });
  window.addEventListener('resize', function () { if (S.st) render(); });
  window.addEventListener('orientationchange', function () { setTimeout(function () { if (S.st) render(); }, 200); });

  // ------------------------------------------------------------ start
  startWorker();
  if (S.st && S.st.deck && S.st.players) advance(); else startHand();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && location.search.indexOf('nosw') < 0) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline support just stays off */ });
  }
})();
