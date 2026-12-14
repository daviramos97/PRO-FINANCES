import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sqlite3 from 'sqlite3';
import { open } from 'sqlite';
import { runMigrations } from '../server/migrator.js';
import {
  adquirirTrava,
  atualizarHeartbeat,
  liberarTrava,
  verificarTrava,
} from '../server/lockManager.js';
import {
  baixarDoDrive,
  gerarSnapshotAtomicoDeArquivo,
  lerMetadadosBanco,
  resolverConflito,
  salvarBackupDiario,
} from '../server/syncCore.js';
import { startServer, stopServerForTests } from '../server/server.js';

function makeTempDir(prefix = 'pro-finances-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function createSampleDb(dbPath, { seq = 0, maquina = 'PC-TEST', ultimoEnvio = '', receitaNome = 'Teste' } = {}) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = await open({ filename: dbPath, driver: sqlite3.Database });
  await runMigrations(db);
  await db.run(
    "INSERT INTO settings (key, value) VALUES ('sync_seq', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [String(seq)]
  );
  await db.run(
    "INSERT INTO settings (key, value) VALUES ('sync_ultima_maquina', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [maquina]
  );
  await db.run(
    "INSERT INTO settings (key, value) VALUES ('sync_ultimo_envio', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [ultimoEnvio]
  );
  await db.run(
    "INSERT INTO receitas (nome, valor, data, status, responsavel) VALUES (?, 1234.5, '2026-12-01', 'recebido', 'Davi')",
    [receitaNome]
  );
  await db.close();
}

function makeTestConfig(rootDir) {
  const localAppDir = path.join(rootDir, 'localApp');
  const workDir = path.join(localAppDir, 'trabalho');
  const dataDir = path.join(rootDir, 'drive');
  const driveBackupsDir = path.join(dataDir, 'backups');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  return {
    modo: 'prod',
    localAppDir,
    workDir,
    dataDir,
    driveBackupsDir,
    localDbPath: path.join(workDir, 'database.sqlite'),
    driveDbPath: path.join(dataDir, 'database.sqlite'),
    driveLockPath: path.join(dataDir, 'pro_finances.lock'),
    hostname: 'PC-TESTE',
    username: 'tester',
  };
}

test('1. Migrações automáticas evoluem banco vazio e banco legado sem duplicar', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // 1a. Banco novo vazio
  const freshPath = path.join(tmp, 'fresh.sqlite');
  const dbFresh = await open({ filename: freshPath, driver: sqlite3.Database });
  const applied1 = await runMigrations(dbFresh);
  assert.equal(applied1.length, 2);
  const applied2 = await runMigrations(dbFresh);
  assert.equal(applied2.length, 0, 'Segunda execução não deve reaplicar migrações');

  const syncSeqRow = await dbFresh.get("SELECT value FROM settings WHERE key = 'sync_seq'");
  assert.equal(syncSeqRow.value, '0');
  await dbFresh.close();

  // 1b. Banco legado sem colunas novas (fixa_id, mes_referencia, km_inicial)
  const legacyPath = path.join(tmp, 'legacy.sqlite');
  const dbLegacy = await open({ filename: legacyPath, driver: sqlite3.Database });
  await dbLegacy.exec(`
    CREATE TABLE receitas (id INTEGER PRIMARY KEY, nome TEXT, valor REAL, data TEXT, status TEXT);
    CREATE TABLE despesas (id INTEGER PRIMARY KEY, nome TEXT, valor REAL, vencimento TEXT, categoria TEXT, status TEXT, forma_pagamento TEXT, fixa_id INTEGER, mes_referencia TEXT);
    CREATE TABLE contas_fixas (id INTEGER PRIMARY KEY, nome TEXT, valor_estimado REAL, dia_vencimento INTEGER, tipo_valor TEXT);
    CREATE TABLE uber_logs (id INTEGER PRIMARY KEY, data TEXT, aplicativo TEXT, corridas INTEGER, km REAL, tempo_online TEXT, valor_bruto REAL, combustivel REAL, manutencao REAL, bonus REAL, gorjeta REAL, lucro_liquido REAL);
  `);
  const legacyApplied = await runMigrations(dbLegacy);
  assert.equal(legacyApplied.length, 2);

  const receitaCols = await dbLegacy.all('PRAGMA table_info(receitas)');
  assert.ok(receitaCols.some((c) => c.name === 'fixa_id'));
  assert.ok(receitaCols.some((c) => c.name === 'mes_referencia'));
  const uberCols = await dbLegacy.all('PRAGMA table_info(uber_logs)');
  assert.ok(uberCols.some((c) => c.name === 'km_inicial'));
  await dbLegacy.close();
});

