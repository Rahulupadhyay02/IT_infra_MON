import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { get, set, query, ref, orderByChild, equalTo, remove, update, serverTimestamp } from 'firebase/database';
import { assetChanges, saveAsset, replies, replyToTicket } from '../src/data/records.ts';
import { canVisit, parseRole, homeFor } from '../src/data/access.ts';

let env;
const client = (uid, role) => env.authenticatedContext(uid, role ? { role } : {}).database();
const seed = (path, value) => env.withSecurityRulesDisabled(ctx => set(ref(ctx.database(), path), value));
const ticket = { title: 'Offline', description: 'No signal', status: 'Open', creatorUid: 'alice',
  createdAt: '2025-01-01T12:00:00Z', updatedAt: '2025-01-01T12:00:00Z' };

before(async () => {
  assert.equal(process.env.FIREBASE_DATABASE_EMULATOR_HOST, '127.0.0.1:9000');
  env = await initializeTestEnvironment({
    projectId: 'demo-infra-mon',
    database: { host: '127.0.0.1', port: 9000, rules: await readFile('database.rules.json', 'utf8') },
  });
});
beforeEach(async () => env.clearDatabase());
after(async () => env?.cleanup());

test('navigation defaults to requester and restricts operational routes', () => {
  assert.equal(parseRole('unrecognized'), 'requester');
  assert.equal(homeFor('requester'), '/tickets');
  assert.equal(homeFor('helpdesk'), '/it-tickets');
  assert.equal(canVisit('viewer', '/automation-tasks/add'), false);
  assert.equal(canVisit('operator', '/it-tickets'), false);
  assert.equal(canVisit('admin', '/it-tickets'), true);
});

test('anonymous access is denied, requesters can only list their own tickets', async () => {
  await seed('tickets', { a: ticket, b: { ...ticket, creatorUid: 'bob' } });
  const anon = env.unauthenticatedContext().database();
  await assertFails(get(ref(anon, 'tickets/a')));
  await assertFails(set(ref(anon, 'tickets/c'), ticket));
  const db = client('alice');
  await assertFails(get(ref(db, 'tickets')));
  await assertFails(get(ref(db, 'tickets/b')));
  await assertFails(get(query(ref(db, 'tickets'), orderByChild('creatorUid'), equalTo('bob'))));
  const own = await assertSucceeds(get(query(ref(db, 'tickets'), orderByChild('creatorUid'), equalTo('alice'))));
  assert.deepEqual(Object.keys(own.val()), ['a']);
  await assertSucceeds(get(ref(client('tech', 'helpdesk'), 'tickets')));
});

test('creation binds ownership and initial status, edits require current revision', async () => {
  const db = client('alice');
  const target = ref(db, 'tickets/a');
  const fresh = { ...ticket, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
  await assertFails(set(target, { ...fresh, creatorUid: 'bob' }));
  await assertFails(set(target, { ...fresh, status: 'Closed' }));
  await assertSucceeds(set(target, fresh));
  await assertFails(update(target, { status: 'Closed', statusRevision: 1 }));
  await assertFails(update(target, { creatorUid: 'bob' }));
  await assertFails(update(target, { title: 'stale' }));
  await assertSucceeds(update(target, { title: 'Corrected', revision: 1, updatedAt: serverTimestamp() }));
  await assertFails(update(target, { title: 'old draft', revision: 1 }));
  await assertFails(remove(target));
});

test('concurrent helpdesk replies preserve legacy history and authors', async () => {
  const old = { author: 'staff', createdAt: ticket.createdAt, text: 'Original', status: 'Open' };
  await seed('tickets/a', { ...ticket, comments: [old] });
  const a = client('one', 'helpdesk'), b = client('two', 'admin');
  const record = { ...ticket, id: 'a' };
  await Promise.all([replyToTicket(a, record, 'one', 'A'), replyToTicket(b, record, 'two', 'B')]);
  const result = replies((await get(ref(client('alice'), 'tickets/a'))).val());
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(([, c]) => c.text).sort(), ['A', 'B', 'Original']);
  await assertFails(remove(ref(a, 'tickets/a/comments/0')));
  await assertFails(replyToTicket(a, record, 'someone-else', 'wrong author'));
  await assertFails(replyToTicket(client('alice'), record, 'alice', 'staff-only'));
});

test('two conflicting status submissions commit exactly one reply and status', async () => {
  await seed('tickets/a', ticket);
  const record = { ...ticket, id: 'a' };
  const results = await Promise.allSettled(['Closed', 'In Progress'].map(status =>
    replyToTicket(client(status, 'helpdesk'), record, status, 'change', { status, revision: 0 })));
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const saved = (await get(ref(client('alice'), 'tickets/a'))).val();
  assert.equal(saved.statusRevision, 1);
  assert.equal(replies(saved).length, 1);
  assert.equal(replies(saved)[0][1].status, saved.status);
});

