import test from 'node:test';
import assert from 'node:assert/strict';
import { listGuides, getGuide } from '../src/guides.js';
import { listSkills, resolveSkill } from '../src/skills.js';
import './site.test.mjs';
import './setup.test.mjs';

test('list_guides exposes the 33 bundled guides', () => {
  const guides = listGuides();
  assert.equal(guides.length, 33);
  const ids = new Set(guides.map((guide) => guide.id));
  assert.ok(ids.has('teardown'));
  assert.ok(ids.has('mg-styles/09-bauhaus'));
});

test('get_guide returns guide markdown and rejects unknown or traversal ids', () => {
  const content = getGuide('teardown');
  assert.equal(typeof content, 'string');
  assert.match(content, /^---\nname: teardown/);
  assert.throws(() => getGuide('../../package.json'), /Unknown guide/);
  assert.throws(() => getGuide('missing-guide'), /Unknown guide/);
});

test('list_skills exposes 9 built-ins and the bundled custom profiles', () => {
  const skills = listSkills();
  assert.equal(skills.filter((skill) => !skill.custom).length, 9);
  for (const id of ['bauhaus', 'hud-fui', 'pastel-blotch']) {
    assert.ok(skills.some((skill) => skill.id === id && skill.custom));
  }
});

test('resolveSkill resolves the bauhaus custom profile', async () => {
  const skill = await resolveSkill('bauhaus');
  assert.equal(skill.id, 'bauhaus');
  assert.equal(skill.custom, true);
});
