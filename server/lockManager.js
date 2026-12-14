import fs from 'fs';
import os from 'os';
import path from 'path';

export const DEFAULT_LOCK_TTL_SECONDS = 300; // 5 minutos para outra máquina

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

/**
 * Substituição atômica de arquivo no mesmo volume com retry curto para
 * contornar locks transitórios do Google Drive Desktop / antivírus no Windows.
 */
export function renameAtomicWithRetry(tmpPath, destPath, { attempts = 8, delayMs = 200 } = {}) {
  let lastError = null;
  for (let i = 0; i < attempts; i++) {
    try {
      fs.renameSync(tmpPath, destPath);
      return;
    } catch (err) {
      lastError = err;
      const transient = err && ['EPERM', 'EACCES', 'EBUSY'].includes(err.code);
      if (!transient || i === attempts - 1) {
        throw err;
      }
      sleepSync(delayMs * (i + 1));
    }
  }
  if (lastError) throw lastError;
}

/**
 * Verifica se um PID está ativo no SO (no Windows, libuv chama OpenProcess).
 */
export function isPidAlive(pid) {
  const numericPid = Number(pid);
  if (!Number.isInteger(numericPid) || numericPid <= 0) return false;
  try {
    process.kill(numericPid, 0);
    return true;
  } catch (err) {
    // EPERM indica que o processo existe, apenas sem permissão de sinal
    return err?.code === 'EPERM';
  }
}

export function lerTrava(lockPath) {
  if (!lockPath || !fs.existsSync(lockPath)) return null;
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function gravarTravaAtomica(lockPath, payload) {
  const dir = path.dirname(lockPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.${path.basename(lockPath)}.${process.pid}.${Date.now()}.tmp`
  );
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    renameAtomicWithRetry(tmpPath, lockPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

/**
 * Regra de verificação de trava:
 * - Mesma máquina: ativa somente se PID != PID atual E o processo ainda estiver vivo.
 * - Outra máquina: ativa se heartbeat_em tiver menos de 5 minutos (TTL = 300s).
 */
export function verificarTrava(
  lockPath,
  {
    hostname = os.hostname(),
    currentPid = process.pid,
    ttlSeconds = DEFAULT_LOCK_TTL_SECONDS,
    nowMs = Date.now(),
    isPidAliveFn = isPidAlive,
  } = {}
) {
  const lock = lerTrava(lockPath);
  if (!lock) {
    return { ativa: false, lock: null };
  }

  const refIso = lock.heartbeat_em || lock.iniciado_em;
  const refMs = refIso ? Date.parse(refIso) : NaN;
  const idadeSegundos = Number.isFinite(refMs) ? Math.max(0, (nowMs - refMs) / 1000) : Infinity;
  const minutosDesdeHeartbeat = Number.isFinite(idadeSegundos)
    ? Math.max(0, Math.round(idadeSegundos / 60))
    : null;

  if (lock.maquina === hostname) {
    const pid = Number(lock.pid);
    if (pid === Number(currentPid)) {
      return { ativa: false, mesmaMaquina: true, obsoleta: false, lock };
    }
    if (isPidAliveFn(pid)) {
      return {
        ativa: true,
        mesmaMaquina: true,
        idadeSegundos,
        minutosDesdeHeartbeat,
        lock,
      };
    }
    // Processo anterior fechou abruptamente / travou: PID não existe mais
    return {
      ativa: false,
      mesmaMaquina: true,
      obsoleta: true,
      motivo: 'pid_inativo',
      lock,
    };
  }

  if (idadeSegundos < ttlSeconds) {
    return {
      ativa: true,
      mesmaMaquina: false,
      idadeSegundos,
      minutosDesdeHeartbeat,
      lock,
    };
  }

  return {
    ativa: false,
    mesmaMaquina: false,
    obsoleta: true,
    motivo: 'ttl_expirado',
    idadeSegundos,
    minutosDesdeHeartbeat,
    lock,
  };
}

export function adquirirTrava(
  lockPath,
  {
    pid = process.pid,
    hostname = os.hostname(),
    username = (() => {
      try {
        return os.userInfo().username;
      } catch {
        return process.env.USERNAME || 'usuario';
      }
    })(),
    nowIso = new Date().toISOString(),
  } = {}
) {
  const payload = {
    maquina: hostname,
    usuario: username,
    pid: Number(pid),
    iniciado_em: nowIso,
    heartbeat_em: nowIso,
  };
  gravarTravaAtomica(lockPath, payload);
  return payload;
}

export function atualizarHeartbeat(
  lockPath,
  {
    pid = process.pid,
    hostname = os.hostname(),
    username = (() => {
      try {
        return os.userInfo().username;
      } catch {
        return process.env.USERNAME || 'usuario';
      }
    })(),
    nowIso = new Date().toISOString(),
  } = {}
) {
  const atual = lerTrava(lockPath);
  if (atual && atual.maquina && atual.maquina !== hostname) {
    // Outro computador assumiu/forçou a trava; não sobrescrever silenciosamente
    return { atualizada: false, motivo: 'outra_maquina', dono: atual.maquina };
  }

  const payload = {
    maquina: hostname,
    usuario: atual?.usuario || username,
    pid: Number(pid),
    iniciado_em: atual?.iniciado_em || nowIso,
    heartbeat_em: nowIso,
  };
  gravarTravaAtomica(lockPath, payload);
  return { atualizada: true, lock: payload };
}

/**
 * Só apaga o arquivo de trava se o campo `maquina` pertencer ao computador atual.
 * Nunca apaga a trava de outro computador que tenha forçado abertura.
 */
export function liberarTrava(lockPath, { hostname = os.hostname() } = {}) {
  const atual = lerTrava(lockPath);
  if (!atual) {
    return { liberada: false, motivo: 'nao_existe' };
  }
  if (atual.maquina !== hostname) {
    return { liberada: false, motivo: 'outra_maquina', dono: atual.maquina };
  }

  try {
    fs.unlinkSync(lockPath);
    return { liberada: true };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return { liberada: false, motivo: 'nao_existe' };
    }
    throw err;
  }
}
