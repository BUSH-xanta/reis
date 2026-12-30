import { DatabaseSync, backup } from 'node:sqlite';
import { closeSync, existsSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';

export function openStore(path) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, password TEXT NOT NULL, head INTEGER NOT NULL DEFAULT 0,
      sequence INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, profile TEXT NOT NULL REFERENCES profiles(id), expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS revisions (
      profile TEXT NOT NULL REFERENCES profiles(id), version INTEGER NOT NULL,
      operation TEXT NOT NULL, base INTEGER NOT NULL, branch INTEGER NOT NULL,
      at INTEGER NOT NULL, conflict INTEGER NOT NULL, document TEXT NOT NULL,
      PRIMARY KEY(profile, version), UNIQUE(profile, operation)
    ) STRICT;
    PRAGMA user_version = 1;
  `);
  return db;
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function verifyDatabase(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').all().some(row => row.integrity_check !== 'ok') ||
        db.prepare('PRAGMA foreign_key_check').all().length ||
        db.prepare('PRAGMA user_version').get().user_version !== 1) {
      throw new Error('Проверка базы не пройдена.');
    }
  } finally {
    db.close();
  }
}

export async function makeBackup(db, destination) {
  closeSync(openSync(destination, 'wx', 0o600));
  try {
    await backup(db, destination);
    verifyDatabase(destination);
  } catch (error) {
    if (existsSync(destination)) unlinkSync(destination);
    throw error;
  }
}
