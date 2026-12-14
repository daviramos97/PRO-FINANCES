import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_MIGRATIONS_DIR = path.join(__dirname, 'migrations');

// Colunas adicionadas historicamente em bancos antigos antes do controle formal de migrações
const LEGACY_COLUMN_CHECKS = [
  { table: 'receitas', column: 'responsavel', definition: "TEXT DEFAULT 'Davi'" },
  { table: 'receitas', column: 'fixa_id', definition: 'INTEGER DEFAULT NULL' },
  { table: 'receitas', column: 'mes_referencia', definition: 'TEXT DEFAULT NULL' },
  { table: 'despesas', column: 'data_pagamento', definition: 'TEXT DEFAULT NULL' },
  { table: 'contas_fixas', column: 'parcelas_totais', definition: 'INTEGER DEFAULT NULL' },
  { table: 'contas_fixas', column: 'mes_inicio', definition: 'TEXT DEFAULT NULL' },
  { table: 'contas_fixas', column: 'categoria', definition: "TEXT DEFAULT 'Outros'" },
  { table: 'uber_logs', column: 'km_inicial', definition: 'REAL DEFAULT 0' },
  { table: 'uber_logs', column: 'km_final', definition: 'REAL DEFAULT 0' },
  { table: 'uber_logs', column: 'mes_referencia', definition: 'TEXT DEFAULT NULL' },
];

async function ensureLegacyColumns(db) {
  const tableColumnsCache = new Map();

  for (const item of LEGACY_COLUMN_CHECKS) {
    if (!tableColumnsCache.has(item.table)) {
      const cols = await db.all(`PRAGMA table_info(${item.table})`);
      tableColumnsCache.set(item.table, new Set(cols.map((c) => c.name)));
    }
    const existing = tableColumnsCache.get(item.table);
    if (existing.size > 0 && !existing.has(item.column)) {
      await db.exec(`ALTER TABLE ${item.table} ADD COLUMN ${item.column} ${item.definition}`);
      existing.add(item.column);
    }
  }
}

/**
 * Executa todas as migrações SQL numeradas (0001_...sql, 0002_...sql, ...) ainda não aplicadas.
 * Retorna a lista de versões aplicadas nesta execução.
 */
export async function runMigrations(db, migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `);

  const appliedRows = await db.all('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRows.map((r) => r.version));

  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => /^\d+_.*\.sql$/i.test(f))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied = [];

  for (const file of files) {
    const version = file.split('_')[0];
    if (applied.has(version)) continue;

    const fullPath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(fullPath, 'utf8');

    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.exec(sql);
      if (version === '0001') {
        await ensureLegacyColumns(db);
      }
      await db.run(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        [version, file, new Date().toISOString()]
      );
      await db.exec('COMMIT');
      newlyApplied.push(file);
    } catch (err) {
      try {
        await db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw new Error(`Falha ao aplicar migração ${file}: ${err.message}`);
    }
  }

  return newlyApplied;
}
