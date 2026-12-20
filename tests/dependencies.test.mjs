import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {dependencySearchRoots, pluginDataDirectory} from '../src/common.mjs';

test('the plugin data folder comes from CLAUDE_PLUGIN_DATA when the host passes it', () => {
  assert.equal(pluginDataDirectory({CLAUDE_PLUGIN_DATA: '/data/zanker'}, '/anywhere', '/home/user'), '/data/zanker');
});

test('without the variable, an installed plugin maps its cache path to its data folder', () => {
  const root = path.join('/home/user', '.claude', 'plugins', 'cache', 'my.market', 'zanker', '1.2.1');
  assert.equal(pluginDataDirectory({}, root, '/home/user'), path.join('/home/user', '.claude', 'plugins', 'data', 'zanker-my-market'));
});

test('a source checkout falls back to the default zanker@zanker data folder', () => {
  assert.equal(pluginDataDirectory({}, '/home/user/code/zanker', '/home/user'), path.join('/home/user', '.claude', 'plugins', 'data', 'zanker-zanker'));
});

test('dependency lookups try the project first and the plugin data folder last, without duplicates', () => {
  const roots = dependencySearchRoots(process.cwd());
  assert.equal(roots[0], process.cwd());
  assert.equal(roots.at(-1), pluginDataDirectory());
  assert.equal(new Set(roots).size, roots.length);
  assert.ok(!dependencySearchRoots().includes(undefined));
});
