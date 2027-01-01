import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { createQueue, recordAcknowledgement } from '../../mobile-prototype/public/queue.mjs';
import { realClient } from '../real-page.mjs';

export function setupRealClient(fetch, client = realClient, confirm = () => false) {
  const nodes = new Map(), values = new Map(), events = {};
  const node = () => ({
    value: '', hidden: false, textContent: '', children: [], events: {}, fields: {},
    replaceChildren(...children) { this.children = children; this.textContent = ''; },
    append(child) { this.children.push(child); },
    reset() { this.fields = {}; },
    addEventListener(name, callback) { this.events[name] = callback; }
  });
  const get = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  get('workspace').hidden = true;
  runInNewContext(client.replace(/^\s*import[^\n]+\n/, ''), {
    createQueue, recordAcknowledgement, AbortSignal,
    sessionStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
    document: { getElementById: get, createElement: node },
    window: { confirm, addEventListener(name, callback) { events[name] = callback; } },
    FormData: class { constructor(form) { this.fields = form.fields; } *[Symbol.iterator]() { yield* Object.entries(this.fields); } },
    fetch
  });
  assert.equal(typeof get('login').events.submit, 'function');
  assert.equal(typeof get('logout').events.click, 'function');
  return { get, values, events, submit: async id => get(id).events.submit({ preventDefault() {}, currentTarget: get(id) }) };
}
