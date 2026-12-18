// Build a local copy with the game, artwork and background worker in one file.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const engine = read('engine.js');
const worker = read('worker.js').replace("importScripts('engine.js');", () => engine);
const html = read('index.html')
  .replace(/<link [^>]+>\s*/g, '')
  .replace('</head>', () => '<style>\n' + read('style.css') + '\n</style>\n</head>')
  .replace('<script src="engine.js"></script>', () =>
    '<script type="text/plain" id="inlineWorker">' + worker + '</script>\n<script>' + engine + '</script>')
  .replace('<script src="stats.js"></script>', () => '<script>' + read('stats.js') + '</script>')
  .replace('<script src="app.js"></script>', () => '<script>' + read('app.js') + '</script>');
fs.writeFileSync(process.argv[2] || 'Pineapple.html', html);
