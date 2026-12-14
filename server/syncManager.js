import fs from 'fs';
import {
  criarStagingSnapshotDeConexao,
  formatLocalIso,
  salvarBackupDiario,
  substituirArquivoAtomicamente,
} from './syncCore.js';
import { atualizarHeartbeat, liberarTrava } from './lockManager.js';

export const SYNC_STATES = {
  SINCRONIZADO: 'SINCRONIZADO',
  SALVANDO: 'SALVANDO',
  PENDENTE_ENVIO: 'PENDENTE_ENVIO',
  MODO_DEV: 'MODO_DEV',
};

export class SyncManager {
  constructor({
    config,
    getDb,
    writeInternalSetting,
    debounceMs = 15_000,
    retryMs = 30_000,
    heartbeatMs = 60_000,
    logger = console,
  }) {
    this.config = config;
    this.getDb = getDb;
    this.writeInternalSetting = writeInternalSetting;
    this.debounceMs = debounceMs;
    this.retryMs = retryMs;
    this.heartbeatMs = heartbeatMs;
    this.logger = logger;

    this.isProd = config.modo === 'prod';
    this.estado = this.isProd ? SYNC_STATES.SINCRONIZADO : SYNC_STATES.MODO_DEV;
    this.dirty = false;
    this.pendingSeqBump = false;
    this.emAndamento = false;
    this.ultimoErro = null;
    this.syncSeq = 0;
    this.ultimaMaquina = config.hostname;
    this.ultimoEnvio = null;

    this.debounceTimer = null;
    this.retryTimer = null;
    this.heartbeatTimer = null;
    this.uploadChain = Promise.resolve();
    this.encerrado = false;
  }

  async iniciar() {
    const db = await this.getDb();
    const rows = await db.all(
      "SELECT key, value FROM settings WHERE key IN ('sync_seq', 'sync_ultima_maquina', 'sync_ultimo_envio')"
    );
    const map = {};
    for (const r of rows) map[r.key] = r.value;

    const parsedSeq = parseInt(map.sync_seq, 10);
    this.syncSeq = Number.isFinite(parsedSeq) && parsedSeq >= 0 ? parsedSeq : 0;
    this.ultimaMaquina = map.sync_ultima_maquina || this.config.hostname;
    this.ultimoEnvio = map.sync_ultimo_envio || null;

    if (!this.isProd) {
      this.estado = SYNC_STATES.MODO_DEV;
      return;
    }

    // Atualiza trava imediatamente com o PID real do servidor e agenda heartbeat de 60s
    this._executarHeartbeatSeguro();
    this.heartbeatTimer = setInterval(() => {
      this._executarHeartbeatSeguro();
    }, this.heartbeatMs);
    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }

