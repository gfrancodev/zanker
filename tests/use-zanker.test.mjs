import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = fs.readFileSync(path.join(ROOT, 'skills', 'use-zanker', 'SKILL.md'), 'utf8');
const INSTALLED = fs.readdirSync(path.join(ROOT, 'skills'), {withFileTypes: true}).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

test('every skill, file and script use-zanker links to exists', () => {
  const skills = [...SKILL.matchAll(/skill="([^"]+)"/g)].map((match) => match[1]).filter((name) => name !== 'use-zanker');
  for (const name of skills) assert.ok(INSTALLED.includes(name), `use-zanker names ${name}, which is not installed`);
  for (const [, file] of SKILL.matchAll(/file="(skills\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, file)), `missing ${file}`);
  for (const [, script] of SKILL.matchAll(/script="(scripts\/[^"]+\.sh)"/g)) assert.ok(fs.existsSync(path.join(ROOT, script)), `missing ${script}`);
  for (const [, file] of SKILL.matchAll(/file="(references\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(ROOT, file)), `missing ${file}`);
});

test('a load tag names the same skill as its file', () => {
  for (const [, name, file] of SKILL.matchAll(/<load skill="([^"]+)" file="([^"]+)"/g)) assert.equal(file, `skills/${name}/SKILL.md`);
});

test('the atlas covers every installed specialist skill exactly once', () => {
  const atlas = [...SKILL.matchAll(/<entry skill="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(atlas).size, atlas.length, 'a skill appears twice in the atlas');
  assert.deepEqual(atlas.slice().sort(), INSTALLED.filter((name) => name !== 'use-zanker').sort());
});

test('every script the atlas names exists', () => {
  for (const [, scripts] of SKILL.matchAll(/<entry skill="[^"]+" script="([^"]+)"/g)) {
    for (const name of scripts.split(',').map((part) => part.trim().split(' ')[0]).filter((part) => part.endsWith('.sh'))) {
      assert.ok(fs.existsSync(path.join(ROOT, 'scripts', name)), `atlas names missing script ${name}`);
    }
  }
});

test('every context has a when, a chain and a done_when', () => {
  const contexts = [...SKILL.matchAll(/<context id="([^"]+)">([\s\S]*?)<\/context>/g)];
  assert.ok(contexts.length >= 10);
  for (const [, id, body] of contexts) for (const tag of ['when', 'chain', 'done_when']) assert.match(body, new RegExp(`<${tag}>`), `${id} has no <${tag}>`);
});
