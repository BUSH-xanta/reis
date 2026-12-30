import { createSchedule } from './schedule.mjs';
import { createServer } from 'node:http';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auth, provision, validLogin, validPassword } from './auth.mjs';
import { openStore, makeBackup, verifyDatabase } from './storage.mjs';
import { BODY_LIMIT, listVersions, problem, readHead, readVersion, writeVersion } from './sync.mjs';

process.umask(0o077);
const data = resolve(process.env.REIS_DB || '.reis-data/reis.sqlite');
const configuredOrigin = new URL(process.env.REIS_ORIGIN || 'http://localhost:4195');
if (configuredOrigin.href !== configuredOrigin.origin + '/' ||
    !['http:', 'https:'].includes(configuredOrigin.protocol)) throw new Error('REIS_ORIGIN должен быть origin без пути.');
const localHost = ['localhost', '127.0.0.1'].includes(configuredOrigin.hostname);
if (configuredOrigin.protocol === 'http:' && !localHost) throw new Error('Для удалённого входа настройте HTTPS.');
const port = Number(process.env.REIS_PORT || configuredOrigin.port || (configuredOrigin.protocol === 'https:' ? 4195 : 80));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Некорректный REIS_PORT.');

if (process.argv[2] === 'verify') {
  verifyDatabase(resolve(process.argv[3]));
  console.log('Проверка целостности пройдена.');
} else if (['user-add', 'user-password'].includes(process.argv[2])) {
  const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  const db = openStore(data);
  await provision(db, process.argv[3], password, process.argv[2] === 'user-password');
  db.close();
  console.log('Профиль сохранён.');
} else if (process.argv[2] === 'restore') {
  const source = resolve(process.argv[3]);
  const destination = resolve(process.argv[4]);
  verifyDatabase(source);
  if (['', '-wal', '-shm'].some(suffix => existsSync(destination + suffix))) {
    throw new Error('Восстанавливайте только в новый файл базы без существующих журналов.');
  }
  const sourceDb = new DatabaseSync(source, { readOnly: true });
  try {
    await makeBackup(sourceDb, destination);
  } finally { sourceDb.close(); }
  try {
    const db = openStore(destination);
    try {
      db.exec('DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE);');
    } finally { db.close(); }
    verifyDatabase(destination);
  } catch (error) {
    unlinkSync(destination);
    throw error;
  }
  console.log('Копия восстановлена в новый файл. Для входа нужен новый сеанс.');
} else if (process.argv[2] === 'backup') {
  if (!existsSync(data)) throw new Error('База не найдена.');
  const db = openStore(data);
  await makeBackup(db, resolve(process.argv[3]));
  db.close();
  console.log('Копия сохранена и проверена.');
} else if (process.argv.length === 2) {
  start();
} else {
  throw new Error('Допустимые команды: user-add, user-password, backup, restore, verify.');
}

function json(res, status, content) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(content));
}

async function body(req, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw problem(415, 'Требуется JSON.');
  if (Number(req.headers['content-length'] || 0) > limit) throw problem(413, 'Копия превышает серверный лимит.');
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) throw problem(413, 'Копия превышает серверный лимит.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error.status) throw error;
    throw problem(400, 'Не удалось прочитать JSON.');
  }
}

