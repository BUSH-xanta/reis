import test from 'node:test';
import assert from 'node:assert/strict';
import { createSchedule, instant, stationCode } from '../server/schedule.mjs';
import { date, fixtureKey, makeFixture } from './fixtures/schedule.mjs';

const query = { train: '027А', from: 'https://rasp.yandex.ru/station/910001?date=2031-04-12', date };
const config = { REIS_YANDEX_SCHEDULE_KEY: fixtureKey, REIS_SCHEDULE_MODE: 'yandex-authorized-preview' };
const adapter = trace => createSchedule(config, makeFixture(trace));

test('schedule is disabled by default and requires explicit authorized mode and server key', async () => {
  for (const settings of [{}, { REIS_YANDEX_SCHEDULE_KEY: fixtureKey }, { REIS_SCHEDULE_MODE: config.REIS_SCHEDULE_MODE }]) {
    const source = createSchedule(settings, async () => assert.fail('unexpected network call'));
    assert.equal(source.enabled, false);
    await assert.rejects(source.lookup(query), { status: 503 });
  }
  assert.equal(stationCode('s910001'), 's910001');
  assert.equal(stationCode(query.from), 's910001');
  for (const invalid of ['Название', 'c910001', 'https://other.invalid/station/1', 'https://rasp.yandex.ru@other.invalid/station/1']) {
    assert.equal(stationCode(invalid), null);
  }
});

test('same-number directions and suffixes are distinguished, and selecting re-fetches the UID', async () => {
  const trace = [];
  const source = adapter(trace);
  const found = await source.lookup({ ...query, train: '27a' });
  assert.deepEqual(found.candidates.map(row => row.direction), ['Старт — Восток', 'Старт — Запад']);
  assert.equal(found.candidates[0].departure.label, '12.04.2031, 21:55');
  assert.equal((await source.lookup({ ...query, train: '27' })).candidates.length, 3);
  const suffix = await source.lookup({ ...query, train: '027Б' });
  assert.equal(suffix.stops.at(-1).name, 'Юг');
  const chosen = await source.lookup({ ...query, selection: found.candidates[1].id });
  assert.deepEqual(trace.slice(-2).map(row => row[0]), ['/v3.0/schedule/', '/v3.0/thread/']);
  assert.equal(trace.at(-1)[1].uid, 'fixture-west');
  assert.equal(chosen.stops.at(-1).name, 'Запад');
  await assert.rejects(source.lookup({ ...query, date: '2031-04-13', selection: found.candidates[0].id }), { status: 409 });
});

test('destination narrows lookup while thread returns all stops, start day and Moscow times', async () => {
  const trace = [];
  const source = adapter(trace);
  const found = await source.lookup({ ...query, to: 's910002' });
  assert.deepEqual(trace.map(row => row[0]), ['/v3.0/search/', '/v3.0/thread/']);
  assert.equal(trace[1][1].date, '2031-04-11');
  assert.deepEqual(found.stops.map(row => row.name), ['Предыдущая станция', 'Старт', 'Промежуточная', 'Восток']);
  assert.equal(found.stops[1].departure.label, '12.04.2031, 21:55');
  assert.equal(found.stops[2].arrival.label, '13.04.2031, 02:05');
  assert.equal(found.stops[2].departure.label, 'МСК неизвестно');
  assert.equal(instant('2031-02-30T02:05:00+03:00'), null);
  assert.equal(instant('2031-04-13T02:05:00-00:00'), null);
  assert.equal(instant('2031-04-13T02:05:00'), null);
  assert.equal(instant('2031-04-13T00:30:00+05:00'), Date.parse('2031-04-12T19:30:00Z'));
});

test('empty, invalid, incomplete, 429 and failing responses are explicit and exclude the key', async () => {
  const source = adapter();
  assert.deepEqual(await source.lookup({ ...query, date: '2031-04-13' }), { kind: 'empty' });
  assert.deepEqual(await source.lookup({ ...query, from: 's910900' }), { kind: 'narrow' });
  await assert.rejects(source.lookup({ ...query, date: '2031-02-30' }), { status: 400 });
  await assert.rejects(source.lookup({ ...query, from: 's910403' }), error => error.status === 503 && !error.message.includes(fixtureKey));
  await assert.rejects(source.lookup({ ...query, from: 's910429' }), error => error.status === 429 && !error.message.includes(fixtureKey));
  await assert.rejects(source.lookup({ ...query, from: 's910500' }), error => error.status === 502 && !error.message.includes(fixtureKey));
});
