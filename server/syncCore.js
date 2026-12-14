import fs from 'fs';
import path from 'path';
import sqlite3 from 'sqlite3';
import { BACKUP_PREFIX } from './config.js';
import { renameAtomicWithRetry } from './lockManager.js';

export function formatTimestampTag(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function formatLocalDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatLocalIso(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const tzMinutes = -date.getTimezoneOffset();
  const sign = tzMinutes >= 0 ? '+' : '-';
  const absTz = Math.abs(tzMinutes);
  const tzH = pad(Math.floor(absTz / 60));
  const tzM = pad(absTz % 60);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${tzH}:${tzM}`
  );
}

function openRawDatabase(filePath, mode) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(filePath, mode, (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function closeRawDatabase(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function rawAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function rawExec(db, sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

/**
 * Executa a SQLite Online Backup API nativa (`srcDb.backup(destPath)`).
 */
function runOnlineBackup(srcRawDb, destFilePath) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const backup = srcRawDb.backup(destFilePath, (initErr) => {
      if (initErr && !finished) {
        finished = true;
        reject(initErr);
      }
    });

    backup.step(-1, (stepErr) => {
      backup.finish((finishErr) => {
        if (finished) return;
        finished = true;
        if (stepErr) reject(stepErr);
        else if (finishErr) reject(finishErr);
        else resolve();
      });
    });
  });
}

function removeSidecarFiles(dbFilePath) {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = `${dbFilePath}${suffix}`;
    try {
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    } catch {
      // ignore cleanup error
    }
  }
}

/**
 * Abre o snapshot de staging gerado pela Online Backup API, garante
 * `PRAGMA journal_mode = DELETE` (arquivo único sem -wal/-shm) e valida
 * `PRAGMA quick_check == "ok"`.
 */
async function normalizarEValidarSnapshot(snapshotPath) {
  const dstDb = await openRawDatabase(snapshotPath, sqlite3.OPEN_READWRITE);
  try {
    await rawExec(dstDb, 'PRAGMA busy_timeout = 5000;');
    const modeRows = await rawAll(dstDb, 'PRAGMA journal_mode = DELETE;');
    const journalMode = String(modeRows?.[0]?.journal_mode || '').toLowerCase();
    if (journalMode && journalMode !== 'delete') {
      throw new Error(`Snapshot não ficou em journal_mode=DELETE (recebido: ${journalMode})`);
    }

    const checkRows = await rawAll(dstDb, 'PRAGMA quick_check;');
    const status = checkRows?.[0]?.quick_check;
    if (checkRows.length !== 1 || status !== 'ok') {
      throw new Error(`PRAGMA quick_check falhou no snapshot: ${JSON.stringify(checkRows)}`);
    }
  } finally {
    await closeRawDatabase(dstDb);
    removeSidecarFiles(snapshotPath);
  }
}

/**
 * Copia um snapshot já validado para um arquivo `.tmp` no mesmo volume do destino
 * e faz substituição atômica (`os.replace` / `fs.renameSync`).
 */
export function substituirArquivoAtomicamente(validatedSourcePath, destPath) {
  const destDir = path.dirname(destPath);
  fs.mkdirSync(destDir, { recursive: true });

  const destTmp = path.join(
    destDir,
    `.${path.basename(destPath)}.${process.pid}.${Date.now()}.tmp`
  );

  try {
    const srcStat = fs.statSync(validatedSourcePath);
    if (srcStat.size <= 0) {
      throw new Error('Snapshot validado está vazio.');
    }

    fs.copyFileSync(validatedSourcePath, destTmp);
    const tmpStat = fs.statSync(destTmp);
    if (tmpStat.size !== srcStat.size) {
      throw new Error(
        `Tamanho divergente após cópia temporária (${tmpStat.size} != ${srcStat.size}).`
      );
    }

    renameAtomicWithRetry(destTmp, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(destTmp)) fs.unlinkSync(destTmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Gera um snapshot consistente em staging local a partir de uma conexão sqlite3 aberta.
 * O chamador é responsável por remover o arquivo staging após uso.
 */
export async function criarStagingSnapshotDeConexao(srcRawDb, stagingDir) {
  fs.mkdirSync(stagingDir, { recursive: true });
  const stagingPath = path.join(
    stagingDir,
    `.snapshot_${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}.tmp`
  );

  try {
    await runOnlineBackup(srcRawDb, stagingPath);
    await normalizarEValidarSnapshot(stagingPath);
    return stagingPath;
  } catch (err) {
    try {
      if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath);
    } catch {
      // ignore cleanup error
    }
    removeSidecarFiles(stagingPath);
    throw err;
  }
}

/**
 * Gera snapshot consistente e atômico de um arquivo SQLite (aberto em modo SOMENTE LEITURA)
 * para um arquivo destino. Nunca usa `copyFile` direto de um banco vivo.
 */
export async function gerarSnapshotAtomicoDeArquivo(sourceFilePath, destPath, stagingDir) {
  const srcRawDb = await openRawDatabase(sourceFilePath, sqlite3.OPEN_READONLY);
  let stagingPath = null;
  try {
    stagingPath = await criarStagingSnapshotDeConexao(srcRawDb, stagingDir);
    substituirArquivoAtomicamente(stagingPath, destPath);
    return destPath;
  } finally {
    try {
      await closeRawDatabase(srcRawDb);
    } catch {
      // ignore close error
    }
    if (stagingPath) {
      try {
        if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath);
      } catch {
        // ignore cleanup
      }
      removeSidecarFiles(stagingPath);
    }
  }
}

/**
 * Lê metadados de sincronização (`sync_seq`, `sync_ultima_maquina`, `sync_ultimo_envio`)
 * abrindo o arquivo em modo estritamente SOMENTE LEITURA (OPEN_READONLY),
 * nunca criando arquivos -wal/-shm no Google Drive.
 */
export async function lerMetadadosBanco(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) {
    return null;
  }

  const stat = fs.statSync(dbPath);
  const rawDb = await openRawDatabase(dbPath, sqlite3.OPEN_READONLY);
  try {
    let rows = [];
    try {
      rows = await rawAll(
        rawDb,
        "SELECT key, value FROM settings WHERE key IN ('sync_seq', 'sync_ultima_maquina', 'sync_ultimo_envio')"
      );
    } catch {
      // Banco recém-criado ou ainda sem tabela settings
      rows = [];
    }

    const map = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }

    const seqNum = parseInt(map.sync_seq, 10);
    return {
      caminho: dbPath,
      sync_seq: Number.isFinite(seqNum) && seqNum >= 0 ? seqNum : 0,
      sync_ultima_maquina: map.sync_ultima_maquina || 'Desconhecida',
      sync_ultimo_envio: map.sync_ultimo_envio || null,
      modificado_em: formatLocalIso(stat.mtime),
      tamanho_bytes: stat.size,
    };
  } finally {
    await closeRawDatabase(rawDb);
  }
}

/**
 * Sincronização na abertura (`baixar_do_drive`):
 * Compara `sync_seq` do Drive vs. cópia local (ambos lidos em OPEN_READONLY).
 */
export async function baixarDoDrive(config, { now = new Date() } = {}) {
  const driveExists = fs.existsSync(config.driveDbPath);
  const localExists = fs.existsSync(config.localDbPath);

  if (!driveExists && !localExists) {
    return { status: 'NOVO_BANCO', driveMeta: null, localMeta: null };
  }

  if (!driveExists && localExists) {
    const localMeta = await lerMetadadosBanco(config.localDbPath);
    return { status: 'LOCAL_INICIAL', driveMeta: null, localMeta };
  }

  const driveMeta = await lerMetadadosBanco(config.driveDbPath);

  if (!localExists) {
    fs.mkdirSync(path.dirname(config.localDbPath), { recursive: true });
    await gerarSnapshotAtomicoDeArquivo(
      config.driveDbPath,
      config.localDbPath,
      config.workDir
    );
    return { status: 'BAIXADO', driveMeta, localMeta: null, backupLocalPath: null };
  }

  const localMeta = await lerMetadadosBanco(config.localDbPath);

  if (driveMeta.sync_seq > localMeta.sync_seq) {
    const backupLocalPath = path.join(
      config.workDir,
      `antes_baixar_${formatTimestampTag(now)}.db`
    );
    await gerarSnapshotAtomicoDeArquivo(
      config.localDbPath,
      backupLocalPath,
      config.workDir
    );
    await gerarSnapshotAtomicoDeArquivo(
      config.driveDbPath,
      config.localDbPath,
      config.workDir
    );
    return { status: 'BAIXADO', driveMeta, localMeta, backupLocalPath };
  }

  if (driveMeta.sync_seq === localMeta.sync_seq) {
    return { status: 'ATUALIZADO', driveMeta, localMeta };
  }

  return {
    status: 'CONFLITO_LOCAL_MAIS_NOVO',
    driveMeta,
    localMeta,
  };
}

/**
 * Resolve conflito quando `local.sync_seq > drive.sync_seq`.
 * A cópia descartada é SEMPRE preservada antes em `DATA_DIR/backups/conflito_<origem>_<timestamp>.db`.
 */
export async function resolverConflito(escolha, config, { now = new Date() } = {}) {
  fs.mkdirSync(config.driveBackupsDir, { recursive: true });
  const tag = formatTimestampTag(now);

  if (escolha === 'manter_local') {
    let backupDescartado = null;
    if (fs.existsSync(config.driveDbPath)) {
      backupDescartado = path.join(config.driveBackupsDir, `conflito_drive_${tag}.db`);
      await gerarSnapshotAtomicoDeArquivo(
        config.driveDbPath,
        backupDescartado,
        config.workDir
      );
    }
    return {
      status: 'MANTER_LOCAL',
      backupDescartado,
      forceInitialSync: true,
    };
  }

  if (escolha === 'baixar_drive') {
    let backupDescartado = null;
    if (fs.existsSync(config.localDbPath)) {
      backupDescartado = path.join(config.driveBackupsDir, `conflito_local_${tag}.db`);
      await gerarSnapshotAtomicoDeArquivo(
        config.localDbPath,
        backupDescartado,
        config.workDir
      );
    }
    await gerarSnapshotAtomicoDeArquivo(
      config.driveDbPath,
      config.localDbPath,
      config.workDir
    );
    return {
      status: 'BAIXAR_DRIVE',
      backupDescartado,
      forceInitialSync: false,
    };
  }

  return { status: 'CANCELADO', backupDescartado: null, forceInitialSync: false };
}

/**
 * No primeiro envio do dia, salva `DATA_DIR/backups/pro_finances_AAAA-MM-DD.db`
 * atomicamente e rotaciona mantendo os 30 dias mais recentes (sem tocar em `conflito_*.db`).
 */
export function salvarBackupDiario(
  validatedSnapshotPath,
  backupsDir,
  { maxDays = 30, now = new Date() } = {}
) {
  fs.mkdirSync(backupsDir, { recursive: true });

  const dateStr = formatLocalDate(now);
  const dailyFilename = `${BACKUP_PREFIX}_${dateStr}.db`;
  const dailyPath = path.join(backupsDir, dailyFilename);

  let criadoHoje = false;
  if (!fs.existsSync(dailyPath)) {
    substituirArquivoAtomicamente(validatedSnapshotPath, dailyPath);
    criadoHoje = true;
  }

  const dailyRegex = new RegExp(`^${BACKUP_PREFIX}_\\d{4}-\\d{2}-\\d{2}\\.db$`);
  const dailyFiles = fs
    .readdirSync(backupsDir)
    .filter((name) => dailyRegex.test(name))
    .sort((a, b) => b.localeCompare(a)); // mais recentes primeiro

  const removidos = [];
  for (const oldFile of dailyFiles.slice(maxDays)) {
    const full = path.join(backupsDir, oldFile);
    try {
      fs.unlinkSync(full);
      removidos.push(oldFile);
    } catch {
      // ignore rotation error
    }
  }

  return { criadoHoje, dailyPath, removidos };
}
