import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { getRuntimeConfig } from './config.js';

(async () => {
  const config = getRuntimeConfig();
  const db = await open({
    filename: config.localDbPath,
    driver: sqlite3.Database,
    mode: sqlite3.OPEN_READONLY,
  });

  const rec = await db.get("SELECT SUM(valor) as t FROM receitas WHERE data LIKE '2026-07%'");
  const uber = await db.get("SELECT SUM(lucro_liquido) as t FROM uber_logs WHERE data LIKE '2026-07%'");
  const metaUber = await db.get("SELECT value FROM settings WHERE key='meta_mes_uber'");
  const metaPessoal = await db.get("SELECT value FROM settings WHERE key='meta_faturamento_pessoal'");

  console.log('Banco consultado (local):', config.localDbPath);
  console.log('Receitas Totais Lançadas:', rec?.t);
  console.log('Uber Lançado:', uber?.t);
  console.log('Meta Uber:', metaUber?.value);
  console.log('Meta Pessoal Geral:', metaPessoal?.value);
  await db.close();
})();
