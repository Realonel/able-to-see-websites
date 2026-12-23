import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appSource = fs.readFileSync(path.join(root, 'app.js'), 'utf8');

class ClassList {
  constructor(initial = '') {
    this.items = new Set(initial.split(/\s+/).filter(Boolean));
  }
  add(...names) { names.forEach((n) => this.items.add(n)); }
  remove(...names) { names.forEach((n) => this.items.delete(n)); }
  contains(name) { return this.items.has(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.items.has(name) : !!force;
    if (on) this.items.add(name);
    else this.items.delete(name);
    return on;
  }
}

class El {
  constructor(tag, attrs) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.classList = new ClassList(attrs.class || '');
    this.dataset = Object.fromEntries(
      Object.entries(attrs).filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v]),
    );
    this.tabIndex = attrs.tabindex !== undefined ? Number(attrs.tabindex) : 0;
    this.listeners = {};
    this.textContent = '';
    this.focused = false;
    this.children = [];
    this.style = { setProperty() {} };
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === 'tabindex') this.tabIndex = Number(value);
  }
  removeAttribute(name) { delete this.attrs[name]; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  focus() { this.focused = true; }
  querySelectorAll(selector) {
    const cls = selector.startsWith('.') ? selector.slice(1) : null;
    return this.children.filter((c) => (cls ? c.classList.contains(cls) : false));
  }
  querySelector() { return null; }
  closest() { return null; }
}

function attrsOf(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
}

const roots = [];
for (const match of html.matchAll(/<div[^>]*data-tabs="([^"]+)"[^>]*>|<button[^>]*data-tab="[^"]+"[^>]*>|<div[^>]*data-panel="[^"]+"[^>]*>/g)) {
  const tag = match[0];
  const attrs = attrsOf(tag);
  if (attrs['data-tabs']) {
    roots.push(new El('div', attrs));
  } else if (roots.length) {
    roots[roots.length - 1].children.push(new El(tag.startsWith('<button') ? 'button' : 'div', attrs));
  }
}

const document = {
  documentElement: { scrollHeight: 0 },
  getElementById() { return null; },
  querySelector() { return null; },
  querySelectorAll(selector) { return selector === '[data-tabs]' ? roots : []; },
  addEventListener() {},
};
const window = {
  matchMedia: () => ({ matches: false }),
  addEventListener() {},
  innerWidth: 1440,
  scrollY: 0,
};

vm.runInNewContext(appSource, {
  window,
  document,
  navigator: {},
  setInterval,
  setTimeout,
  clearTimeout,
  console,
});

test('tab markup exposes two tab groups with three tabs and panels each', () => {
  assert.equal(roots.length, 2);
  for (const rootEl of roots) {
    assert.equal(rootEl.querySelectorAll('.tab-btn').length, 3);
    assert.equal(rootEl.querySelectorAll('.tab-panel').length, 3);
  }
});

test('clicking a tab selects it, shows its panel, and hides the rest', () => {
  const rootEl = roots[0];
  const btns = rootEl.querySelectorAll('.tab-btn');
  const panels = rootEl.querySelectorAll('.tab-panel');
  btns[1].dispatch('click');
  assert.deepEqual(btns.map((b) => b.getAttribute('aria-selected')), ['false', 'true', 'false']);
  assert.deepEqual(btns.map((b) => b.tabIndex), [-1, 0, -1]);
  assert.deepEqual(panels.map((p) => p.getAttribute('hidden') === null), [false, true, false]);
  assert.equal(panels[1].dataset.panel, btns[1].dataset.tab);
});

test('arrow, Home and End keys move tab selection and focus with wrap-around', () => {
  for (const rootEl of roots) {
    const btns = rootEl.querySelectorAll('.tab-btn');
    btns[0].dispatch('click');
    let prevented = false;
    const key = (btn, name) => btn.dispatch('keydown', { key: name, preventDefault() { prevented = true; } });

    key(btns[0], 'ArrowRight');
    assert.equal(prevented, true);
    assert.equal(btns[1].getAttribute('aria-selected'), 'true');
    assert.equal(btns[1].focused, true);

    key(btns[1], 'ArrowRight');
    assert.equal(btns[2].getAttribute('aria-selected'), 'true');

    key(btns[2], 'ArrowRight');
    assert.equal(btns[0].getAttribute('aria-selected'), 'true');

    key(btns[0], 'ArrowLeft');
    assert.equal(btns[2].getAttribute('aria-selected'), 'true');

    key(btns[2], 'Home');
    assert.equal(btns[0].getAttribute('aria-selected'), 'true');

    key(btns[0], 'End');
    assert.equal(btns[2].getAttribute('aria-selected'), 'true');

    prevented = false;
    key(btns[2], 'Tab');
    assert.equal(prevented, false);
    assert.equal(btns[2].getAttribute('aria-selected'), 'true');
  }
});
