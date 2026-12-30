import { parseCatalog } from '../dist/catalog-format.js';
import { readFileSync } from 'node:fs';
import { verifyBackup } from '../dist/core.js';
import { validateCommerce } from '../dist/commerce.js';
import { transaction } from './storage.mjs';

export const BODY_LIMIT = 16_000_000;
const PROFILE_LIMIT = 256_000_000;
const revisionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const catalog = parseCatalog(JSON.parse(readFileSync(new URL('../dist/catalog.json', import.meta.url))));
const empty = () => ({ format: 'reis-1', active: null, trips: [] });
const metadata = row => ({ version: row.version, operation: row.operation, base: row.base, at: row.at, conflict: Boolean(row.conflict) });

export function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function assertBase(db, profile, version, operation) {
  if (version > 0 && !db.prepare('SELECT 1 FROM revisions WHERE profile = ? AND version = ? AND operation = ?')
    .get(profile, version, operation)) {
    throw problem(409, 'Базовая версия недоступна. Скачайте местную копию и обратитесь к администратору.');
  }
}
export function readHead(db, profile, base = 0, operation = null) {
  if (!Number.isSafeInteger(base) || base < 0 ||
      (base === 0 ? operation !== null : typeof operation !== 'string' || !revisionId.test(operation))) {
    throw problem(400, 'Не удалось прочитать параметры версии.');
  }
  assertBase(db, profile, base, operation);
  const { head } = db.prepare('SELECT head FROM profiles WHERE id = ?').get(profile);
  return head ? readVersion(db, profile, head) : { version: 0, operation: null, document: empty() };
}

export function readVersion(db, profile, version) {
  const row = db.prepare('SELECT * FROM revisions WHERE profile = ? AND version = ?').get(profile, version);
  if (!row) throw problem(404, 'Версия не найдена.');
  return { ...metadata(row), document: JSON.parse(row.document) };
}

export function listVersions(db, profile, before) {
  return db.prepare(`
    SELECT version, operation, base, at, conflict FROM revisions
    WHERE profile = ? AND version < ? ORDER BY version DESC LIMIT 50
  `).all(profile, before).map(metadata);
}

export function writeVersion(db, profile, input) {
  const { operation, base, baseOperation, branch, document } = input ?? {};
  if (typeof operation !== 'string' || !revisionId.test(operation) ||
      !Number.isSafeInteger(base) || base < 0 || typeof branch !== 'boolean' ||
      (base === 0 ? baseOperation !== null : typeof baseOperation !== 'string' || !revisionId.test(baseOperation))) {
    throw problem(400, 'Не удалось прочитать параметры версии.');
  }
  try {
    verifyBackup(document, value => validateCommerce(value, catalog));
  } catch {
    throw problem(422, 'Документ рейсов не прошёл проверку формата и остатков.');
  }
  const wire = JSON.stringify(document);
  const size = Buffer.byteLength(wire);

  return transaction(db, () => {
    assertBase(db, profile, base, baseOperation);
    const old = db.prepare('SELECT * FROM revisions WHERE profile = ? AND operation = ?').get(profile, operation);
    if (old) {
      if (old.base !== base || Boolean(old.branch) !== branch || old.document !== wire) {
        throw problem(409, 'Этот ключ операции уже использован для другой записи.');
      }
      return metadata(old);
    }
    const current = db.prepare('SELECT head, sequence, bytes FROM profiles WHERE id = ?').get(profile);
    if (current.bytes + size > PROFILE_LIMIT) throw problem(507, 'Лимит облачной истории исчерпан. Данные сохранены на устройстве.');
    const conflict = branch || current.head !== base;
    const version = current.sequence + 1;
    const at = Date.now();
    db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      profile, version, operation, base, Number(branch), at, Number(conflict), wire
    );
    db.prepare('UPDATE profiles SET head = ?, sequence = ?, bytes = bytes + ? WHERE id = ?').run(
      conflict ? current.head : version, version, size, profile
    );
    return { version, operation, base, at, conflict };
  });
}