test('assets reject duplicate creates, stale updates and deletion', async () => {
  const a = client('a', 'operator'), b = client('b', 'admin');
  const create = (db, uid) => saveAsset(db, 'pc', uid, null,
    { name: uid, createdAt: serverTimestamp(), createdManually: true });
  const results = await Promise.allSettled([create(a, 'a'), create(b, 'b')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const target = ref(a, 'monitoring/info/pc');
  await saveAsset(a, 'pc', 'a', 1, { region: 'north' });
  await assert.rejects(saveAsset(b, 'pc', 'b', 1, { region: 'south' }));
  await assertFails(update(target, { region: 'stale', revision: 2, updatedBy: 'a', updatedAt: serverTimestamp() }));
  await assertFails(remove(target));
  await saveAsset(a, 'pc', 'a', 2, { archivedAt: serverTimestamp() });
  assert.equal((await get(target)).val().region, 'north');
  await assert.rejects(create(b, 'b'));
});

test('legacy assets retain system fields, and read-only users cannot modify them', async () => {
  await seed('monitoring/info/pc', { name: 'desktop', createdManually: true, location: 'HQ' });
  const db = client('op', 'operator');
  await assert.rejects(saveAsset(db, 'pc', 'op', null, { name: 'duplicate' }));
  await saveAsset(db, 'pc', 'op', 0, { location: null });
  const data = (await get(ref(client('v', 'viewer'), 'monitoring/info/pc'))).val();
  assert.equal(data.createdManually, true);
  assert.equal(data.location, undefined);
  assert.equal(data.revision, 1);
  await assertFails(update(ref(client('v', 'viewer'), 'monitoring/info/pc'),
    { revision: 2, updatedBy: 'v', updatedAt: serverTimestamp() }));
});

test('telemetry is append-only for ingestion and tasks require operator privileges', async () => {
  const ingestion = client('collector', 'ingestion');
  const sample = {
    timestamp: ticket.createdAt, systemInfo: { basics: { hostname: 'test' } },
    cpu: { usage: { overall: 1 } }, memory: { physical: { total: 10 } },
    network: { connections: { total: 0 } }, storage: { volumes: [{ device: 'C' }] },
    processes: { summary: { total: 1 } },
  };
  const path = 'monitoring/server-info/one';
  await assertFails(set(ref(ingestion, path), { ...sample, cpu: {} }));
  await assertFails(set(ref(ingestion, 'tickets/from-agent'), {
    ...ticket, creatorUid: 'collector', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(set(ref(ingestion, path), sample));
  await assertFails(set(ref(ingestion, path), sample));
  await assertFails(get(ref(ingestion, 'monitoring')));
  await assertFails(set(ref(client('op', 'operator'), path + '2'), sample));
  await assertFails(get(ref(client('desk', 'helpdesk'), 'monitoring')));
  await assertFails(get(ref(client('alice'), 'monitoring')));
  await assertSucceeds(get(ref(client('v', 'viewer'), 'monitoring')));
  const task = { name: 'job', schedule: 'daily', status: 'pending' };
  await assertFails(set(ref(client('v', 'viewer'), 'automationTasks/job'), task));
  await assertSucceeds(set(ref(client('op', 'operator'), 'automationTasks/job'), task));
});

test('asset patch preserves typed metadata, tracks removed keys and protects system fields', () => {
  const original = { revision: 2, createdManually: true, region: 'east', model: 'old', custom: 'remove' };
  assert.deepEqual(assetChanges(original, [{ key: 'region', value: 'east' }, { key: 'model', value: 'new' }]),
    { model: 'new', custom: null });
  for (const key of ['revision', 'createdAt', 'archivedAt', 'a/b', '']) {
    assert.throws(() => assetChanges(original, [{ key, value: 'invalid' }]));
  }
});

test('two simultaneous asset edits have a single winner and preserve unrelated data', async () => {
  await seed('monitoring/info/node', { name: 'Node', revision: 2, location: 'HQ' });
  const attempts = await Promise.allSettled(['a', 'b'].map(uid =>
    saveAsset(client(uid, 'operator'), 'node', uid, 2, { region: uid })));
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
  const record = (await get(ref(client('auditor', 'viewer'), 'monitoring/info/node'))).val();
  assert.equal(record.revision, 3);
  assert.equal(record.updatedBy, record.region);
  assert.equal(record.location, 'HQ');
});
