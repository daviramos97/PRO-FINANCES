import fs from 'fs';
import path from 'path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { getRuntimeConfig } from './config.js';
import { runMigrations } from './migrator.js';

let dbInstance = null;
let currentDbPath = null;
let rawRunFn = null;
let suppressWriteHooks = false;
const writeListeners = new Set();

export function onDbWrite(listener) {
  writeListeners.add(listener);
  return () => writeListeners.delete(listener);
}

function notifyWriteListeners(meta) {
  if (suppressWriteHooks) return;
  for (const listener of writeListeners) {
    try {
      listener(meta);
    } catch (err) {
      console.error('[DB] Erro em listener after_commit:', err);
    }
  }
}

/**
 * Abre o banco SQLite sempre no disco local (nunca diretamente no Google Drive).
 */
export async function openDb(customDbPath = null) {
  const targetPath = customDbPath || currentDbPath || getRuntimeConfig().localDbPath;

  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance && currentDbPath !== targetPath) {
    await closeDb();
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  const db = await open({
    filename: targetPath,
    driver: sqlite3.Database,
  });

  // Configurações de robustez no disco local
  await db.exec('PRAGMA busy_timeout = 5000;');
  await db.exec('PRAGMA foreign_keys = ON;');
  await db.exec('PRAGMA journal_mode = WAL;');

  // Hook after_commit: intercepta escritas efetivas (`changes > 0`) em `db.run`
  const originalRun = db.run.bind(db);
  rawRunFn = originalRun;

  db.run = async (...args) => {
    const result = await originalRun(...args);
    if (result && Number(result.changes) > 0) {
      notifyWriteListeners({
        sql: typeof args[0] === 'string' ? args[0] : '',
        changes: result.changes,
        lastID: result.lastID,
      });
    }
    return result;
  };

  dbInstance = db;
  currentDbPath = targetPath;
  return dbInstance;
}

/**
 * Grava metadados internos de sincronização (`sync_*`) sem disparar novo ciclo de auto-sync.
 */
export async function writeInternalSetting(key, value) {
  const db = await openDb();
  const prev = suppressWriteHooks;
  suppressWriteHooks = true;
  try {
    await rawRunFn(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, String(value ?? '')]
    );
  } finally {
    suppressWriteHooks = prev;
  }
}

/**
 * Inicializa o banco local e aplica automaticamente migrações SQL numeradas (`server/migrations/`).
 */
export async function setupDb(customDbPath = null, migrationsDir = undefined) {
  const db = await openDb(customDbPath);
  const prev = suppressWriteHooks;
  suppressWriteHooks = true;
  try {
    const applied = await runMigrations(db, migrationsDir);
    return { db, applied };
  } finally {
    suppressWriteHooks = prev;
  }
}

/**
 * Fecha o banco local de forma limpa (fazendo checkpoint do WAL antes de encerrar).
 */
export async function closeDb() {
  if (!dbInstance) return;
  const instance = dbInstance;
  dbInstance = null;
  currentDbPath = null;
  rawRunFn = null;

  try {
    await instance.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // ignore checkpoint error
  }
  try {
    await instance.close();
  } catch {
    // ignore close error
  }
}