test('2. Snapshot consistente e atômico gera arquivo único DELETE e passa em quick_check', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const srcPath = path.join(tmp, 'src.sqlite');
  const destPath = path.join(tmp, 'drive', 'database.sqlite');
  const stagingDir = path.join(tmp, 'staging');

  await createSampleDb(srcPath, { seq: 7, maquina: 'PC-A', receitaNome: 'Bonus WAL' });

  // Coloca origem em WAL com escrita ativa para validar conversão para DELETE no destino
  const srcDb = await open({ filename: srcPath, driver: sqlite3.Database });
  await srcDb.exec('PRAGMA journal_mode = WAL;');
  await srcDb.run("INSERT INTO receitas (nome, valor, data) VALUES ('WAL Entry', 500, '2026-12-02')");

  await gerarSnapshotAtomicoDeArquivo(srcPath, destPath, stagingDir);
  await srcDb.close();

  assert.ok(fs.existsSync(destPath));
  assert.equal(fs.existsSync(`${destPath}-wal`), false, 'Destino não pode ter -wal');
  assert.equal(fs.existsSync(`${destPath}-shm`), false, 'Destino não pode ter -shm');

  const destDb = await open({ filename: destPath, driver: sqlite3.Database, mode: sqlite3.OPEN_READONLY });
  const jm = await destDb.get('PRAGMA journal_mode;');
  assert.equal(jm.journal_mode.toLowerCase(), 'delete');
  const qc = await destDb.get('PRAGMA quick_check;');
  assert.equal(qc.quick_check, 'ok');
  const rec = await destDb.get("SELECT nome FROM receitas WHERE nome = 'WAL Entry'");
  assert.equal(rec?.nome, 'WAL Entry');
  await destDb.close();
});

test('3. baixarDoDrive e resolverConflito cobrem todos os cenários de sync_seq', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfg = makeTestConfig(tmp);

  // 3a. Nenhum banco existe
  let res = await baixarDoDrive(cfg);
  assert.equal(res.status, 'NOVO_BANCO');

  // 3b. Drive existe, local não existe -> BAIXADO
  await createSampleDb(cfg.driveDbPath, { seq: 3, maquina: 'PC-CASA', receitaNome: 'Do Drive 3' });
  res = await baixarDoDrive(cfg);
  assert.equal(res.status, 'BAIXADO');
  assert.ok(fs.existsSync(cfg.localDbPath));
  assert.equal((await lerMetadadosBanco(cfg.localDbPath)).sync_seq, 3);

  // 3c. drive === local -> ATUALIZADO
  res = await baixarDoDrive(cfg);
  assert.equal(res.status, 'ATUALIZADO');

  // 3d. drive > local -> cria antes_baixar_*.db e atualiza local
  await createSampleDb(cfg.driveDbPath, { seq: 5, maquina: 'NOTEBOOK', receitaNome: 'Do Drive 5' });
  res = await baixarDoDrive(cfg);
  assert.equal(res.status, 'BAIXADO');
  assert.ok(res.backupLocalPath && fs.existsSync(res.backupLocalPath));
  assert.match(path.basename(res.backupLocalPath), /^antes_baixar_\d{8}_\d{6}\.db$/);
  assert.equal((await lerMetadadosBanco(cfg.localDbPath)).sync_seq, 5);

  // 3e. local > drive -> CONFLITO_LOCAL_MAIS_NOVO + resolverConflito('manter_local')
  await createSampleDb(cfg.localDbPath, { seq: 8, maquina: 'PC-OFFLINE', receitaNome: 'Local Offline 8' });
  res = await baixarDoDrive(cfg);
  assert.equal(res.status, 'CONFLITO_LOCAL_MAIS_NOVO');
  assert.equal(res.localMeta.sync_seq, 8);
  assert.equal(res.driveMeta.sync_seq, 5);

  const manter = await resolverConflito('manter_local', cfg);
  assert.equal(manter.status, 'MANTER_LOCAL');
  assert.equal(manter.forceInitialSync, true);
  assert.ok(fs.existsSync(manter.backupDescartado));
  assert.match(path.basename(manter.backupDescartado), /^conflito_drive_\d{8}_\d{6}\.db$/);
  assert.equal((await lerMetadadosBanco(cfg.localDbPath)).sync_seq, 8);

  // 3f. resolverConflito('baixar_drive') -> salva local em backups/conflito_local_* e restaura Drive
  const baixar = await resolverConflito('baixar_drive', cfg);
  assert.equal(baixar.status, 'BAIXAR_DRIVE');
  assert.equal(baixar.forceInitialSync, false);
  assert.ok(fs.existsSync(baixar.backupDescartado));
  assert.match(path.basename(baixar.backupDescartado), /^conflito_local_\d{8}_\d{6}\.db$/);
  assert.equal((await lerMetadadosBanco(cfg.localDbPath)).sync_seq, 5);
});

