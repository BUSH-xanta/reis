import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

export const fixtureKey = randomUUID();
export const date = '2031-04-12';
const origin = 'https://api.rasp.yandex-net.ru';
const main = 's910001';
const east = 's910002';
const west = 's910003';
const time = '2031-04-12T23:55:00+05:00';
const row = (uid, number, direction, departure = time) => ({
  departure, thread: { uid, number, title: direction, transport_type: 'train' }
});
const picks = [
  row('fixture-east', '027А', 'Старт — Восток'),
  row('fixture-west', '027А', 'Старт — Запад', '2031-04-12T23:59:00+05:00'),
  row('fixture-suffix', '027Б', 'Старт — Юг')
];
const stop = (code, title, arrival, departure) => ({
  station: { code, title }, arrival, departure
});
const json = data => Response.json(data);
export function makeFixture(trace = [], key = fixtureKey) {
  const limited = status => new Response('private upstream error ' + key, { status });
  return async (url, options) => {
    assert.equal(url.origin, origin);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, key);
    assert.equal(url.searchParams.has('apikey'), false);
    const { pathname, searchParams: q } = url;
    trace.push([pathname, Object.fromEntries(q)]);
    if (pathname === '/v3.0/schedule/') {
      assert.equal(q.get('transport_types'), 'train');
      assert.equal(q.get('event'), 'departure');
      const station = q.get('station');
      if (station === 's910403') return limited(403);
      if (station === 's910429') return limited(429);
      if (station === 's910500') return limited(500);
      if (station === 's910900') return json({ schedule: [picks[0]], pagination: { total: 800 } });
      if (q.get('date') !== date || station !== main) return json({ schedule: [] });
      return json({ schedule: [...picks, picks[0]], pagination: { total: 4 } });
    }
    if (pathname === '/v3.0/search/') {
      assert.equal(q.get('transfers'), 'false');
      if (q.get('from') !== main || q.get('date') !== date) return json({ segments: [] });
      const to = q.get('to');
      if (to !== east && to !== west) return json({ segments: [] });
      const chosen = to === east ? picks[0] : picks[1];
      return json({ segments: [{ ...chosen, from: { code: main }, to: { code: to },
        start_date: to === east ? '2031-04-11' : date }], pagination: { total: 1 } });
    }
    assert.equal(pathname, '/v3.0/thread/');
    const uid = q.get('uid');
    const day = q.get('date');
    assert.equal(q.has('from'), false);
    assert.equal(q.has('to'), false);
    if (uid === 'fixture-east') {
      assert.ok([date, '2031-04-11'].includes(day));
      return json({ uid, start_date: day, stops: [
        ...(day === date ? [] : [stop('s910007', 'Предыдущая станция', null, '2031-04-11T17:00:00+05:00')]),
        stop(main, 'Старт', null, time),
        stop('s910006', 'Промежуточная', '2031-04-13T02:05:00+03:00', '2031-04-13T03:00:00'),
        stop(east, 'Восток', '2031-04-13T05:10:00+03:00', null)
      ] });
    }
    assert.equal(day, date);
    const westbound = uid === 'fixture-west';
    assert.ok(westbound || uid === 'fixture-suffix');
    return json({ uid, start_date: day, stops: [
      stop(main, 'Старт', null, westbound ? picks[1].departure : time),
      stop(west, westbound ? 'Запад' : 'Юг', '2031-04-13T05:00:00+03:00', null)
    ] });
  };
}
