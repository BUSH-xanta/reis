import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './storage.mjs';

const derive = promisify(scrypt);
const scryptOptions = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 };
const passwordHash = (password, salt) => derive(password, Buffer.from(salt, 'hex'), 64, scryptOptions);
const tokenHash = token => createHash('sha256').update(token).digest('hex');
export const validLogin = name => typeof name === 'string' && /^[a-z0-9][a-z0-9._-]{2,62}$/.test(name);
export const validPassword = password => typeof password === 'string' &&
  password.length >= 14 && Buffer.byteLength(password) <= 256;

export async function provision(db, login, password, replace = false) {
  if (!validLogin(login) || !validPassword(password)) throw new Error('Логин: 3–63 символа a–z, 0–9, точка, дефис или подчёркивание. Пароль: от 14 символов, до 256 байт.');
  const salt = randomBytes(16).toString('hex');
  const hash = (await passwordHash(password, salt)).toString('hex');
  return transaction(db, () => {
    if (!replace) {
      db.prepare('INSERT INTO profiles(id, login, salt, password) VALUES (?, ?, ?, ?)').run(randomUUID(), login, salt, hash);
      return;
    }
    const row = db.prepare('SELECT id FROM profiles WHERE login = ?').get(login);
    if (!row) throw new Error('Профиль не найден.');
    db.prepare('UPDATE profiles SET salt = ?, password = ? WHERE id = ?').run(salt, hash, row.id);
    db.prepare('DELETE FROM sessions WHERE profile = ?').run(row.id);
  });
}

export function auth(db, secure) {
  const cookie = secure ? '__Host-reis' : 'reis-local';
  const lifetime = 8 * 60 * 60;
  const attributes = `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  const dummySalt = randomBytes(16).toString('hex');
  const dummyHash = randomBytes(64);
  const attempts = new Map();
  let activeChecks = 0;

  function presented(req) {
    const entry = String(req.headers.cookie || '').split(';').map(part => part.trim())
      .find(part => part.startsWith(cookie + '='));
    const token = entry?.slice(cookie.length + 1);
    return token && /^[a-f0-9]{64}$/.test(token) ? tokenHash(token) : null;
  }

  return {
    session(req) {
      const token = presented(req);
      if (!token) return null;
      return db.prepare(`
        SELECT p.id, p.login FROM sessions s JOIN profiles p ON p.id = s.profile
        WHERE s.token = ? AND s.expires > ?
      `).get(token, Date.now());
    },
    async login(req, res, login, password) {
      const now = Date.now();
      for (const [key, count] of attempts) if (count.until < now) attempts.delete(key);
      const ipKey = 'ip:' + req.socket.remoteAddress;
      const loginKey = 'login:' + login;
      if (attempts.size >= 10000 || activeChecks >= 2 ||
          (attempts.get(ipKey)?.count ?? 0) >= 30 ||
          (attempts.get(loginKey)?.count ?? 0) >= 10) return { limited: true };
      for (const key of [ipKey, loginKey]) {
        const counter = attempts.get(key) || { count: 0, until: now + 5 * 60_000 };
        counter.count++;
        attempts.set(key, counter);
      }

      const row = db.prepare('SELECT id, login, salt, password FROM profiles WHERE login = ?').get(login);
      activeChecks++;
      let calculated;
      try {
        calculated = await passwordHash(password, row?.salt || dummySalt);
      } finally {
        activeChecks--;
      }
      if (!timingSafeEqual(calculated, row ? Buffer.from(row.password, 'hex') : dummyHash) || !row) return null;
      const token = randomBytes(32).toString('hex');
      const oldToken = presented(req);
      const saved = transaction(db, () => {
        if (!db.prepare('SELECT 1 FROM profiles WHERE id = ? AND password = ?').get(row.id, row.password)) return false;
        db.prepare('DELETE FROM sessions WHERE expires <= ? OR token = ?').run(now, oldToken);
        db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash(token), row.id, now + lifetime * 1000);
        return true;
      });
      if (!saved) return null;
      attempts.delete(loginKey);
      res.setHeader('Set-Cookie', `${cookie}=${token}; ${attributes}; Max-Age=${lifetime}`);
      return { id: row.id, login: row.login };
    },
    logout(req, res) {
      const token = presented(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      res.setHeader('Set-Cookie', `${cookie}=; ${attributes}; Max-Age=0`);
    }
  };
}