test('4. Trava compartilhada (pro_finances.lock): PID mesma máquina, TTL outra máquina e liberação segura', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const lockPath = path.join(tmp, 'pro_finances.lock');

  // Mesma máquina com PID morto -> não bloqueia
  adquirirTrava(lockPath, { pid: 999999, hostname: 'PC-1', username: 'Davi' });
  let check = verificarTrava(lockPath, {
    hostname: 'PC-1',
    currentPid: process.pid,
    isPidAliveFn: () => false,
  });
  assert.equal(check.ativa, false);
  assert.equal(check.motivo, 'pid_inativo');

  // Mesma máquina com PID vivo diferente -> bloqueia
  check = verificarTrava(lockPath, {
    hostname: 'PC-1',
    currentPid: process.pid,
    isPidAliveFn: () => true,
  });
  assert.equal(check.ativa, true);

  // Outra máquina com heartbeat recente (< 5min) -> bloqueia
  const agora = Date.now();
  adquirirTrava(lockPath, {
    pid: 4321,
    hostname: 'NOTEBOOK-2',
    username: 'Davi',
    nowIso: new Date(agora - 60_000).toISOString(),
  });
  check = verificarTrava(lockPath, { hostname: 'PC-1', nowMs: agora, ttlSeconds: 300 });
  assert.equal(check.ativa, true);
  assert.equal(check.minutosDesdeHeartbeat, 1);

  // Outra máquina com heartbeat antigo (> 5min) -> expirada
  check = verificarTrava(lockPath, { hostname: 'PC-1', nowMs: agora + 301_000, ttlSeconds: 300 });
  assert.equal(check.ativa, false);
  assert.equal(check.motivo, 'ttl_expirado');

  // liberarTrava nunca apaga trava de outra máquina
  const libOutro = liberarTrava(lockPath, { hostname: 'PC-1' });
  assert.equal(libOutro.liberada, false);
  assert.equal(libOutro.motivo, 'outra_maquina');
  assert.ok(fs.existsSync(lockPath));

  // atualizarHeartbeat também não rouba trava de outra máquina
  const hbOutro = atualizarHeartbeat(lockPath, { hostname: 'PC-1', pid: process.pid });
  assert.equal(hbOutro.atualizada, false);

  // liberarTrava da máquina dona remove normalmente
  const libDono = liberarTrava(lockPath, { hostname: 'NOTEBOOK-2' });
  assert.equal(libDono.liberada, true);
  assert.equal(fs.existsSync(lockPath), false);
});