    // Se o usuário escolheu "Manter cópia local" num conflito, ou o Drive ainda não possui o banco,
    // dispara envio inicial imediatamente em segundo plano.
    if (this.config.forceInitialSync || !fs.existsSync(this.config.driveDbPath)) {
      this.dirty = true;
      this.estado = SYNC_STATES.SALVANDO;
      this.sincronizarAgora({ forcar: true }).catch((err) => {
        this.logger.error('[SyncManager] Erro no envio inicial:', err?.message || err);
      });
    }
  }

  _executarHeartbeatSeguro() {
    if (!this.isProd || this.encerrado) return;
    try {
      const res = atualizarHeartbeat(this.config.driveLockPath, {
        pid: process.pid,
        hostname: this.config.hostname,
        username: this.config.username,
      });
      if (!res.atualizada && res.motivo === 'outra_maquina') {
        this.logger.warn(
          `[SyncManager] Trava pertence a outra máquina (${res.dono}); heartbeat ignorado.`
        );
      }
    } catch (err) {
      this.logger.warn('[SyncManager] Falha ao atualizar heartbeat da trava:', err?.message || err);
    }
  }

  /**
   * Hook `after_commit`: chamado automaticamente após qualquer escrita efetiva no banco.
   * Marca estado como SALVANDO e agenda envio com debounce de 15s.
   */
  markDirty() {
    if (!this.isProd || this.encerrado) return;

    this.dirty = true;
    this.estado = SYNC_STATES.SALVANDO;

    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.sincronizarAgora().catch((err) => {
        this.logger.error('[SyncManager] Erro no auto-sync:', err?.message || err);
      });
    }, this.debounceMs);

    if (typeof this.debounceTimer.unref === 'function') {
      this.debounceTimer.unref();
    }
  }

  /**
   * Garante exclusão mútua (equivalente a threading.Lock):
   * nunca executa dois envios simultâneos ao Google Drive.
   */
  sincronizarAgora({ forcar = false } = {}) {
    if (!this.isProd) {
      return Promise.resolve({ ok: false, motivo: 'MODO_DEV', status: this.getStatus() });
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const exec = async () => {
      if (!this.dirty && !this.pendingSeqBump && !forcar) {
        return { ok: true, enviado: false, status: this.getStatus() };
      }
      return this._enviarParaDriveInterno();
    };

    const next = this.uploadChain.then(exec, exec);
    this.uploadChain = next.catch(() => {});
    return next;
  }

  async _enviarParaDriveInterno() {
    this.emAndamento = true;
    this.estado = SYNC_STATES.SALVANDO;
    this.dirty = false;

    let stagingPath = null;
    try {
      const db = await this.getDb();

      // Incrementa sync_seq apenas 1 vez por lote pendente (evita pular números em retries offline)
      if (!this.pendingSeqBump) {
        const row = await db.get("SELECT value FROM settings WHERE key = 'sync_seq'");
        const currentSeq = parseInt(row?.value, 10);
        const nextSeq = (Number.isFinite(currentSeq) && currentSeq >= 0 ? currentSeq : 0) + 1;
        this.syncSeq = nextSeq;
        this.pendingSeqBump = true;
        await this.writeInternalSetting('sync_seq', String(nextSeq));
      }

      const nowIso = formatLocalIso(new Date());
      this.ultimaMaquina = this.config.hostname;
      this.ultimoEnvio = nowIso;
      await this.writeInternalSetting('sync_ultima_maquina', this.ultimaMaquina);
      await this.writeInternalSetting('sync_ultimo_envio', this.ultimoEnvio);

      // Valida pasta do Google Drive antes de enviar
      if (!fs.existsSync(this.config.dataDir)) {
        throw new Error(`Pasta do Google Drive inacessível: ${this.config.dataDir}`);
      }

      // Snapshot consistente via SQLite Online Backup API + DELETE + quick_check
      stagingPath = await criarStagingSnapshotDeConexao(db.db, this.config.workDir);

      // Substituição atômica no Drive
      substituirArquivoAtomicamente(stagingPath, this.config.driveDbPath);

      // Backup diário automático (primeiro envio do dia + rotação 30 dias)
      try {
        salvarBackupDiario(stagingPath, this.config.driveBackupsDir, { maxDays: 30 });
      } catch (backupErr) {
        this.logger.warn('[SyncManager] Aviso ao salvar backup diário:', backupErr?.message || backupErr);
      }

      this.pendingSeqBump = false;
      this.ultimoErro = null;

      if (this.dirty) {
        // Houve nova escrita durante o envio: reagenda debounce
        this.estado = SYNC_STATES.SALVANDO;
        this._agendarDebounce();
      } else {
        this.estado = SYNC_STATES.SINCRONIZADO;
      }

      return { ok: true, enviado: true, status: this.getStatus() };
    } catch (err) {
      this.ultimoErro = err?.message || String(err);
      this.estado = SYNC_STATES.PENDENTE_ENVIO;
      this.logger.error('[SyncManager] Falha ao enviar snapshot para o Drive:', this.ultimoErro);

      if (!this.encerrado) {
        this._agendarRetry();
      }

      return { ok: false, enviado: false, erro: this.ultimoErro, status: this.getStatus() };
    } finally {
      this.emAndamento = false;
      if (stagingPath) {
        try {
          if (fs.existsSync(stagingPath)) fs.unlinkSync(stagingPath);
        } catch {
          // ignore cleanup error
        }
      }
    }
  }

  _agendarDebounce() {
    if (this.encerrado || this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.sincronizarAgora().catch(() => {});
    }, this.debounceMs);
    if (typeof this.debounceTimer.unref === 'function') {
      this.debounceTimer.unref();
    }
  }

  _agendarRetry() {
    if (this.encerrado || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.sincronizarAgora({ forcar: true }).catch(() => {});
    }, this.retryMs);
    if (typeof this.retryTimer.unref === 'function') {
      this.retryTimer.unref();
    }
  }

  getStatus() {
    return {
      estado: this.estado,
      modo: this.config.modo,
      sync_seq: this.syncSeq,
      ultima_maquina: this.ultimaMaquina,
      ultimo_envio: this.ultimoEnvio,
      ultimo_erro: this.ultimoErro,
      pendente: this.dirty || this.pendingSeqBump || this.estado === SYNC_STATES.PENDENTE_ENVIO,
      em_andamento: this.emAndamento,
    };
  }

  /**
   * Para os timers, aguarda qualquer envio ativo, executa envio final síncrono
   * se houver dados pendentes e libera a trava de forma segura.
   */
  async encerrarComSyncFinal() {
    this.encerrado = true;

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (!this.isProd) {
      return { ok: true, modo: 'dev' };
    }

    // Aguarda eventual envio já em curso
    try {
      await this.uploadChain;
    } catch {
      // ignore
    }

    let syncResult = { ok: true, enviado: false };
    if (
      this.dirty ||
      this.pendingSeqBump ||
      this.estado === SYNC_STATES.PENDENTE_ENVIO ||
      this.estado === SYNC_STATES.SALVANDO
    ) {
      syncResult = await this.sincronizarAgora({ forcar: true });
    }

    let lockResult = { liberada: false };
    try {
      lockResult = liberarTrava(this.config.driveLockPath, {
        hostname: this.config.hostname,
      });
    } catch (err) {
      this.logger.warn('[SyncManager] Aviso ao liberar trava:', err?.message || err);
    }

    return { syncResult, lockResult };
  }
}
