// Per-mode game records. Older saves have aggregate h/p/f/fl fields only.
var PokerStats = (function () {
  'use strict';
  var BASE = 1000, LIMIT = 1000;

  function record(k, points, foul, fantasy) {
    var rating = k.rating == null ? BASE : k.rating;
    var expected = 1 / (1 + Math.pow(10, (BASE - rating) / 400));
    var result = points > 0 ? 1 : points < 0 ? 0 : 0.5;
    // Keep the starting rating so the first visible change survives trimming.
    if (!k.history) k.history = [];
    k.history.push({ before: Math.round(rating), points: points, foul: +foul, fl: +fantasy });
    if (k.history.length > LIMIT) k.history.shift();
    k.rating = rating + 24 * (result - expected);
    k.h++;
    k.p += points;
    k.f += +foul;
    k.fl += +fantasy;
  }

  function series(k, range) {
    var hands = (k.history || []).slice(-range);
    var ratings = hands.map(function (h) { return h.before; });
    ratings.push(Math.round(k.rating == null ? BASE : k.rating));
    var total = k.p, points = [total];
    for (var i = hands.length - 1; i >= 0; i--) {
      total -= hands[i].points;
      points.push(total);
    }
    return { hands: hands, ratings: ratings, points: points.reverse() };
  }

  function signed(n) { return n > 0 ? '+' + n : String(n).replace('-', '−'); }
  function change(n) {
    return '<span class="' + (n > 0 ? 'pos' : n < 0 ? 'neg' : '') + '">' + signed(n) + '</span>';
  }
  function metric(label, value) { return '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>'; }
  function summary(hands) {
    var n = hands.length, wins = 0, losses = 0, fouls = 0, fl = 0, total = 0;
    hands.forEach(function (hand) {
      if (hand.points > 0) wins++;
      if (hand.points < 0) losses++;
      fouls += hand.foul;
      fl += hand.fl;
      total += hand.points;
    });
    return '<dl class="metrics">' +
      metric('Win rate', Math.round(wins * 100 / n) + '%') +
      metric('Points / hand', (total / n).toFixed(2)) +
      metric('Net points', change(total)) +
      metric('W / L / T', [wins, losses, n - wins - losses].join(' / ')) +
      metric('Foul rate', Math.round(fouls * 100 / n) + '%') +
      metric('Fantasyland', fl) + '</dl>';
  }

  function draw(target, values, start, hands, name) {
    var n = hands.length;
    var low = Math.min.apply(null, values), high = Math.max.apply(null, values);
    // Keep ticks on readable multiples, including a flat run of ties.
    var steps = [1, 2, 5, 10, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 500];
    var step = steps.find(function (s) { return Math.ceil(high / s) - Math.floor(low / s) <= 4; }) ||
      Math.ceil((high - low) / 3000) * 1000;
    var floor = Math.round((high + low) / (2 * step) - 2) * step;
    floor = Math.min(Math.floor(low / step) * step, Math.max(floor, (Math.ceil(high / step) - 4) * step));
    function x(i) { return 49 + 342 * i / n; }
    function y(v) { return 155 - (v - floor) * 35 / step; }
    var path = values.map(function (v, i) { return x(i).toFixed(2) + ',' + y(v).toFixed(2); }).join(' ');
    var grid = '';
    for (var i = 0; i <= 4; i++) {
      var v = floor + step * i;
      grid += '<text x="41" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>' +
        '<path d="M49 ' + y(v) + 'h342" stroke="#ffffff22"/>';
    }
    target.innerHTML = '<div class="plot"><svg viewBox="0 0 400 184" aria-hidden="true">' +
      '<defs><linearGradient id="wash" x2="0" y2="1"><stop stop-color="#86e9c2" stop-opacity=".24"/>' +
      '<stop offset="1" stop-color="#86e9c2" stop-opacity="0"/></linearGradient></defs>' + grid +
      '<text x="49" y="178">' + (start ? 'Hand ' + start : 'Start') + '</text>' +
      '<text x="391" text-anchor="end" y="178">Hand ' + (start + n) + '</text>' +
      '<polygon points="49,155 ' + path + ' 391,155" fill="url(#wash)"/>' +
      '<polyline points="' + path + '" fill="none" stroke="#86e9c2" stroke-width="2.6" stroke-linejoin="round"/>' +
      '<line y1="8" y2="155" stroke="#ffd073" stroke-dasharray="3 4"/>' +
      '<circle r="5" stroke="#103c34" stroke-width="2" fill="#ffd073"/></svg>' +
      '<input type="range" min="0" max="' + n + '" value="' + n + '" aria-label="Inspect hand"></div><output></output>';
    var slider = target.querySelector('input');
    function inspect() {
      var i = +slider.value, marker = target.querySelector('circle'), line = target.querySelector('line');
      marker.setAttribute('cx', x(i));
      marker.setAttribute('cy', y(values[i]));
      line.setAttribute('x1', x(i));
      line.setAttribute('x2', x(i));
      var label = i ? 'Hand ' + (start + i) + ' · ' + signed(hands[i - 1].points) + ' pts' : 'Starting value';
      var text = label + ' · ' + name + ' ' + values[i];
      target.querySelector('output').textContent = text;
      slider.setAttribute('aria-valuetext', text);
    }
    slider.oninput = inspect;
    inspect();
  }

  function show(dialog, stats, level, names, range, saveRange) {
    range = range || 50;
    var metricName = 'Rating';
    dialog.innerHTML = '<div class="panel stats">' +
      '<div class="heading"><h2>Your stats</h2><button id="close" aria-label="Close">×</button></div>' +
      '<div class="seg modes">' + Object.keys(names).map(function (l) {
        return '<button data-mode="' + l + '">' + names[l] + '</button>';
      }).join('') + '</div>' +
      '<div class="trend"><div id="trendValue"></div><div class="switch">' +
      '<button data-metric="Rating">Rating</button><button data-metric="Points">Points</button></div></div>' +
      '<form class="period"><label>Last <input id="range" type="number" inputmode="numeric" min="1" max="' + LIMIT +
      '" value="' + range + '" aria-label="Number of recent hands"> hands</label>' +
      [10, 50, 100].map(function (n) { return '<button type="button" data-range="' + n + '">' + n + '</button>'; }).join('') +
      '</form><div id="history"></div><div id="lifetime"></div>' +
      '<details class="rules"><summary>How ratings work</summary>' +
      '<p>Each mode starts at 1,000. Your Elo-style rating changes after each win, tie or loss against a fixed 1,000-rated opponent. The size of the win only affects poker points.</p>' +
      '<p>Compare your progress within one mode. The chart keeps up to 1,000 recent hands per mode on this device. Slide across the chart to inspect a hand. Fantasyland counts new entries.</p></details></div>';
    var panel = dialog.querySelector('.stats'), input = panel.querySelector('#range');
    function update() {
      var k = stats[level], data = series(k, range), n = data.hands.length;
      var values = metricName === 'Rating' ? data.ratings : data.points;
      panel.querySelectorAll('button[data-mode],button[data-metric],button[data-range]').forEach(function (b) {
        b.setAttribute('aria-pressed', b.dataset.mode === level || b.dataset.metric === metricName || +b.dataset.range === range);
      });
      panel.querySelector('#trendValue').innerHTML = '<b>' + values[n] + '</b>' +
        (n ? change(values[n] - values[0]) : '');
      var history = panel.querySelector('#history');
      if (n) {
        history.innerHTML = '<div class="graph"></div><h3>Last ' + n + (n === 1 ? ' hand' : ' hands') +
          '</h3>' + summary(data.hands);
        draw(history.querySelector('.graph'), values, k.h - n, data.hands, metricName);
      } else {
        history.innerHTML = '<div class="empty"><b>Play a hand on ' + names[level] + ' to start your chart.</b>' +
          (k.h ? '<p>Earlier hands count toward your totals. Individual results were not saved.</p>' : '') + '</div>';
      }
      panel.querySelector('#lifetime').textContent = 'All time · ' + k.h + (k.h === 1 ? ' hand' : ' hands') +
        ' · ' + signed(k.p) + ' pts';
    }
    function setRange(n) {
      range = Math.max(1, Math.min(LIMIT, Math.round(n || range)));
      input.value = range;
      saveRange(range);
      update();
    }
    panel.addEventListener('record', update);
    input.onchange = function () { setRange(+input.value); };
    panel.querySelector('form').onsubmit = function (e) { e.preventDefault(); input.blur(); };
    panel.addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.range) return setRange(+b.dataset.range);
      if (b.dataset.mode) level = b.dataset.mode;
      else if (b.dataset.metric) metricName = b.dataset.metric;
      else return;
      update();
    });
    update();
  }
  return { record: record, show: show, series: series };
})();
if (typeof module !== 'undefined') module.exports = PokerStats;
