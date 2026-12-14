import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import { ensureLocalDirectories, getRuntimeConfig } from '../server/config.js';
import { adquirirTrava, liberarTrava, verificarTrava } from '../server/lockManager.js';
import { baixarDoDrive, resolverConflito } from '../server/syncCore.js';
import { mostrarDialogoConflito, mostrarDialogoTrava, mostrarErro } from './dialogs.mjs';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createFileLogger(logPath) {
  return (msg) => {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    try {
      fs.appendFileSync(logPath, line, 'utf8');
    } catch {
      // ignore log error
    }
  };
}

function localizarNavegador() {
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localApp = process.env.LOCALAPPDATA || '';

  const candidatos = [
    // Google Chrome (preferencial)
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    // Microsoft Edge (fallback)
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(localApp, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];

  for (const exe of candidatos) {
    if (exe && fs.existsSync(exe)) {
      return exe;
    }
  }
  return null;
}

/**
 * Configura preferências do perfil dedicado do navegador:
 * pt-BR, desativa tradução automática, salvar senha e autofill.
 */
function prepararPreferenciasNavegador(profileDir) {
  const defaultDir = path.join(profileDir, 'Default');
  const prefsPath = path.join(defaultDir, 'Preferences');
  fs.mkdirSync(defaultDir, { recursive: true });

  let prefs = {};
  if (fs.existsSync(prefsPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) || {};
    } catch {
      prefs = {};
    }
  }

  prefs.intl = {
    ...(prefs.intl || {}),
    accept_languages: 'pt-BR,pt',
  };
  prefs.translate = {
    ...(prefs.translate || {}),
    enabled: false,
  };
  prefs.credentials_enable_service = false;
  prefs.profile = {
    ...(prefs.profile || {}),
    password_manager_enabled: false,
  };
  prefs.autofill = {
    ...(prefs.autofill || {}),
    profile_enabled: false,
    credit_card_enabled: false,
  };

  fs.writeFileSync(prefsPath, JSON.stringify(prefs, null, 2), 'utf8');
}

async function aguardarSaude(url, serverProc, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverProc.exitCode !== null) {
      throw new Error(`Servidor encerrou inesperadamente (código ${serverProc.exitCode}).`);
    }
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) return true;
    } catch {
      // servidor ainda subindo
    }
    await sleep(250);
  }
  throw new Error(`Tempo limite (${timeoutMs / 1000}s) aguardando resposta de ${url}.`);
}

function matarArvoreProcesso(pid) {
  if (!pid) return;
  try {
    execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    // processo já encerrado
  }
}

function aguardarSaida(proc, timeoutMs) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null) return resolve(true);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      proc.off('exit', onExit);
      resolve(ok);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    proc.once('exit', onExit);
  });
}

