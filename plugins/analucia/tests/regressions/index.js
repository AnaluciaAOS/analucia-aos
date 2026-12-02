// Entry point for `node --test plugins/analucia/tests/regressions` (Node 22+ loads a directory argument as a module).
// It loads the cases and their index test, as tests/index.js does for the folder above.
const { readdirSync } = require('node:fs');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

for (const f of readdirSync(__dirname).filter((n) => n.endsWith('.test.mjs')).sort()) {
  import(pathToFileURL(join(__dirname, f)).href);
}
