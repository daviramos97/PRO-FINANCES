-- 0002_indexes_and_sync_metadata.sql
-- Índices únicos de projeção mensal e chaves de versionamento de sincronização (sync_seq)

CREATE UNIQUE INDEX IF NOT EXISTS idx_receitas_fixa_mes ON receitas(fixa_id, mes_referencia);
CREATE UNIQUE INDEX IF NOT EXISTS idx_despesas_fixa_mes ON despesas(fixa_id, mes_referencia);

INSERT OR IGNORE INTO settings (key, value) VALUES ('sync_seq', '0');
INSERT OR IGNORE INTO settings (key, value) VALUES ('sync_ultima_maquina', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('sync_ultimo_envio', '');
