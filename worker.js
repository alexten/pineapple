/* Runs the computer opponent off the main thread so the screen never freezes. */
importScripts('engine.js');
self.onmessage = function (e) {
  var d = e.data;
  self.postMessage({ id: d.id, move: OFC.aiMove(d.view, d.level) });
};