test('5. Backup diário atômico e rotação mantendo os 30 dias mais recentes (preservando conflito_*)', async (t) => {
  const tmp = makeTempDir();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const snapPath = path.join(tmp, 'snap.db');
  await createSampleDb(snapPath, { seq: 1 });

  const backupsDir = path.join(tmp, 'backups');
  fs.mkdirSync(backupsDir, { recursive: true });

  // Cria 35 backups diários simulados + 1 arquivo de conflito
  for (let i = 1; i <= 35; i++) {
    const d = new Date(2026, 9, i); // a partir de out/2026
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    fs.writeFileSync(path.join(backupsDir, `pro_finances_${iso}.db`), 'dummy');
  }
  const conflictFile = path.join(backupsDir, 'conflito_local_20261001_120000.db');
  fs.writeFileSync(conflictFile, 'keep-me');

  const res = salvarBackupDiario(snapPath, backupsDir, {
    maxDays: 30,
    now: new Date(2026, 11, 14),
  });

  assert.equal(res.criadoHoje, true);
  assert.ok(fs.existsSync(path.join(backupsDir, 'pro_finances_2026-12-14.db')));

  const remainingDaily = fs
    .readdirSync(backupsDir)
    .filter((f) => /^pro_finances_\d{4}-\d{2}-\d{2}\.db$/.test(f));
  assert.equal(remainingDaily.length, 30, 'Deve manter exatamente os 30 backups diários mais recentes');
  assert.ok(fs.existsSync(conflictFile), 'Backup de conflito nunca deve ser removido pela rotação');
});

