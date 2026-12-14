import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const APP_FOLDER_NAME = 'PRO_Finances';
export const LOCK_FILENAME = 'pro_finances.lock';
export const BACKUP_PREFIX = 'pro_finances';

/**
 * Parser leve de arquivo .env (sem dependências externas).
 * Não sobrescreve variáveis já definidas em process.env (ex.: passadas pelo launcher).
 */
export function loadEnvFile(envPath = path.join(PROJECT_ROOT, '.env')) {
  const parsed = {};
  if (!fs.existsSync(envPath)) {
    return parsed;
  }

  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = trimmed.slice(0, eqIndex).trim();
    let val = trimmed.slice(eqIndex + 1).trim();

    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }

    parsed[key] = val;
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }

  return parsed;
}

/**
 * Retorna a configuração completa e normalizada para a execução atual.
 * Em MODO=prod, o banco de trabalho fica SEMPRE em disco local (%LOCALAPPDATA%\PRO_Finances\trabalho),
 * nunca diretamente no Google Drive.
 */
export function getRuntimeConfig(overrides = {}) {
  loadEnvFile(overrides.envPath);

  const env = { ...process.env, ...overrides };
  const modo = String(env.MODO || 'prod').trim().toLowerCase() === 'dev' ? 'dev' : 'prod';
  const parsedPort =
    env.PORT !== undefined && env.PORT !== null && String(env.PORT).trim() !== ''
      ? Number(env.PORT)
      : 4006;
  const port = Number.isFinite(parsedPort) ? parsedPort : 4006;
  const windowMode =
    String(env.WINDOW_MODE || 'fullscreen').trim().toLowerCase() === 'maximized'
      ? 'maximized'
      : 'fullscreen';
  const dbFilename = String(env.DB_FILENAME || 'database.sqlite').trim() || 'database.sqlite';

  const localAppDataBase =
    env.LOCALAPPDATA ||
    path.join(os.homedir(), 'AppData', 'Local');

  const localAppDir = env.LOCAL_APP_DIR || path.join(localAppDataBase, APP_FOLDER_NAME);
  const workDir = path.join(localAppDir, 'trabalho');
  const browserProfileDir = path.join(localAppDir, 'navegador');
  const logsDir = path.join(localAppDir, 'logs');
  const devDataDir = path.join(PROJECT_ROOT, 'dados_dev');

  const dataDir = String(env.DATA_DIR || 'G:\\Meu Drive\\FINANÇAS PRO DATABASE').trim();

  const localDbPath =
    env.DB_PATH ||
    (modo === 'prod'
      ? path.join(workDir, dbFilename)
      : path.join(devDataDir, dbFilename));

  const driveDbPath = path.join(dataDir, dbFilename);
  const driveLockPath = path.join(dataDir, LOCK_FILENAME);
  const driveBackupsDir = path.join(dataDir, 'backups');

  return {
    projectRoot: PROJECT_ROOT,
    modo,
    port,
    host: '127.0.0.1',
    windowMode,
    dbFilename,
    localAppDir,
    workDir,
    browserProfileDir,
    logsDir,
    devDataDir,
    localDbPath,
    dataDir,
    driveDbPath,
    driveLockPath,
    driveBackupsDir,
    launcherToken: env.LAUNCHER_TOKEN || '',
    forceInitialSync: env.FORCE_INITIAL_SYNC === '1' || env.FORCE_INITIAL_SYNC === 'true',
    hostname: os.hostname(),
    username: (() => {
      try {
        return os.userInfo().username;
      } catch {
        return process.env.USERNAME || 'usuario';
      }
    })(),
  };
}

export function ensureLocalDirectories(config) {
  fs.mkdirSync(config.localAppDir, { recursive: true });
  fs.mkdirSync(config.workDir, { recursive: true });
  fs.mkdirSync(config.browserProfileDir, { recursive: true });
  fs.mkdirSync(config.logsDir, { recursive: true });
  if (config.modo === 'dev') {
    fs.mkdirSync(config.devDataDir, { recursive: true });
  }
  fs.mkdirSync(path.dirname(config.localDbPath), { recursive: true });
}
