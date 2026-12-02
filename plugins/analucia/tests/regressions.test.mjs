// ORD-0053: the whole suite (`node --test plugins/analucia/tests`, loaded by tests/index.js) runs the regression cases of
// tests/regressions/ with everything else, in the same call. tests/index.js reads only its own folder, so this file
// loads the cases of the subfolder.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = fileURLToPath(new URL('./regressions/', import.meta.url));
for (const f of readdirSync(dir).filter((n) => n.endsWith('.test.mjs')).sort()) await import(pathToFileURL(join(dir, f)).href);
