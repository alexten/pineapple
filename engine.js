/* Pineapple Open-Face Chinese poker: rules, scoring and the computer opponent.
 * One file, no dependencies. Loads in a page, in a Web Worker and in Node.
 *
 * Cards are integers 0..51: rank = c >> 2 (0 = deuce .. 12 = ace), suit = c & 3.
 * A board is 13 slots: 0-2 top, 3-7 middle, 8-12 bottom; -1 = empty. Rows fill left to right.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OFC = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- hand evaluation
  var POP = new Uint8Array(8192), HIBIT = new Int8Array(8192);
  for (var mm = 1; mm < 8192; mm++) { POP[mm] = POP[mm >> 1] + (mm & 1); HIBIT[mm] = 31 - Math.clz32(mm); }
  var cnt = new Uint8Array(13);

  // Value = category << 26 | tie-breakers. Categories: 0 high card, 1 pair, 2 two pair,
  // 3 trips, 4 straight, 5 flush, 6 full house, 7 quads, 8 straight flush.
  function eval5(a, b, c, d, e) {
    var r0 = a >> 2, r1 = b >> 2, r2 = c >> 2, r3 = d >> 2, r4 = e >> 2;
    var mask = (1 << r0) | (1 << r1) | (1 << r2) | (1 << r3) | (1 << r4);
    var distinct = POP[mask];
    if (distinct === 5) {
      var s = a & 3;
      var flush = s === (b & 3) && s === (c & 3) && s === (d & 3) && s === (e & 3);
      var top = -1;
      if (mask === 0x100F) top = 3;                       // wheel: A-2-3-4-5
      else { var low = mask & -mask; if (mask / low === 31) top = HIBIT[mask]; }
      if (top >= 0) return ((flush ? 8 : 4) << 26) | top;
      return ((flush ? 5 : 0) << 26) | mask;
    }
    cnt[r0]++; cnt[r1]++; cnt[r2]++; cnt[r3]++; cnt[r4]++;
    var v;
    if (distinct === 4) {
      var p = cnt[r0] === 2 ? r0 : cnt[r1] === 2 ? r1 : cnt[r2] === 2 ? r2 : r3;
      v = (1 << 26) | (p << 13) | (mask ^ (1 << p));
    } else if (distinct === 3) {
      var t = cnt[r0] === 3 ? r0 : cnt[r1] === 3 ? r1 : cnt[r2] === 3 ? r2 : -1;
      if (t >= 0) v = (3 << 26) | (t << 13) | (mask ^ (1 << t));
      else {
        var k = cnt[r0] === 1 ? r0 : cnt[r1] === 1 ? r1 : cnt[r2] === 1 ? r2 : cnt[r3] === 1 ? r3 : r4;
        var pm = mask ^ (1 << k), hi = HIBIT[pm], lo = HIBIT[pm ^ (1 << hi)];
        v = (2 << 26) | (hi << 8) | (lo << 4) | k;
      }
    } else {
      var other = HIBIT[mask ^ (1 << r0)], c0 = cnt[r0];
      if (c0 === 4) v = (7 << 26) | (r0 << 4) | other;
      else if (c0 === 1) v = (7 << 26) | (other << 4) | r0;
      else if (c0 === 3) v = (6 << 26) | (r0 << 4) | other;
      else v = (6 << 26) | (other << 4) | r0;
    }
    cnt[r0] = 0; cnt[r1] = 0; cnt[r2] = 0; cnt[r3] = 0; cnt[r4] = 0;
    return v;
  }

  // Three-card top row, on the same scale as eval5 so rows can be compared for fouls.
  function eval3(a, b, c) {
    var r0 = a >> 2, r1 = b >> 2, r2 = c >> 2;
    if (r0 === r1) return r1 === r2 ? (3 << 26) | (r0 << 13) : (1 << 26) | (r0 << 13) | (1 << r2);
    if (r0 === r2) return (1 << 26) | (r0 << 13) | (1 << r1);
    if (r1 === r2) return (1 << 26) | (r1 << 13) | (1 << r0);
    return (1 << r0) | (1 << r1) | (1 << r2);
  }

  var QQ_MIN = (1 << 26) | (10 << 13);                    // queens or better on top
  var MID_ROY = [0, 0, 0, 2, 4, 8, 12, 20, 30], BOT_ROY = [0, 0, 0, 0, 2, 4, 6, 10, 15];

  function royTop(v) {
    var cat = v >>> 26;
    if (cat === 1) { var p = (v >> 13) & 15; return p >= 4 ? p - 3 : 0; }   // 66 = 1 .. AA = 9
    if (cat === 3) return 10 + ((v >> 13) & 15);                            // 222 = 10 .. AAA = 22
    return 0;
  }
  function royMid(v) { var cat = v >>> 26; return cat === 8 && (v & 15) === 12 ? 50 : MID_ROY[cat]; }
  function royBot(v) { var cat = v >>> 26; return cat === 8 && (v & 15) === 12 ? 25 : BOT_ROY[cat]; }

  // Coarse strength bucket (category x leading rank), used for win-probability tables.
  function bucket(v) {
    var cat = v >>> 26;
    switch (cat) {
      case 0: case 5: return cat * 13 + HIBIT[v & 0x1FFF];
      case 1: case 3: return cat * 13 + ((v >> 13) & 15);
      case 2: return 26 + ((v >> 8) & 15);
      case 4: case 8: return cat * 13 + (v & 15);
      default: return cat * 13 + ((v >> 4) & 15);
    }
  }

  var RANK_NAMES = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
  var RANK_CH = '23456789TJQKA';
  function handName(v, detailed) {
    var cat = v >>> 26;
    function rank(r) { return RANK_CH[r & 15].replace('T', '10'); }
    if (detailed) {
      switch (cat) {
        case 2: return 'Two pair (' + rank(v >> 8) + ', ' + rank(v >> 4) + ')';
        case 4: return rank(v) + '-high straight';
        case 5: return rank(HIBIT[v & 0x1FFF]) + '-high flush';
        case 6: return 'Full house (' + rank(v >> 4) + ' over ' + rank(v) + ')';
        case 8: if ((v & 15) !== 12) return rank(v) + '-high straight flush';
      }
    }
    switch (cat) {
      case 0: return RANK_CH[HIBIT[v & 0x1FFF]].replace('T', '10') + ' high';
      case 1: return 'Pair of ' + RANK_NAMES[(v >> 13) & 15];
      case 2: return 'Two pair';
      case 3: return 'Three ' + RANK_NAMES[(v >> 13) & 15];
      case 4: return 'Straight';
      case 5: return 'Flush';
      case 6: return 'Full house';
      case 7: return 'Four of a kind';
      default: return (v & 15) === 12 ? 'Royal flush' : 'Straight flush';
    }
  }
  function cardStr(c) { return c < 0 ? '--' : RANK_CH[c >> 2] + 'shdc'[c & 3]; }

  // ---------------------------------------------------------------- random numbers
  function RNG(seed) { this.s = (seed >>> 0) || 0x9E3779B9; }
  RNG.prototype.next = function () {
    var x = this.s; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.s = x; return x;
  };
  RNG.prototype.int = function (n) { return this.next() % n; };
  RNG.prototype.float = function () { return this.next() / 4294967296; };
  var R = new RNG(12345);

  // ---------------------------------------------------------------- win-probability tables
  // TBL[row][bucket] = chance that a finished row of that strength beats the opponent's row.
  // TBL_N: against an ordinary hand. TBL_F: against a Fantasyland hand.
  function guessTables() {
    var t = [new Float32Array(117), new Float32Array(117), new Float32Array(117)];
    for (var cat = 0; cat < 9; cat++) for (var r = 0; r < 13; r++) {
      var i = cat * 13 + r;
      t[0][i] = cat === 0 ? 0.03 + 0.025 * r : cat === 1 ? 0.40 + 0.045 * r : 0.99;
      t[1][i] = cat === 0 ? 0.02 + 0.012 * r : cat === 1 ? 0.20 + 0.035 * r : cat === 2 ? 0.66 + 0.015 * r :
        cat === 3 ? 0.86 + 0.005 * r : cat === 4 ? 0.93 : cat === 5 ? 0.96 : cat === 6 ? 0.985 : 0.995;
      t[2][i] = cat === 0 ? 0.01 : cat === 1 ? 0.03 + 0.008 * r : cat === 2 ? 0.15 + 0.015 * r :
        cat === 3 ? 0.36 + 0.006 * r : cat === 4 ? 0.45 + 0.01 * r : cat === 5 ? 0.62 + 0.012 * r :
          cat === 6 ? 0.86 + 0.008 * r : cat === 7 ? 0.98 : 0.995;
    }
    return t;
  }
  // TABLES-BEGIN (rewritten by tools/selfplay.js --tables)
  var TBL_N_DATA = [[0,0,0.004,0.01,0.013,0.018,0.03,0.048,0.074,0.12,0.217,0.372,0.543,0.637,0.657,0.671,0.68,0.696,0.723,0.754,0.788,0.824,0.852,0.903,0.955,0.985,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,0,0,0,0,0,0,0,0.001,0.002,0.007,0.026,0.073,0.116,0.138,0.166,0.199,0.228,0.26,0.297,0.333,0.372,0.416,0.461,0.515,0.598,0.645,0.649,0.662,0.678,0.695,0.714,0.74,0.764,0.781,0.804,0.824,0.843,0.865,0.875,0.884,0.898,0.904,0.907,0.912,0.917,0.925,0.934,0.946,0.955,0.961,0.968,0.97,0.97,0.97,0.97,0.971,0.972,0.972,0.972,0.973,0.975,0.976,0.976,0.978,0.979,0.979,0.979,0.979,0.979,0.979,0.979,0.979,0.979,0.979,0.98,0.983,0.987,0.991,0.993,0.993,0.994,0.994,0.994,0.996,0.999,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,0,0,0,0,0,0,0,0,0,0,0,0.003,0.007,0.01,0.013,0.016,0.019,0.022,0.032,0.042,0.056,0.072,0.088,0.104,0.12,0.129,0.131,0.135,0.145,0.157,0.173,0.191,0.208,0.236,0.266,0.293,0.324,0.364,0.389,0.397,0.407,0.415,0.424,0.432,0.441,0.45,0.462,0.476,0.491,0.506,0.517,0.521,0.521,0.521,0.522,0.524,0.528,0.536,0.542,0.546,0.552,0.558,0.566,0.573,0.576,0.576,0.576,0.576,0.576,0.576,0.576,0.581,0.591,0.603,0.619,0.645,0.705,0.753,0.769,0.786,0.8,0.814,0.829,0.85,0.873,0.891,0.904,0.922,0.944,0.964,0.976,0.978,0.978,0.979,0.981,0.984,0.985,0.987,0.99,0.993,0.994,0.996,0.997,0.997,0.997,0.997,0.998,0.999,1,1,1,1,1,1,1,1]];
  var TBL_F_DATA = [[0,0,0,0,0.001,0.003,0.008,0.014,0.025,0.041,0.068,0.129,0.232,0.293,0.294,0.3,0.308,0.321,0.343,0.378,0.424,0.478,0.551,0.644,0.752,0.881,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.95,0.954,0.961,0.967,0.972,0.976,0.979,0.981,0.983,0.988,0.993,0.995,0.996,0.999,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,0,0,0,0,0,0,0,0,0,0,0.001,0.006,0.01,0.011,0.014,0.017,0.021,0.026,0.029,0.037,0.054,0.078,0.111,0.15,0.193,0.216,0.219,0.225,0.238,0.263,0.297,0.334,0.369,0.403,0.437,0.467,0.486,0.493,0.499,0.509,0.515,0.522,0.528,0.534,0.541,0.546,0.549,0.554,0.561,0.569,0.575,0.576,0.576,0.576,0.598,0.636,0.663,0.688,0.719,0.743,0.758,0.771,0.784,0.796,0.801,0.801,0.801,0.801,0.801,0.802,0.804,0.806,0.813,0.828,0.856,0.892,0.93,0.954,0.961,0.968,0.974,0.978,0.982,0.988,0.993,0.995,0.996,0.998,0.999,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.001,0.004,0.008,0.011,0.015,0.023,0.036,0.048,0.059,0.069,0.078,0.083,0.083,0.083,0.083,0.083,0.083,0.084,0.085,0.085,0.085,0.085,0.085,0.086,0.087,0.088,0.088,0.088,0.097,0.113,0.126,0.141,0.155,0.167,0.18,0.199,0.226,0.25,0.261,0.261,0.261,0.261,0.261,0.263,0.268,0.273,0.28,0.301,0.341,0.401,0.513,0.599,0.623,0.647,0.666,0.692,0.722,0.745,0.769,0.798,0.831,0.861,0.894,0.925,0.939,0.941,0.943,0.946,0.948,0.95,0.953,0.954,0.955,0.955,0.956,0.961,0.965,0.966,0.966,0.966,0.969,0.972,0.975,0.978,0.981,0.985,0.988,0.992,0.996,0.999]];
  // TABLES-END
  function toTables(d) { return d ? d.map(function (a) { return Float32Array.from(a); }) : guessTables(); }
  var TBL_N = toTables(TBL_N_DATA), TBL_F = toTables(TBL_F_DATA);

  // ---------------------------------------------------------------- board evaluation
  var E_foul = 0, E_roy = 0, E_vt = 0, E_vm = 0, E_vb = 0;
  function evalBoard(b) {
    var vt = eval3(b[0], b[1], b[2]);
    var vm = eval5(b[3], b[4], b[5], b[6], b[7]);
    var vb = eval5(b[8], b[9], b[10], b[11], b[12]);
    E_vt = vt; E_vm = vm; E_vb = vb;
    if (vt > vm || vm > vb) { E_foul = 1; E_roy = 0; return; }
    E_foul = 0; E_roy = royTop(vt) + royMid(vm) + royBot(vb);
  }

  // Value of the board just evaluated when the opponent's final hand is not known.
  // Zero point: a foul is -6, everything else is measured against it.
  function solo(P) {
    if (E_foul) return -6;
    var t = P.tbl, pt = t[0][bucket(E_vt)], pm = t[1][bucket(E_vm)], pb = t[2][bucket(E_vb)];
    var v = E_roy + P.oppv * (2 * (pt + pm + pb) - 3 + 3 * (pt * pm * pb - (1 - pt) * (1 - pm) * (1 - pb)));
    if (P.flv !== 0) {
      if (P.stay) { if ((E_vt >>> 26) === 3 || (E_vb >>> 26) >= 7) v += P.flv; }
      else if (E_vt >= QQ_MIN) v += P.flv;
    }
    return v;
  }

  // ---------------------------------------------------------------- actions
  // Three cards: code = discard * 9 + rowX * 3 + rowY, X and Y being the two kept cards in order.
  // Five cards: code = five base-3 digits, one row per card.
  function enum3(fT, fM, fB, out) {
    var na = 0;
    for (var d = 0; d < 3; d++) for (var rx = 0; rx < 3; rx++) {
      var fx = rx === 0 ? fT : rx === 1 ? fM : fB;
      if (fx === 0) continue;
      for (var ry = 0; ry < 3; ry++) {
        var fy = ry === 0 ? fT : ry === 1 ? fM : fB;
        if (fy === 0 || (rx === ry && fx < 2)) continue;
        out[na++] = d * 9 + rx * 3 + ry;
      }
    }
    return na;
  }
  function enum5(fT, fM, fB, out) {
    var na = 0;
    for (var code = 0; code < 243; code++) {
      var c = code, t = 0, m = 0, bo = 0;
      for (var i = 0; i < 5; i++) { var r = c % 3; c = (c / 3) | 0; if (r === 0) t++; else if (r === 1) m++; else bo++; }
      if (t <= fT && m <= fM && bo <= fB) out[na++] = code;
    }
    return na;
  }
  function applyCode(B, t, m, bo, cards, nc, code) {
    if (nc === 3) {
      var d = (code / 9) | 0, rx = ((code / 3) | 0) % 3, ry = code % 3;
      var x = cards[d === 0 ? 1 : 0], y = cards[d === 2 ? 1 : 2];
      if (rx === 0) B[t++] = x; else if (rx === 1) B[3 + m++] = x; else B[8 + bo++] = x;
      if (ry === 0) B[t++] = y; else if (ry === 1) B[3 + m++] = y; else B[8 + bo++] = y;
    } else {
      var c = code;
      for (var i = 0; i < 5; i++) {
        var r = c % 3; c = (c / 3) | 0; var z = cards[i];
        if (r === 0) B[t++] = z; else if (r === 1) B[3 + m++] = z; else B[8 + bo++] = z;
      }
    }
  }
  function recount(b, n) {
    var t = 0, m = 0, bo = 0, i;
    for (i = 0; i < 3; i++) if (b[i] >= 0) t++;
    for (i = 3; i < 8; i++) if (b[i] >= 0) m++;
    for (i = 8; i < 13; i++) if (b[i] >= 0) bo++;
    n[0] = t; n[1] = m; n[2] = bo;
  }
  function decodeMove(cards, nc, code) {
    var out = { placements: [], discard: null };
    if (nc === 3) {
      var d = (code / 9) | 0, rx = ((code / 3) | 0) % 3, ry = code % 3;
      out.placements.push({ card: cards[d === 0 ? 1 : 0], row: rx }, { card: cards[d === 2 ? 1 : 2], row: ry });
      out.discard = cards[d];
    } else {
      var c = code;
      for (var i = 0; i < 5; i++) { out.placements.push({ card: cards[i], row: c % 3 }); c = (c / 3) | 0; }
    }
    return out;
  }

  // ---------------------------------------------------------------- base policy
  // Scores every legal placement by filling the rest of the board with random unseen cards
  // k times and averaging the outcome. Cautious and cheap; the search below builds on it.
  // Near the end a blind fill is too gloomy, so deal the next three cards and take the best
  // legal way to place them. With two streets left (fill = 1) the last two slots are filled blind.
  var DB = new Int8Array(13), DN = new Int8Array(3), CODES3 = new Int16Array(27);
  function deepBest(B, P, fill) {
    recount(B, DN);
    var na = enum3(3 - DN[0], 5 - DN[1], 5 - DN[2], CODES3), best = -1e9;
    for (var a = 0; a < na; a++) {
      for (var s = 0; s < 13; s++) DB[s] = B[s];
      applyCode(DB, DN[0], DN[1], DN[2], POOL, 3, CODES3[a]);
      if (fill) { var f = 3; for (s = 0; s < 13; s++) if (DB[s] < 0) DB[s] = POOL[f++]; }
      evalBoard(DB);
      var v = solo(P);
      if (v > best) best = v;
    }
    return best;
  }
  var CODES = new Int16Array(243), VAL = new Float64Array(243), PB = new Int8Array(13), POOL = new Int8Array(52);
  var P0_NA = 0;
  function p0Pick(b, n, cards, nc, deck, ps, pe, k, P) {
    var fT = 3 - n[0], fM = 5 - n[1], fB = 5 - n[2];
    var na = nc === 3 ? enum3(fT, fM, fB, CODES) : enum5(fT, fM, fB, CODES);
    var eAfter = fT + fM + fB - (nc === 3 ? 2 : 5);
    if (eAfter === 0) k = 1;
    var pl = pe - ps, i, a, s, j;
    for (i = 0; i < pl; i++) POOL[i] = deck[ps + i];
    for (a = 0; a < na; a++) VAL[a] = 0;
    var n0 = n[0], n1 = n[1], n2 = n[2];
    var deep = P.deep && nc === 3 && eAfter === 2, deep2 = P.deep2 && nc === 3 && eAfter === 4;
    var nsh = deep ? 3 : deep2 ? 5 : eAfter;
    for (j = 0; j < k; j++) {
      for (i = 0; i < nsh; i++) { var r = i + R.int(pl - i), tmp = POOL[i]; POOL[i] = POOL[r]; POOL[r] = tmp; }
      for (a = 0; a < na; a++) {
        for (s = 0; s < 13; s++) PB[s] = b[s];
        applyCode(PB, n0, n1, n2, cards, nc, CODES[a]);
        if (deep) { VAL[a] += deepBest(PB, P, 0); continue; }
        if (deep2) { VAL[a] += deepBest(PB, P, 1); continue; }
        var f = 0;
        for (s = 0; s < 13; s++) if (PB[s] < 0) PB[s] = POOL[f++];
        evalBoard(PB);
        VAL[a] += solo(P);
      }
    }
    P0_NA = na;
    var best = 0, bv = -1e9, noise = P.noise || 0;
    for (a = 0; a < na; a++) {
      var v = VAL[a] / k;
      if (noise) v += noise * (R.float() + R.float() - 1);
      VAL[a] = v;
      if (v > bv) { bv = v; best = a; }
    }
    return CODES[best];
  }

  // ---------------------------------------------------------------- search
  var O_foul = 0, O_roy = 0, O_vt = 0, O_vm = 0, O_vb = 0;      // the sampled opponent's final hand
  var OB = new Int8Array(13), ON = new Int8Array(3), OH = new Int8Array(5);
  var RB = new Int8Array(13), RN = new Int8Array(3), RH = new Int8Array(3);
  var FB = new Int8Array(13), CODES2 = new Int16Array(27);

  // Plays the opponent's visible board out to the end with the base policy, drawing from the
  // back of the sampled deck, and records the result.
  function simOpp(ob, on, deck, len, k, P) {
    var s, end = len, c;
    for (s = 0; s < 13; s++) OB[s] = ob[s];
    ON[0] = on[0]; ON[1] = on[1]; ON[2] = on[2];
    if (ON[0] + ON[1] + ON[2] === 0) {
      for (s = 0; s < 5; s++) OH[s] = deck[end - 5 + s];
      end -= 5;
      c = p0Pick(OB, ON, OH, 5, deck, 0, end, k, P);
      applyCode(OB, 0, 0, 0, OH, 5, c); recount(OB, ON);
    }
    while (ON[0] + ON[1] + ON[2] < 13) {
      OH[0] = deck[end - 3]; OH[1] = deck[end - 2]; OH[2] = deck[end - 1]; end -= 3;
      c = p0Pick(OB, ON, OH, 3, deck, 0, end, k, P);
      applyCode(OB, ON[0], ON[1], ON[2], OH, 3, c); recount(OB, ON);
    }
    evalBoard(OB);
    O_foul = E_foul; O_roy = E_roy; O_vt = E_vt; O_vm = E_vm; O_vb = E_vb;
  }

  // Exact score of the board just evaluated against the sampled opponent hand.
  function scoreVsOpp() {
    if (E_foul) return O_foul ? 0 : -6 - O_roy;
    if (O_foul) return 6 + E_roy;
    var w = 0, l = 0;
    if (E_vt > O_vt) w++; else if (E_vt < O_vt) l++;
    if (E_vm > O_vm) w++; else if (E_vm < O_vm) l++;
    if (E_vb > O_vb) w++; else if (E_vb < O_vb) l++;
    return w - l + (w === 3 ? 3 : l === 3 ? -3 : 0) + E_roy - O_roy;
  }
  function finalVal(useOpp, P) {
    if (!useOpp) return solo(P);
    var v = scoreVsOpp();
    if (!E_foul && E_vt >= QQ_MIN) v += P.flv;
    return v;
  }
  // Last street: try every placement of the three cards and keep the best outcome.
  function bestFinal(b, n, hand, useOpp, P) {
    var na = enum3(3 - n[0], 5 - n[1], 5 - n[2], CODES2), best = -1e9;
    for (var a = 0; a < na; a++) {
      for (var s = 0; s < 13; s++) FB[s] = b[s];
      applyCode(FB, n[0], n[1], n[2], hand, 3, CODES2[a]);
      evalBoard(FB);
      var v = finalVal(useOpp, P);
      if (v > best) best = v;
    }
    return best;
  }
  // Plays my board out after a candidate move: base policy on the middle streets, exact on the last.
  function rollout(b, n, hand, nc, code, deck, len, useOpp, P, k) {
    var s, pos = 0;
    for (s = 0; s < 13; s++) RB[s] = b[s];
    applyCode(RB, n[0], n[1], n[2], hand, nc, code); recount(RB, RN);
    for (;;) {
      var e = 13 - RN[0] - RN[1] - RN[2];
      if (e === 0) { evalBoard(RB); return finalVal(useOpp, P); }
      RH[0] = deck[pos]; RH[1] = deck[pos + 1]; RH[2] = deck[pos + 2]; pos += 3;
      if (e === 2) return bestFinal(RB, RN, RH, useOpp, P);
      var c = p0Pick(RB, RN, RH, 3, deck, pos, len, k, P);
      applyCode(RB, RN[0], RN[1], RN[2], RH, 3, c); recount(RB, RN);
    }
  }

  function unseenFor(view) {
    var seen = new Uint8Array(52), i, out = [];
    function mark(arr) { for (var j = 0; j < arr.length; j++) if (arr[j] >= 0) seen[arr[j]] = 1; }
    mark(view.board); mark(view.hand); mark(view.discards); mark(view.oppBoard);
    for (i = 0; i < 52; i++) if (!seen[i]) out.push(i);
    return Uint8Array.from(out);
  }
  function shuffleInto(src, dst, len) {
    for (var i = 0; i < len; i++) dst[i] = src[i];
    for (i = len - 1; i > 0; i--) { var r = R.int(i + 1), t = dst[i]; dst[i] = dst[r]; dst[r] = t; }
  }
  function ownParams(view, L) {
    return { tbl: view.oppHidden ? TBL_F : TBL_N, oppv: view.oppHidden ? 1 : 0.75, flv: L.flv, stay: false, noise: L.noise || 0, deep: !!L.deep, deep2: !!L.deep2 };
  }
  var OPP_P = { tbl: TBL_N, oppv: 0.75, flv: 6, stay: false, noise: 0 };

  // Both players have two empty slots. The opponent will see our move before
  // replying. Average their best response over all equally likely draws.
  function exactLast(b, n, hand, cand, ob, on, unseen, P) {
    var replies = new Int16Array(27);
    var count = enum3(3 - on[0], 5 - on[1], 5 - on[2], replies);
    var mine = cand.map(function (code) {
      var board = b.slice();
      applyCode(board, n[0], n[1], n[2], hand, 3, code);
      return boardInfo(board);
    });
    var sum = new Float64Array(cand.length), worst = new Float64Array(cand.length);
    for (var i = 0; i < unseen.length - 2; i++) {
      OH[0] = unseen[i];
      for (var j = i + 1; j < unseen.length - 1; j++) {
        OH[1] = unseen[j];
        for (var k = j + 1; k < unseen.length; k++) {
          OH[2] = unseen[k];
          worst.fill(Infinity);
          for (var r = 0; r < count; r++) {
            OB.set(ob);
            applyCode(OB, on[0], on[1], on[2], OH, 3, replies[r]);
            evalBoard(OB);
            O_foul = E_foul; O_roy = E_roy; O_vt = E_vt; O_vm = E_vm; O_vb = E_vb;
            var ticket = !O_foul && O_vt >= QQ_MIN ? P.flv : 0;
            for (var a = 0; a < mine.length; a++) {
              var m = mine[a];
              E_foul = m.foul; E_roy = m.roy[0] + m.roy[1] + m.roy[2];
              E_vt = m.v[0]; E_vm = m.v[1]; E_vb = m.v[2];
              worst[a] = Math.min(worst[a], finalVal(true, P) - ticket);
            }
          }
          for (a = 0; a < mine.length; a++) sum[a] += worst[a];
        }
      }
    }
    var best = 0;
    for (var x = 1; x < mine.length; x++) {
      if (sum[x] > sum[best] || (sum[x] === sum[best] && mine[best].foul && !mine[x].foul)) best = x;
    }
    return decodeMove(hand, 3, cand[best]);
  }

  function search(view, L) {
    var b = Int8Array.from(view.board), n = new Int8Array(3); recount(b, n);
    var ob = Int8Array.from(view.oppBoard), on = new Int8Array(3); recount(ob, on);
    var hand = Int8Array.from(view.hand), nc = hand.length;
    var oppPlaced = on[0] + on[1] + on[2];
    var useOpp = !view.oppHidden && oppPlaced > 0;
    var unseen = unseenFor(view), len = unseen.length, deck = new Uint8Array(len);
    var P = ownParams(view, L); P.noise = 0;
    var cand = [], a, s;

    if (nc === 5) {
      p0Pick(b, n, hand, 5, unseen, 0, len, L.kPre, P);
      var order = [];
      for (a = 0; a < P0_NA; a++) order.push({ code: CODES[a], v: VAL[a] });
      order.sort(function (x, y) { return y.v - x.v; });
      for (a = 0; a < Math.min(L.pre, order.length); a++) cand.push(order[a].code);
    } else {
      var tmp = new Int16Array(27), na = enum3(3 - n[0], 5 - n[1], 5 - n[2], tmp);
      for (a = 0; a < na; a++) cand.push(tmp[a]);
    }
    var sum = new Float64Array(cand.length), alive = [];
    for (a = 0; a < cand.length; a++) alive.push(a);
    var lastStreet = nc === 3 && n[0] + n[1] + n[2] === 11;
    if (L.exactLast && lastStreet && useOpp && oppPlaced === 11)
      return exactLast(b, n, hand, cand, ob, on, unseen, P);
    var rounds = lastStreet ? [[useOpp && oppPlaced < 13 ? L.lastN : 1, 1]] : nc === 5 ? L.rounds5 : L.rounds3;

    for (var ri = 0; ri < rounds.length && alive.length > 1; ri++) {
      var ns = rounds[ri][0], keep = rounds[ri][1];
      for (s = 0; s < ns; s++) {
        shuffleInto(unseen, deck, len);
        if (useOpp) simOpp(ob, on, deck, len, L.kOpp, OPP_P);
        for (a = 0; a < alive.length; a++) {
          var ai = alive[a];
          sum[ai] += rollout(b, n, hand, nc, cand[ai], deck, len, useOpp, P, L.kFill);
        }
      }
      alive.sort(function (x, y) { return sum[y] - sum[x]; });
      if (alive.length > keep) alive.length = keep;
    }
    return decodeMove(hand, nc, cand[alive[0]]);
  }

  // Fantasyland: all 14 cards at once, so the best arrangement is found by checking every one.
  function flSolve(cards, P) {
    var n = cards.length, best = -1e9, bB = null, bM = null, bT = null, bD = -1;
    var rest = new Int8Array(n - 5), rest2 = new Int8Array(n - 10);
    var i, j, k, l, m, x, q;
    for (i = 0; i < n - 4; i++) for (j = i + 1; j < n - 3; j++) for (k = j + 1; k < n - 2; k++)
      for (l = k + 1; l < n - 1; l++) for (m = l + 1; m < n; m++) {
        var vb = eval5(cards[i], cards[j], cards[k], cards[l], cards[m]);
        for (x = 0, q = 0; x < n; x++) if (x !== i && x !== j && x !== k && x !== l && x !== m) rest[q++] = cards[x];
        var rn = n - 5, a, b, c, d, e;
        for (a = 0; a < rn - 4; a++) for (b = a + 1; b < rn - 3; b++) for (c = b + 1; c < rn - 2; c++)
          for (d = c + 1; d < rn - 1; d++) for (e = d + 1; e < rn; e++) {
            var vm = eval5(rest[a], rest[b], rest[c], rest[d], rest[e]);
            if (vm > vb) continue;
            for (x = 0, q = 0; x < rn; x++) if (x !== a && x !== b && x !== c && x !== d && x !== e) rest2[q++] = rest[x];
            for (var skip = 0; skip < 4; skip++) {
              var t0 = rest2[skip === 0 ? 1 : 0], t1 = rest2[skip <= 1 ? 2 : 1], t2 = rest2[skip === 3 ? 2 : 3];
              var vt = eval3(t0, t1, t2);
              if (vt > vm) continue;
              E_foul = 0; E_vt = vt; E_vm = vm; E_vb = vb; E_roy = royTop(vt) + royMid(vm) + royBot(vb);
              var v = solo(P);
              if (v > best) {
                best = v; bD = rest2[skip]; bT = [t0, t1, t2];
                bM = [rest[a], rest[b], rest[c], rest[d], rest[e]];
                bB = [cards[i], cards[j], cards[k], cards[l], cards[m]];
              }
            }
          }
      }
    var out = { placements: [], discard: bD };
    bT.forEach(function (c2) { out.placements.push({ card: c2, row: 0 }); });
    bM.forEach(function (c2) { out.placements.push({ card: c2, row: 1 }); });
    bB.forEach(function (c2) { out.placements.push({ card: c2, row: 2 }); });
    return out;
  }

  // ---------------------------------------------------------------- difficulty levels
  // rounds: [samples to add, how many candidates survive]. kFill: random fills per placement in
  // the base policy. flv: what a ticket to Fantasyland is worth, in points.
  var LEVELS = {
    easy: { search: false, kFill: 3, flv: 0, noise: 1.5 },
    normal: { search: true, kFill: 2, kOpp: 2, kPre: 8, pre: 8, lastN: 16, flv: 5, rounds3: [[8, 5], [16, 1]], rounds5: [[6, 3], [12, 1]] },
    hard: { search: true, deep: true, exactLast: true, kFill: 6, kOpp: 3, kPre: 30, pre: 40, lastN: 200, flv: 11, rounds3: [[40, 10], [80, 5], [160, 2], [320, 1]], rounds5: [[30, 12], [60, 5], [120, 2], [240, 1]] }
  };

  // view: { board, hand, discards, oppBoard, oppHidden, inFL } - only what this player may see.
  function aiMove(view, level, rng) {
    R = rng || new RNG((Date.now() ^ (Math.random() * 4294967296)) >>> 0);
    var L = typeof level === 'string' ? LEVELS[level] : level;
    if (view.hand.length > 5) {
      return flSolve(view.hand, { tbl: TBL_N, oppv: 0.75, flv: L.flv, stay: true });
    }
    if (!L.search) {
      var b = Int8Array.from(view.board), n = new Int8Array(3); recount(b, n);
      var unseen = unseenFor(view), hand = Int8Array.from(view.hand);
      var code = p0Pick(b, n, hand, hand.length, unseen, 0, unseen.length, L.kFill, ownParams(view, L));
      return decodeMove(hand, hand.length, code);
    }
    return search(view, L);
  }

  // ---------------------------------------------------------------- the game itself
  var START = [0, 3, 8], SIZE = [3, 5, 5];
  function placedCount(pl) { var c = 0; for (var i = 0; i < 13; i++) if (pl.board[i] >= 0) c++; return c; }
  function emptyBoard() { var b = []; for (var i = 0; i < 13; i++) b.push(-1); return b; }

  function freshDeck(randInt) {
    var d = [], i;
    for (i = 0; i < 52; i++) d.push(i);
    for (i = 51; i > 0; i--) { var r = randInt(i + 1), t = d[i]; d[i] = d[r]; d[r] = t; }
    return d;
  }
  // first: who acts first this hand (0 = you, 1 = computer). fl: who is in Fantasyland.
  function newHand(first, fl, deck) {
    function mk(f) { return { board: emptyBoard(), hand: [], discards: [], fl: !!f }; }
    return { deck: deck, pos: 0, first: first, players: [mk(fl[0]), mk(fl[1])], over: false, result: null };
  }
  // Whose turn it is, or -1 when both boards are full.
  function actor(st) {
    var a = st.players[0], b = st.players[1], ca = placedCount(a), cb = placedCount(b);
    if (ca === 13 && cb === 13) return -1;
    if (a.fl && ca < 13) return 0;
    if (b.fl && cb < 13) return 1;
    if (ca < cb) return 0;
    if (cb < ca) return 1;
    return st.first;
  }
  function deal(st) {
    var p = actor(st);
    if (p < 0) return p;
    var pl = st.players[p];
    if (pl.hand.length === 0) {
      var k = pl.fl ? 14 : placedCount(pl) === 0 ? 5 : 3;
      pl.hand = st.deck.slice(st.pos, st.pos + k); st.pos += k;
    }
    return p;
  }
  // placements: [{card, row}], row 0 top / 1 middle / 2 bottom. Throws on an illegal move.
  function commit(st, p, placements, discard) {
    if (actor(st) !== p) throw new Error('not this player\'s turn');
    var pl = st.players[p], hand = pl.hand, need = hand.length === 3 ? 2 : hand.length === 14 ? 13 : 5;
    if (placements.length !== need) throw new Error('wrong number of cards');
    var used = {}, i, board = pl.board.slice();
    for (i = 0; i < placements.length; i++) {
      var c = placements[i].card, row = placements[i].row;
      if (hand.indexOf(c) < 0 || used[c]) throw new Error('card not in hand');
      used[c] = 1;
      var slot = -1;
      for (var s = START[row]; s < START[row] + SIZE[row]; s++) if (board[s] < 0) { slot = s; break; }
      if (slot < 0) throw new Error('row is full');
      board[slot] = c;
    }
    var left = hand.filter(function (c2) { return !used[c2]; });
    if (left.length > 1 || (left.length === 1 && discard != null && left[0] !== discard)) throw new Error('bad discard');
    pl.board = board; pl.hand = [];
    if (left.length) pl.discards.push(left[0]);
    if (actor(st) < 0) { st.result = showdown(st); st.over = true; }
  }
  function boardInfo(board) {
    var b = board;
    var vt = eval3(b[0], b[1], b[2]), vm = eval5(b[3], b[4], b[5], b[6], b[7]), vb = eval5(b[8], b[9], b[10], b[11], b[12]);
    var foul = vt > vm || vm > vb;
    return {
      v: [vt, vm, vb], foul: foul, names: [handName(vt), handName(vm), handName(vb)],
      roy: foul ? [0, 0, 0] : [royTop(vt), royMid(vm), royBot(vb)]
    };
  }
  // Result from player 0's side: rows[i] is +1 / 0 / -1, total is the points player 0 wins.
  function showdown(st) {
    var A = boardInfo(st.players[0].board), B = boardInfo(st.players[1].board);
    var rows = [0, 0, 0], lines = 0, scoop = 0, i;
    if (A.foul && B.foul) lines = 0;
    else if (A.foul) { rows = [-1, -1, -1]; lines = -3; scoop = -3; }
    else if (B.foul) { rows = [1, 1, 1]; lines = 3; scoop = 3; }
    else {
      for (i = 0; i < 3; i++) { rows[i] = A.v[i] > B.v[i] ? 1 : A.v[i] < B.v[i] ? -1 : 0; lines += rows[i]; }
      scoop = lines === 3 ? 3 : lines === -3 ? -3 : 0;
    }
    var ra = A.roy[0] + A.roy[1] + A.roy[2], rb = B.roy[0] + B.roy[1] + B.roy[2];
    function nextFL(info, wasFL) {
      if (info.foul) return false;
      return wasFL ? (info.v[0] >>> 26) === 3 || (info.v[2] >>> 26) >= 7 : info.v[0] >= QQ_MIN;
    }
    return {
      rows: rows, lines: lines, scoop: scoop, roy: [ra, rb], rowRoy: [A.roy, B.roy], foul: [A.foul, B.foul],
      names: [A.names, B.names], total: lines + scoop + ra - rb,
      nextFL: [nextFL(A, st.players[0].fl), nextFL(B, st.players[1].fl)]
    };
  }
  // What player p is allowed to know. A Fantasyland board stays hidden until the showdown.
  function viewFor(st, p) {
    var me = st.players[p], opp = st.players[1 - p];
    return {
      board: me.board.slice(), hand: me.hand.slice(), discards: me.discards.slice(),
      oppBoard: opp.fl ? emptyBoard() : opp.board.slice(), oppHidden: opp.fl, inFL: me.fl
    };
  }

  return {
    eval5: eval5, eval3: eval3, royTop: royTop, royMid: royMid, royBot: royBot, bucket: bucket,
    handName: handName, cardStr: cardStr, RNG: RNG, LEVELS: LEVELS, aiMove: aiMove, flSolve: flSolve,
    freshDeck: freshDeck, newHand: newHand, actor: actor, deal: deal, commit: commit, showdown: showdown,
    boardInfo: boardInfo, viewFor: viewFor, placedCount: placedCount, QQ_MIN: QQ_MIN
  };
});
