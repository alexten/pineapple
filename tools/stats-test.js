'use strict';
const assert = require('node:assert/strict');
const {record, series} = require('../stats.js');

// Preserve pre-upgrade totals without inventing a rating trajectory.
const k = {h: 50, p: 42, f: 3, fl: 7};
assert.deepEqual(series(k, 25), {hands: [], points: [42], ratings: [1000]});
record(k, 5, false, true);
assert.equal(k.rating, 1012);
record(k, -7, true, false);
record(k, 0, false, false);
assert.deepEqual(series(k, 2).points, [47, 40, 40]);
assert.deepEqual(series(k, 50).ratings, [1000, 1012, 1000, 1000]);
assert.deepEqual([k.f,k.fl,k.h], [4,8,53]);
const other = {h: 0, p: 0, f: 0, fl: 0};
record(other, -13, true, false);
assert.equal(other.rating, 988);
for (let i = 0; i < 1100; i++) record(k, i%2 ? 3 : -1, false, false);
assert.equal(k.history.length, 1000);
const trend = series(k, 1000);
assert.deepEqual(trend.points.slice(0, 3), [140,139,142]);
assert.equal(trend.points.at(-1), k.p);
assert.equal(trend.ratings.length, 1001);
assert.deepEqual(series(other, 50).ratings, [1000,988]);
console.log('Legacy scores, ratings, history windows and retention passed.');