function start() {
  const db = openStore(data);
  const schedule = createSchedule();
  const syncEnabled = process.env.REIS_CLOUD_SYNC === 'enabled';
  const loginEnabled = syncEnabled || schedule.enabled;
  const sessions = auth(db, configuredOrigin.protocol === 'https:');
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const types = {
    html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
    json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png',
    webmanifest: 'application/manifest+json'
  };
  const server = createServer({ requestTimeout: 45_000, headersTimeout: 15_000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; connect-src 'self'");
    if (configuredOrigin.protocol === 'https:') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      if (req.headers.host !== configuredOrigin.host || !req.url?.startsWith('/') || req.url.startsWith('//')) {
        throw problem(421, 'Адрес сервера не совпадает с настройкой.');
      }
      const url = new URL(req.url, configuredOrigin);
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw problem(405, 'Метод недоступен.');
        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        const type = types[name.split('.').at(-1)];
        if (!type || !/^[a-z0-9-]+\.[a-z]+$/i.test(name) || !existsSync(resolve(dist, name))) throw problem(404, 'Страница не найдена.');
        const bytes = readFileSync(resolve(dist, name));
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Length': bytes.length });
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      }
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin' &&
          req.headers['sec-fetch-site'] !== 'none') throw problem(403, 'Запрос с другого сайта запрещён.');
      if (req.method !== 'GET' && (req.method !== 'POST' || req.headers.origin !== configuredOrigin.origin)) {
        throw problem(403, 'Источник запроса не подтверждён.');
      }
      if (url.pathname === '/api/cloud/status' && req.method === 'GET') {
        return json(res, 200, { sync: syncEnabled, login: loginEnabled });
      }
      const syncRoute = url.pathname === '/api/head' || url.pathname === '/api/versions' ||
        url.pathname.startsWith('/api/versions/');
      if (syncRoute && !syncEnabled) throw problem(503, 'Облачная синхронизация выключена.');
      if (url.pathname === '/api/login' && req.method === 'POST') {
        if (!loginEnabled) throw problem(503, 'Вход в сетевой профиль выключен.');
        const { login, password } = await body(req, 2048) ?? {};
        if (!validLogin(login) || !validPassword(password)) throw problem(401, 'Проверьте логин и пароль.');
        const profile = await sessions.login(req, res, login, password);
        if (profile?.limited) throw problem(429, 'Слишком много попыток. Повторите вход позже.');
        if (!profile) throw problem(401, 'Проверьте логин и пароль.');
        return json(res, 200, profile);
      }
      if (url.pathname === '/api/schedule/status' && req.method === 'GET') {
        return json(res, 200, { enabled: schedule.enabled });
      }
      if (url.pathname === '/api/schedule/lookup' && req.method === 'POST' && !schedule.enabled) {
        throw problem(503, 'Источник не подключён.');
      }
      const profile = sessions.session(req);
      if (url.pathname === '/api/logout' && req.method === 'POST') {
        if (profile && req.headers['x-reis-profile'] !== profile.id) throw problem(409, 'Активный профиль браузера сменился.');
        sessions.logout(req, res);
        return json(res, 200, { ok: true });
      }
      if (!profile) throw problem(401, 'Войдите в профиль для доступа к облаку.');
      if (req.headers['x-reis-profile'] !== profile.id) throw problem(409, 'Активный профиль браузера сменился.');
      if (url.pathname === '/api/schedule/lookup' && req.method === 'POST') {
        const input = await body(req, 4096);
        if (sessions.session(req)?.id !== profile.id) throw problem(401, 'Сеанс истёк. Войдите снова.');
        return json(res, 200, await schedule.lookup(input));
      }
      if (req.method === 'GET') {
        if (url.pathname === '/api/head') return json(res, 200, readHead(
          db, profile.id, Number(url.searchParams.get('base') ?? 0), url.searchParams.get('operation')
        ));
        if (url.pathname === '/api/versions') {
          const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
          if (!Number.isSafeInteger(before) || before < 1) throw problem(400, 'Некорректный номер версии.');
          return json(res, 200, listVersions(db, profile.id, before));
        }
        const match = /^\/api\/versions\/([1-9][0-9]{0,14})$/.exec(url.pathname);
        if (match) return json(res, 200, readVersion(db, profile.id, Number(match[1])));
      }
      if (req.method === 'POST' && url.pathname === '/api/versions') {
        const input = await body(req, BODY_LIMIT);
        const current = sessions.session(req);
        if (!current || current.id !== profile.id) throw problem(401, 'Сеанс истёк. Войдите снова.');
        return json(res, 200, writeVersion(db, profile.id, input));
      }
      throw problem(404, 'Запрос не найден.');
    } catch (error) {
      if (!error.status) console.error(error.code || error.name);
      if (error.status === 413) res.setHeader('Connection', 'close');
      if (!res.headersSent) json(res, error.status || 500, { message: error.status ? error.message : 'Сервер временно недоступен.' });
    }
  });
  server.listen(port, '127.0.0.1', () => console.log(`РЕЙС staging: ${configuredOrigin.origin} (loopback:${port})`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => db.close()));
}
