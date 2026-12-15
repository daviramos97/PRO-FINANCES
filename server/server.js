import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import express from 'express';
import cors from 'cors';
import { getRuntimeConfig, ensureLocalDirectories } from './config.js';
import { setupDb, openDb, closeDb, onDbWrite, writeInternalSetting } from './db.js';
import { SyncManager } from './syncManager.js';

const app = express();
let runtimeConfig = getRuntimeConfig();
let syncManager = null;
let httpServer = null;
let shutdownPromise = null;
let unsubscribeDbWrite = null;

app.use(cors());
app.use(express.json());

function timingSafeTokenEquals(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isLoopbackAddress(addr = '') {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

const MES_ANO_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
function isValidMesAno(mesAno) {
  return typeof mesAno === 'string' && MES_ANO_REGEX.test(mesAno);
}

// Locks por mês para evitar race condition quando múltiplos endpoints projetam o mesmo mês futuro em paralelo
const inFlightBillProjections = new Map();
const inFlightIncomeProjections = new Map();

// ==========================================
// PROJEÇÃO DE CONTAS FIXAS NO MÊS
// ==========================================
async function projectFixedBillsForMonth(mesAno) {
  if (!isValidMesAno(mesAno)) return;
  if (inFlightBillProjections.has(mesAno)) {
    return inFlightBillProjections.get(mesAno);
  }

  const promise = (async () => {
    const db = await openDb();
    const [ano, mes] = mesAno.split('-'); // ex: '2026-07'
    const currAno = Number(ano);
    const currMes = Number(mes);
    const ultimoDiaMes = new Date(currAno, currMes, 0).getDate();
    
    // Pegar todas as contas fixas
    const fixas = await db.all('SELECT * FROM contas_fixas');
    
    for (const fixa of fixas) {
      const diaValido = Math.min(Math.max(1, Number(fixa.dia_vencimento) || 1), ultimoDiaMes);
      const diaStr = String(diaValido).padStart(2, '0');

      if (fixa.tipo_valor === 'PARCELAMENTO') {
        if (!fixa.mes_inicio || !fixa.parcelas_totais) continue;
        
        const [startAno, startMes] = fixa.mes_inicio.split('-').map(Number);
        const monthDiff = (currAno - startAno) * 12 + (currMes - startMes);
        const parcelaAtual = monthDiff + 1;
        
        if (parcelaAtual <= 0 || parcelaAtual > fixa.parcelas_totais) continue;
        
        const jaGerou = await db.get('SELECT id FROM despesas WHERE fixa_id = ? AND mes_referencia = ?', [fixa.id, mesAno]);
        if (!jaGerou) {
          const vencimentoStr = `${currAno}-${String(currMes).padStart(2, '0')}-${diaStr}`;
          await db.run(
            `INSERT OR IGNORE INTO despesas (nome, valor, vencimento, categoria, status, forma_pagamento, fixa_id, mes_referencia) VALUES (?, ?, ?, ?, 'pendente', 'Dinheiro', ?, ?)`,
            [`${fixa.nome} (Parcela ${parcelaAtual}/${fixa.parcelas_totais})`, fixa.valor_estimado, vencimentoStr, fixa.categoria || 'Outros', fixa.id, mesAno]
          );
        }
      } else {
        if (fixa.mes_inicio) {
          const [startAno, startMes] = fixa.mes_inicio.split('-').map(Number);
          if ((currAno - startAno) * 12 + (currMes - startMes) < 0) continue;
        }
        
        const jaGerou = await db.get('SELECT id FROM despesas WHERE fixa_id = ? AND mes_referencia = ?', [fixa.id, mesAno]);
        if (!jaGerou) {
          const vencimentoStr = `${ano}-${mes}-${diaStr}`;
          await db.run(
            `INSERT OR IGNORE INTO despesas (nome, valor, vencimento, categoria, status, forma_pagamento, fixa_id, mes_referencia) VALUES (?, ?, ?, ?, 'pendente', 'Dinheiro', ?, ?)`,
            [`${fixa.nome} (${mes}/${ano})`, fixa.valor_estimado, vencimentoStr, fixa.categoria || 'Outros', fixa.id, mesAno]
          );
        }
      }
    }
  })().finally(() => {
    inFlightBillProjections.delete(mesAno);
  });

  inFlightBillProjections.set(mesAno, promise);
  return promise;
}

// ==========================================
// PROJEÇÃO DE RECEITAS FIXAS NO MÊS
// ==========================================
async function projectFixedIncomesForMonth(mesAno) {
  if (!isValidMesAno(mesAno)) return;
  if (inFlightIncomeProjections.has(mesAno)) {
    return inFlightIncomeProjections.get(mesAno);
  }

  const promise = (async () => {
    const db = await openDb();
    const [ano, mes] = mesAno.split('-'); // ex: '2026-11'
    const [currAno, currMes] = [Number(ano), Number(mes)];

    const fixas = await db.all('SELECT * FROM receitas_fixas');

    for (const fixa of fixas) {
      if (fixa.mes_inicio) {
        const [startAno, startMes] = fixa.mes_inicio.split('-').map(Number);
        if ((currAno - startAno) * 12 + (currMes - startMes) < 0) continue;
      }

      const jaGerou = await db.get('SELECT id FROM receitas WHERE fixa_id = ? AND mes_referencia = ?', [fixa.id, mesAno]);
      if (!jaGerou) {
        // Se já houver um lançamento manual idêntico no mês, vincula para não duplicar
        const manualExistente = await db.get(
          "SELECT id FROM receitas WHERE fixa_id IS NULL AND status != 'excluido' AND LOWER(TRIM(nome)) = LOWER(TRIM(?)) AND LOWER(TRIM(responsavel)) = LOWER(TRIM(?)) AND data LIKE ?",
          [fixa.nome, fixa.responsavel || 'Larissa', `${mesAno}%`]
        );
        if (manualExistente) {
          await db.run('UPDATE receitas SET fixa_id = ?, mes_referencia = ? WHERE id = ?', [fixa.id, mesAno, manualExistente.id]);
          continue;
        }

        const ultimoDiaMes = new Date(currAno, currMes, 0).getDate();
        const diaValido = Math.min(Math.max(1, Number(fixa.dia_recebimento) || 5), ultimoDiaMes);
        const dataStr = `${ano}-${mes}-${String(diaValido).padStart(2, '0')}`;

        await db.run(
          `INSERT OR IGNORE INTO receitas (nome, valor, data, status, responsavel, fixa_id, mes_referencia) VALUES (?, ?, ?, 'recebido', ?, ?, ?)`,
          [fixa.nome, fixa.valor, dataStr, fixa.responsavel || 'Larissa', fixa.id, mesAno]
        );
      }
    }
  })().finally(() => {
    inFlightIncomeProjections.delete(mesAno);
  });

  inFlightIncomeProjections.set(mesAno, promise);
  return promise;
}

// ==========================================
// FUNÇÕES DE FATURA DE CARTÃO
// ==========================================
function getInvoiceMonth(dataCompra, numParcela, diaFechamento, diaVencimento) {
  const [y, m, d] = dataCompra.split('-').map(Number);
  let baseM = m;
  let baseY = y;
  
  if (diaVencimento < diaFechamento) {
    if (d >= diaFechamento) {
      baseM += 2;
    } else {
      baseM += 1;
    }
  } else {
    if (d >= diaFechamento) {
      baseM += 1;
    } else {
      baseM += 0;
    }
  }
  
  baseM += numParcela;
  while (baseM > 12) { baseM -= 12; baseY += 1; }
  return `${baseY}-${String(baseM).padStart(2, '0')}`;
}

async function getFaturasForMonth(db, mesAno) {
  const faturas = [];
  const cards = await db.all("SELECT * FROM credit_cards");
  for (const card of cards) {
    const purchases = await db.all("SELECT * FROM card_purchases WHERE card_id = ?", [card.id]);
    let totalInvoice = 0;
    purchases.forEach(p => {
      const valorParcela = p.amount / p.installments;
      for (let i = 0; i < p.installments; i++) {
        if (getInvoiceMonth(p.purchase_date, i, card.closing_day, card.due_day) === mesAno) {
          totalInvoice += valorParcela;
        }
      }
    });
    if (totalInvoice > 0) {
      const invoiceRecord = await db.get("SELECT * FROM card_invoices WHERE card_id = ? AND month_year = ?", [card.id, mesAno]);
      const statusFatura = invoiceRecord?.status === 'paga' ? 'pago' : 'pendente';
      const dataPagamentoFatura = invoiceRecord?.payment_date || null;
      
      const vencimentoStr = `${mesAno}-${String(card.due_day).padStart(2, '0')}`;
      
      faturas.push({
        id: `fatura-${card.id}-${mesAno}`,
        nome: `Fatura ${card.name}`,
        valor: totalInvoice,
        vencimento: vencimentoStr,
        categoria: 'Cartão de Crédito',
        status: statusFatura,
        forma_pagamento: 'Cartão',
        data_pagamento: dataPagamentoFatura,
        is_fatura: true,
        card_id: card.id
      });
    }
  }
  return faturas;
}

// ==========================================
// ENDPOINT DE PROJEÇÃO DE ALÍVIO
// ==========================================
app.get('/api/relief/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    const [currY, currM] = mesAno.split('-').map(Number);
    const result = [];
    
    const contasFixas = await db.all("SELECT * FROM contas_fixas");
    
    for (let i = 0; i < 6; i++) {
      let targetM = currM + i;
      let targetY = currY;
      if (targetM > 12) { targetM -= 12; targetY += 1; }
      
      const targetMesAno = `${targetY}-${String(targetM).padStart(2, '0')}`;
      let sumForMonth = 0;
      
      // 1. Soma as contas fixas
      contasFixas.forEach(f => {
        if (f.tipo_valor === 'FIXO' || f.tipo_valor === 'VARIAVEL') {
            sumForMonth += f.valor_estimado;
        } else if(f.tipo_valor === 'PARCELAMENTO' && f.mes_inicio && f.parcelas_totais) {
          const [sY, sM] = f.mes_inicio.split('-').map(Number);
          const diff = (targetY - sY)*12 + (targetM - sM);
          if(diff >= 0 && diff < f.parcelas_totais) {
            sumForMonth += f.valor_estimado;
          }
        }
      });
      
      // 2. Soma as faturas de cartão daquele mês projetado
      const faturas = await getFaturasForMonth(db, targetMesAno);
      faturas.forEach(f => {
          sumForMonth += f.valor;
      });
      
      result.push({ month: targetMesAno, total: sumForMonth });
    }
    
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

// ==========================================
// ENDPOINT DE AGREGAÇÃO (DASHBOARD)
// ==========================================
app.get('/api/dashboard/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const mesAno = req.params.mes_ano; // YYYY-MM
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    
    // Antes de responder, garante a projeção de fixas pro mês
    await projectFixedBillsForMonth(mesAno);
    await projectFixedIncomesForMonth(mesAno);

    // 1. Comprometido (soma de contas a pagar no mes, status = pendente)
    const compRow = await db.get("SELECT SUM(valor) as total FROM despesas WHERE status = 'pendente' AND vencimento LIKE ?", [`${mesAno}%`]);
    let comprometido = compRow.total || 0;

    // Buscas no BD para os novos cálculos
    const despPagasRow = await db.get("SELECT SUM(valor) as total FROM despesas WHERE status = 'pago' AND vencimento LIKE ?", [`${mesAno}%`]);
    const todasDespesasRow = await db.get("SELECT SUM(valor) as total FROM despesas WHERE vencimento LIKE ?", [`${mesAno}%`]);
    
    // Injeta faturas no dashboard
    const faturas = await getFaturasForMonth(db, mesAno);
    let totalFaturas = 0;
    let faturasPagas = 0;
    let faturasPendentes = 0;
    
    faturas.forEach(f => {
      totalFaturas += f.valor;
      if (f.status === 'pago') faturasPagas += f.valor;
      else faturasPendentes += f.valor;
    });

    comprometido += faturasPendentes;
    
    const recRow = await db.get("SELECT SUM(valor) as total FROM receitas WHERE data LIKE ?", [`${mesAno}%`]);
    const recRecebidasRow = await db.get("SELECT SUM(valor) as total FROM receitas WHERE status = 'recebido' AND data LIKE ?", [`${mesAno}%`]);
    
    const uberRow = await db.get("SELECT SUM(lucro_liquido) as total FROM uber_logs WHERE mes_referencia = ?", [mesAno]);
    
    const goalRow = await db.get("SELECT * FROM monthly_goals WHERE mes_ano = ?", [mesAno]);
    let metaUber = goalRow?.meta_uber;
    if (metaUber === undefined) {
      const metaUberRow = await db.get("SELECT value FROM settings WHERE key = 'meta_mes_uber'");
      metaUber = parseFloat(metaUberRow?.value || 0);
    }

    const todasDespesas = (todasDespesasRow.total || 0) + totalFaturas;
    const despesasPagas = (despPagasRow.total || 0) + faturasPagas;
    const receitasRecebidas = (recRecebidasRow.total || 0) + (uberRow.total || 0);

    // 2. Novo card central: Ponto de Equilíbrio (Break-even)
    const breakEven = Math.max(0, todasDespesas - receitasRecebidas);

    // 3. Novo card da direita: Projeção de Sobras
    // Lê a meta histórica do mês ou cai para a meta global padrão
    let metaPessoal = goalRow?.meta_pessoal;
    if (metaPessoal === undefined) {
      const metaPessoalRow = await db.get("SELECT value FROM settings WHERE key = 'meta_faturamento_pessoal'");
      metaPessoal = parseFloat(metaPessoalRow?.value || 0);
    }
    
    // Projeta as receitas como sendo a Meta Global (ou o total já recebido, se ele já bateu a meta)
    const projecaoReceitas = Math.max(receitasRecebidas, metaPessoal);
    const projecaoSobras = projecaoReceitas - todasDespesas;

    // 4. Busca o maior KM registrado para controle de troca de óleo
    const maxKmRow = await db.get("SELECT MAX(km_final) as max_km FROM uber_logs");
    const max_km = maxKmRow?.max_km || 0;

    // 5. Histórico de 6 meses para o gráfico
    const history = [];
    const [cy, cm] = mesAno.split('-').map(Number);
    for (let i = 5; i >= 0; i--) {
        let m = cm - i;
        let y = cy;
        if (m <= 0) {
            m += 12;
            y -= 1;
        }
        const targetMes = `${y}-${String(m).padStart(2, '0')}`;
        await projectFixedIncomesForMonth(targetMes);
        
        const hDesp = await db.get("SELECT SUM(valor) as total FROM despesas WHERE vencimento LIKE ?", [`${targetMes}%`]);
        const hRec = await db.get("SELECT SUM(valor) as total FROM receitas WHERE status != 'excluido' AND data LIKE ?", [`${targetMes}%`]);
        const hUber = await db.get("SELECT SUM(lucro_liquido) as total FROM uber_logs WHERE mes_referencia = ?", [targetMes]);
        
        history.push({
            month: `${String(m).padStart(2, '0')}/${y}`,
            entradas: (hRec?.total || 0) + (hUber?.total || 0),
            saidas: hDesp?.total || 0
        });
    }

    res.json({
      comprometido,
      breakEven,
      projecaoSobras,
      max_km,
      receitasRecebidas,
      despesasPagas,
      history
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Erro no dashboard' });
  }
});

// ==========================================
// DESPESAS E CONTAS A PAGAR
// ==========================================
app.get('/api/despesas/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    await projectFixedBillsForMonth(mesAno);
    const despesas = await db.all(`
      SELECT d.*, IFNULL(SUM(p.valor), 0) as valor_pago 
      FROM despesas d 
      LEFT JOIN pagamentos_despesa p ON d.id = p.despesa_id 
      WHERE d.vencimento LIKE ? 
      GROUP BY d.id 
      ORDER BY d.status DESC, d.vencimento ASC
    `, [`${mesAno}%`]);
    
    const faturas = await getFaturasForMonth(db, mesAno);
    const todas = [...despesas, ...faturas].sort((a, b) => {
      if (a.status === 'pendente' && b.status === 'pago') return -1;
      if (a.status === 'pago' && b.status === 'pendente') return 1;
      if (a.status === 'pago' && b.status === 'pago') {
        return new Date(b.data_pagamento) - new Date(a.data_pagamento);
      }
      return new Date(a.vencimento) - new Date(b.vencimento);
    });

    res.json(todas);
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.get('/api/pending_all', async (req, res) => {
  try {
    const db = await openDb();
    const todayStr = new Date().toISOString().split('T')[0];
    
    // Pega TODAS as despesas pendentes no BD até hoje, independente do mês
    const despesas = await db.all(`
      SELECT d.*, IFNULL(SUM(p.valor), 0) as valor_pago 
      FROM despesas d 
      LEFT JOIN pagamentos_despesa p ON d.id = p.despesa_id 
      WHERE d.status != 'pago' AND d.vencimento <= ? 
      GROUP BY d.id
      ORDER BY d.vencimento ASC
    `, [todayStr]);
    
    // Pega faturas pendentes. Como faturas são dinâmicas, vamos gerar para o mês atual e anterior
    const today = new Date();
    const currMesAno = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    let prevM = today.getMonth();
    let prevY = today.getFullYear();
    if (prevM === 0) { prevM = 12; prevY -= 1; }
    const prevMesAno = `${prevY}-${String(prevM).padStart(2, '0')}`;
    
    const faturasCurr = await getFaturasForMonth(db, currMesAno);
    const faturasPrev = await getFaturasForMonth(db, prevMesAno);
    
    const todasFaturas = [...faturasPrev, ...faturasCurr].filter(f => f.status === 'pendente' && f.vencimento <= todayStr);
    
    res.json([...despesas, ...todasFaturas]);
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/despesas', async (req, res) => {
  try {
    const {
      nome,
      valor,
      vencimento,
      categoria,
      status = 'pendente',
      forma_pagamento,
      data_pagamento = null
    } = req.body;
    const db = await openDb();
    const isPago = status === 'pago';
    const paymentDate = isPago
      ? (data_pagamento || `${vencimento || new Date().toISOString().split('T')[0]}T${new Date().toISOString().split('T')[1]}`)
      : null;

    const result = await db.run(
      'INSERT INTO despesas (nome, valor, vencimento, categoria, status, forma_pagamento, data_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [nome, valor, vencimento, categoria, isPago ? 'pago' : status, forma_pagamento, paymentDate]
    );

    if (isPago && result?.lastID) {
      await db.run(
        'INSERT INTO pagamentos_despesa (despesa_id, valor, data_pagamento) VALUES (?, ?, ?)',
        [result.lastID, valor, paymentDate]
      );
    }

    res.json({ success: true, id: result?.lastID });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.put('/api/despesas/:id', async (req, res) => {
  try {
    const { status, valor, data_pagamento, nome, vencimento, categoria, forma_pagamento } = req.body;
    const db = await openDb();

    // Verifica se é uma Fatura injetada (começa com fatura-)
    if (String(req.params.id).startsWith('fatura-')) {
      const parts = req.params.id.split('-');
      const cardId = parts[1];
      const mesAno = `${parts[2]}-${parts[3]}`;
      const invStatus = status === 'pago' ? 'paga' : 'aberta';
      
      const existing = await db.get("SELECT id FROM card_invoices WHERE card_id = ? AND month_year = ?", [cardId, mesAno]);
      if (existing) {
        await db.run("UPDATE card_invoices SET status=?, paid_amount=?, payment_date=? WHERE id=?", [invStatus, valor, data_pagamento, existing.id]);
      } else {
        await db.run("INSERT INTO card_invoices (card_id, month_year, status, paid_amount, payment_date) VALUES (?, ?, ?, ?, ?)", [cardId, mesAno, invStatus, valor, data_pagamento]);
      }
      return res.json({ success: true });
    }

    // Check if we are doing a full edit or just a status change
    if (nome !== undefined && vencimento !== undefined) {
      await db.run(
        'UPDATE despesas SET nome = ?, valor = ?, vencimento = ?, categoria = ?, forma_pagamento = ? WHERE id = ?',
        [nome, valor, vencimento, categoria, forma_pagamento, req.params.id]
      );
    } else {
      if (status === 'pendente') {
        await db.run('DELETE FROM pagamentos_despesa WHERE despesa_id = ?', [req.params.id]);
      }
      await db.run(
        'UPDATE despesas SET status = ?, valor = ?, data_pagamento = ? WHERE id = ?',
        [status, valor, data_pagamento, req.params.id]
      );
    }
    
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao atualizar despesa' });
  }
});

app.delete('/api/despesas/:id', async (req, res) => {
  try {
    const db = await openDb();
    await db.run('DELETE FROM despesas WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/despesas/:id/pagamentos', async (req, res) => {
  try {
    const { valor, data_pagamento } = req.body;
    const db = await openDb();
    const despesaId = req.params.id;

    if (String(despesaId).startsWith('fatura-')) {
       return res.status(400).json({ error: 'Pagamento parcial de fatura ainda não suportado' });
    }
    
    // Insere o pagamento
    await db.run('INSERT INTO pagamentos_despesa (despesa_id, valor, data_pagamento) VALUES (?, ?, ?)', [despesaId, valor, data_pagamento]);
    
    // Checa o total pago
    const row = await db.get('SELECT d.valor as total, IFNULL(SUM(p.valor), 0) as pago FROM despesas d LEFT JOIN pagamentos_despesa p ON d.id = p.despesa_id WHERE d.id = ?', [despesaId]);
    
    let novoStatus = 'pendente';
    if (row.pago >= row.total) novoStatus = 'pago';
    else if (row.pago > 0) novoStatus = 'parcial';
    
    // Atualiza status da despesa
    await db.run('UPDATE despesas SET status = ?, data_pagamento = ? WHERE id = ?', [novoStatus, data_pagamento, despesaId]);
    
    res.json({ success: true, status: novoStatus, valor_pago: row.pago });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao registrar pagamento parcial' });
  }
});

app.get('/api/despesas/:id/pagamentos', async (req, res) => {
  try {
    const db = await openDb();
    const pagamentos = await db.all('SELECT * FROM pagamentos_despesa WHERE despesa_id = ? ORDER BY data_pagamento DESC', [req.params.id]);
    res.json(pagamentos);
  } catch (error) {
    res.status(500).json({ error: 'Erro ao buscar pagamentos' });
  }
});

app.delete('/api/despesas/pagamentos/:id', async (req, res) => {
  try {
    const db = await openDb();
    const pagamentoId = req.params.id;
    const pag = await db.get('SELECT despesa_id FROM pagamentos_despesa WHERE id = ?', [pagamentoId]);
    
    if (pag) {
      await db.run('DELETE FROM pagamentos_despesa WHERE id = ?', [pagamentoId]);
      
      const row = await db.get('SELECT d.valor as total, IFNULL(SUM(p.valor), 0) as pago FROM despesas d LEFT JOIN pagamentos_despesa p ON d.id = p.despesa_id WHERE d.id = ?', [pag.despesa_id]);
      let novoStatus = 'pendente';
      if (row.pago >= row.total) novoStatus = 'pago';
      else if (row.pago > 0) novoStatus = 'parcial';
      
      await db.run('UPDATE despesas SET status = ? WHERE id = ?', [novoStatus, pag.despesa_id]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao deletar pagamento' });
  }
});

// ==========================================
// RECEITAS E UBER
// ==========================================
app.get('/api/receitas/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    await projectFixedIncomesForMonth(mesAno);
    const receitasManuais = await db.all("SELECT * FROM receitas WHERE status != 'excluido' AND data LIKE ? ORDER BY data DESC", [`${mesAno}%`]);
    
    // Obter o total do Uber pro mes
    const uberRow = await db.get("SELECT SUM(lucro_liquido) as total FROM uber_logs WHERE mes_referencia = ?", [mesAno]);
    const uberTotal = uberRow.total || 0;

    res.json({
      receitas: receitasManuais,
      uber_total: uberTotal
    });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/receitas', async (req, res) => {
  try {
    const { nome, valor, data, status = 'recebido', responsavel = 'Davi' } = req.body;
    const db = await openDb();
    await db.run('INSERT INTO receitas (nome, valor, data, status, responsavel) VALUES (?, ?, ?, ?, ?)', [nome, valor, data, status, responsavel]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.put('/api/receitas/:id', async (req, res) => {
  try {
    const { nome, valor, data, responsavel = 'Davi' } = req.body;
    const db = await openDb();
    await db.run('UPDATE receitas SET nome = ?, valor = ?, data = ?, responsavel = ? WHERE id = ?', [nome, valor, data, responsavel, req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.delete('/api/receitas/:id', async (req, res) => {
  try {
    const db = await openDb();
    const rec = await db.get('SELECT fixa_id FROM receitas WHERE id = ?', [req.params.id]);
    if (rec && rec.fixa_id) {
      await db.run("UPDATE receitas SET status = 'excluido' WHERE id = ?", [req.params.id]);
    } else {
      await db.run('DELETE FROM receitas WHERE id = ?', [req.params.id]);
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

// ==========================================
// RECEITAS FIXAS
// ==========================================
app.get('/api/receitas_fixas', async (req, res) => {
  try {
    const db = await openDb();
    const fixas = await db.all('SELECT * FROM receitas_fixas ORDER BY dia_recebimento ASC');
    res.json(fixas);
  } catch (error) {
    res.status(500).json({ error: 'Erro ao buscar receitas fixas' });
  }
});

app.post('/api/receitas_fixas', async (req, res) => {
  try {
    const { nome, valor, dia_recebimento = 5, responsavel = 'Larissa', mes_inicio = null } = req.body;
    const db = await openDb();
    await db.run(
      'INSERT INTO receitas_fixas (nome, valor, dia_recebimento, responsavel, mes_inicio) VALUES (?, ?, ?, ?, ?)',
      [nome, Number(valor), Number(dia_recebimento) || 5, responsavel, mes_inicio || null]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao criar receita fixa' });
  }
});

app.put('/api/receitas_fixas/:id', async (req, res) => {
  try {
    const { nome, valor, dia_recebimento = 5, responsavel = 'Larissa', mes_inicio = null, mes_atual = null } = req.body;
    const db = await openDb();
    await db.run(
      'UPDATE receitas_fixas SET nome = ?, valor = ?, dia_recebimento = ?, responsavel = ?, mes_inicio = ? WHERE id = ?',
      [nome, Number(valor), Number(dia_recebimento) || 5, responsavel, mes_inicio || null, req.params.id]
    );

    const refMonth = mes_atual || mes_inicio || new Date().toISOString().substring(0, 7);
    const geradas = await db.all(
      "SELECT id, mes_referencia FROM receitas WHERE fixa_id = ? AND status != 'excluido' AND mes_referencia >= ?",
      [req.params.id, refMonth]
    );
    for (const g of geradas) {
      const [ano, mes] = g.mes_referencia.split('-').map(Number);
      const ultimoDiaMes = new Date(ano, mes, 0).getDate();
      const diaValido = Math.min(Math.max(1, Number(dia_recebimento) || 5), ultimoDiaMes);
      const novaData = `${g.mes_referencia}-${String(diaValido).padStart(2, '0')}`;
      await db.run(
        'UPDATE receitas SET nome = ?, valor = ?, data = ?, responsavel = ? WHERE id = ?',
        [nome, Number(valor), novaData, responsavel, g.id]
      );
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao atualizar receita fixa' });
  }
});

app.delete('/api/receitas_fixas/:id', async (req, res) => {
  try {
    const db = await openDb();
    const fromMonth = req.query.from_month || new Date().toISOString().substring(0, 7);
    await db.run('DELETE FROM receitas WHERE fixa_id = ? AND mes_referencia >= ?', [req.params.id, fromMonth]);
    await db.run('DELETE FROM receitas_fixas WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao excluir receita fixa' });
  }
});

// Uber Logs CRUD
app.get('/api/uber_logs', async (req, res) => {
  try {
    const { mes_ano, start, end } = req.query;
    const db = await openDb();
    let logs = [];
    
    if (start && end) {
      logs = await db.all("SELECT * FROM uber_logs WHERE data >= ? AND data <= ? ORDER BY data DESC", [start, end]);
    } else if (mes_ano) {
      logs = await db.all("SELECT * FROM uber_logs WHERE mes_referencia = ? ORDER BY data DESC", [mes_ano]);
    } else {
      logs = await db.all("SELECT * FROM uber_logs ORDER BY data DESC");
    }
    
    res.json(logs);
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/uber_logs', async (req, res) => {
  try {
    const { data, aplicativo, corridas, km, km_inicial, km_final, tempo_online, valor_bruto, combustivel, manutencao, bonus, gorjeta, mes_referencia } = req.body;
    // Cálculo do Lucro Líquido no Backend
    const bruto = parseFloat(valor_bruto) || 0;
    const bns = parseFloat(bonus) || 0;
    const grj = parseFloat(gorjeta) || 0;
    const comb = parseFloat(combustivel) || 0;
    const manu = parseFloat(manutencao) || 0;
    
    const kmIni = parseFloat(km_inicial) || 0;
    const kmFin = parseFloat(km_final) || 0;
    const finalKmCalculated = (km !== undefined && km !== '') ? parseFloat(km) : (kmFin >= kmIni && kmFin > 0 ? kmFin - kmIni : 0);
    
    const lucro_liquido = (bruto + bns + grj) - (comb + manu);

    const db = await openDb();
    const result = await db.run(
      'INSERT INTO uber_logs (data, aplicativo, corridas, km, km_inicial, km_final, tempo_online, valor_bruto, combustivel, manutencao, bonus, gorjeta, lucro_liquido, mes_referencia) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [data, aplicativo, corridas, finalKmCalculated, kmIni, kmFin, tempo_online, bruto, comb, manu, bns, grj, lucro_liquido, mes_referencia || null]
    );
    const created = await db.get('SELECT * FROM uber_logs WHERE id = ?', [result.lastID]);
    res.json({ success: true, id: result.lastID, lucro_liquido, log: created });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.put('/api/uber_logs/:id', async (req, res) => {
  try {
    const { data, aplicativo, corridas, km, km_inicial, km_final, tempo_online, valor_bruto, combustivel, manutencao, bonus, gorjeta, mes_referencia } = req.body;
    
    const bruto = parseFloat(valor_bruto) || 0;
    const bns = parseFloat(bonus) || 0;
    const grj = parseFloat(gorjeta) || 0;
    const comb = parseFloat(combustivel) || 0;
    const manu = parseFloat(manutencao) || 0;

    const kmIni = parseFloat(km_inicial) || 0;
    const kmFin = parseFloat(km_final) || 0;
    const finalKmCalculated = (km !== undefined && km !== '') ? parseFloat(km) : (kmFin >= kmIni && kmFin > 0 ? kmFin - kmIni : 0);
    
    const lucro_liquido = (bruto + bns + grj) - (comb + manu);

    const db = await openDb();
    await db.run(
      'UPDATE uber_logs SET data = ?, aplicativo = ?, corridas = ?, km = ?, km_inicial = ?, km_final = ?, tempo_online = ?, valor_bruto = ?, combustivel = ?, manutencao = ?, bonus = ?, gorjeta = ?, lucro_liquido = ?, mes_referencia = ? WHERE id = ?',
      [data, aplicativo, corridas, finalKmCalculated, kmIni, kmFin, tempo_online, bruto, comb, manu, bns, grj, lucro_liquido, mes_referencia || null, req.params.id]
    );
    const updated = await db.get('SELECT * FROM uber_logs WHERE id = ?', [req.params.id]);
    res.json({ success: true, id: Number(req.params.id), lucro_liquido, log: updated });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao editar jornada' });
  }
});

app.delete('/api/uber_logs/:id', async (req, res) => {
  try {
    const db = await openDb();
    await db.run('DELETE FROM uber_logs WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro ao excluir jornada' });
  }
});

// ==========================================
// CONTAS FIXAS
// ==========================================
app.get('/api/contas_fixas', async (req, res) => {
  try {
    const db = await openDb();
    const fixas = await db.all("SELECT * FROM contas_fixas ORDER BY dia_vencimento ASC");
    res.json(fixas);
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/contas_fixas', async (req, res) => {
  try {
    const { nome, valor_estimado, dia_vencimento, tipo_valor = 'FIXO', parcelas_totais = null, mes_inicio = null, categoria = 'Outros', valor_entrada = 0 } = req.body;
    const db = await openDb();
    const result = await db.run(
      'INSERT INTO contas_fixas (nome, valor_estimado, dia_vencimento, tipo_valor, parcelas_totais, mes_inicio, categoria) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [nome, valor_estimado, dia_vencimento, tipo_valor, parcelas_totais, mes_inicio, categoria]
    );
    const fixaId = result.lastID;

    if (Number(valor_entrada) > 0) {
      const date = new Date();
      const vencimento = date.toISOString().split('T')[0];
      const mesReferencia = vencimento.substring(0, 7);

      await db.run(
        'INSERT INTO despesas (nome, valor, vencimento, categoria, status, forma_pagamento, fixa_id, mes_referencia, data_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [`${nome} (Entrada)`, Number(valor_entrada), vencimento, categoria, 'pago', 'Dinheiro', fixaId, mesReferencia, vencimento]
      );
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.put('/api/contas_fixas/:id', async (req, res) => {
  try {
    const { nome, valor_estimado, dia_vencimento, tipo_valor, parcelas_totais = null, mes_inicio = null, categoria = 'Outros' } = req.body;
    const db = await openDb();
    await db.run(
      'UPDATE contas_fixas SET nome = ?, valor_estimado = ?, dia_vencimento = ?, tipo_valor = ?, parcelas_totais = ?, mes_inicio = ?, categoria = ? WHERE id = ?',
      [nome, valor_estimado, dia_vencimento, tipo_valor, parcelas_totais, mes_inicio, categoria, req.params.id]
    );
    
    // Atualiza também as despesas vinculadas a essa conta fixa que ainda estão pendentes
    await db.run(
      "UPDATE despesas SET categoria = ?, valor = ? WHERE fixa_id = ? AND status = 'pendente'",
      [categoria, valor_estimado, req.params.id]
    );

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.delete('/api/contas_fixas/:id', async (req, res) => {
  try {
    const db = await openDb();
    await db.run("DELETE FROM despesas WHERE fixa_id = ? AND status = 'pendente'", [req.params.id]);
    await db.run('DELETE FROM contas_fixas WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

// ==========================================
// CARTÕES DE CRÉDITO
// ==========================================

// Removido getInvoiceMonth redundante

app.get('/api/cards', async (req, res) => {
  try {
    const db = await openDb();
    const cards = await db.all("SELECT * FROM credit_cards");
    
    // Calcular limite utilizado para cada cartão
    for (let card of cards) {
      const purchases = await db.all("SELECT * FROM card_purchases WHERE card_id = ?", [card.id]);
      const invoices = await db.all("SELECT month_year, status FROM card_invoices WHERE card_id = ?", [card.id]);
      const paidInvoices = new Set(invoices.filter(i => i.status === 'paga').map(i => i.month_year));
      
      let usedLimit = 0;
      purchases.forEach(p => {
        const valorParcela = p.amount / p.installments;
        for (let i = 0; i < p.installments; i++) {
          const invMonth = getInvoiceMonth(p.purchase_date, i, card.closing_day, card.due_day);
          if (!paidInvoices.has(invMonth)) {
            usedLimit += valorParcela;
          }
        }
      });
      card.used_limit = usedLimit;
    }
    
    res.json(cards);
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.post('/api/cards', async (req, res) => {
  try {
    const db = await openDb();
    const { name, limit_amount, closing_day, due_day, color } = req.body;
    await db.run(
      "INSERT INTO credit_cards (name, limit_amount, closing_day, due_day, color) VALUES (?, ?, ?, ?, ?)",
      [name, limit_amount, closing_day, due_day, color || '#C87941']
    );
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.put('/api/cards/:id', async (req, res) => {
  try {
    const db = await openDb();
    const { name, limit_amount, closing_day, due_day, color } = req.body;
    await db.run(
      "UPDATE credit_cards SET name=?, limit_amount=?, closing_day=?, due_day=?, color=? WHERE id=?",
      [name, limit_amount, closing_day, due_day, color, req.params.id]
    );
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.delete('/api/cards/:id', async (req, res) => {
  try {
    const db = await openDb();
    await db.run("DELETE FROM credit_cards WHERE id=?", [req.params.id]);
    await db.run("DELETE FROM card_purchases WHERE card_id=?", [req.params.id]);
    await db.run("DELETE FROM card_invoices WHERE card_id=?", [req.params.id]);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.get('/api/cards/:id/invoice/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const cardId = req.params.id;
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    
    const card = await db.get("SELECT * FROM credit_cards WHERE id = ?", [cardId]);
    if (!card) return res.status(404).json({ error: 'Card not found' });

    const purchases = await db.all("SELECT * FROM card_purchases WHERE card_id = ?", [cardId]);
    
    let totalInvoice = 0;
    const invoiceItems = [];

    purchases.forEach(p => {
      const valorParcela = p.amount / p.installments;
      for (let i = 0; i < p.installments; i++) {
        const invMonth = getInvoiceMonth(p.purchase_date, i, card.closing_day, card.due_day);
        if (invMonth === mesAno) {
          totalInvoice += valorParcela;
          invoiceItems.push({
            id: p.id,
            description: p.description,
            purchase_date: p.purchase_date,
            installment_amount: valorParcela,
            current_installment: i + 1,
            total_installments: p.installments
          });
        }
      }
    });
    const invoiceRecord = await db.get("SELECT * FROM card_invoices WHERE card_id = ? AND month_year = ?", [card.id, mesAno]);
    const statusFatura = invoiceRecord?.status === 'paga' ? 'pago' : 'pendente';
    const dataPagamentoFatura = invoiceRecord?.payment_date || null;

    res.json({
      card,
      total: totalInvoice,
      status: statusFatura,
      payment_date: dataPagamentoFatura,
      items: invoiceItems
    });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.get('/api/cards/total_next_month/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    const [y, m] = mesAno.split('-').map(Number);
    let targetM = m + 1;
    let targetY = y;
    if (targetM > 12) { targetM -= 12; targetY += 1; }
    const targetMesAno = `${targetY}-${String(targetM).padStart(2, '0')}`;
    
    const cards = await db.all("SELECT * FROM credit_cards");
    let totalAllCards = 0;
    
    for (let card of cards) {
      const purchases = await db.all("SELECT * FROM card_purchases WHERE card_id = ?", [card.id]);
      purchases.forEach(p => {
        const valorParcela = p.amount / p.installments;
        for (let j = 0; j < p.installments; j++) {
          if (getInvoiceMonth(p.purchase_date, j, card.closing_day, card.due_day) === targetMesAno) {
            totalAllCards += valorParcela;
          }
        }
      });
    }
    
    res.json({ target_month: targetMesAno, total: totalAllCards });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.get('/api/cards/:id/projection/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const cardId = req.params.id;
    const mesAno = req.params.mes_ano;
    if (!isValidMesAno(mesAno)) return res.status(400).json({ error: 'Mês inválido' });
    const [currY, currM] = mesAno.split('-').map(Number);
    const result = [];
    
    const card = await db.get("SELECT * FROM credit_cards WHERE id = ?", [cardId]);
    if (!card) return res.status(404).json({ error: 'Not found' });
    
    const purchases = await db.all("SELECT * FROM card_purchases WHERE card_id = ?", [cardId]);
    
    for (let i = 0; i < 6; i++) {
      let targetM = currM + i;
      let targetY = currY;
      if (targetM > 12) { targetM -= 12; targetY += 1; }
      const targetMesAno = `${targetY}-${String(targetM).padStart(2, '0')}`;
      
      let totalInvoice = 0;
      purchases.forEach(p => {
        const valorParcela = p.amount / p.installments;
        for (let j = 0; j < p.installments; j++) {
          if (getInvoiceMonth(p.purchase_date, j, card.closing_day, card.due_day) === targetMesAno) {
            totalInvoice += valorParcela;
          }
        }
      });
      result.push({ month: targetMesAno, total: totalInvoice });
    }
    res.json(result);
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.post('/api/cards/:id/purchases', async (req, res) => {
  try {
    const cardId = req.params.id;
    const { description, amount, purchase_date, installments } = req.body;
    const db = await openDb();
    await db.run(
      'INSERT INTO card_purchases (card_id, description, amount, purchase_date, installments) VALUES (?, ?, ?, ?, ?)',
      [cardId, description, amount, purchase_date, installments]
    );
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.put('/api/cards/purchases/:id', async (req, res) => {
  try {
    const { description, amount, purchase_date, installments } = req.body;
    const db = await openDb();
    await db.run(
      'UPDATE card_purchases SET description = ?, amount = ?, purchase_date = ?, installments = ? WHERE id = ?',
      [description, amount, purchase_date, installments, req.params.id]
    );
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.delete('/api/cards/purchases/:id', async (req, res) => {
  try {
    const db = await openDb();
    await db.run('DELETE FROM card_purchases WHERE id = ?', [req.params.id]);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro ao excluir compra' }); }
});

// ==========================================
// DÍVIDAS E CONFIGURAÇÕES
// ==========================================
app.get('/api/debts', async (req, res) => {
  try {
    const db = await openDb();
    const debts = await db.all("SELECT * FROM debts ORDER BY status DESC, due_date ASC");
    res.json(debts);
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.post('/api/debts', async (req, res) => {
  try {
    const { name, total_amount, due_date } = req.body;
    const db = await openDb();
    await db.run('INSERT INTO debts (name, total_amount, due_date) VALUES (?, ?, ?)', [name, total_amount, due_date]);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.put('/api/debts/:id/pay', async (req, res) => {
  try {
    const { amount } = req.body;
    const db = await openDb();
    const debt = await db.get("SELECT * FROM debts WHERE id = ?", [req.params.id]);
    const newPaid = debt.paid_amount + parseFloat(amount);
    const status = newPaid >= debt.total_amount ? 'paid' : 'open';
    await db.run('UPDATE debts SET paid_amount = ?, status = ? WHERE id = ?', [newPaid, status, req.params.id]);
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.get('/api/settings', async (req, res) => {
  try {
    const db = await openDb();
    // Protege metadados internos de sincronização (sync_seq, sync_ultima_maquina, sync_ultimo_envio)
    const rows = await db.all("SELECT * FROM settings WHERE key NOT LIKE 'sync_%'");
    const settings = {};
    rows.forEach((r) => (settings[r.key] = r.value));
    res.json(settings);
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

app.post('/api/settings', async (req, res) => {
  try {
    const { key, value } = req.body;
    if (typeof key !== 'string' || !key.trim() || key.startsWith('sync_')) {
      return res.status(400).json({ error: 'Chave de configuração inválida ou reservada' });
    }
    const db = await openDb();
    await db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      [key, value]
    );
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: 'Erro' }); }
});

// ==========================================
// METAS MENSAIS (HISTÓRICO)
// ==========================================
app.get('/api/monthly_goals/:mes_ano', async (req, res) => {
  try {
    const db = await openDb();
    const goal = await db.get('SELECT * FROM monthly_goals WHERE mes_ano = ?', [req.params.mes_ano]);
    res.json(goal || {});
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

app.post('/api/monthly_goals/:mes_ano', async (req, res) => {
  try {
    const { meta_pessoal, meta_uber } = req.body;
    const db = await openDb();
    await db.run(
      'INSERT INTO monthly_goals (mes_ano, meta_pessoal, meta_uber) VALUES (?, ?, ?) ON CONFLICT(mes_ano) DO UPDATE SET meta_pessoal = excluded.meta_pessoal, meta_uber = excluded.meta_uber',
      [req.params.mes_ano, meta_pessoal, meta_uber]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

// ==========================================
// SAÚDE, SINCRONIZAÇÃO E ENCERRAMENTO LIMPO
// ==========================================
app.get('/saude', (req, res) => {
  res.json({
    ok: true,
    modo: runtimeConfig.modo,
    pid: process.pid,
    sync: syncManager ? syncManager.getStatus() : null,
  });
});

app.get('/api/sync/status', (req, res) => {
  if (!syncManager) {
    return res.json({
      estado: runtimeConfig.modo === 'prod' ? 'SINCRONIZADO' : 'MODO_DEV',
      modo: runtimeConfig.modo,
      sync_seq: 0,
      ultima_maquina: runtimeConfig.hostname,
      ultimo_envio: null,
      ultimo_erro: null,
      pendente: false,
      em_andamento: false,
    });
  }
  res.json(syncManager.getStatus());
});

app.post('/api/sync/agora', async (req, res) => {
  try {
    if (!syncManager) {
      return res.status(503).json({ ok: false, erro: 'SyncManager não inicializado' });
    }
    const result = await syncManager.sincronizarAgora({ forcar: true });
    res.json(result);
  } catch (error) {
    res.status(500).json({ ok: false, erro: error?.message || 'Erro ao sincronizar' });
  }
});

async function executarEncerramentoLimpo() {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    if (unsubscribeDbWrite) {
      unsubscribeDbWrite();
      unsubscribeDbWrite = null;
    }
    let syncSummary = null;
    if (syncManager) {
      syncSummary = await syncManager.encerrarComSyncFinal();
    }
    await closeDb();
    return syncSummary;
  })();
  return shutdownPromise;
}

function finalizarProcessoAposResposta(res, { exitOnClose = true } = {}) {
  const finish = () => {
    setTimeout(() => {
      if (httpServer) {
        httpServer.close(() => {
          if (exitOnClose) process.exit(0);
        });
        setTimeout(() => {
          if (exitOnClose) process.exit(0);
        }, 500).unref();
      } else if (exitOnClose) {
        process.exit(0);
      }
    }, 80);
  };
  res.once('finish', finish);
}

// Endpoint chamado pelo Launcher ao fechar a janela do navegador (protegido por X-Launcher-Token)
app.post('/sistema/encerrar', async (req, res) => {
  const tokenRecebido = String(req.get('X-Launcher-Token') || '');
  if (!timingSafeTokenEquals(tokenRecebido, runtimeConfig.launcherToken)) {
    return res.status(403).json({ ok: false, erro: 'Token do launcher inválido' });
  }

  try {
    const summary = await executarEncerramentoLimpo();
    finalizarProcessoAposResposta(res, { exitOnClose: runtimeConfig.exitOnShutdown !== false });
    res.json({ ok: true, encerrando: true, summary });
  } catch (error) {
    res.status(500).json({ ok: false, erro: error?.message || 'Erro ao encerrar' });
  }
});

// Endpoint chamado pelo botão "Sair" dentro da interface web (restrito a loopback local)
app.post('/api/sistema/sair', async (req, res) => {
  const remote = req.socket?.remoteAddress || '';
  if (!isLoopbackAddress(remote) || req.get('X-PRO-Finances-Action') !== 'exit') {
    return res.status(403).json({ ok: false, erro: 'Acesso não autorizado' });
  }

  try {
    const summary = await executarEncerramentoLimpo();
    finalizarProcessoAposResposta(res, { exitOnClose: runtimeConfig.exitOnShutdown !== false });
    res.json({ ok: true, encerrando: true, summary });
  } catch (error) {
    res.status(500).json({ ok: false, erro: error?.message || 'Erro ao encerrar' });
  }
});

// ==========================================
// FRONTEND ESTÁTICO DE PRODUÇÃO (dist/)
// ==========================================
const distDir = path.join(runtimeConfig.projectRoot, 'dist');
const distIndexHtml = path.join(distDir, 'index.html');
if (fs.existsSync(distIndexHtml)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (
      req.method !== 'GET' ||
      req.path.startsWith('/api/') ||
      req.path === '/saude' ||
      req.path.startsWith('/sistema/')
    ) {
      return next();
    }
    return res.sendFile(distIndexHtml);
  });
}

export async function startServer(overrides = {}) {
  shutdownPromise = null;
  runtimeConfig = {
    ...getRuntimeConfig(overrides),
    exitOnShutdown: overrides.exitOnShutdown !== undefined ? overrides.exitOnShutdown : true,
  };
  ensureLocalDirectories(runtimeConfig);

  const { applied } = await setupDb(runtimeConfig.localDbPath, overrides.migrationsDir);
  console.log(
    `[PRO Finances] SQLite local pronto (${runtimeConfig.modo.toUpperCase()}): ${runtimeConfig.localDbPath}` +
      (applied.length ? ` | Migrações aplicadas: ${applied.join(', ')}` : '')
  );

  syncManager = new SyncManager({
    config: runtimeConfig,
    getDb: () => openDb(runtimeConfig.localDbPath),
    writeInternalSetting,
    debounceMs: overrides.debounceMs,
    retryMs: overrides.retryMs,
    heartbeatMs: overrides.heartbeatMs,
  });
  await syncManager.iniciar();

  if (unsubscribeDbWrite) unsubscribeDbWrite();
  unsubscribeDbWrite = onDbWrite(() => {
    syncManager?.markDirty();
  });

  // Se novas migrações evoluíram o banco em prod, agenda sincronização do schema atualizado
  if (runtimeConfig.modo === 'prod' && applied.length > 0) {
    syncManager.markDirty();
  }

  return new Promise((resolve, reject) => {
    const server = app.listen(runtimeConfig.port, runtimeConfig.host, () => {
      httpServer = server;
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : runtimeConfig.port;
      console.log(`[PRO Finances] Servidor rodando em http://${runtimeConfig.host}:${boundPort}`);
      resolve({ app, server, port: boundPort, config: runtimeConfig, syncManager });
    });
    server.on('error', reject);
  });
}

export async function stopServerForTests() {
  await executarEncerramentoLimpo();
  if (httpServer) {
    const srv = httpServer;
    httpServer = null;
    await new Promise((resolve) => srv.close(() => resolve()));
  }
  syncManager = null;
  shutdownPromise = null;
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  const handleSignal = async (sig) => {
    console.log(`[PRO Finances] Recebido sinal ${sig}, encerrando limpo...`);
    try {
      await executarEncerramentoLimpo();
    } catch (err) {
      console.error('[PRO Finances] Erro durante encerramento:', err);
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => handleSignal('SIGINT'));
  process.on('SIGTERM', () => handleSignal('SIGTERM'));

  startServer().catch((err) => {
    console.error('[PRO Finances] Falha fatal ao iniciar servidor:', err);
    process.exit(1);
  });
}
