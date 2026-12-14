-- 0001_initial_schema.sql
-- Estrutura inicial completa e idempotente do PRO FINANCES

CREATE TABLE IF NOT EXISTS receitas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  valor REAL NOT NULL,
  data TEXT NOT NULL,
  status TEXT DEFAULT 'recebido',
  responsavel TEXT DEFAULT 'Davi',
  fixa_id INTEGER DEFAULT NULL,
  mes_referencia TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS despesas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  valor REAL NOT NULL,
  vencimento TEXT NOT NULL,
  categoria TEXT NOT NULL,
  status TEXT DEFAULT 'pendente',
  forma_pagamento TEXT DEFAULT 'Dinheiro',
  fixa_id INTEGER DEFAULT NULL,
  mes_referencia TEXT DEFAULT NULL,
  data_pagamento TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS contas_fixas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  valor_estimado REAL NOT NULL,
  dia_vencimento INTEGER NOT NULL,
  tipo_valor TEXT DEFAULT 'FIXO',
  categoria TEXT DEFAULT 'Outros',
  parcelas_totais INTEGER DEFAULT NULL,
  mes_inicio TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS receitas_fixas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  valor REAL NOT NULL,
  dia_recebimento INTEGER NOT NULL DEFAULT 5,
  responsavel TEXT DEFAULT 'Larissa',
  mes_inicio TEXT DEFAULT NULL
);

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
  lucro_liquido REAL NOT NULL,
  km_inicial REAL DEFAULT 0,
  km_final REAL DEFAULT 0,
  mes_referencia TEXT DEFAULT NULL
);

CREATE TABLE IF NOT EXISTS credit_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  limit_amount REAL NOT NULL,
  closing_day INTEGER NOT NULL,
  due_day INTEGER NOT NULL,
  color TEXT DEFAULT '#C87941'
);

CREATE TABLE IF NOT EXISTS card_purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  purchase_date TEXT NOT NULL,
  installments INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (card_id) REFERENCES credit_cards (id)
);

CREATE TABLE IF NOT EXISTS card_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  card_id INTEGER NOT NULL,
  month_year TEXT NOT NULL,
  status TEXT DEFAULT 'aberta',
  paid_amount REAL DEFAULT 0,
  payment_date TEXT DEFAULT NULL,
  FOREIGN KEY (card_id) REFERENCES credit_cards (id)
);

INSERT OR IGNORE INTO credit_cards (id, name, limit_amount, closing_day, due_day, color)
VALUES (1, 'Santander (Davi)', 5000, 25, 5, '#E52320');

INSERT OR IGNORE INTO credit_cards (id, name, limit_amount, closing_day, due_day, color)
VALUES (2, 'Itaú (Lari)', 3000, 10, 20, '#EC7000');

CREATE TABLE IF NOT EXISTS debts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  total_amount REAL NOT NULL,
  paid_amount REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_faturamento_pessoal', '5000');
INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_mes_uber', '2500');
INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_hora_uber', '35');
INSERT OR IGNORE INTO settings (key, value) VALUES ('meta_km_uber', '2');
INSERT OR IGNORE INTO settings (key, value) VALUES ('responsaveis', 'Davi, Larissa');

CREATE TABLE IF NOT EXISTS monthly_goals (
  mes_ano TEXT PRIMARY KEY,
  meta_pessoal REAL,
  meta_uber REAL
);

CREATE TABLE IF NOT EXISTS pagamentos_despesa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  despesa_id INTEGER NOT NULL,
  valor REAL NOT NULL,
  data_pagamento TEXT NOT NULL,
  FOREIGN KEY (despesa_id) REFERENCES despesas(id) ON DELETE CASCADE
);
