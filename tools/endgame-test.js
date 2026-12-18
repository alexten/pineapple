// Independent check against the public showdown scorer. Both players have
// two open rows, so every draw has six possible ways to place two cards.
'use strict';
const assert = require('node:assert/strict');
const game = require('../engine.js');
const view = {
  board: [27,11,-1,42,30,36,23,-1,50,35,34,7,9],
  hand: [16,26,40], discards: [1,2,43],
  oppBoard: [44,25,-1,21,48,51,18,4,13,38,39,14,-1],
  oppHidden: false, inFL: false
};
const seen = new Set([...view.board, ...view.hand, ...view.discards, ...view.oppBoard]);
const unseen = Array.from({length: 52}, (_, i) => i).filter(c => !seen.has(c));
function options(board, cards) {
  const boards = [];
  for (const a of cards) for (const b of cards) {
    if (a === b) continue;
    const copy = board.slice();
    copy[copy.indexOf(-1)] = a;
    copy[copy.indexOf(-1)] = b;
    boards.push(copy);
  }
  return boards;
}
const boards = options(view.board, view.hand);
const scores = boards.map(() => 0);
let draws = 0;
for (const a of unseen) for (const b of unseen) for (const c of unseen) {
  if (a >= b || b >= c) continue;
  draws++;
  const replies = options(view.oppBoard, [a,b,c]);
  boards.forEach((board, i) => {
    scores[i] += Math.min(...replies.map(other => {
      const result = game.showdown({players: [{board}, {board: other}]});
      return result.total + game.LEVELS.hard.flv * (Number(result.nextFL[0]) - Number(result.nextFL[1]));
    }));
  });
}
assert.equal(draws, 2024);
const state = game.newHand(0, [false,false], []);
Object.assign(state.players[0], {board: view.board, hand: view.hand});
state.players[1].board = view.oppBoard;
const move = game.aiMove(view, 'hard', new game.RNG(123));
game.commit(state, 0, move.placements, move.discard);
const choice = boards.findIndex(board => board.every((c,i) => c === state.players[0].board[i]));
assert.equal(scores[choice], Math.max(...scores));
console.log('Hard chose the best response across', draws, 'draws and', draws * 6 * 6, 'showdowns.');
