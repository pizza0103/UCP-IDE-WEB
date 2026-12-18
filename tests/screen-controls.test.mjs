// Buttons are connected in one table (ui/shell.js SCREEN_CONTROLS), not by onclick="..." in index.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const shell = readFileSync(new URL('../ui/shell.js', import.meta.url), 'utf8');
test('index.html has no inline event handlers', () => {
  assert.doesNotMatch(html, /\son(click|change|input)="/);
});
test('every control in the table exists once in index.html', () => {
  const table = shell.slice(shell.indexOf('const SCREEN_CONTROLS'), shell.indexOf('function connectScreenControls'));
  const ids = [...table.matchAll(/\['([^']+)', '(click|change|input)'/g)].map(m => m[1]);
  assert.equal(ids.length, 38);
  for (const id of ids) assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
});