test('6. Servidor Express + SyncManager: /saude, proteção sync_*, auto-sync, erro offline e /sistema/encerrar com token', async (t) => {
  const tmp = makeTempDir();
  t.after(async () => {
    await stopServerForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const localAppDir = path.join(tmp, 'localApp');
  const dataDir = path.join(tmp, 'drive');
  fs.mkdirSync(dataDir, { recursive: true });

  const token = 'segredo-teste-launcher-123456';
  const { port, config } = await startServer({
    MODO: 'prod',
    LOCAL_APP_DIR: localAppDir,
    DATA_DIR: dataDir,
    PORT: 0,
    LAUNCHER_TOKEN: token,
    exitOnShutdown: false,
    debounceMs: 250,
    retryMs: 500,
    heartbeatMs: 60_000,
  });

  const base = `http://127.0.0.1:${port}`;

  // 6a. /saude
  const saudeRes = await fetch(`${base}/saude`);
  assert.equal(saudeRes.status, 200);
  const saude = await saudeRes.json();
  assert.equal(saude.ok, true);
  assert.equal(saude.modo, 'prod');

  // 6b. Proteção de chaves sync_* em /api/settings
  const getSettings = await (await fetch(`${base}/api/settings`)).json();
  assert.equal('sync_seq' in getSettings, false);
  const badSet = await fetch(`${base}/api/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'sync_seq', value: '999' }),
  });
  assert.equal(badSet.status, 400);

  // Aguarda eventual envio inicial (banco novo no Drive)
  await new Promise((r) => setTimeout(r, 400));

  // 6c. Escrita dispara after_commit -> SALVANDO -> debounce -> SINCRONIZADO no Drive
  const postRec = await fetch(`${base}/api/receitas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Corrida Teste', valor: 250, data: '2026-12-14', responsavel: 'Davi' }),
  });
  assert.equal(postRec.status, 200);

  const statusMid = await (await fetch(`${base}/api/sync/status`)).json();
  assert.equal(statusMid.estado, 'SALVANDO');

  // Aguarda debounce + envio ao Drive
  await new Promise((r) => setTimeout(r, 700));
  const statusAfter = await (await fetch(`${base}/api/sync/status`)).json();
  assert.equal(statusAfter.estado, 'SINCRONIZADO');
  assert.ok(statusAfter.sync_seq >= 1);
  assert.ok(fs.existsSync(config.driveDbPath));

  const driveMeta = await lerMetadadosBanco(config.driveDbPath);
  assert.equal(driveMeta.sync_seq, statusAfter.sync_seq);

  // 6d. Simula Drive inacessível -> estado PENDENTE_ENVIO sem travar escrita local
  const driveBackupDir = path.join(tmp, 'drive_offline');
  fs.renameSync(dataDir, driveBackupDir);

  await fetch(`${base}/api/receitas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Offline Entry', valor: 99, data: '2026-12-14', responsavel: 'Davi' }),
  });
  const syncFail = await (await fetch(`${base}/api/sync/agora`, { method: 'POST' })).json();
  assert.equal(syncFail.ok, false);
  assert.equal(syncFail.status.estado, 'PENDENTE_ENVIO');

  // Restaura Drive e sincroniza com sucesso
  fs.renameSync(driveBackupDir, dataDir);
  const syncRecover = await (await fetch(`${base}/api/sync/agora`, { method: 'POST' })).json();
  assert.equal(syncRecover.ok, true);
  assert.equal(syncRecover.status.estado, 'SINCRONIZADO');

  // 6e. /sistema/encerrar rejeita token inválido e aceita token válido liberando trava
  const badShutdown = await fetch(`${base}/sistema/encerrar`, {
    method: 'POST',
    headers: { 'X-Launcher-Token': 'token-errado' },
  });
  assert.equal(badShutdown.status, 403);

  const okShutdown = await fetch(`${base}/sistema/encerrar`, {
    method: 'POST',
    headers: { 'X-Launcher-Token': token },
  });
  assert.equal(okShutdown.status, 200);
  assert.equal(fs.existsSync(config.driveLockPath), false, 'Trava deve ser liberada ao encerrar');
});

test('7. MODO=dev usa banco isolado e nunca toca na pasta do Google Drive', async (t) => {
  const tmp = makeTempDir();
  t.after(async () => {
    await stopServerForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const localAppDir = path.join(tmp, 'localApp');
  const dataDir = path.join(tmp, 'drive_intocado');
  const devDbPath = path.join(tmp, 'dados_dev', 'database.sqlite');
  fs.mkdirSync(dataDir, { recursive: true });

  const { port } = await startServer({
    MODO: 'dev',
    LOCAL_APP_DIR: localAppDir,
    DATA_DIR: dataDir,
    DB_PATH: devDbPath,
    PORT: 0,
    exitOnShutdown: false,
  });

  const status = await (await fetch(`http://127.0.0.1:${port}/api/sync/status`)).json();
  assert.equal(status.estado, 'MODO_DEV');

  await fetch(`http://127.0.0.1:${port}/api/receitas`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome: 'Receita Dev', valor: 100, data: '2026-12-14', responsavel: 'Davi' }),
  });

  assert.ok(fs.existsSync(devDbPath));
  assert.deepEqual(fs.readdirSync(dataDir), [], 'Pasta do Google Drive não pode receber nenhum arquivo em MODO=dev');
});

test('8. Express serve build de produção dist/, ícone .ico e encerra limpo via POST /api/sistema/sair', async (t) => {
  const tmp = makeTempDir();
  t.after(async () => {
    await stopServerForTests();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { port } = await startServer({
    MODO: 'dev',
    PORT: 0,
    LOCAL_APP_DIR: path.join(tmp, 'localApp'),
    DB_PATH: path.join(tmp, 'dev.sqlite'),
    exitOnShutdown: false,
  });

  const base = `http://127.0.0.1:${port}`;
  const htmlRes = await fetch(`${base}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('id="root"'));

  const icoRes = await fetch(`${base}/pro-finances.ico`);
  assert.equal(icoRes.status, 200);

  // /api/sistema/sair exige header customizado X-PRO-Finances-Action: exit
  const forbiddenExit = await fetch(`${base}/api/sistema/sair`, { method: 'POST' });
  assert.equal(forbiddenExit.status, 403);

  const okExit = await fetch(`${base}/api/sistema/sair`, {
    method: 'POST',
    headers: { 'X-PRO-Finances-Action': 'exit' },
  });
  assert.equal(okExit.status, 200);
  const body = await okExit.json();
  assert.equal(body.ok, true);
});

