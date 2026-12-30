import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { createTrip } from '../dist/core.js';
import { distance, estimate, importedRoute, importStations } from '../dist/route-math.js';

const sample = name => {
  const trip = createTrip({
    train: 'STG', car: '91', date: '2026-12-27', seats: 54, shift: 'Тест',
    stops: [{ name, arr: null, dep: null }, { name: 'Пункт Б', arr: null, dep: null }]
  });
  return { format: 'reis-1', active: trip.id, trips: [trip] };
};

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('HTTP: private profiles, idempotent revisions, competing versions, backup and recovery', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'reis-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = 'http://127.0.0.1:' + await unusedPort();
  const env = { ...process.env, REIS_DB: join(dir, 'staging.sqlite'), REIS_ORIGIN: origin, REIS_CLOUD_SYNC: 'enabled', REIS_SCHEDULE_MODE: '' };
  const main = 'server/main.mjs';
  const password = 'Synthetic test pass 078';
  const command = (...args) => execFileSync(process.execPath, [main, ...args], { env, input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'] });
  command('user-add', 'test-a');
  command('user-add', 'test-b');

  async function start(runtime = env) {
    const child = spawn(process.execPath, [main], { env: runtime, stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, 'exit');
      }
    });
    const output = await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => { throw new Error('Staging server did not start'); })
    ]);
    assert.match(String(output[0]), /РЕЙС staging/);
    return child;
  }

  const disabled = await start({ ...env, REIS_CLOUD_SYNC: '' });
  const status = await fetch(origin + '/api/cloud/status');
  assert.deepEqual(await status.json(), { sync: false, login: false });
  for (const endpoint of ['head', 'versions', 'versions/1']) {
    assert.equal((await fetch(origin + '/api/' + endpoint)).status, 503);
  }
  for (const endpoint of ['login', 'versions']) {
    assert.equal((await fetch(origin + '/api/' + endpoint, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}'
    })).status, 503);
  }
  const disabledExit = once(disabled, 'exit');
  disabled.kill();
  await disabledExit;
  const child = await start();
  async function request(path, { session, method = 'GET', body, headers = {} } = {}) {
    const response = await fetch(origin + '/api/' + path, {
      method, headers: {
        ...(session ? { cookie: session.cookie, 'X-Reis-Profile': session.id } : {}),
        ...(method === 'POST' ? { origin, 'Content-Type': 'application/json' } : {}),
        ...headers
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    return { status: response.status, headers: response.headers, result: await response.json() };
  }
  async function login(name) {
    const response = await request('login', { method: 'POST', body: { login: name, password } });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    return { id: response.result.id, cookie: cookie.split(';')[0] };
  }
  const push = (session, body) => request('versions', { session, method: 'POST', body });
  assert.equal((await request('head')).status, 401);
  assert.equal((await request('login', { method: 'POST', body: { login: 'test-a', password: 'Bad synthetic password' } })).status, 401);
  const a = await login('test-a'), secondA = await login('test-a'), b = await login('test-b');
  assert.equal(a.id, secondA.id);
  assert.notEqual(a.id, b.id);
  const write = (base, baseOperation, document) => ({ operation: randomUUID(), base, baseOperation, branch: false, document });
  const first = write(0, null, sample('Пункт А'));
  const cross = await request('versions', { session: a, method: 'POST', body: first, headers: { origin: 'https://other.invalid' } });
  assert.equal(cross.status, 403);
  const firstSaved = await push(a, first);
  assert.equal(firstSaved.status, 200);
  assert.equal(firstSaved.result.version, 1);
  assert.equal(firstSaved.result.operation, first.operation);
  assert.deepEqual((await push(a, first)).result, firstSaved.result);
  assert.equal((await push(a, { ...first, document: sample('Подмена') })).status, 409);
  assert.equal((await push(a, write(1, randomUUID(), first.document))).status, 409);
  assert.equal((await push(a, write(1, first.operation, { format: 'wrong' }))).status, 422);

  const changed = name => {
    const document = structuredClone(first.document);
    document.trips[0].stops[0].name = name;
    return document;
  };
  const [left, right] = await Promise.all([
    push(a, write(1, first.operation, changed('Правка первого клиента'))),
    push(secondA, write(1, first.operation, changed('Правка второго клиента')))
  ]);
  assert.equal(left.status, 200);
  assert.equal(right.status, 200);
  assert.notEqual(left.result.conflict, right.result.conflict);
  const branch = [left, right].find(response => response.result.conflict);
  assert.equal((await request('head?base=1&operation=' + randomUUID(), { session: a })).status, 409);
  assert.equal((await request('head?base=1&operation=' + first.operation, { session: a })).status, 200);
  const head = await request('head', { session: a });
  const other = await request('versions/' + branch.result.version, { session: a });
  assert.deepEqual(new Set([head.result.document, other.result.document].map(d => d.trips[0].stops[0].name)),
    new Set(['Правка первого клиента', 'Правка второго клиента']));
  assert.equal(head.headers.get('cache-control'), 'no-store');
  assert.equal((await request('versions/' + branch.result.version, { session: b })).status, 404);
  assert.deepEqual((await request('versions', { session: b })).result, []);
  assert.equal((await request('head', { session: b, headers: { 'X-Reis-Profile': a.id } })).status, 409);
  assert.equal((await request('head', { session: b })).result.version, 0);
  const selected = await push(a, write(head.result.version, head.result.operation, other.result.document));
  assert.equal(selected.result.version, 4);
  assert.equal(selected.result.conflict, false);
  assert.equal((await request('versions', { session: a })).result.length, 4);

  const backup = join(dir, 'copy.sqlite');
  const restored = join(dir, 'restored.sqlite');
  command('backup', backup);
  assert.equal((await stat(backup)).mode & 0o777, 0o600);
  command('verify', backup);
  command('restore', backup, restored);
  assert.equal((await stat(restored)).mode & 0o777, 0o600);
  assert.throws(() => command('restore', backup, restored), /новый файл/);
  const stopped = once(child, 'exit');
  child.kill();
  await stopped;
  const restoredProcess = await start({ ...env, REIS_DB: restored });
  assert.equal((await request('head', { session: a })).status, 401);
  const recovered = await login('test-a');
  assert.equal((await request('head', { session: recovered })).result.version, 4);
  assert.equal((await request('versions', { session: recovered })).result.length, 4);
  assert.equal((await request('logout', { session: recovered, method: 'POST' })).status, 200);
  assert.equal((await request('head', { session: recovered })).status, 401);
  const stoppedRestore = once(restoredProcess, 'exit');
  restoredProcess.kill();
  await stoppedRestore;
  const httpsOrigin = origin.replace('http:', 'https:');
  await start({ ...env, REIS_DB: restored, REIS_ORIGIN: httpsOrigin });
  const tlsSession = await request('login', {
    method: 'POST', body: { login: 'test-a', password }, headers: { origin: httpsOrigin }
  });
  assert.equal(tlsSession.status, 200);
  assert.match(tlsSession.headers.get('set-cookie'), /^__Host-reis=.*; HttpOnly; SameSite=Strict; Secure;/);
  assert.match(tlsSession.headers.get('strict-transport-security'), /max-age=/);
});

test('station import identifies repeated names by index and rejects invalid points atomically', () => {
  const stops = [{ name: 'Пункт А' }, { name: 'Пункт Б' }, { name: 'Пункт А' }];
  const point = { index: 3, name: 'Пункт А', lat: 59.9, lon: 30.3, source: 'Синтетический источник' };
  const data = stations => ({ format: 'reis-stations-1', stations });
  assert.deepEqual(importStations(data([point]), stops), [point]);
  const first = { ...point, index: 1 };
  const middle = { ...point, index: 2, name: 'Пункт Б' };
  const route = importedRoute(data([point, first, middle]));
  assert.deepEqual(route.stops.map(stop => stop.name), stops.map(stop => stop.name));
  assert.equal(route.points.length, 3);
  assert.throws(() => importedRoute(data([first, point])), /по порядку/);
  assert.throws(() => importStations(data([point, point]), stops), /несколько раз/);
  for (const bad of [{ lat: 90.01 }, { lon: '30.3' }, { source: '  ' }, { name: 'Пункт Б' }]) {
    assert.throws(() => importStations(data([point, { ...point, index: 1, ...bad }]), stops), /Проверьте/);
  }
});

test('GPS estimate handles the date line, missing accuracy, stale data and movement away', () => {
  const now = 1_800_000_000_000;
  const previous = { lat: 0, lon: 179.99, time: now - 10_000, accuracy: 10 };
  const current = { lat: 0, lon: 179.995, time: now, accuracy: 10 };
  const next = { lat: 0, lon: -179.95 };
  assert.ok(distance(current, next) < 7000);
  const result = estimate(previous, current, next, now);
  assert.ok(result.speed > 50 && result.speed < 60);
  assert.ok(result.range[0] < result.range[1]);
  assert.equal(estimate(previous, current, { lat: 0, lon: 179.95 }, now).range, null);
  assert.equal(estimate(previous, { ...current, accuracy: 500 }, next, now), null);
  assert.equal(estimate(previous, current, next, now + 21_000), null);
  assert.equal(estimate(null, current, next, now).speed, null);
});