async function main() {
  // 1. Carrega .env e prepara diretórios 100% locais em %LOCALAPPDATA%\PRO_Finances\
  const config = getRuntimeConfig();
  ensureLocalDirectories(config);

  const launcherLogPath = path.join(config.logsDir, 'launcher.log');
  const serverLogPath = path.join(config.logsDir, 'server.log');
  const log = createFileLogger(launcherLogPath);

  log(`Iniciando PRO Finances (MODO=${config.modo}, PORT=${config.port}, WINDOW_MODE=${config.windowMode})`);

  // Verifica se o build de produção (dist/index.html) foi compilado
  const distIndex = path.join(config.projectRoot, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    const msg =
      'A interface compilada (pasta dist/) não foi encontrada.\r\n\r\n' +
      'Execute o arquivo setup.bat ou atualizar.bat na pasta do projeto e tente novamente.';
    log(msg);
    mostrarErro('Build não encontrado', msg);
    process.exit(1);
  }

  let travaAdquirida = false;
  let forceInitialSync = false;
  let serverProc = null;
  let browserProc = null;
  let serverLogFd = null;
  const launcherToken = crypto.randomBytes(32).toString('base64url');

  try {
    // 2. Fluxo de proteção e sincronização na abertura (MODO=prod)
    if (config.modo === 'prod') {
      // 2a. Valida se DATA_DIR (Google Drive) está acessível
      let driveAcessivel = false;
      try {
        if (fs.existsSync(config.dataDir)) {
          fs.accessSync(config.dataDir, fs.constants.R_OK | fs.constants.W_OK);
          driveAcessivel = true;
        }
      } catch {
        driveAcessivel = false;
      }

      if (!driveAcessivel) {
        const msg =
          `A pasta do Google Drive configurada em DATA_DIR não está acessível:\r\n\r\n` +
          `${config.dataDir}\r\n\r\n` +
          `Verifique se o Google Drive Desktop está aberto e sincronizado ou ajuste DATA_DIR no arquivo .env desta máquina.`;
        log(`ERRO Drive inacessível: ${config.dataDir}`);
        mostrarErro('Google Drive inacessível', msg);
        return;
      }

      // 2b. Verifica trava compartilhada (pro_finances.lock)
      const infoTrava = verificarTrava(config.driveLockPath, {
        hostname: config.hostname,
        currentPid: process.pid,
      });

      if (infoTrava.ativa) {
        log(
          `Trava ativa detectada: maquina=${infoTrava.lock?.maquina}, usuario=${infoTrava.lock?.usuario}, pid=${infoTrava.lock?.pid}`
        );
        const escolhaTrava = mostrarDialogoTrava(infoTrava);
        if (escolhaTrava !== 'forcar') {
          log('Abertura cancelada pelo usuário devido à trava ativa.');
          return;
        }
        log('Usuário optou por FORÇAR abertura sobrescrevendo a trava.');
      }

      // 2c. Sincronização na abertura (baixar_do_drive)
      const pullRes = await baixarDoDrive(config);
      log(`baixarDoDrive -> status=${pullRes.status}`);

      if (pullRes.status === 'CONFLITO_LOCAL_MAIS_NOVO') {
        const escolhaConflito = mostrarDialogoConflito(pullRes.localMeta, pullRes.driveMeta);
        log(`Usuário resolveu conflito com escolha=${escolhaConflito}`);
        if (escolhaConflito !== 'manter_local' && escolhaConflito !== 'baixar_drive') {
          log('Abertura cancelada no diálogo de conflito.');
          return;
        }
        const resolucao = await resolverConflito(escolhaConflito, config);
        log(
          `Conflito resolvido: status=${resolucao.status}, backupDescartado=${resolucao.backupDescartado}`
        );
        if (resolucao.forceInitialSync) {
          forceInitialSync = true;
        }
      }

      // 2d. Adquire trava antes de subir o servidor
      adquirirTrava(config.driveLockPath, {
        pid: process.pid,
        hostname: config.hostname,
        username: config.username,
      });
      travaAdquirida = true;
      log('Trava adquirida com sucesso.');
    }

    // 3. Localiza Google Chrome (preferencial) ou Microsoft Edge (fallback)
    const browserExe = localizarNavegador();
    if (!browserExe) {
      mostrarErro(
        'Navegador não encontrado',
        'Não foi possível localizar Google Chrome ou Microsoft Edge neste computador.'
      );
      return;
    }
    log(`Navegador selecionado: ${browserExe}`);

    // 4. Sobe servidor Express local (127.0.0.1:PORT) como subprocesso oculto
    serverLogFd = fs.openSync(serverLogPath, 'a');
    fs.writeSync(
      serverLogFd,
      `\n===== Sessão iniciada em ${new Date().toISOString()} (${config.modo}) =====\n`
    );

    const serverScript = path.join(config.projectRoot, 'server', 'server.js');
    serverProc = spawn(process.execPath, [serverScript], {
      cwd: config.projectRoot,
      windowsHide: true,
      stdio: ['ignore', serverLogFd, serverLogFd],
      env: {
        ...process.env,
        MODO: config.modo,
        DATA_DIR: config.dataDir,
        DB_FILENAME: config.dbFilename,
        DB_PATH: config.localDbPath,
        PORT: String(config.port),
        LAUNCHER_TOKEN: launcherToken,
        FORCE_INITIAL_SYNC: forceInitialSync ? '1' : '0',
      },
    });

    if (travaAdquirida && serverProc.pid) {
      try {
        adquirirTrava(config.driveLockPath, {
          pid: serverProc.pid,
          hostname: config.hostname,
          username: config.username,
        });
      } catch (err) {
        log(`Aviso ao atualizar PID na trava: ${err?.message || err}`);
      }
    }

    // 5. Polling em GET http://127.0.0.1:<PORT>/saude (timeout 15s)
    const saudeUrl = `http://127.0.0.1:${config.port}/saude`;
    try {
      await aguardarSaude(saudeUrl, serverProc, 15_000);
      log('Servidor respondeu /saude HTTP 200 OK.');
    } catch (err) {
      log(`Falha no health-check: ${err?.message || err}`);
      mostrarErro(
        'Erro ao iniciar o sistema',
        `O servidor local não respondeu a tempo.\r\n\r\nDetalhes: ${err?.message || err}\r\n\r\nVerifique o log em:\r\n${serverLogPath}`
      );
      return;
    }

    // 6. Ajusta preferências do perfil isolado e abre o navegador em modo aplicativo
    prepararPreferenciasNavegador(config.browserProfileDir);

    const windowFlag =
      config.windowMode === 'maximized' ? '--start-maximized' : '--start-fullscreen';

    const browserArgs = [
      `--app=http://127.0.0.1:${config.port}`,
      `--user-data-dir=${config.browserProfileDir}`,
      '--lang=pt-BR',
      '--no-first-run',
      '--no-default-browser-check',
      windowFlag,
    ];

    browserProc = spawn(browserExe, browserArgs, {
      cwd: config.projectRoot,
      windowsHide: false,
      stdio: 'ignore',
    });
    log(`Navegador aberto (PID=${browserProc.pid}, flag=${windowFlag}).`);

    // 7. Monitora navegador e servidor simultaneamente (sem limite de duração da sessão)
    const quemEncerrou = await new Promise((resolve) => {
      if (browserProc.exitCode !== null) return resolve('browser');
      if (serverProc.exitCode !== null) return resolve('server');

      const onBrowserExit = () => {
        serverProc.off('exit', onServerExit);
        resolve('browser');
      };
      const onServerExit = () => {
        browserProc.off('exit', onBrowserExit);
        resolve('server');
      };

      browserProc.once('exit', onBrowserExit);
      serverProc.once('exit', onServerExit);
    });

    log(`Monitoramento detectou encerramento originado por: ${quemEncerrou}`);

    if (quemEncerrou === 'server' && browserProc && browserProc.exitCode === null) {
      // Usuário clicou em "Sair" na interface web -> fecha janela do navegador automaticamente
      log(`Encerrando janela do navegador (PID=${browserProc.pid}) após saída limpa do servidor.`);
      matarArvoreProcesso(browserProc.pid);
    }
  } catch (err) {
    log(`Exceção fatal no launcher: ${err?.stack || err}`);
    mostrarErro(
      'Erro inesperado',
      `Ocorreu um erro ao abrir o PRO Finances:\r\n\r\n${err?.message || err}\r\n\r\nLog: ${launcherLogPath}`
    );
  } finally {
    // Se o servidor ainda estiver vivo (ex.: usuário fechou janela no X), solicita encerramento limpo com token
    if (serverProc && serverProc.exitCode === null) {
      log('Solicitando POST /sistema/encerrar ao servidor (sync final + liberação de trava)...');
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 15_000);
        await fetch(`http://127.0.0.1:${config.port}/sistema/encerrar`, {
          method: 'POST',
          headers: { 'X-Launcher-Token': launcherToken },
          signal: controller.signal,
        });
        clearTimeout(t);
      } catch (err) {
        log(`Aviso na chamada /sistema/encerrar: ${err?.message || err}`);
      }

      const saiuLimpo = await aguardarSaida(serverProc, 10_000);
      if (!saiuLimpo && serverProc.exitCode === null) {
        log('Servidor não encerrou no prazo; aplicando fallback terminate/taskkill.');
        try {
          serverProc.kill('SIGTERM');
        } catch {
          // ignore
        }
        await sleep(500);
        if (serverProc.exitCode === null) {
          matarArvoreProcesso(serverProc.pid);
        }
      }
    }

    if (serverLogFd !== null) {
      try {
        fs.closeSync(serverLogFd);
      } catch {
        // ignore
      }
    }

    // Garantia final: se a trava ainda existir e for desta máquina, libera
    if (travaAdquirida && config.modo === 'prod') {
      try {
        const res = liberarTrava(config.driveLockPath, { hostname: config.hostname });
        if (res.liberada) {
          log('Trava liberada no finally do launcher.');
        }
      } catch (err) {
        log(`Aviso ao liberar trava no finally: ${err?.message || err}`);
      }
    }

    log('Launcher encerrado limpo.');
  }
}

main();
