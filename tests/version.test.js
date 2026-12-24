import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('the published build shows the version in package.json', () => {
  const root = new URL('../', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const assets = new URL('docs/assets/', root);
  const script = readdirSync(assets).filter((name) => name.endsWith('.js')).map((name) => readFileSync(new URL(name, assets), 'utf8')).join('');
  assert.ok(script.includes(`v${version}`), `docs/ no contiene la v${version}: ejecuta npm run build`);
});
