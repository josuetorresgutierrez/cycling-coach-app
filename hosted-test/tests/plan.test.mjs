import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectApprovedPlan } from '../approved-plan.mjs';
import { runInNewContext } from 'node:vm';
import { planClient, planHtml } from '../plan-page.mjs';

const source = () => ({
  version: 3, status: 'partially_approved', week_start: '2026-12-21',
  timezone: 'Atlantic/Canary', approved_at: '2026-12-21',
  approval_scope: 'Only recorded prescriptions approved; cycling unavailable.',
  strength_guidance: 'Fictional existing guidance.', history: [{ private: 'omit' }],
  profile: { private: 'omit' }, sessions: [
    { id: 'sample', date: '2026-12-22', activity: 'running', status: 'approved',
      optional: true, planned_duration_minutes: 20, purpose: '<img src=x onerror=alert(1)>',
      intensity: { description: 'Unspecified.', secret: 'omit' }, secret: 'omit' },
    { id: 'draft', date: '2026-12-23', status: 'proposed' }
  ]
});
test('plan S1: minimal whitelist excludes history, private fields and unapproved entries without source mutation', () => {
  const input = source(), before = structuredClone(input);
  const result = projectApprovedPlan(input);
  assert.deepEqual(input, before);
  assert.deepEqual(Object.keys(result).sort(), [
    'approval_scope', 'approved_at', 'sessions', 'status', 'strength_guidance', 'timezone', 'version', 'week_start'
  ]);
  assert.equal(result.sessions.length, 1);
  assert.equal(JSON.stringify(result).includes('omit'), false);
  assert.equal(result.sessions[0].purpose, input.sessions[0].purpose);
});
test('plan S2: partial approval, original dates, optionality and missing details remain explicit', () => {
  const input = source();
  const copy = projectApprovedPlan(input);
  assert.equal(copy.status, 'partially_approved');
  assert.equal(copy.sessions[0].date, '2026-12-22');
  assert.equal(copy.sessions[0].optional, true);
  assert.deepEqual(copy.sessions[0].intensity, { description: 'Unspecified.' });
  assert.equal('start' in copy.sessions[0], false);
  assert.equal('nutrition' in copy, false);
  assert.equal('recovery' in copy, false);
  delete input.strength_guidance;
  delete input.sessions[0].intensity;
  assert.equal('strength_guidance' in projectApprovedPlan(input), false);
  assert.equal('intensity' in projectApprovedPlan(input).sessions[0], false);
  for (const change of [
    { status: 'draft' }, { approved_at: null }, { week_start: '2026-02-30' },
    { sessions: [{ ...input.sessions[0], date: '2027-01-01' }] },
    { sessions: [{ ...input.sessions[0], planned_duration_minutes: -1 }] }
  ]) assert.throws(() => projectApprovedPlan({ ...input, ...change }));
});
test('plan S3: page renders text only, clears keys/content and never keeps stale content after failed reads', async () => {
  const nodes = new Map(), events = {};
  const node = () => ({
    value: '', hidden: false, textContent: '', children: [], events: {},
    replaceChildren() { this.children = []; this.textContent = ''; },
    append(child) { this.children.push(child); },
    addEventListener(name, callback) { this.events[name] = callback; }
  });
  const get = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  let allowed = true, calls = 0;
  runInNewContext(planClient, {
    AbortController, setTimeout, clearTimeout,
    document: { getElementById: get, createElement: node },
    window: { addEventListener(name, callback) { events[name] = callback; } },
    fetch: async (path, options) => {
      calls++;
      assert.equal(path, '/api/approved-plan');
      assert.equal(options.headers.Authorization, 'Bearer fictional-test-key');
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      return { ok: allowed, json: async () => ({
        synthetic: false, source: 'local-approved-plan-copy', copiedAt: '2026-12-26T00:00:00Z',
        plan: projectApprovedPlan(source())
      }) };
    }
  });
  const submit = async () => {
    get('plan-key').value = 'fictional-test-key';
    await get('plan-login').events.submit({ preventDefault() {} });
  };
  assert.equal(calls, 0);
  assert.equal(planHtml.includes('Fictional existing guidance.'), false);
  await submit();
  assert.equal(get('plan-key').value, '');
  assert.equal(get('plan-content').hidden, false);
  assert.match(get('plan-title').textContent, /incompleto/);
  assert.match(get('plan-status').textContent, /Sin pautas de nutrición y recuperación vigentes\./);
  assert.match(get('plan-sessions').children[0].textContent, /<img src=x onerror=alert\(1\)>/);
  allowed = false;
  await submit();
  assert.equal(get('plan-content').hidden, true);
  assert.equal(get('plan-sessions').children.length, 0);
  assert.match(get('plan-status').textContent, /Sin datos actuales/);
  allowed = true; await submit();
  get('plan-clear').events.click();
  assert.equal(get('plan-content').hidden, true);
  assert.equal(get('plan-meta').textContent, '');
  assert.equal(get('plan-key').value, '');
  assert.equal(typeof events.pagehide, 'function');
});
test('verifier: approved session preserves absent duration and intensity', () => {
  const input = source();
  delete input.sessions[0].planned_duration_minutes;
  delete input.sessions[0].intensity;
  const before = structuredClone(input);
  const copy = projectApprovedPlan(input);
  assert.deepEqual(input, before);
  assert.equal(copy.sessions.length, 1);
  assert.equal(copy.sessions[0].date, input.sessions[0].date);
  assert.equal(copy.sessions[0].optional, true);
  assert.equal(copy.sessions[0].purpose, input.sessions[0].purpose);
  assert.equal('planned_duration_minutes' in copy.sessions[0], false);
  assert.equal('intensity' in copy.sessions[0], false);
});
test('verifier: logout and superseded reads cannot restore old content', async () => {
  const nodes = new Map(), pending = [];
  const node = () => ({
    value: '', hidden: false, textContent: '', children: [], events: {},
    replaceChildren() { this.children = []; this.textContent = ''; },
    append(child) { this.children.push(child); },
    addEventListener(name, callback) { this.events[name] = callback; }
  });
  const get = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  runInNewContext(planClient, {
    AbortController, setTimeout, clearTimeout,
    document: { getElementById: get, createElement: node },
    window: { addEventListener() {} },
    fetch: (_path, options) => new Promise(resolve => {
      pending.push({ resolve, signal: options.signal });
    })
  });
  const submit = () => {
    get('plan-key').value = 'synthetic-key';
    return get('plan-login').events.submit({ preventDefault() {} });
  };
  const respond = (index, scope) => {
    const input = source();
    delete input.sessions[0].planned_duration_minutes;
    const plan = projectApprovedPlan(input);
    plan.approval_scope = scope;
    pending[index].resolve({
      ok: true, json: async () => ({
        synthetic: false, source: 'local-approved-plan-copy', copiedAt: '2026-12-26T00:00:00Z', plan
      })
    });
  };
  const closed = submit();
  get('plan-clear').events.click();
  assert.equal(pending[0].signal.aborted, true);
  respond(0, 'Closed response'); await closed;
  assert.equal(get('plan-content').hidden, true);
  assert.equal(get('plan-scope').textContent, '');
  const old = submit(), current = submit();
  assert.equal(pending[1].signal.aborted, true);
  respond(2, 'Current response'); await current;
  respond(1, 'Obsolete response'); await old;
  assert.equal(get('plan-content').hidden, false);
  assert.equal(get('plan-scope').textContent, 'Alcance original: Current response');
  assert.match(get('plan-sessions').children[0].textContent, /Duración no registrada/);
  assert.equal(get('plan-sessions').children[0].textContent.includes('undefined'), false);
  assert.equal(get('plan-key').value, '');
});
