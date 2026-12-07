import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dbPath = 'G:\\Meu Drive\\FINANÇAS PRO DATABASE\\database.sqlite';

let dbInstance = null;

export async function openDb() {
  if (dbInstance) return dbInstance;
  
  dbInstance = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });

  // Evita erros SQLITE_BUSY em requisições simultâneas ou durante sincronização do Google Drive
  await dbInstance.exec('PRAGMA busy_timeout = 5000;');
  
  return dbInstance;
}

export async function setupDb() {
  const db = await openDb();

  // 1. Receitas
  await db.exec(`
    CREATE TABLE IF NOT EXISTS receitas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      valor REAL NOT NULL,
      data TEXT NOT NULL,
      status TEXT DEFAULT 'recebido'
    )
  `);

  // 2. Despesas
  await db.exec(`
    CREATE TABLE IF NOT EXISTS despesas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      valor REAL NOT NULL,
      vencimento TEXT NOT NULL,
      categoria TEXT NOT NULL,
      status TEXT DEFAULT 'pendente', 
      forma_pagamento TEXT DEFAULT 'Dinheiro',
      fixa_id INTEGER DEFAULT NULL,
      mes_referencia TEXT DEFAULT NULL
    )
  `);

  // 3. Contas Fixas
  await db.exec(`
    CREATE TABLE IF NOT EXISTS contas_fixas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      valor_estimado REAL NOT NULL,
      dia_vencimento INTEGER NOT NULL,
      tipo_valor TEXT DEFAULT 'FIXO', -- 'FIXO' ou 'VARIAVEL'
      categoria TEXT DEFAULT 'Outros'
    )
  `);

  // 3.5. Receitas Fixas
  await db.exec(`
    CREATE TABLE IF NOT EXISTS receitas_fixas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      valor REAL NOT NULL,
      dia_recebimento INTEGER NOT NULL DEFAULT 5,
      responsavel TEXT DEFAULT 'Larissa',
      mes_inicio TEXT DEFAULT NULL
    )
  `);

  // 4. Uber Logs
  await db.exec(`
    CREATE TABLE IF NOT EXISTS uber_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL,
      aplicativo TEXT NOT NULL,
      corridas INTEGER NOT NULL,
      km REAL NOT NULL,
      tempo_online TEXT NOT NULL,
      valor_bruto REAL NOT NULL,
      combustivel REAL NOT NULL,
      manutencao REAL NOT NULL,
      bonus REAL NOT NULL,
      gorjeta REAL NOT NULL,
      lucro_liquido REAL NOT NULL
    )
  `);

  // 5. Cartões de Crédito
  await db.exec(`
    CREATE TABLE IF NOT EXISTS credit_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      limit_amount REAL NOT NULL,
      closing_day INTEGER NOT NULL,
      due_day INTEGER NOT NULL,
      color TEXT DEFAULT '#C87941'
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS card_purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      purchase_date TEXT NOT NULL,
      installments INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (card_id) REFERENCES credit_cards (id)
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS card_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id INTEGER NOT NULL,
      month_year TEXT NOT NULL,
      status TEXT DEFAULT 'aberta', -- aberta, fechada, paga
      paid_amount REAL DEFAULT 0,
      payment_date TEXT DEFAULT NULL,
      FOREIGN KEY (card_id) REFERENCES credit_cards (id)
    )
  `);

  // Semeando os cartões padrão solicitados
  await db.run("INSERT OR IGNORE INTO credit_cards (id, name, limit_amount, closing_day, due_day, color) VALUES (1, 'Santander (Davi)', 5000, 25, 5, '#E52320')");
  await db.run("INSERT OR IGNORE INTO credit_cards (id, name, limit_amount, closing_day, due_day, color) VALUES (2, 'Itaú (Lari)', 3000, 10, 20, '#EC7000')");

  // 6. Dívidas (Empréstimos/Financiamentos)
  await db.exec(`
    CREATE TABLE IF NOT EXISTS debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
    )
  `);

  // 7. Configurações
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);

  // Configurações padrão se não existirem
  await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_faturamento_pessoal', '5000')");
  await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_mes_uber', '2500')");
  await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_hora_uber', '35')");
  await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_km_uber', '2')");
  await db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('responsaveis', 'Davi, Larissa')");

  // Migrations seguras
  try { await db.exec("ALTER TABLE receitas ADD COLUMN responsavel TEXT DEFAULT 'Davi'"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("ALTER TABLE receitas ADD COLUMN fixa_id INTEGER DEFAULT NULL"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("ALTER TABLE receitas ADD COLUMN mes_referencia TEXT DEFAULT NULL"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_receitas_fixa_mes ON receitas(fixa_id, mes_referencia)"); } catch(e) { /* ignore */ }
  try { await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_despesas_fixa_mes ON despesas(fixa_id, mes_referencia)"); } catch(e) { /* ignore */ }
  try { await db.exec("ALTER TABLE contas_fixas ADD COLUMN parcelas_totais INTEGER DEFAULT NULL"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("ALTER TABLE contas_fixas ADD COLUMN mes_inicio TEXT DEFAULT NULL"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("ALTER TABLE contas_fixas ADD COLUMN categoria TEXT DEFAULT 'Outros'"); } catch(e) { /* ignore if exists */ }
  try { await db.exec("ALTER TABLE despesas ADD COLUMN data_pagamento TEXT DEFAULT NULL"); } catch(e) { /* ignore if exists */ }
  
  // Novas migrations para Controle de KM
  try { await db.exec("ALTER TABLE uber_logs ADD COLUMN km_inicial REAL DEFAULT 0"); } catch(e) { /* ignore */ }
  try { await db.exec("ALTER TABLE uber_logs ADD COLUMN km_final REAL DEFAULT 0"); } catch(e) { /* ignore */ }

  // Migrations para Mês de Referência Uber e Metas Históricas
  try { await db.exec("ALTER TABLE uber_logs ADD COLUMN mes_referencia TEXT DEFAULT NULL"); } catch(e) { /* ignore */ }
  
  await db.exec(`
    CREATE TABLE IF NOT EXISTS monthly_goals (
      mes_ano TEXT PRIMARY KEY,
      meta_pessoal REAL,
      meta_uber REAL
    )
  `);

  // Tabela para pagamentos parciais de despesas
  await db.exec(`
    CREATE TABLE IF NOT EXISTS pagamentos_despesa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      despesa_id INTEGER NOT NULL,
      valor REAL NOT NULL,
      data_pagamento TEXT NOT NULL,
      FOREIGN KEY (despesa_id) REFERENCES despesas(id) ON DELETE CASCADE
    )
  `);
}
