/* Pineapple poker: the game screen. Rules and the opponent live in engine.js. */
(function () {
  'use strict';
  var KEY = 'pineapple.v1', VERSION = '1.3.0';
  var RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  var LEVELS = ['easy', 'normal', 'hard'], LNAME = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
  var LDESC = {
    easy: 'Plays cautiously and gives no extra weight to Fantasyland.',
    normal: 'Looks a few moves ahead and takes occasional risks.',
    hard: 'Plays for Fantasyland. When first to act on the last draw against a visible board, it checks every possible reply.'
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
  var storageOK = true;
  function save() {
    S.draft = myTurn() ? { cards: pend, selected: sel, suggested: suggested } : null;
    try { localStorage.setItem(KEY, JSON.stringify(S)); storageOK = true; }
    catch (e) { storageOK = false; }
    showOffline();
  }

  var S = load();
  var pend = [];          // cards put on the board this turn, not yet confirmed: {card, row}
  var sel = null;         // the hand card that the next tap on a row will place
  var thinking = false, fresh = {}, token = 0, resetArmed = false;
  var suggesting = false, suggested = false;
  var offline = 'Checking';

  function randInt(n) {
    var a = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n;
    do { crypto.getRandomValues(a); } while (a[0] >= lim);
    return a[0] % n;
  }

  // ------------------------------------------------------------ the opponent runs off the main thread
  var worker = null, waiting = {}, reqId = 0;
  function startWorker() {
    try {
      var source = $('inlineWorker');
      var url = source && URL.createObjectURL(new Blob([source.textContent], { type: 'text/javascript' }));
      worker = new Worker(url || 'worker.js');
      if (url) URL.revokeObjectURL(url);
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
    S.level = S.nextLevel || S.level;
    delete S.nextLevel;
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
    PokerStats.record(k, r.total, r.foul[0], r.nextFL[0] && !st.players[0].fl);
    var statsPanel = $('sheet').querySelector('.stats');
    if ($('sheet').open && statsPanel) statsPanel.dispatchEvent(new Event('record'));
    S.nextFL = r.nextFL;
  }
  function advance(draft) {
    var st = S.st;
    pend = []; sel = null; thinking = false; suggested = suggesting = false;
    if (st.over) { finish(); save(); render(); return; }
    var p = OFC.deal(st);
    if (p === 0) {
      if (draft) {
        draft.cards.forEach(function (x) {
          if (st.players[0].hand.includes(x.card) && !isPending(x.card) &&
              rowFree(x.row) > 0 && pend.length < need()) pend.push(x);
        });
        suggested = draft.suggested && pend.length === need();
      }
      autoSelect();
      if (draft && sel != null && st.players[0].hand.includes(draft.selected) && !isPending(draft.selected))
        sel = draft.selected;
      save(); render(); return;
    }
    thinking = true; save(); render();
    var my = ++token, t0 = Date.now();
    askAI(OFC.viewFor(st, 1), S.level, function (move) {
      setTimeout(function () {
        if (my !== token) return;
        OFC.commit(st, 1, move.placements, move.discard);
        fresh = {};
        if (!st.players[1].fl) move.placements.forEach(function (x) { fresh[x.card] = 1; });
        advance();
      }, Math.max(0, (S.fast ? 0 : 350) - (Date.now() - t0)));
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
    var hand = sortedHand();
    for (var i = 0; i < hand.length; i++) if (!isPending(hand[i])) { sel = hand[i]; return; }
  }
  function place(row) {
    if (!myTurn() || suggesting || sel == null || pend.length >= need() || rowFree(row) <= 0) return;
    pend.push({ card: sel, row: row });
    autoSelect(); save(); render();
  }
  function unplace(card) {
    if (!myTurn()) return;
    pend = pend.filter(function (x) { return x.card !== card; });
    suggested = false; sel = card; save(); render();
  }
  function undo() {
    if (!myTurn() || !pend.length) return;
    if (!suggested) return unplace(pend[pend.length - 1].card);
    suggested = false; pend = []; autoSelect(); save(); render();
  }
  function hint() {
    if (!myTurn() || pend.length || suggesting) return;
    suggesting = true; render();
    askAI(OFC.viewFor(S.st, 0), 'hard', function (move) {
      suggesting = false; suggested = true;
      pend = move.placements; sel = null;
      save(); render();
    });
  }
  function confirmMove() {
    if (!myTurn() || pend.length !== need()) return;
    OFC.commit(S.st, 0, pend, null);
    fresh = {};
    advance();
  }

  // ------------------------------------------------------------ drawing
  var ROWS = ['Top', 'Middle', 'Bottom'];
  var SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];

  function signed(n) { return n > 0 ? '+' + n : n < 0 ? '−' + Math.abs(n) : '0'; }
  function icon(id) { return '<svg class="icon" aria-hidden="true"><use href="#' + id + '"/></svg>'; }
  function suit(c) { return '<svg class="st" aria-hidden="true"><use href="#s' + (c & 3) + '"/></svg>'; }
  function cardLabel(c) { return RANKS[c >> 2] + ' of ' + SUITS[c & 3]; }
  function cardHTML(c, cls, attrs) {
    var tag = attrs ? 'button' : 'div';
    var rank = '<span class="rk">' + RANKS[c >> 2] + '</span>';
    return '<' + tag + ' class="card s' + (c & 3) + ' ' + cls + '" ' + (attrs || '') +
      ' aria-label="' + (cls === 'pend' ? 'Return ' : '') + cardLabel(c) + '">' +
      rank + suit(c) + rank + '</' + tag + '>';
  }
  function miniHTML(c) {
    return '<span class="mini s' + (c & 3) + '" aria-label="' + cardLabel(c) + '">' + RANKS[c >> 2] + suit(c) + '</span>';
  }
  function sortedHand() {
    var hand = S.st.players[0].hand.slice();
    if (hand.length === 14) hand.sort(function (a, b) {
      var rank = (b >> 2) - (a >> 2), suit = (a & 3) - (b & 3);
      return S.flSort === 'suit' ? suit || rank : rank || suit;
    });
    return hand;
  }

  // Include unconfirmed cards in the row values. Never expose a hidden Fantasyland hand.
  function preview(p) {
    var pl = S.st.players[p], hidden = p === 1 && pl.fl && !S.st.over;
    var rows = START.map(function (start, row) {
      var cards = pl.board.slice(start, start + SIZE[row]).filter(function (c) { return c >= 0; });
      if (p === 0) pend.forEach(function (x) { if (x.row === row) cards.push(x.card); });
      var value = null;
      if (!hidden && cards.length === SIZE[row]) value = (row ? OFC.eval5 : OFC.eval3).apply(null, cards);
      return { cards: cards, value: value, roy: value == null ? 0 : [OFC.royTop, OFC.royMid, OFC.royBot][row](value) };
    });
    var foul = '';
    for (var i = 0; i < 2; i++) {
      for (var j = i + 1; j < 3; j++) {
        if (rows[i].value != null && rows[j].value != null && rows[i].value > rows[j].value)
          foul = ROWS[i] + ' beats ' + ROWS[j].toLowerCase();
      }
    }
    return { rows: rows, foul: foul, hidden: hidden };
  }
  function infoHTML(p) {
    var st = S.st, pl = st.players[p];
    var avatar = '<svg aria-hidden="true"><use href="#' + (p ? 'bot' : 's0') + '"/></svg>';
    var status = p ? '<button id="mode">' + LNAME[S.level] + icon('chevron') + '</button>' :
      '<span class="turn">' + (st.over ? 'Showdown' : thinking ? 'Waiting' : 'Your turn') + '</span>';
    if (st.over && st.result.foul[p]) status = '<span class="neg">Foul</span>';
    else if (pl.fl) status = '<span class="gold">Fantasyland</span>';
    var discards = !p && pl.discards.length ? '<div class="minis" aria-label="Discards">' + pl.discards.map(miniHTML).join('') + '</div>' : '';
    return '<div class="info"><div class="identity"><div class="chip">' + avatar + '</div><div><b>' +
      (p ? 'Computer' : 'You') + '</b>' + status + '</div></div>' + discards + '</div>';
  }
  function boardHTML(p, board) {
    var st = S.st, r = st.result, canPlace = !p && myTurn() && !suggesting && sel != null;
    return board.rows.map(function (row, i) {
      var free = SIZE[i] - row.cards.length, open = canPlace && free > 0;
      var cells = row.cards.map(function (c) {
        if (board.hidden) return '<div class="card back"><svg><use href="#fruit"/></svg></div>';
        if (!p && isPending(c)) return cardHTML(c, 'pend', 'data-pend="' + c + '"');
        return cardHTML(c, fresh[c] ? 'new' : '');
      }).join('');
      if (free) {
        var slots = '<span class="slot"></span>'.repeat(free);
        cells += open ? '<button class="slots" aria-label="Place ' + cardLabel(sel) + ' on ' + ROWS[i] + '">' + slots + '</button>' : slots;
      }
      var detail = '';
      if (st.over && !p) {
        var x = r.rows[i];
        detail = '<strong class="' + (x > 0 ? 'pos' : x < 0 ? 'neg' : '') + '">' + signed(x) + '</strong>';
      }
      if (row.roy && !board.foul) detail += '<strong class="gold">★' + row.roy + '</strong>';
      if (!detail) detail = row.cards.length + ' / ' + SIZE[i];
      return '<div class="row' + (open ? ' open' : '') + '" data-row="' + i + '">' +
        '<div class="label">' + ROWS[i] + '<small>' + detail + '</small></div>' +
        '<div class="cards">' + cells + '</div>' + (i ? '' : infoHTML(p)) + '</div>';
    }).join('');
  }
  function resultHTML() {
    var r = S.st.result, t = r.total;
    var line = r.foul[0] && r.foul[1] ? 'Both fouled' : r.foul[0] ? 'You fouled' :
      r.foul[1] ? 'Computer fouled' : 'Rows ' + signed(r.lines) + (r.scoop ? ' · Scoop ' + signed(r.scoop) : '');
    if (r.foul[0] !== r.foul[1]) line += ' ' + signed(r.lines + r.scoop);
    line += ' · Royalties ' + signed(r.roy[0] - r.roy[1]);
    return '<div class="result"><b class="' + (t > 0 ? 'pos' : t < 0 ? 'neg' : '') + '">' + signed(t) + '</b>' +
      '<div>' + line + '<button id="details">Score breakdown ' + icon('chevron') + '</button></div></div>';
  }
  function handHTML() {
    if (S.st.over) return resultHTML();
    if (!myTurn()) return '<div class="wait">Computer is thinking…</div>';
    var full = pend.length >= need();
    return sortedHand().map(function (c) {
      if (isPending(c)) return '<div class="ghost"></div>';
      return cardHTML(c, c === sel ? 'sel' : full ? 'out' : '', 'data-hand="' + c +
        '" aria-pressed="' + (c === sel) + '"' + (full || suggesting ? ' disabled' : ''));
    }).join('');
  }
  function promptHTML(board) {
    var st = S.st, pl = st.players[0], msg = '', title = '';
    if (st.over) {
      var fl = st.result.nextFL;
      title = 'Hand complete';
      msg = fl[0] && fl[1] ? 'Both in Fantasyland next' : fl[0] ? 'You earned Fantasyland' : fl[1] ? 'Computer earned Fantasyland' : '';
    } else if (myTurn()) {
      var left = need() - pend.length, deal = pl.discards.length + (OFC.placedCount(pl) ? 2 : 1);
      title = pl.fl ? 'Fantasyland' : 'Deal ' + deal + ' of 5';
      if (suggesting) msg = 'Finding a move…';
      else if (board.foul) msg = '<span class="neg">Foul · ' + board.foul + '</span>';
      else if (!left) {
        var discard = pl.hand.find(function (c) { return !isPending(c); });
        msg = suggested ? 'Suggested move' : 'Ready to confirm';
        if (discard != null) msg = (suggested ? 'Hint · ' : '') + 'Discard ' + miniHTML(discard);
      } else msg = (pl.fl ? 'Place ' : 'Drag or tap a row for ') + miniHTML(sel);
      if (pl.fl) {
        return '<div class="switch" id="sortHand" role="group" aria-label="Sort Fantasyland cards by">' +
          '<button data-sort="rank" aria-pressed="' + (S.flSort !== 'suit') + '">Rank</button>' +
          '<button data-sort="suit" aria-pressed="' + (S.flSort === 'suit') + '">Suit</button>' +
          '</div><span>' + msg + '</span>';
      }
    }
    return '<b>' + title + '</b><span>' + msg + '</span>';
  }

  // Match the available safe area, including mobile browser bars and a two-line Fantasyland rack.
  function layout() {
    var app = $('app'), cs = getComputedStyle(app);
    var w = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var h = app.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var wide = w >= 700 && w > h * 0.96 || w > h * 1.3;
    var small = wide && (h < 530 || w < 850);
    var fl = !S.st.over && S.st.players[0].hand.length === 14;
    var gap = Math.min(10, Math.max(3, Math.round(Math.min(w, h) / 86)));
    var gutter = wide ? Math.min(88, Math.floor(w * 0.07)) : Math.min(72, Math.floor(w * 0.15));
    var space = wide ? Math.min(100, Math.floor(w * .065)) : 0;
    var head = small ? 40 : Math.min(76, Math.max(46, Math.floor(h * .076)));
    var edge = wide ? Math.round(w * .03) : 10;
    var side = wide ? Math.min(218, Math.floor(w * (small ? .24 : .22))) : 0;
    var cols = fl ? (wide && w > 1040 ? 14 : 7) : 5;
    var lines = fl && cols === 7 ? 2 : 1;
    var maxW = ((w - edge * 2 - space) / (wide ? 2 : 1) - gutter - gap * 4) / 5;
    var rackGap = fl || small ? 12 : Math.min(100, app.clientWidth * .04);
    var rackW = (w - edge * 2 - 2 * side - gap * (cols - 1) - (wide ? 2 * rackGap : 0)) / cols;
    var cw, ow, fw, tray;
    for (cw = Math.min(138, Math.floor(maxW)); cw > 0; cw--) {
      ow = wide ? cw : Math.round(cw * .79);
      fw = Math.min(Math.floor(rackW), Math.round(cw * 1.12), fl ? (small ? 36 : 72) : 140);
      var cardsH = fw * 1.36 * lines + gap * (lines - 1);
      tray = wide ? Math.max(small ? 70 : 102, cardsH) + (small ? 18 : 48) :
        cardsH + (h < 650 ? 95 : 112) + (fl ? 14 : 0);
      if (head + (3 * cw * 1.36 + 2 * gap) + (wide ? 0 : 3 * ow * 1.36 + 2 * gap) +
          tray + (wide ? small ? 12 : 48 : 32) <= h) break;
    }
    var dims = { cw: cw, ow: ow, fw: fw, gap: gap, gut: gutter, space: space, head: head, side: side, tray: tray };
    Object.keys(dims).forEach(function (key) { app.style.setProperty('--' + key, dims[key] + 'px'); });
    app.style.setProperty('--cols', cols);
    app.classList.toggle('wide', wide);
    app.classList.toggle('small', small);
    return fl;
  }
  function render() {
    cancelDrag();
    var st = S.st, fl = layout(), k = S.stats[S.level];
    var me = preview(0), opp = preview(1);
    document.body.classList.toggle('four', !!S.four);
    $('score').innerHTML = icon('chartIcon') + '<span>' + k.h + (k.h === 1 ? ' hand' : ' hands') + '</span>' +
      '<b class="' + (k.p > 0 ? 'pos' : k.p < 0 ? 'neg' : '') + '">' + signed(k.p) + ' pts</b>';
    $('opp').innerHTML = boardHTML(1, opp);
    $('me').innerHTML = boardHTML(0, me);
    $('prompt').innerHTML = promptHTML(me);
    $('hand').innerHTML = handHTML();
    $('hand').className = fl ? 'fl' : '';
    $('undo').disabled = !pend.length;
    $('hint').disabled = !myTurn() || suggesting || !!pend.length;
    $('actions').classList.toggle('done', st.over);
    var act = $('act');
    act.disabled = !st.over && (!myTurn() || pend.length !== need());
    act.classList.toggle('warn', !!me.foul && !st.over && !act.disabled);
    act.textContent = st.over ? 'Next hand →' : !myTurn() ? 'Waiting…' : act.disabled ?
      'Place ' + (need() - pend.length) + (pend.length ? ' more' : ' cards') : me.foul ? 'Confirm foul' : 'Confirm';
    fresh = {};
  }

  function sheetHTML() {
    var level = S.nextLevel || S.level;
    var seg = LEVELS.map(function (l) {
      var k = S.stats[l];
      return '<button type="button" data-level="' + l + '" aria-pressed="' + (l === level) + '">' + LNAME[l] +
        '<small>' + (k.h ? signed(k.p) + ' in ' + k.h : 'No hands') + '</small></button>';
    }).join('');
    var k = S.stats[level];
    var stats = k.h ? '<p class="note">' + (k.p / k.h).toFixed(1) + ' pts per hand · ' +
      Math.round(100 * k.f / k.h) + '% fouls · ' + k.fl + ' trips to Fantasyland</p>' : '';
    return '<div class="panel">' +
      '<div class="heading"><h2>Game menu</h2><button id="close" aria-label="Close">×</button></div>' +
      '<section><h3>Opponent</h3><div class="seg">' + seg + '</div>' +
      (S.nextLevel ? '<p class="gold">' + LNAME[level] + ' starts next hand.</p>' : '') +
      '<p class="note">' + LDESC[level] + '</p>' + stats + '</section>' +
      '<button class="statsLink" id="viewStats">' + icon('chartIcon') + 'Stats &amp; rating' + icon('chevron') + '</button>' +
      '<label>Four-color deck<input type="checkbox" id="four"' + (S.four ? ' checked' : '') + '></label>' +
      '<label>Skip computer pause<input type="checkbox" id="fast"' + (S.fast ? ' checked' : '') + '></label>' +
      '<p class="note" id="offlineNote">' + offlineNote() + '</p>' +
      '<details class="rules"><summary>How to play &amp; scoring</summary>' +
      '<p>Drag a card to a row or tap a card, then a row. Move highlighted cards between rows, tap to take them back or drag them back to your hand. Hint suggests a full move from a fresh deal using only visible cards. Undo cancels the suggestion.</p>' +
      '<p>Build three rows with 3 cards on top, 5 in the middle, 5 at the bottom. You start with 5 cards, then four times get 3, place 2 and discard 1.</p>' +
      '<p>The bottom must be at least as strong as the middle, and the middle at least as strong as the top. Otherwise the hand is fouled. It loses every row and earns nothing.</p>' +
      '<p>Each row won is 1 point. Winning all three adds 3 more. Royalties are added to the score.</p>' +
      '<table><tr><th>Hand</th><th>Bottom</th><th>Middle</th></tr>' +
      '<tr><td>Three of a kind</td><td>\u2013</td><td>2</td></tr><tr><td>Straight</td><td>2</td><td>4</td></tr>' +
      '<tr><td>Flush</td><td>4</td><td>8</td></tr><tr><td>Full house</td><td>6</td><td>12</td></tr>' +
      '<tr><td>Four of a kind</td><td>10</td><td>20</td></tr><tr><td>Straight flush</td><td>15</td><td>30</td></tr>' +
      '<tr><td>Royal flush</td><td>25</td><td>50</td></tr></table>' +
      '<p>On top, a pair of sixes is 1, sevens 2, and so on up to aces 9. Three of a kind is 10 for twos up to 22 for aces.</p>' +
      '<p>To reach Fantasyland, finish with queens or better on top without fouling to get all 14 cards of the next hand at once. You stay there with three of a kind on top or four of a kind or better at the bottom.</p></details>' +
      '<button class="danger" id="reset">Reset scores &amp; ratings</button>' +
      '<div class="ver">Pineapple ' + VERSION + '</div></div>';
  }
  function breakdownHTML() {
    var r = S.st.result;
    var hands = S.st.players.map(function (pl) {
      return OFC.boardInfo(pl.board).v.map(function (v) { return OFC.handName(v, true); });
    });
    var lines = ROWS.map(function (row, i) {
      return '<tr><th>' + row + '</th><td>' + hands[0][i] + '</td><td>' + hands[1][i] +
        '</td><td>' + signed(r.rows[i]) + '</td></tr>';
    }).join('');
    return '<div class="panel rules"><div class="heading"><h2>Score breakdown</h2><button id="close" aria-label="Close">×</button></div>' +
      '<table><tr><th>Row</th><th>You</th><th>Computer</th><th>Pts</th></tr>' + lines +
      '<tr><th>Scoop</th><td colspan="3">' + signed(r.scoop) + '</td></tr>' +
      '<tr><th>Royalties</th><td>' + r.roy[0] + '</td><td>' + r.roy[1] + '</td><td>' + signed(r.roy[0] - r.roy[1]) + '</td></tr>' +
      '<tr class="gold"><th>Total</th><td colspan="3">' + signed(r.total) + '</td></tr></table>' +
      [0, 1].map(function (p) {
        return r.foul[p] ? '<p>' + (p ? 'Computer' : 'You') + ' fouled. ' + preview(p).foul + '.</p>' : '';
      }).join('') + '</div>';
  }
  function openSheet(details) {
    resetArmed = false;
    $('sheet').innerHTML = details ? breakdownHTML() : sheetHTML();
    $('sheet').showModal();
  }
  function openStats(level) {
    resetArmed = false;
    PokerStats.show($('sheet'), S.stats, level, LNAME, S.range, function (n) {
      S.range = n; save();
    });
    if (!$('sheet').open) $('sheet').showModal();
  }
  // Capture only after the pointer has moved. Some browsers omit a synthetic
  // click immediately after a drag, so handle short touch taps on release.
  var drag = null, suppressClick = false;
  function cancelDrag() {
    if (!drag) return;
    var d = drag;
    drag = null;
    if (d.copy) {
      d.copy.remove();
      d.source.classList.remove('dragSource');
      if (d.target) d.target.classList.remove('dropTarget');
      if ($('app').hasPointerCapture(d.id)) $('app').releasePointerCapture(d.id);
    }
  }
  function dropTarget(e) {
    var hit = document.elementFromPoint(e.clientX, e.clientY);
    if (!hit || hit.closest('.info,#actions')) return null;
    if (drag.pending && hit.closest('#tray')) return $('tray');
    var row = hit.closest('#me .row');
    if (!row || rowFree(+row.dataset.row) <= 0 || row.contains(drag.source)) return null;
    return row;
  }
  $('app').addEventListener('pointerdown', function (e) {
    if (drag || !e.isPrimary || e.button !== 0) return;
    suppressClick = false;
    var source = e.target.closest('button[data-hand]:enabled,button[data-pend]');
    if (!source && e.pointerType === 'touch' && !e.target.closest('.info')) {
      source = e.target.closest('#me .row.open');
    }
    if (!source || !myTurn() || suggesting) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, source: source,
      pending: source.hasAttribute('data-pend'), card: +(source.dataset.pend || source.dataset.hand) };
  });
  window.addEventListener('pointermove', function (e) {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.copy) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      if (drag.source.matches('.row')) { suppressClick = true; cancelDrag(); return; }
      $('app').setPointerCapture(e.pointerId);
      suppressClick = true;
      var source = drag.source, copy = source.cloneNode(true);
      copy.classList.add('floating');
      copy.removeAttribute('data-hand');
      copy.removeAttribute('data-pend');
      copy.setAttribute('aria-hidden', 'true');
      copy.tabIndex = -1;
      copy.style.setProperty('--w', source.offsetWidth + 'px');
      document.body.appendChild(copy);
      drag.copy = copy;
      source.classList.add('dragSource');
    }
    drag.copy.style.left = e.clientX + 'px';
    drag.copy.style.top = e.clientY + 'px';
    var target = dropTarget(e);
    if (drag.target !== target) {
      if (drag.target) drag.target.classList.remove('dropTarget');
      drag.target = target;
      if (target) target.classList.add('dropTarget');
    }
  });
  window.addEventListener('pointerup', function (e) {
    if (!drag || drag.id !== e.pointerId) return;
    var d = drag, target = d.copy && dropTarget(e);
    cancelDrag();
    if (!d.copy && e.pointerType === 'touch') {
      suppressClick = true;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7) cardTap(d.source);
      return;
    }
    if (!target || !myTurn() || suggesting) return;
    if (target === $('tray')) return unplace(d.card);
    if (d.pending) {
      pend = pend.filter(function (x) { return x.card !== d.card; });
      suggested = false;
    }
    sel = d.card;
    place(+target.dataset.row);
  });
  window.addEventListener('pointercancel', function (e) { if (drag && drag.id === e.pointerId) cancelDrag(); });
  $('app').addEventListener('lostpointercapture', function (e) {
    if (e.target === $('app') && drag && drag.id === e.pointerId) cancelDrag();
  });
  window.addEventListener('blur', cancelDrag);
  function cardTap(t) {
    var h = t.closest('[data-hand]');
    if (h) {
      if (myTurn() && !suggesting && pend.length < need()) { sel = +h.dataset.hand; save(); render(); }
      return;
    }
    var pd = t.closest('[data-pend]');
    if (pd) { unplace(+pd.dataset.pend); return; }
    var row = t.closest('#me .row.open');
    if (row && !t.closest('.info')) place(+row.dataset.row);
  }
  $('app').addEventListener('click', function (e) {
    if (drag || (suppressClick && (e.detail || e.pointerType))) return;
    var t = e.target;
    var sort = t.closest('#sortHand button');
    if (sort) {
      S.flSort = sort.dataset.sort;
      save();
      $('sortHand').querySelectorAll('button').forEach(function (b) {
        b.setAttribute('aria-pressed', b === sort);
      });
      $('hand').innerHTML = handHTML();
      return;
    }
    if (t.closest('#score')) return openStats(S.level);
    if (t.closest('#menu,#mode,#offline,#details')) { openSheet(!!t.closest('#details')); return; }
    if (t.closest('#act')) { if (S.st.over) startHand(); else confirmMove(); return; }
    if (t.closest('#undo')) return undo();
    if (t.closest('#hint')) return hint();
    cardTap(t);
  });
  $('sheet').addEventListener('change', function (e) {
    if (e.target.matches('#four,#fast')) {
      S[e.target.id] = e.target.checked;
      save(); render();
    }
  });
  $('sheet').addEventListener('click', function (e) {
    var t = e.target, lv = t.closest('[data-level]');
    if (t.closest('#viewStats')) return openStats(S.nextLevel || S.level);
    if (lv) {
      var choice = lv.dataset.level;
      // Once either player has committed, keep this hand and its score with the same opponent.
      if (myTurn() && !S.st.players.some(function (pl) { return OFC.placedCount(pl); })) S.level = choice;
      S.nextLevel = choice === S.level ? null : choice;
      resetArmed = false; save(); render(); $('sheet').innerHTML = sheetHTML(); return;
    }
    if (t.closest('#reset')) {
      if (!resetArmed) { resetArmed = true; t.textContent = 'Tap again to erase scores, ratings and history'; return; }
      resetArmed = false; S.stats = blankStats(); save(); render();
      $('sheet').innerHTML = sheetHTML(); return;
    }
    if (t.closest('#close') || t === $('sheet')) $('sheet').close();
  });
  window.addEventListener('resize', render);

  // Show readiness only after the active worker verifies all files for this scope.
  function offlineNote() {
    if (!storageOK) return 'Saving is unavailable. Keep this tab open to keep your hand.';
    if (offline === 'Offline ready') return 'Offline ready. You can reopen this game on this device without a connection.';
    if (offline === 'Local file') return 'This file works offline. Reopen the same file to resume if your browser allows local storage.';
    if (offline === 'Checking') return 'Checking the offline copy…';
    return 'Keep this tab open. Reopen online over HTTPS to set up offline play.';
  }
  function showOffline() {
    var ready = storageOK && (offline === 'Offline ready' || offline === 'Local file');
    var label = storageOK ? offline : 'Not saving';
    $('offline').classList.toggle('ready', ready);
    $('offline').title = offlineNote();
    $('offline').setAttribute('aria-label', label);
    $('offline').innerHTML = (ready ? icon('cloud') : '') + '<span>' + label + '</span>';
    if ($('offlineNote')) $('offlineNote').textContent = offlineNote();
  }
  function setupOffline() {
    function unavailable() { offline = 'Tab only'; showOffline(); }
    if ($('inlineWorker')) { offline = 'Local file'; showOffline(); return; }
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol) || location.search.includes('nosw'))
      return unavailable();
    var sw = navigator.serviceWorker, timer;
    function check() {
      clearTimeout(timer);
      timer = setTimeout(unavailable, 10000);
      if (sw.controller) sw.controller.postMessage('offline-check');
    }
    sw.addEventListener('message', function (e) {
      if (e.source !== sw.controller || typeof e.data.offlineReady !== 'boolean') return;
      clearTimeout(timer);
      offline = e.data.offlineReady ? 'Offline ready' : 'Tab only';
      showOffline();
    });
    sw.addEventListener('controllerchange', check);
    window.addEventListener('pageshow', check);
    check();
    sw.register('sw.js').then(check).catch(function () { if (!sw.controller) unavailable(); });
  }

  startWorker();
  if (S.st && S.st.deck && S.st.players) advance(S.draft); else startHand();
  setupOffline();
})();
