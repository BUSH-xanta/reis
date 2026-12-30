import { createHash } from 'node:crypto';

const origin = 'https://api.rasp.yandex-net.ru';
const mirrors = new Set([origin, 'https://api.rasp.yandex.net']);
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const stationPattern = /^s[0-9]{1,12}$/;
const moscow = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short'
});
const lookalikes = { A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х', Y: 'У' };
const bad = (status, message) => Object.assign(new Error(message), { status });
const providerUnavailable = 'Яндекс Расписания временно недоступны. Повторите позже.';
const providerAccess = 'Доступ к Яндекс Расписаниям отклонён. Администратору нужно проверить право доступа и ключ.';
const providerLimit = 'Яндекс Расписания ограничили частоту запросов. Повторите позже.';
const malformed = () => bad(502, 'Яндекс Расписания вернули неполные или противоречивые данные.');
const title = (value, limit = 300) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export function number(value) {
  const match = typeof value === 'string' && /^(\d{1,5})\s*([A-ZА-ЯЁ]{0,2})$/u.exec(value.trim().toUpperCase());
  if (!match) return null;
  return { digits: String(Number(match[1])), suffix: [...match[2]].map(c => lookalikes[c] ?? c).join('') };
}

export function dateValid(value) {
  if (typeof value !== 'string' || !datePattern.test(value) || Number(value.slice(0, 4)) < 2000) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

export function stationCode(input) {
  const value = typeof input === 'string' ? input.trim() : '';
  if (stationPattern.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://rasp.yandex.ru' || url.username || url.password) return null;
    const match = /^\/station\/([0-9]{1,12})\/?$/.exec(url.pathname);
    return match ? 's' + match[1] : null;
  } catch { return null; }
}

export function instant(value) {
  if (typeof value !== 'string') return null;
  const parts = /^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
  if (!parts || !dateValid(parts[1]) || parts[3] === '-00:00') return null;
  const time = Date.parse(parts[1] + 'T' + parts[2] + parts[3]);
  return Number.isFinite(time) ? time : null;
}

function dayOf(value) {
  const day = typeof value === 'string' ? value.slice(0, 10) : '';
  return dateValid(day) ? day : null;
}

function timeView(value) {
  if (value == null || value === '') return { label: '—', unknown: false };
  const epoch = instant(value);
  return epoch === null
    ? { label: 'МСК неизвестно', unknown: true }
    : { label: moscow.format(epoch), unknown: false };
}

function linkDate(thread) {
  if (typeof thread.thread_method_link !== 'string') return null;
  try {
    const link = thread.thread_method_link.startsWith('https://')
      ? new URL(thread.thread_method_link) : new URL('https://' + thread.thread_method_link);
    const date = link.searchParams.get('date');
    if (mirrors.has(link.origin) && !link.username && !link.password && link.pathname === '/v3.0/thread/' &&
        link.searchParams.get('uid') === thread.uid && dateValid(date)) return date;
  } catch { /* A link is only an optional date hint. */ }
  return null;
}

function matches(rows, query) {
  const found = new Map();
  for (const row of rows) {
    const thread = row?.thread;
    const supplied = number(thread?.number);
    if (!supplied || supplied.digits !== query.train.digits ||
        query.train.suffix && supplied.suffix !== query.train.suffix ||
        thread.transport_type !== 'train' || row.has_transfers || !row.departure) continue;
    if (dayOf(row.departure) && dayOf(row.departure) !== query.date) continue;
    if (row.from?.code && row.from.code !== query.from) continue;
    if (row.to?.code && query.to && row.to.code !== query.to) continue;
    if (typeof thread.uid !== 'string' || !thread.uid || thread.uid.length > 500) throw malformed();
    const start = (dateValid(row.start_date) ? row.start_date : null) || linkDate(thread);
    const direction = title(thread.title || thread.short_title || row.direction) || 'Направление не указано';
    const id = createHash('sha256').update(JSON.stringify([
      thread.uid, start, query.from, query.to, query.date, row.departure
    ])).digest('hex');
    found.set(id, { id, uid: thread.uid, start, displayNumber: thread.number, direction,
      departure: row.departure, fuzzy: row.is_fuzzy === true });
  }
  return [...found.values()];
}

function route(document, candidate, query) {
  if (document?.uid !== candidate.uid || !Array.isArray(document.stops) ||
      document.stops.length < 2 || document.stops.length > 1500 ||
      candidate.start && dateValid(document.start_date) && document.start_date !== candidate.start) throw malformed();
  const identity = number(document.number);
  const expected = number(candidate.displayNumber);
  if (document.number != null && (!identity || identity.digits !== expected.digits ||
      identity.suffix !== expected.suffix)) throw malformed();
  const selectedTime = instant(candidate.departure);
  const originStops = document.stops.flatMap((row, i) => {
    if (row?.station?.code !== query.from || !row.departure) return [];
    const time = instant(row.departure);
    if (time !== null && selectedTime !== null) return time === selectedTime ? [i] : [];
    return dayOf(row.departure) === query.date ? [i] : [];
  });
  if (originStops.length !== 1) {
    throw bad(409, 'Не удалось подтвердить эту дату на станции отправления. Уточните станцию назначения или проверьте рейс у источника.');
  }
  if (query.to && !document.stops.slice(originStops[0] + 1).some(row => row?.station?.code === query.to)) throw malformed();

  let last = null;
  const stops = document.stops.map(row => {
    const name = title(row?.station?.title || row?.station?.short_title);
    if (!name) throw malformed();
    for (const value of [row.arrival, row.departure]) {
      const time = instant(value);
      if (time !== null) {
        if (last !== null && time < last) throw malformed();
        last = time;
      }
    }
    return { name, arrival: timeView(row.arrival), departure: timeView(row.departure) };
  });
  return { kind: 'route', number: candidate.displayNumber, direction: candidate.direction,
    uncertain: candidate.fuzzy, stops };
}

export function createSchedule(options = process.env, fetcher = globalThis.fetch) {
  const secret = options.REIS_YANDEX_SCHEDULE_KEY;
  const enabled = options.REIS_SCHEDULE_MODE === 'yandex-authorized-preview' &&
    typeof secret === 'string' && /^[\x21-\x7e]{16,200}$/.test(secret);
  let windowStart = 0, calls = 0, busy = 0;

  async function get(path, params) {
    const now = Date.now();
    if (now - windowStart >= 60_000) { windowStart = now; calls = 0; }
    if (calls >= 60 || busy >= 4) throw bad(429, 'Слишком много запросов к расписанию. Повторите позже.');
    calls++;
    busy++;
    try {
      const url = new URL('/v3.0/' + path + '/', origin);
      url.search = new URLSearchParams({ ...params, lang: 'ru_RU', format: 'json' });
      const response = await fetcher(url, {
        headers: { Authorization: secret, Accept: 'application/json' }, redirect: 'error',
        cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (response.status === 429) {
        await response.body?.cancel();
        throw bad(429, providerLimit);
      }
      if (response.status === 401 || response.status === 403) {
        await response.body?.cancel();
        throw bad(503, providerAccess);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw malformed();
      }
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 8_000_000) { await reader.cancel(); throw malformed(); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const responseText = Buffer.concat(chunks).toString('utf8');
      if (responseText.includes(secret)) throw malformed();
      return JSON.parse(responseText);
    } catch (error) {
      if (error.status === 429) throw bad(429, providerLimit);
      if (error.status === 503) throw bad(503, providerAccess);
      throw bad(502, providerUnavailable);
    } finally { busy--; }
  }

  async function discover(query) {
    if (!query.to) {
      const data = await get('schedule', {
        station: query.from, date: query.date, transport_types: 'train', event: 'departure'
      });
      if (!Array.isArray(data?.schedule)) throw malformed();
      if (data.pagination?.total > data.schedule.length) return null;
      return matches(data.schedule, query);
    }
    const rows = [];
    for (let offset = 0, page = 0; page < 5; page++) {
      const data = await get('search', {
        from: query.from, to: query.to, date: query.date, transport_types: 'train', transfers: 'false',
        limit: '100', offset: String(offset)
      });
      if (!Array.isArray(data?.segments) ||
          data.pagination?.offset != null && data.pagination.offset !== offset) throw malformed();
      rows.push(...data.segments);
      offset += data.segments.length;
      if (!(data.pagination?.total > offset)) return matches(rows, query);
      if (!data.segments.length) throw malformed();
    }
    throw bad(422, 'Слишком много рейсов между этими станциями. Уточните запрос у источника.');
  }

  return { enabled, async lookup(input) {
    if (!enabled) throw bad(503, 'Источник не подключён.');
    const { train, date, from, to, selection } = input ?? {};
    if (!number(train) || !dateValid(date) || !stationCode(from) || to && !stationCode(to) ||
        to && stationCode(from) === stationCode(to) ||
        selection != null && (typeof selection !== 'string' || !/^[a-f0-9]{64}$/.test(selection))) {
      throw bad(400, 'Проверьте номер поезда, дату и ссылки или коды станций.');
    }
    const query = { train: number(train), date, from: stationCode(from), to: stationCode(to) };
    const candidates = await discover(query);
    if (candidates === null) return { kind: 'narrow' };
    if (selection && !candidates.some(candidate => candidate.id === selection)) {
      throw bad(409, 'Список рейсов изменился. Выполните поиск снова.');
    }
    if (!candidates.length) return { kind: 'empty' };
    if (!selection && candidates.length > 1) return { kind: 'candidates', candidates: candidates.map(candidate => ({
      id: candidate.id, number: candidate.displayNumber, direction: candidate.direction,
      departure: timeView(candidate.departure), uncertain: candidate.fuzzy
    })) };
    const chosen = candidates.find(candidate => candidate.id === selection) || candidates[0];
    return route(await get('thread', { uid: chosen.uid, date: chosen.start || date }), chosen, query);
  } };
}
