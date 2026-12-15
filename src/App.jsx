import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Wallet, LayoutDashboard, Car, AlertTriangle, Settings, Calendar, 
  ChevronDown, ChevronLeft, ChevronRight, Bell, CheckCircle, Trash2, List, TrendingUp, TrendingDown, Edit3, X, ArrowRightLeft, CreditCard, Trophy, LogOut, Search, FileText, Eye, EyeOff, RefreshCw, UploadCloud
} from 'lucide-react';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import 'chart.js/auto';
import UberHub from './components/UberHub';
import CardsHub from './components/CardsHub';
import ReportsHub from './components/ReportsHub';

export default function App() {
  const [currentPage, setCurrentPage] = useState(() => localStorage.getItem('profinances_currentPage') || 'dashboard');
  const [isCensored, setIsCensored] = useState(() => JSON.parse(localStorage.getItem('profinances_isCensored') || 'false'));
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => JSON.parse(localStorage.getItem('profinances_sidebarCollapsed') || 'false'));
  const [syncStatus, setSyncStatus] = useState({
    estado: 'SINCRONIZADO',
    modo: 'prod',
    sync_seq: 0,
    ultima_maquina: '',
    ultimo_envio: null,
    ultimo_erro: null,
    pendente: false,
    em_andamento: false
  });
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [isSyncPopoverOpen, setIsSyncPopoverOpen] = useState(false);
  const syncPopoverRef = useRef(null);
  const [isExiting, setIsExiting] = useState(false);

  useEffect(() => {
    if (!isSyncPopoverOpen) return;
    const handleOutsideClick = (event) => {
      if (syncPopoverRef.current && !syncPopoverRef.current.contains(event.target)) {
        setIsSyncPopoverOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setIsSyncPopoverOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSyncPopoverOpen]);

  useEffect(() => {
    localStorage.setItem('profinances_currentPage', currentPage);
  }, [currentPage]);
  
  useEffect(() => {
    localStorage.setItem('profinances_isCensored', JSON.stringify(isCensored));
  }, [isCensored]);

  useEffect(() => {
    localStorage.setItem('profinances_sidebarCollapsed', JSON.stringify(isSidebarCollapsed));
  }, [isSidebarCollapsed]);

  const fetchSyncStatus = () => {
    fetch('/api/sync/status')
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data && data.estado) setSyncStatus(data);
      })
      .catch(() => {});
  };

  useEffect(() => {
    fetchSyncStatus();
    const interval = setInterval(fetchSyncStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleManualSync = async () => {
    if (isManualSyncing || syncStatus.modo === 'dev') return;
    setIsManualSyncing(true);
    try {
      const res = await fetch('/api/sync/agora', { method: 'POST' });
      const data = await res.json();
      if (data?.status) setSyncStatus(data.status);
      if (data?.ok) {
        showToast(data.enviado ? 'Sincronizado com o Google Drive!' : 'Banco já está sincronizado.');
      } else {
        showToast(`Pendente de envio: ${data?.erro || 'verifique o Google Drive'}`);
      }
    } catch {
      showToast('Falha ao conectar com o servidor local.');
    } finally {
      setIsManualSyncing(false);
    }
  };

  const handleConfirmExit = async () => {
    if (isExiting) return;
    setIsExiting(true);
    try {
      await fetch('/api/sistema/sair', {
        method: 'POST',
        headers: { 'X-PRO-Finances-Action': 'exit' }
      });
    } catch {
      // Fallback quando aberto fora do launcher
    } finally {
      setIsExitModalOpen(false);
      window.close();
      setIsExiting(false);
    }
  };
  
  // Filtro de Mês Global
  const isValidMonthStr = (val) => typeof val === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(val);
  const today = new Date();
  const [filterMonth, setFilterMonth] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`); 

  // Estado dos Dados
  const [dashboard, setDashboard] = useState({ comprometido: 0, realizado: 0, sobras: 0, receitasRecebidas: 0, despesasPagas: 0 });
  const [despesas, setDespesas] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [globalPending, setGlobalPending] = useState([]);
  const [cards, setCards] = useState([]);
  const [selectedPayables, setSelectedPayables] = useState([]);
  const [deleteReceitaId, setDeleteReceitaId] = useState(null);
  const [receitas, setReceitas] = useState({ receitas: [], uber_total: 0 });
  const [contasFixas, setContasFixas] = useState([]);
  const [receitasFixas, setReceitasFixas] = useState([]);
  const [editingReceitaFixaId, setEditingReceitaFixaId] = useState(null);
  const [receitaFixaForm, setReceitaFixaForm] = useState({
    nome: '',
    valor: '',
    dia_recebimento: '5',
    responsavel: 'Larissa',
    mes_inicio: filterMonth
  });
  const [reliefDataState, setReliefDataState] = useState({ labels: [], data: [] });
  const [settings, setSettings] = useState({
    meta_faturamento_pessoal: '5000', meta_mes_uber: '2500', meta_hora_uber: '35', meta_km_uber: '2', jornada_semanal_uber: '5', km_troca_oleo: '0', responsaveis: 'Davi, Larissa', categorias_despesas: 'Moradia, Alimentação, Carro, Educação, Lazer, Outros'
  });
  
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState('geral');
  const [toast, setToast] = useState(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [dismissedNotifs, setDismissedNotifs] = useState(() => JSON.parse(localStorage.getItem('dismissedNotifs') || '[]'));

  const handleDismissNotif = (id, e) => {
    if (e) {
      e.stopPropagation(); // Evita acionar a action da notificação se clicar no X
    }
    const newD = [...dismissedNotifs, id];
    setDismissedNotifs(newD);
    localStorage.setItem('dismissedNotifs', JSON.stringify(newD));
  };

  const handleDismissAllNotifs = () => {
    // Para limpar todas, pegamos as atuais (que já excluem as dismissed, mas vamos somar tudo na key de ignoradas para manter histórico seguro)
    // Para simplificar, vou dar setDismissedNotifs pra incluir as da view atual
    setDismissedNotifs(prev => {
       const currIds = document.querySelectorAll('[data-notif-id]'); // hackzinho limpo não precisamos
       return prev;
    });
  }; // vou implementar melhor ali embaixo no jsx
  
  const showToast = (message) => {
    setToast(message);
    setTimeout(() => setToast(null), 3000);
  };
  
  // Modais Customizados
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [despesaToPay, setDespesaToPay] = useState(null);
  const [payForm, setPayForm] = useState({ valor: '', data_pagamento: '' });
  const [isUnpayModalOpen, setIsUnpayModalOpen] = useState(false);
  const [despesaToUnpay, setDespesaToUnpay] = useState(null);

  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [despesaHistory, setDespesaHistory] = useState(null);
  const [pagamentosHistory, setPagamentosHistory] = useState([]);

  const [isNewReceitaModal, setIsNewReceitaModal] = useState(false);
  const [newReceitaForm, setNewReceitaForm] = useState({ nome: '', valor: '', data: new Date().toISOString().split('T')[0] });

  const [isNewDespesaModal, setIsNewDespesaModal] = useState(false);
  const [newDespesaForm, setNewDespesaForm] = useState({ nome: '', valor: '', vencimento: new Date().toISOString().split('T')[0], categoria: 'Outros', forma_pagamento: 'Dinheiro', ja_paga: false });

  const [isNewFixaModal, setIsNewFixaModal] = useState(false);
  const [newFixaForm, setNewFixaForm] = useState({ nome: '', valor_estimado: '', dia_vencimento: '', tipo_valor: 'FIXO' });
  // Computed default category based on settings
  const defaultCategoria = settings.categorias_despesas ? settings.categorias_despesas.split(',')[0].trim() : 'Outros';

  const [monthlyGoal, setMonthlyGoal] = useState({});
  const [isEditGoalModalOpen, setIsEditGoalModalOpen] = useState(false);
  const [editGoalValue, setEditGoalValue] = useState('');

  const [isDeleteFixaModalOpen, setIsDeleteFixaModalOpen] = useState(false);
  const [fixaToDelete, setFixaToDelete] = useState(null);
  const [isExitModalOpen, setIsExitModalOpen] = useState(false);

  const fetchData = () => {
    if (!isValidMonthStr(filterMonth)) return;

    fetch(`/api/dashboard/${filterMonth}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (data && !data.error) setDashboard(data); })
      .catch(console.error);

    fetch(`/api/despesas/${filterMonth}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!Array.isArray(data)) return;
        const sorted = [...data].sort((a, b) => {
          const statusA = a.status === 'parcial' ? 'pendente' : a.status;
          const statusB = b.status === 'parcial' ? 'pendente' : b.status;
          
          if (statusA !== statusB) return statusA === 'pendente' ? -1 : 1;
          if (statusA === 'pendente') return String(a.vencimento || '').localeCompare(String(b.vencimento || ''));
          
          const dateA = a.data_pagamento || '1970-01-01T00:00:00';
          const dateB = b.data_pagamento || '1970-01-01T00:00:00';
          const cmp = String(dateB).localeCompare(String(dateA));
          if (cmp !== 0) return cmp;
          return String(b.id).localeCompare(String(a.id));
        });
        setDespesas(sorted);
      })
      .catch(console.error);

    fetch(`/api/pending_all`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (Array.isArray(data)) setGlobalPending(data);
      })
      .catch(console.error);

    fetch(`/api/receitas/${filterMonth}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data && Array.isArray(data.receitas)) {
          setReceitas({ receitas: data.receitas, uber_total: Number(data.uber_total) || 0 });
        }
      })
      .catch(console.error);

    fetch(`/api/contas_fixas`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (Array.isArray(data)) setContasFixas(data); })
      .catch(console.error);

    fetch(`/api/receitas_fixas`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (Array.isArray(data)) setReceitasFixas(data);
      })
      .catch(console.error);

    fetch(`/api/cards`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (Array.isArray(data)) setCards(data); })
      .catch(console.error);

    fetch(`/api/settings`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data && !data.error && Object.keys(data).length > 0) setSettings(data);
      })
      .catch(console.error);

    fetch(`/api/relief/${filterMonth}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!Array.isArray(data)) return;
        setReliefDataState({
          labels: data.map(r => {
            const [y, m] = String(r.month || '').split('-');
            return y && m ? `${m}/${y}` : String(r.month || '');
          }),
          data: data.map(r => Number(r.total) || 0)
        });
      })
      .catch(console.error);

    fetch(`/api/monthly_goals/${filterMonth}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (data && !data.error) setMonthlyGoal(data); })
      .catch(console.error);

    fetchSyncStatus();
  };
  useEffect(() => {
    fetchData();
  }, [filterMonth]);

  // Ações - Despesas
  const [editingDespesaId, setEditingDespesaId] = useState(null);
  
  const handleDeleteDespesa = async (id) => {
    await fetch(`/api/despesas/${id}`, { method: 'DELETE' });
    fetchData();
  };

  const openPayModal = (despesa) => {
    setDespesaToPay(despesa);
    const restante = Number(despesa.valor) - Number(despesa.valor_pago || 0);
    setPayForm({ valor: restante > 0 ? restante.toFixed(2) : despesa.valor, data_pagamento: new Date().toISOString().split('T')[0] });
    setIsPayModalOpen(true);
  };

  const confirmPayDespesa = async (e) => {
    e.preventDefault();
    // Anexa a hora atual à data de pagamento para garantir a ordenação cronológica de pagamento no frontend
    const currentTime = new Date().toISOString().split('T')[1];
    const fullPaymentDate = payForm.data_pagamento.includes('T') ? payForm.data_pagamento : `${payForm.data_pagamento}T${currentTime}`;

    if (String(despesaToPay.id).startsWith('fatura-')) {
      await fetch(`/api/despesas/${despesaToPay.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'pago', valor: payForm.valor, data_pagamento: fullPaymentDate })
      });
    } else {
      await fetch(`/api/despesas/${despesaToPay.id}/pagamentos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valor: payForm.valor, data_pagamento: fullPaymentDate })
      });
    }
    setIsPayModalOpen(false);
    fetchData();
  };

  const openHistoryModal = async (despesa) => {
    setDespesaHistory(despesa);
    setIsHistoryModalOpen(true);
    const res = await fetch(`/api/despesas/${despesa.id}/pagamentos`);
    const data = await res.json();
    setPagamentosHistory(data);
  };

  const deletePagamento = async (pagamentoId) => {
    if (!window.confirm("Deseja deletar este pagamento parcial?")) return;
    await fetch(`/api/despesas/pagamentos/${pagamentoId}`, { method: 'DELETE' });
    
    // Atualiza modal
    const res = await fetch(`/api/despesas/${despesaHistory.id}/pagamentos`);
    const data = await res.json();
    setPagamentosHistory(data);
    fetchData(); // Atualiza dashboard e lista
  };

  const togglePayableSelection = (id) => {
    if (selectedPayables.includes(id)) {
      setSelectedPayables(selectedPayables.filter(item => item !== id));
    } else {
      setSelectedPayables([...selectedPayables, id]);
    }
  };

  const handleSelectAllPayables = (e) => {
    if (e.target.checked) {
      const pendingIds = despesas.filter(d => d.status === 'pendente' || d.status === 'parcial').map(d => d.id);
      setSelectedPayables(pendingIds);
    } else {
      setSelectedPayables([]);
    }
  };

  const handleBulkPay = async () => {
    if (selectedPayables.length === 0) return;
    const promises = selectedPayables.map(id => {
      const despesa = despesas.find(d => d.id === id);
      if (!despesa) return Promise.resolve();
      
      if (String(despesa.id).startsWith('fatura-')) {
        return fetch(`/api/despesas/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'pago', valor: despesa.valor, data_pagamento: new Date().toISOString().split('T')[0] })
        });
      } else {
        const restante = Number(despesa.valor) - Number(despesa.valor_pago || 0);
        return fetch(`/api/despesas/${id}/pagamentos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ valor: restante, data_pagamento: new Date().toISOString().split('T')[0] })
        });
      }
    });
    await Promise.all(promises);
    setSelectedPayables([]);
    fetchData();
  };

  const openUnpayModal = (despesa) => {
    setDespesaToUnpay(despesa);
    setIsUnpayModalOpen(true);
  };

  const confirmUnpayDespesa = async () => {
    if (!despesaToUnpay) return;
    await fetch(`/api/despesas/${despesaToUnpay.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'pendente', valor: despesaToUnpay.valor, data_pagamento: null })
    });
    setIsUnpayModalOpen(false);
    fetchData();
  };

  const openNewDespesaModal = () => {
    setEditingDespesaId(null);
    setNewDespesaForm({ nome: '', valor: '', vencimento: new Date().toISOString().split('T')[0], categoria: defaultCategoria, forma_pagamento: 'Dinheiro', ja_paga: false });
    setIsNewDespesaModal(true);
  };

  const openEditDespesa = (despesa) => {
    setEditingDespesaId(despesa.id);
    setNewDespesaForm({ 
      nome: despesa.nome, 
      valor: despesa.valor, 
      vencimento: despesa.vencimento, 
      categoria: despesa.categoria, 
      forma_pagamento: despesa.forma_pagamento,
      ja_paga: false
    });
    setIsNewDespesaModal(true);
  };

  const handleCreateDespesa = async (e) => {
    e.preventDefault();
    if(editingDespesaId) {
      const { ja_paga, ...updatePayload } = newDespesaForm;
      await fetch(`/api/despesas/${editingDespesaId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatePayload)
      });
      setEditingDespesaId(null);
    } else {
      const { ja_paga, ...basePayload } = newDespesaForm;
      const payload = {
        ...basePayload,
        status: ja_paga ? 'pago' : 'pendente',
        data_pagamento: ja_paga
          ? `${newDespesaForm.vencimento}T${new Date().toISOString().split('T')[1]}`
          : null
      };
      await fetch('/api/despesas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    }
    setIsNewDespesaModal(false);
    setNewDespesaForm({ nome: '', valor: '', vencimento: new Date().toISOString().split('T')[0], categoria: defaultCategoria, forma_pagamento: 'Dinheiro', ja_paga: false });
    fetchData();
  };

  // Ações - Receitas
  const [editingReceitaId, setEditingReceitaId] = useState(null);

  const openNewReceitaModal = () => {
    setEditingReceitaId(null);
    const firstResponsavel = settings.responsaveis ? settings.responsaveis.split(',')[0].trim() : 'Davi';
    setNewReceitaForm({ nome: '', valor: '', data: new Date().toISOString().split('T')[0], responsavel: firstResponsavel });
    setIsNewReceitaModal(true);
  };

  const openEditReceita = (receita) => {
    setEditingReceitaId(receita.id);
    setNewReceitaForm({ nome: receita.nome, valor: receita.valor, data: receita.data, responsavel: receita.responsavel });
    setIsNewReceitaModal(true);
  };

  const handleCreateReceita = async (e) => {
    e.preventDefault();
    if(editingReceitaId) {
      await fetch(`/api/receitas/${editingReceitaId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newReceitaForm)
      });
      setEditingReceitaId(null);
    } else {
      await fetch('/api/receitas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newReceitaForm)
      });
    }
    setIsNewReceitaModal(false);
    setNewReceitaForm({ nome: '', valor: '', data: new Date().toISOString().split('T')[0] });
    fetchData();
  };
  const handleDeleteReceita = (id) => {
    setDeleteReceitaId(id);
  };
  
  const confirmDeleteReceita = async () => {
    if (!deleteReceitaId) return;
    await fetch(`/api/receitas/${deleteReceitaId}`, { method: 'DELETE' });
    setDeleteReceitaId(null);
    fetchData();
  };

  // Ações - Fixas
  const [editingFixaId, setEditingFixaId] = useState(null);

  const openNewFixaModal = () => {
    setEditingFixaId(null);
    setNewFixaForm({ nome: '', valor_estimado: '', dia_vencimento: '', tipo_valor: 'FIXO', parcelas_totais: '', mes_inicio: filterMonth, categoria: defaultCategoria, valor_entrada: '' });
    setIsNewFixaModal(true);
  };

  const openEditFixa = (fixa) => {
    setEditingFixaId(fixa.id);
    setNewFixaForm({ 
      nome: fixa.nome, 
      valor_estimado: fixa.valor_estimado, 
      dia_vencimento: fixa.dia_vencimento, 
      tipo_valor: fixa.tipo_valor,
      parcelas_totais: fixa.parcelas_totais || '',
      mes_inicio: fixa.mes_inicio || '',
      categoria: fixa.categoria || defaultCategoria,
      valor_entrada: ''
    });
    setIsNewFixaModal(true);
  };

  const handleCreateFixa = async (e) => {
    e.preventDefault();
    if(editingFixaId) {
      await fetch(`/api/contas_fixas/${editingFixaId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newFixaForm)
      });
      setEditingFixaId(null);
    } else {
      await fetch('/api/contas_fixas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newFixaForm)
      });
    }
    setIsNewFixaModal(false);
    setNewFixaForm({ nome: '', valor_estimado: '', dia_vencimento: '', tipo_valor: 'FIXO', categoria: defaultCategoria, valor_entrada: '' });
    fetchData();
  };
  const handleDeleteFixa = (id) => {
    setFixaToDelete(id);
    setIsDeleteFixaModalOpen(true);
  };

  const confirmDeleteFixa = async () => {
    if(!fixaToDelete) return;
    await fetch(`/api/contas_fixas/${fixaToDelete}`, { method: 'DELETE' });
    setIsDeleteFixaModalOpen(false);
    setFixaToDelete(null);
    fetchData();
  };

  // Ações - Receitas Fixas
  const getDefaultResponsavelFixa = () => {
    const lista = settings.responsaveis ? settings.responsaveis.split(',').map(r => r.trim()).filter(Boolean) : ['Davi', 'Larissa'];
    const lari = lista.find(r => r.toLowerCase().includes('lari'));
    return lari || lista[1] || lista[0] || 'Larissa';
  };

  const resetReceitaFixaForm = () => {
    setEditingReceitaFixaId(null);
    setReceitaFixaForm({
      nome: '',
      valor: '',
      dia_recebimento: '5',
      responsavel: getDefaultResponsavelFixa(),
      mes_inicio: filterMonth
    });
  };

  const handleSaveReceitaFixa = async (e) => {
    if (e) e.preventDefault();
    if (!receitaFixaForm.nome || !receitaFixaForm.valor) return;

    const payload = {
      ...receitaFixaForm,
      valor: parseFloat(receitaFixaForm.valor),
      dia_recebimento: parseInt(receitaFixaForm.dia_recebimento, 10) || 5,
      mes_inicio: receitaFixaForm.mes_inicio || filterMonth,
      mes_atual: filterMonth
    };

    if (editingReceitaFixaId) {
      await fetch(`/api/receitas_fixas/${editingReceitaFixaId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Receita fixa atualizada!');
    } else {
      await fetch('/api/receitas_fixas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Receita fixa cadastrada com sucesso!');
    }

    resetReceitaFixaForm();
    fetchData();
  };

  const handleEditReceitaFixa = (fixa) => {
    setEditingReceitaFixaId(fixa.id);
    setReceitaFixaForm({
      nome: fixa.nome,
      valor: fixa.valor,
      dia_recebimento: String(fixa.dia_recebimento || 5),
      responsavel: fixa.responsavel || getDefaultResponsavelFixa(),
      mes_inicio: fixa.mes_inicio || filterMonth
    });
  };

  const handleDeleteReceitaFixa = async (id) => {
    await fetch(`/api/receitas_fixas/${id}?from_month=${filterMonth}`, { method: 'DELETE' });
    if (editingReceitaFixaId === id) resetReceitaFixaForm();
    showToast('Receita fixa removida!');
    fetchData();
  };

  // Ações - Configurações
  const handleSaveSettings = async (e) => {
    e.preventDefault();
    if (activeSettingsTab === 'receitas_fixas' && receitaFixaForm.nome && receitaFixaForm.valor) {
      await handleSaveReceitaFixa();
    }
    for(const key of Object.keys(settings)) {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, value: settings[key] })
      });
    }
    fetchData();
    showToast("Configurações salvas com sucesso!");
    setTimeout(() => setIsSettingsModalOpen(false), 1500);
  };

  const handleSaveGoal = async (e) => {
    e.preventDefault();
    await fetch(`/api/monthly_goals/${filterMonth}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meta_pessoal: editGoalValue, meta_uber: monthlyGoal.meta_uber || settings.meta_mes_uber })
    });
    fetchData();
    setIsEditGoalModalOpen(false);
    showToast(`Meta de ${filterMonth.split('-').reverse().join('/')} salva!`);
  };

  const TagInput = ({ value, onChange, placeholder }) => {
    const tags = value ? value.split(',').map(t => t.trim()).filter(Boolean) : [];
    const [input, setInput] = useState('');
    
    const addTag = (e) => {
      if(e.key === 'Enter' && input.trim()) {
        e.preventDefault();
        if(!tags.includes(input.trim())) {
          onChange([...tags, input.trim()].join(', '));
        }
        setInput('');
      }
    };
    
    const removeTag = (tagToRemove) => {
      onChange(tags.filter(t => t !== tagToRemove).join(', '));
    };

    return (
      <div className="border border-gray-200 rounded-md p-2 flex flex-wrap gap-2 items-center bg-white focus-within:border-[#C87941] w-full">
        {tags.map(t => (
          <span key={t} className="bg-gray-100 text-gray-700 text-xs px-2 py-1 rounded flex items-center">
            {t} <button type="button" onClick={() => removeTag(t)} className="ml-1 text-gray-400 hover:text-red-500"><X className="w-3 h-3"/></button>
          </span>
        ))}
        <input type="text" value={input} onChange={e=>setInput(e.target.value)} onKeyDown={addTag} placeholder={placeholder} className="flex-1 outline-none text-sm min-w-[120px]" />
      </div>
    );
  };

  const formatCurrency = (val) => {
    if (isCensored) return 'R$ *****';
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);
  };
  
  // Paleta Terrosa
  const colors = {
    bg: 'bg-[#F9F8F6]', sidebar: 'bg-[#2D2A26]', action: 'bg-[#C87941] hover:bg-[#b06a39]', textAction: 'text-[#C87941]',
    positive: 'text-[#7A8B76]', bgPositive: 'bg-[#7A8B76]', negative: 'text-[#A35C5C]', bgNegative: 'bg-[#A35C5C]'
  };

  // Progress Bar Dashboard
  const percentConsumed = dashboard.receitasRecebidas > 0 ? Math.min((dashboard.despesasPagas / dashboard.receitasRecebidas) * 100, 100) : 0;

  // Cálculos Avançados para os Gráficos
  const receitasList = Array.isArray(receitas?.receitas) ? receitas.receitas : [];
  const uberLucroMes = Number(receitas?.uber_total) || 0;
  const despesasList = Array.isArray(despesas) ? despesas : [];
  const cardsList = Array.isArray(cards) ? cards : [];
  const contasFixasList = Array.isArray(contasFixas) ? contasFixas : [];

  const receitasDavi = receitasList.filter(r => r.responsavel === 'Davi').reduce((acc, curr) => acc + (Number(curr.valor) || 0), 0) + uberLucroMes;
  const receitasTotais = receitasList.reduce((acc, curr) => acc + (Number(curr.valor) || 0), 0) + uberLucroMes;
  const despesasTotaisMes = despesasList.reduce((acc, curr) => acc + (Number(curr.valor) || 0), 0);

  const metaPessoal = monthlyGoal?.meta_pessoal ?? (parseFloat(settings.meta_faturamento_pessoal) || 5000);
  const metaUber = monthlyGoal?.meta_uber ?? (parseFloat(settings.meta_mes_uber) || 2500);

  // Cálculos Dinâmicos Uber
  const jornadaSemanalUber = parseInt(settings.jornada_semanal_uber) || 5;
  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  
  let metaUberSemanalDinamica = 0;
  let metaUberDiariaDinamica = 0;
  
  if (filterMonth === mesAtual) {
    const ultimoDiaDoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
    const diasRestantesNoMes = ultimoDiaDoMes - hoje.getDate() + 1; // Inclui o dia de hoje
    const semanasRestantes = diasRestantesNoMes / 7;
    const faltaFaturarUber = Math.max(metaUber - uberLucroMes, 0);
    
    if (semanasRestantes > 0) {
      metaUberSemanalDinamica = faltaFaturarUber / semanasRestantes;
      metaUberDiariaDinamica = metaUberSemanalDinamica / jornadaSemanalUber;
    }
  } else if (isValidMonthStr(filterMonth)) {
    const [anoStr, mesStr] = filterMonth.split('-');
    const diasNoMes = new Date(parseInt(anoStr, 10), parseInt(mesStr, 10), 0).getDate();
    const semanasNoMes = diasNoMes > 0 ? diasNoMes / 7 : 0;
    if (semanasNoMes > 0) {
      metaUberSemanalDinamica = metaUber / semanasNoMes;
      metaUberDiariaDinamica = metaUberSemanalDinamica / jornadaSemanalUber;
    }
  }
  
  const zeroAZeroProgress = despesasTotaisMes > 0 ? Math.min((receitasTotais / despesasTotaisMes) * 100, 100) : 100;

  const despesasPorCategoria = despesasList.reduce((acc, curr) => {
    const cat = curr.categoria || 'Outros';
    acc[cat] = (acc[cat] || 0) + (Number(curr.valor) || 0);
    return acc;
  }, {});
  
  const categoryDonut = {
    labels: Object.keys(despesasPorCategoria),
    datasets: [{
      data: Object.values(despesasPorCategoria),
      backgroundColor: ['#2D2A26', '#C87941', '#7A8B76', '#A35C5C', '#E8C872', '#4B6584', '#8854D0', '#D1D5DB'],
      borderWidth: 1, borderColor: '#fff'
    }]
  };

  const topCategories = Object.entries(despesasPorCategoria)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  
  const barData = {
    labels: dashboard?.history ? dashboard.history.map(h => monthNames[parseInt(h.month.split('/')[0], 10) - 1] || h.month) : ['Resumo do Mês'],
    datasets: [
      { label: 'Saídas (R$)', data: dashboard?.history ? dashboard.history.map(h => h.saidas) : [despesasTotaisMes], backgroundColor: '#A35C5C', borderRadius: 4 },
      { label: 'Entradas (R$)', data: dashboard?.history ? dashboard.history.map(h => h.entradas) : [receitasTotais], backgroundColor: '#7A8B76', borderRadius: 4 }
    ]
  };

  const personalDonut = {
    labels: ['Realizado', 'Faltante'],
    datasets: [{
      data: [receitasDavi, Math.max(metaPessoal - receitasDavi, 0)],
      backgroundColor: ['#C87941', '#F9F8F6'],
      hoverBackgroundColor: ['#b06a39', '#F9F8F6'],
      borderWidth: 1, borderColor: '#eee'
    }]
  };

  const uberDonut = {
    labels: ['Lucro Uber', 'Restante'],
    datasets: [{
      data: [uberLucroMes, Math.max(metaUber - uberLucroMes, 0)],
      backgroundColor: ['#2D2A26', '#F9F8F6'],
      hoverBackgroundColor: ['#1a1916', '#F9F8F6'],
      borderWidth: 1, borderColor: '#eee'
    }]
  };

  // 6 Meses de projeção (agora vindo do backend)
  const reliefLineData = {
    labels: reliefDataState.labels,
    datasets: [{
        label: 'Contas Fixas Projetadas (R$)',
        data: reliefDataState.data,
        borderColor: '#C87941',
      backgroundColor: 'rgba(122, 139, 118, 0.1)',
      tension: 0.3,
      fill: true
    }]
  };


  // MOTOR DE NOTIFICAÇÕES (Notification Engine)
  const notifications = useMemo(() => {
    const notifs = [];
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const todayDay = today.getDate();

    // 1. Contas Atrasadas e Vencendo Hoje
    (Array.isArray(globalPending) ? globalPending : []).forEach(d => {
      if (!d.vencimento) return;
      const navMonth = d.vencimento.substring(0, 7);
      const valorFmt = (Number(d.valor) || 0).toFixed(2);
      if (d.vencimento < todayStr) {
        notifs.push({
          id: `atraso-${d.id}`, type: 'error', icon: AlertTriangle,
          title: 'Conta Atrasada',
          description: `${d.nome} (R$ ${valorFmt}) venceu dia ${d.vencimento.split('-').reverse().join('/')}.`,
          action: () => { setIsNotificationsOpen(false); setFilterMonth(navMonth); setCurrentPage('payables'); }
        });
      } else if (d.vencimento === todayStr) {
        notifs.push({
          id: `hoje-${d.id}`, type: 'warning', icon: Calendar,
          title: 'Vencimento Hoje',
          description: `${d.nome} vence hoje! Valor: R$ ${valorFmt}.`,
          action: () => { setIsNotificationsOpen(false); setFilterMonth(navMonth); setCurrentPage('payables'); }
        });
      }
    });

    // 2. Alerta de Óleo
    const kmTrocaOleo = parseFloat(settings.km_troca_oleo || 0);
    const maxKm = parseFloat(dashboard?.max_km || 0);
    if (kmTrocaOleo > 0 && maxKm > 0) {
      const remaining = kmTrocaOleo - maxKm;
      if (remaining <= 1000) {
        notifs.push({
          id: 'oleo', type: remaining <= 100 ? 'error' : 'warning', icon: Car,
          title: 'Troca de Óleo',
          description: remaining <= 0 ? 'Já passou da hora de trocar o óleo!' : `Faltam apenas ${Math.max(0, remaining).toLocaleString('pt-BR')} KM.`,
          action: () => { setIsNotificationsOpen(false); setIsSettingsModalOpen(true); setActiveSettingsTab('uber'); }
        });
      }
    }

    // 3. Fechamento de Fatura do Cartão
    cardsList.forEach(card => {
      if (parseInt(card.closing_day, 10) === todayDay) {
        notifs.push({
          id: `card-${card.id}`, type: 'info', icon: CreditCard,
          title: 'Fatura Fechada',
          description: `A fatura do seu cartão ${card.name} fechou hoje.`,
          action: () => { setIsNotificationsOpen(false); setCurrentPage('cartoes'); }
        });
      }
    });

    // 4. Projeção Negativa
    if (reliefDataState.alivio < 0) {
      notifs.push({
        id: 'projecao', type: 'error', icon: TrendingDown,
        title: 'Projeção no Vermelho',
        description: 'Suas despesas fixas + faturas já ultrapassaram a renda prevista do mês atual.',
        action: () => { setIsNotificationsOpen(false); setCurrentPage('dashboard'); }
      });
    }
    
    // 5. Meta do Uber Atingida (Mensal)
    const metaUberNotif = parseFloat(settings.meta_uber || 0);
    const uberLucro = Number(receitas?.uber_total) || 0;
    if (metaUberNotif > 0 && uberLucro >= metaUberNotif) {
      notifs.push({
        id: 'meta-uber', type: 'success', icon: Trophy,
        title: 'Meta do Uber Atingida! 🏆',
        description: `Você bateu a meta mensal de R$ ${metaUberNotif.toFixed(2)}.`,
        action: () => { setIsNotificationsOpen(false); setCurrentPage('uber'); }
      });
    }

    return notifs.filter(n => !dismissedNotifs.includes(n.id));
  }, [globalPending, settings, dashboard, cards, reliefDataState, receitas, dismissedNotifs]);

  const syncPillMeta = useMemo(() => {
    const envioDate = syncStatus?.ultimo_envio ? new Date(syncStatus.ultimo_envio) : null;
    const hasValidDate = envioDate && !Number.isNaN(envioDate.getTime());

    const horaCurta = hasValidDate
      ? envioDate.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
      : null;

    const ultimoEnvioCompleto = hasValidDate
      ? `${envioDate.toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })} ${horaCurta}`
      : 'Ainda não enviado';

    if (syncStatus?.estado === 'MODO_DEV' || syncStatus?.modo === 'dev') {
      return {
        label: 'Modo Dev',
        dotClass: 'bg-gray-400',
        pillClass: 'bg-gray-100 text-gray-700 border-gray-300 hover:bg-gray-200/70',
        ultimoEnvioCompleto,
      };
    }
    if (syncStatus?.estado === 'PENDENTE_ENVIO') {
      return {
        label: 'Pendente de envio',
        dotClass: 'bg-red-500',
        pillClass: 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100/70',
        ultimoEnvioCompleto,
      };
    }
    if (syncStatus?.estado === 'SALVANDO' || isManualSyncing || syncStatus?.em_andamento) {
      return {
        label: 'Salvando...',
        dotClass: 'bg-amber-400 animate-pulse',
        pillClass: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100/70',
        ultimoEnvioCompleto,
      };
    }
    return {
      label: horaCurta ? `Sincronizado ${horaCurta}` : 'Sincronizado',
      dotClass: 'bg-emerald-500',
      pillClass: 'bg-white text-gray-800 border-gray-300 hover:border-gray-400 shadow-sm',
      ultimoEnvioCompleto,
    };
  }, [syncStatus, isManualSyncing]);

  return (
    <div className={`flex h-screen w-full ${colors.bg} overflow-hidden text-gray-800 font-sans`}>
      {/* SIDEBAR MINIMALISTA (RECOLHÍVEL PARA NOTEBOOK) */}
      <aside className={`${isSidebarCollapsed ? 'w-20' : 'w-64'} shrink-0 ${colors.sidebar} flex flex-col z-10 transition-all duration-200`}>
        <div className={`h-20 flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'justify-between px-5'} border-b border-white/5`}>
          {!isSidebarCollapsed && (
            <span className="text-white font-light text-xl tracking-widest uppercase truncate">PRO <span className="font-bold text-[#C87941]">Finances</span></span>
          )}
          <div className={`flex items-center ${isSidebarCollapsed ? 'flex-col gap-1' : 'gap-1'}`}>
            <button onClick={() => setIsCensored(!isCensored)} className="text-gray-400 hover:text-white transition p-1.5 rounded-full hover:bg-white/10" title={isCensored ? 'Mostrar valores' : 'Ocultar valores'}>
              {isCensored ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <button
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className="text-gray-400 hover:text-white transition p-1.5 rounded-full hover:bg-white/10"
              title={isSidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral'}
            >
              {isSidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          </div>
        </div>
        
        <nav className={`flex-1 ${isSidebarCollapsed ? 'px-2' : 'px-4'} py-8 space-y-1`}>
          <button onClick={() => setCurrentPage('dashboard')} title="Dashboard" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'dashboard' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <LayoutDashboard className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Dashboard</span>}
          </button>
          <button onClick={() => setCurrentPage('uber')} title="Uber Hub" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'uber' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <Car className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Uber Hub</span>}
          </button>
          <button onClick={() => setCurrentPage('incomes')} title="Receitas" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'incomes' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <TrendingUp className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Receitas</span>}
          </button>
          <button onClick={() => setCurrentPage('cartoes')} title="Cartões" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'cartoes' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <CreditCard className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Cartões</span>}
          </button>
          <button onClick={() => setCurrentPage('payables')} title="Contas a Pagar" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'payables' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <List className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Contas a Pagar</span>}
          </button>
          <button onClick={() => setCurrentPage('fixed')} title="Contas Fixas" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'fixed' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <Calendar className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Contas Fixas</span>}
          </button>
          <button onClick={() => setCurrentPage('reports')} title="Relatórios PDF" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all ${currentPage === 'reports' ? 'bg-white/10 text-white' : 'text-gray-400 hover:text-white'}`}>
            <FileText className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide truncate">Relatórios PDF</span>}
          </button>
        </nav>
        
        <div className={`${isSidebarCollapsed ? 'px-2' : 'px-4'} py-6 mt-auto border-t border-white/5`}>
          <button onClick={() => setIsExitModalOpen(true)} title="Sair" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 mb-1 rounded-md transition-all text-gray-400 hover:text-white hover:bg-white/5`}>
            <LogOut className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide">Sair</span>}
          </button>
          <button onClick={() => setIsSettingsModalOpen(true)} title="Configurações" className={`w-full flex items-center ${isSidebarCollapsed ? 'justify-center px-2' : 'px-4'} py-3 rounded-md transition-all text-gray-400 hover:text-white hover:bg-white/5`}>
            <Settings className={`w-5 h-5 shrink-0 opacity-70 ${isSidebarCollapsed ? '' : 'mr-4'}`} />
            {!isSidebarCollapsed && <span className="font-medium text-sm tracking-wide">Configurações</span>}
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <main className="flex-1 min-w-0 flex flex-col h-full overflow-y-auto relative">
        <header className="pt-6 pb-5 xl:pt-8 xl:pb-6 flex flex-wrap items-center justify-between gap-4 px-6 xl:px-10 sticky top-0 z-30 bg-[#F9F8F6]">
          <div className="flex items-center space-x-4 min-w-0">
            <h1 className="text-xl xl:text-2xl font-light text-gray-800 truncate">
              {currentPage === 'dashboard' && 'Saúde Financeira'}
              {currentPage === 'payables' && 'Contas a Pagar'}
              {currentPage === 'incomes' && 'Receitas'}
              {currentPage === 'fixed' && 'Configurar Contas Fixas'}
              {currentPage === 'uber' && 'Uber Hub - Frota & Corridas'}
              {currentPage === 'cartoes' && 'Gestão de Cartões'}
              {currentPage === 'reports' && 'Relatórios e Exportação'}
            </h1>
          </div>

          <div className="flex items-center gap-3 xl:gap-5">
            {/* Indicador de Sincronização com Dropdown (Google Drive / Modo Dev) */}
            <div className="relative" ref={syncPopoverRef}>
              <button
                type="button"
                onClick={() => {
                  setIsNotificationsOpen(false);
                  setIsSyncPopoverOpen((prev) => !prev);
                }}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs font-medium select-none transition-all cursor-pointer ${syncPillMeta.pillClass}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${syncPillMeta.dotClass}`} />
                <span className="whitespace-nowrap">{syncPillMeta.label}</span>
                <ChevronDown className={`w-3.5 h-3.5 opacity-60 transition-transform duration-150 ${isSyncPopoverOpen ? 'rotate-180' : ''}`} />
              </button>

              {isSyncPopoverOpen && (
                <div className="absolute top-full right-0 mt-2 w-72 bg-white rounded-xl shadow-xl border border-gray-200 p-4 z-50 animate-fade-in">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-sm font-semibold text-gray-800">
                      {syncStatus?.modo === 'dev' ? 'Modo Desenvolvimento' : 'Google Drive'}
                    </span>
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 border border-gray-200">
                      v{syncStatus?.sync_seq ?? 0}
                    </span>
                  </div>

                  {syncStatus?.modo === 'dev' ? (
                    <p className="text-xs text-gray-500 leading-relaxed">
                      Executando com banco local isolado (<code className="text-gray-700">dados_dev</code>) sem alterar os dados no Google Drive.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1.5 text-xs text-gray-600 mb-4">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold text-gray-700">Último envio:</span>
                          <span className="text-gray-600 text-right">{syncPillMeta.ultimoEnvioCompleto}</span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-semibold text-gray-700">Computador:</span>
                          <span className="text-gray-600 text-right truncate max-w-[160px]" title={syncStatus?.ultima_maquina || ''}>
                            {syncStatus?.ultima_maquina || 'Este computador'}
                          </span>
                        </div>
                      </div>

                      {syncStatus?.estado === 'PENDENTE_ENVIO' && syncStatus?.ultimo_erro && (
                        <div className="mb-3 p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 leading-snug">
                          {syncStatus.ultimo_erro}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={handleManualSync}
                        disabled={isManualSyncing || syncStatus?.em_andamento}
                        className="w-full py-2.5 px-4 rounded-lg bg-[#C87941] hover:bg-[#b06a39] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm disabled:opacity-60"
                      >
                        {(isManualSyncing || syncStatus?.em_andamento) ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <UploadCloud className="w-4 h-4" />
                        )}
                        <span>{(isManualSyncing || syncStatus?.em_andamento) ? 'Sincronizando...' : 'Sincronizar agora'}</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center bg-white border border-gray-200 rounded-md px-3 xl:px-4 py-2 shadow-sm">
              <Calendar className={`w-4 h-4 ${colors.textAction} mr-3`} />
              <input 
                type="month" 
                value={filterMonth} 
                onChange={(e) => {
                  const val = e.target.value;
                  if (isValidMonthStr(val)) {
                    setFilterMonth(val);
                  } else if (!val) {
                    const now = new Date();
                    setFilterMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
                  }
                }}
                className="outline-none text-gray-700 font-medium bg-transparent cursor-pointer"
              />
            </div>
            <div className="relative">
              <button onClick={() => setIsNotificationsOpen(!isNotificationsOpen)} className="relative p-2 text-gray-400 hover:text-gray-800 transition-all">
                <Bell className="w-5 h-5" />
                {notifications.length > 0 && <span className="absolute top-1 right-2 w-2 h-2 bg-red-500 rounded-full border-2 border-[#F9F8F6]"></span>}
              </button>
              {isNotificationsOpen && (
                <div className="absolute top-full right-0 mt-2 w-80 bg-white rounded-lg shadow-xl border border-gray-100 z-50 overflow-hidden animate-fade-in">
                  <div className="p-3 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                    <span className="text-sm font-semibold text-gray-700">Notificações</span>
                    {notifications.length > 0 && (
                      <div className="flex items-center space-x-3">
                        <span className="text-[10px] bg-red-100 text-red-600 px-2 py-0.5 rounded-full font-bold">{notifications.length} Novas</span>
                        <button onClick={() => {
                          const newD = [...dismissedNotifs, ...notifications.map(n => n.id)];
                          setDismissedNotifs(newD);
                          localStorage.setItem('dismissedNotifs', JSON.stringify(newD));
                        }} className="text-xs text-gray-400 hover:text-gray-800 underline">Limpar todas</button>
                      </div>
                    )}
                  </div>
                  <div className="max-h-64 overflow-y-auto p-2">
                    {notifications.length > 0 ? (
                      notifications.map(notif => {
                        const Icon = notif.icon;
                        const colors = {
                          error: { bg: 'bg-red-50', iconBg: 'bg-red-100', text: 'text-red-600', title: 'text-red-800' },
                          warning: { bg: 'bg-orange-50', iconBg: 'bg-orange-100', text: 'text-orange-600', title: 'text-orange-800' },
                          info: { bg: 'bg-blue-50', iconBg: 'bg-blue-100', text: 'text-blue-600', title: 'text-blue-800' },
                          success: { bg: 'bg-green-50', iconBg: 'bg-green-100', text: 'text-green-600', title: 'text-green-800' }
                        }[notif.type];
                        
                        return (
                          <div 
                            key={notif.id} 
                            onClick={notif.action}
                            className={`p-3 rounded-md mb-2 flex items-start space-x-3 ${colors.bg} ${notif.action ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''} group relative`}
                          >
                            <div className={`p-2 rounded-full ${colors.iconBg} ${colors.text}`}>
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="flex-1 pr-4">
                              <h4 className={`text-sm font-bold ${colors.title}`}>{notif.title}</h4>
                              <p className={`text-xs mt-1 ${colors.text}`}>{notif.description}</p>
                              {notif.action && (
                                <span className={`text-[10px] uppercase tracking-wider font-bold mt-2 inline-block ${colors.title}`}>Resolver Agora &rarr;</span>
                              )}
                            </div>
                            <button 
                              onClick={(e) => handleDismissNotif(notif.id, e)} 
                              className={`absolute top-2 right-2 p-1 text-gray-400 hover:${colors.text} opacity-0 group-hover:opacity-100 transition-opacity`}
                              title="Limpar notificação"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        );
                      })
                    ) : (
                      <div className="p-4 text-center text-sm text-gray-400">Nenhuma notificação no momento.</div>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className={`w-9 h-9 rounded-full ${colors.bgPositive} flex items-center justify-center text-white font-bold shadow-sm`}>DR</div>
          </div>
        </header>

        <div className="p-6 xl:p-10 space-y-8 xl:space-y-10 max-w-6xl mx-auto w-full">
          
          {/* DASHBOARD GERAL */}
          {currentPage === 'dashboard' && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex justify-between items-center mb-6">
                <p className="text-gray-500 font-light">Resumo financeiro e projeções do mês atual.</p>
              </div>
              {/* Cards Superiores - Resumo Financeiro */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-white rounded-xl p-8 border border-gray-100 shadow-sm flex flex-col justify-center items-center text-center">
                  <h3 className="text-sm font-semibold tracking-widest uppercase text-gray-400 mb-2">Comprometido</h3>
                  <p className={`text-4xl font-light ${colors.negative}`}>{formatCurrency(dashboard.comprometido)}</p>
                  <p className="text-xs text-gray-400 mt-3">Soma do que falta pagar este mês.</p>
                </div>
                <div className="bg-white rounded-xl p-8 border border-gray-100 shadow-sm flex flex-col justify-center items-center text-center">
                  <h3 className="text-sm font-semibold tracking-widest uppercase text-gray-400 mb-2">Falta Faturar (Break-even)</h3>
                  <p className={`text-4xl font-light ${dashboard.breakEven > 0 ? 'text-gray-800' : colors.positive}`}>
                    {dashboard.breakEven > 0 ? formatCurrency(dashboard.breakEven) : 'Break-even!'}
                  </p>
                  <p className="text-xs text-gray-400 mt-3">Quanto falta ganhar pra cobrir os custos do mês.</p>
                </div>
                <div className="bg-white rounded-xl p-8 border border-gray-100 shadow-sm flex flex-col justify-center items-center text-center relative overflow-hidden">
                  <div className={`absolute top-0 left-0 w-full h-1 ${dashboard.projecaoSobras >= 0 ? colors.bgPositive : colors.bgNegative}`}></div>
                  <h3 className="text-sm font-semibold tracking-widest uppercase text-gray-400 mb-2">Projeção de Sobra Livre</h3>
                  <p className={`text-4xl font-light ${dashboard.projecaoSobras >= 0 ? colors.positive : colors.negative}`}>{formatCurrency(dashboard.projecaoSobras)}</p>
                  <p className="text-xs text-gray-400 mt-3">Sua Meta Global de Faturamento subtraindo todas as Contas.</p>
                </div>
              </div>

              {/* Grid de Gráficos Secundários */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Entradas x Saídas */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col">
                  <h3 className="text-lg font-medium text-gray-800 mb-4">Entradas vs Saídas do Mês</h3>
                  <div className="h-48 w-full">
                    <Bar data={barData} options={{ maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } }} />
                  </div>
                </div>

                {/* Edit Goal Modal */}
                {isEditGoalModalOpen && (
                  <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 animate-fade-in p-4">
                    <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-slide-up">
                      <div className="flex justify-between items-center mb-6">
                        <h2 className="text-xl font-light text-gray-800">Editar Meta ({filterMonth.split('-').reverse().join('/')})</h2>
                        <button onClick={() => setIsEditGoalModalOpen(false)} className="p-2 hover:bg-gray-100 rounded-full transition-colors"><X className="w-5 h-5 text-gray-400" /></button>
                      </div>
                      <form onSubmit={handleSaveGoal} className="space-y-4">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-1">Meta de Faturamento (R$)</label>
                          <input type="number" step="0.01" value={editGoalValue} onChange={e => setEditGoalValue(e.target.value)} className="w-full p-3 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C87941]/50 bg-gray-50" required />
                          <p className="text-xs text-gray-400 mt-2">Esta alteração afeta apenas o mês de {filterMonth.split('-').reverse().join('/')}, preservando seu histórico passado.</p>
                        </div>
                        <button type="submit" className="w-full py-3 bg-[#C87941] text-white rounded-lg font-medium hover:bg-[#b06a39] shadow-md transition-all">Salvar Meta</button>
                      </form>
                    </div>
                  </div>
                )}

                {/* Zero a Zero */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col justify-center">
                  <h3 className="text-lg font-medium text-gray-800 mb-2">Equalização</h3>
                  <p className="text-sm text-gray-500 mb-6">Receitas vs Despesas.</p>
                  <div className="flex justify-between items-end mb-2">
                    <span className="text-sm font-semibold text-gray-500">Progresso</span>
                    <span className="text-xl font-light text-gray-800">{zeroAZeroProgress.toFixed(1)}%</span>
                  </div>
                  <div className="w-full bg-gray-100 rounded-full h-4 overflow-hidden shadow-inner mb-4">
                    <div className={`h-full transition-all duration-1000 ${zeroAZeroProgress >= 100 ? colors.bgPositive : 'bg-[#C87941]'}`} style={{ width: `${zeroAZeroProgress}%` }}></div>
                  </div>
                  <div className="flex justify-between w-full text-xs text-gray-500 font-medium">
                    <span>Receitas: <strong className="text-[#7A8B76]">{formatCurrency(receitasTotais)}</strong></span>
                    <span>Despesas: <strong className="text-[#A35C5C]">{formatCurrency(despesasTotaisMes)}</strong></span>
                  </div>
                </div>

                {/* Meta Mensal Uber Hub */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col relative">
                  <h3 className="text-lg font-medium text-gray-800 mb-1 w-full text-left">Progresso Uber Hub</h3>
                  <p className="text-sm text-gray-400 mb-4 w-full text-left">Meta: {formatCurrency(metaUber)}</p>
                  <div className="flex-1 flex flex-col items-center justify-center">
                    <div className="w-32 h-32 relative mb-2">
                      <Doughnut data={uberDonut} options={{ cutout: '75%', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: true } } }} />
                      <div className="absolute inset-0 flex items-center justify-center flex-col">
                        <span className="text-sm font-bold text-gray-800">{metaUber > 0 ? Math.min((uberLucroMes / metaUber) * 100, 100).toFixed(0) : 0}%</span>
                      </div>
                    </div>
                    <div className="text-xs text-gray-500 text-center mb-4">
                      Realizado: {formatCurrency(uberLucroMes)}
                    </div>
                  </div>
                  <div className="w-full mt-auto flex justify-between items-end border-t border-gray-100 pt-3">
                    <div className="text-left">
                      <p className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">Meta Diária</p>
                      <p className={`font-medium text-sm ${metaUberDiariaDinamica > 0 ? 'text-[#C87941]' : 'text-[#7A8B76]'}`}>{metaUberDiariaDinamica > 0 ? formatCurrency(metaUberDiariaDinamica) : 'Batida!'}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-gray-400 uppercase tracking-wider font-semibold">Meta Semanal</p>
                      <p className={`font-medium text-sm ${metaUberSemanalDinamica > 0 ? 'text-[#C87941]' : 'text-[#7A8B76]'}`}>{metaUberSemanalDinamica > 0 ? formatCurrency(metaUberSemanalDinamica) : 'Batida!'}</p>
                    </div>
                  </div>
                </div>

                {/* Meta Faturamento Pessoal */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col items-center justify-center relative">
                  <h3 className="text-lg font-medium text-gray-800 mb-1 w-full text-left">Faturamento Pessoal (Davi)</h3>
                  <div className="flex items-center justify-between w-full mb-4">
                    <p className="text-sm text-gray-400">Meta: {formatCurrency(metaPessoal)}</p>
                    <button onClick={() => { setEditGoalValue(metaPessoal); setIsEditGoalModalOpen(true); }} className="text-gray-400 hover:text-[#C87941] p-1"><Edit3 className="w-4 h-4" /></button>
                  </div>
                  <div className="w-32 h-32 relative">
                    <Doughnut data={personalDonut} options={{ cutout: '75%', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: true } } }} />
                    <div className="absolute inset-0 flex items-center justify-center flex-col">
                      <span className="text-sm font-bold text-[#C87941]">{metaPessoal > 0 ? Math.min((receitasDavi / metaPessoal) * 100, 100).toFixed(0) : 0}%</span>
                    </div>
                  </div>
                  <div className="mt-4 text-xs text-gray-500 text-center">
                    Realizado: {formatCurrency(receitasDavi)}
                  </div>
                </div>

                {/* Gráfico de Categorias */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col items-center justify-center relative">
                  <h3 className="text-lg font-medium text-gray-800 mb-4 w-full text-left">Despesas por Categoria</h3>
                  <div className="w-48 h-48 relative mb-6">
                    {Object.keys(despesasPorCategoria).length > 0 ? (
                      <Doughnut data={categoryDonut} options={{ maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: true } } }} />
                    ) : (
                      <div className="flex items-center justify-center w-full h-full text-gray-300 text-xs text-center">Nenhuma despesa</div>
                    )}
                  </div>
                  {topCategories.length > 0 && (
                    <div className="w-full space-y-3">
                      {topCategories.map(([cat, val]) => {
                        const colors = ['#2D2A26', '#C87941', '#7A8B76', '#A35C5C', '#E8C872', '#4B6584', '#8854D0', '#D1D5DB'];
                        const originalIdx = Object.keys(despesasPorCategoria).indexOf(cat);
                        const color = colors[originalIdx % colors.length];
                        return (
                          <div key={cat} className="flex justify-between items-center text-sm px-2">
                            <div className="flex items-center gap-2">
                              <div className="w-3 h-3 rounded-full shadow-sm" style={{ backgroundColor: color }}></div>
                              <span className="text-gray-600 truncate max-w-[140px] font-light">{cat}</span>
                            </div>
                            <span className="font-medium text-gray-800">{formatCurrency(val)}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Projeção de Alívio */}
                <div className="bg-white rounded-xl p-6 border border-gray-100 shadow-sm flex flex-col">
                  <h3 className="text-lg font-medium text-gray-800 mb-1">Projeção de Contas Fixas</h3>
                  <p className="text-sm text-gray-400 mb-4">Evolução do seu custo de vida nos próximos meses.</p>
                  <div className="h-48 w-full">
                    <Line data={reliefLineData} options={{ maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }} />
                  </div>
                </div>

              </div>
            </div>
          )}

          {/* UBER HUB */}
          {currentPage === 'uber' && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex justify-between items-center mb-6">
                <p className="text-gray-500 font-light">Gerenciamento completo das suas corridas e gastos com a frota.</p>
              </div>
              <UberHub 
                fetchGlobalData={fetchData} 
                colors={colors} 
                formatCurrency={formatCurrency} 
                globalMonth={filterMonth}
                settings={settings}
                metaUberDiaria={metaUberDiariaDinamica}
                metaUberSemanal={metaUberSemanalDinamica}
                lucroMes={uberLucroMes}
              />
            </div>
          )}

          {/* CARTÕES HUB */}
          {currentPage === 'cartoes' && (
            <div className="animate-fade-in">
              <CardsHub 
                filterMonth={filterMonth} 
                fetchGlobalData={fetchData} 
                colors={colors} 
                formatCurrency={formatCurrency} 
              />
            </div>
          )}

          {/* SETTINGS (REMOVIDO DA MAIN) */}

          {/* CONTAS A PAGAR */}
          {currentPage === 'payables' && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                <div>
                  <p className="text-gray-500 font-light">Gerencie suas despesas pendentes e pagas do mês.</p>
                  <p className="text-2xl font-bold text-[#A35C5C] mt-1">Total: {formatCurrency(despesas.reduce((acc, d) => acc + d.valor, 0))}</p>
                </div>
                <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                  <div className="relative">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 transform -translate-y-1/2" />
                    <input 
                      type="text" 
                      placeholder="Pesquisar conta..." 
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-9 pr-4 py-2.5 bg-white border border-gray-200 rounded-md text-sm outline-none focus:ring-1 focus:ring-[#C87941] w-full sm:w-64 transition-all shadow-sm"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => { setIsSelectionMode(!isSelectionMode); setSelectedPayables([]); }} className="bg-gray-100 text-gray-700 hover:bg-gray-200 px-6 py-2.5 rounded-md font-medium shadow-sm transition-all text-sm tracking-wide">
                      {isSelectionMode ? 'Cancelar Seleção' : 'Selecionar'}
                    </button>
                    <button onClick={openNewDespesaModal} className={`${colors.action} text-white px-6 py-2.5 rounded-md font-medium shadow-sm transition-all text-sm tracking-wide`}>+ Nova Despesa</button>
                  </div>
                </div>
              </div>

              {isSelectionMode && (
                <div className="bg-[#C87941]/10 border border-[#C87941]/20 rounded-xl p-4 mb-4 flex justify-between items-center animate-fade-in">
                  <div className="text-gray-800 flex items-center gap-4">
                    <div className="flex items-center gap-2">
                      <input type="checkbox" className="rounded border-gray-300 text-[#C87941] focus:ring-[#C87941] cursor-pointer"
                             checked={despesas.filter(d => d.status === 'pendente' || d.status === 'parcial').length > 0 && selectedPayables.length === despesas.filter(d => d.status === 'pendente' || d.status === 'parcial').length}
                             onChange={handleSelectAllPayables} />
                      <span className="text-sm font-medium">Selecionar Tudo</span>
                    </div>
                    <span>
                      <span className="font-semibold text-[#C87941]">{selectedPayables.length}</span> contas. Total: <span className="font-bold">{formatCurrency(despesas.filter(d => selectedPayables.includes(d.id)).reduce((acc, d) => acc + d.valor, 0))}</span>
                    </span>
                  </div>
                  <div className="flex gap-3">
                    <button onClick={() => setSelectedPayables([])} className="text-gray-500 hover:text-gray-700 text-sm font-medium px-2 py-1">Desmarcar</button>
                    <button onClick={handleBulkPay} disabled={selectedPayables.length === 0} className={`${selectedPayables.length > 0 ? colors.action : 'bg-gray-300'} text-white px-5 py-2 rounded-md text-sm font-medium transition shadow-sm`}>Pagar Selecionadas</button>
                  </div>
                </div>
              )}

              <div className="bg-white border border-gray-100 shadow-sm rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/50 text-gray-500 text-xs uppercase tracking-wider">
                      <th className="py-4 px-6 font-medium w-28 text-center">Status</th>
                      <th className="py-4 px-6 font-medium">Vencimento</th>
                      <th className="py-4 px-6 font-medium">Descrição</th>
                      <th className="py-4 px-6 font-medium">Categoria</th>
                      <th className="py-4 px-6 font-medium text-right">Valor</th>
                      <th className="py-4 px-6 font-medium text-center w-28">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(Array.isArray(despesas) ? despesas : []).filter(d => 
                      String(d.nome || '').toLowerCase().includes(String(searchQuery || '').toLowerCase()) || 
                      String(d.categoria || '').toLowerCase().includes(String(searchQuery || '').toLowerCase())
                    ).map(d => {
                      const isPaid = d.status === 'pago';
                      const isParcial = d.status === 'parcial';
                      const restante = isParcial ? Number(d.valor) - Number(d.valor_pago || 0) : d.valor;
                      const progresso = isParcial ? (Number(d.valor_pago || 0) / Number(d.valor)) * 100 : 0;
                      
                      return (
                        <tr key={d.id} className={`border-b border-gray-50 hover:bg-gray-50/50 transition-colors ${isPaid ? 'opacity-50' : ''}`}>
                          <td className="py-4 px-6 text-center">
                            {isPaid ? (
                              <div className="flex flex-col items-center justify-center">
                                <button onClick={() => openUnpayModal(d)} title="Desfazer Pagamento"><CheckCircle className={`w-5 h-5 mx-auto ${colors.positive}`} /></button>
                                {d.data_pagamento && <span className="text-[9px] text-[#7A8B76] font-bold mt-1 tracking-widest uppercase block">{d.data_pagamento.split('T')[0].split('-').reverse().join('/')}</span>}
                              </div>
                            ) : (
                              isSelectionMode ? (
                                <input 
                                  type="checkbox" 
                                  className="rounded border-gray-300 text-[#C87941] focus:ring-[#C87941] cursor-pointer w-4 h-4 mx-auto block"
                                  checked={selectedPayables.includes(d.id)}
                                  onChange={() => togglePayableSelection(d.id)}
                                />
                              ) : (
                                <div className="flex flex-col gap-1 items-center justify-center">
                                  <button onClick={() => openPayModal(d)} className="bg-[#7A8B76] text-white text-[11px] px-3 py-1.5 rounded-sm font-medium hover:bg-[#687a64] transition-colors mx-auto block uppercase tracking-wide shadow-sm" title="Pagar Conta">Pagar</button>
                                  {isParcial && <button onClick={() => openHistoryModal(d)} className="text-[9px] text-gray-500 hover:text-gray-700 underline font-medium">Histórico</button>}
                                </div>
                              )
                            )}
                          </td>
                          <td className={`py-4 px-6 text-sm ${isPaid ? 'line-through text-gray-400' : 'text-gray-600'}`}>{d.vencimento ? d.vencimento.split('-').reverse().join('/') : '-'}</td>
                          <td className={`py-4 px-6 font-medium ${isPaid ? 'line-through text-gray-400' : 'text-gray-800'}`}>{d.nome} {d.fixa_id && <span className="ml-2 text-[10px] bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">FIXA</span>}</td>
                          <td className={`py-4 px-6 ${isPaid ? 'opacity-50' : ''}`}>
                            <span className="whitespace-nowrap inline-block text-[10px] px-2 py-1 rounded border bg-gray-50 border-gray-200 text-gray-600 uppercase tracking-wider font-medium">
                              {d.categoria || 'Sem Categoria'}
                            </span>
                          </td>
                          <td className={`py-4 px-6 text-right font-medium ${isPaid ? 'text-gray-400' : colors.negative}`}>
                            {isParcial ? (
                                <div className="flex flex-col items-end">
                                  <span className="text-gray-400 line-through text-xs mb-0.5">{formatCurrency(d.valor)}</span>
                                  <span>{formatCurrency(restante)}</span>
                                  <div className="w-full h-1.5 bg-gray-200 rounded-full mt-1.5 max-w-[80px] overflow-hidden" title={`${progresso.toFixed(0)}% pago`}>
                                    <div className="h-full bg-[#C87941]" style={{ width: `${Math.min(progresso, 100)}%` }}></div>
                                  </div>
                                </div>
                            ) : (
                                formatCurrency(d.valor)
                            )}
                          </td>
                          <td className="py-4 px-6 text-center flex items-center justify-center space-x-2">
                            <button onClick={() => openEditDespesa(d)} className="text-gray-300 hover:text-[#C87941] transition-colors"><Edit3 className="w-4 h-4 mx-auto" /></button>
                            <button onClick={() => handleDeleteDespesa(d.id)} className="text-gray-300 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4 mx-auto" /></button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* RECEITAS (INTEGRADO COM UBER) */}
          {currentPage === 'incomes' && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex justify-between items-center mb-6">
                <div>
                  <p className="text-gray-500 font-light">Suas entradas e agregação inteligente do Uber Hub.</p>
                  <p className="text-2xl font-bold text-[#7A8B76] mt-1">Total: {formatCurrency(receitasList.reduce((acc, r) => acc + (Number(r.valor) || 0), 0) + uberLucroMes)}</p>
                </div>
                <button onClick={openNewReceitaModal} className={`${colors.action} text-white px-6 py-2.5 rounded-md font-medium shadow-sm transition-all text-sm tracking-wide`}>+ Nova Receita</button>
              </div>
              <div className="bg-white border border-gray-100 shadow-sm rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/50 text-gray-500 text-xs uppercase tracking-wider">
                      <th className="py-4 px-6 font-medium">Data</th>
                      <th className="py-4 px-6 font-medium">Origem</th>
                      <th className="py-4 px-6 font-medium text-right">Valor</th>
                      <th className="py-4 px-6 font-medium text-center w-28">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b-2 border-gray-100 bg-[#7A8B76]/5">
                      <td className="py-5 px-6 text-sm text-gray-600 font-medium capitalize">{isValidMonthStr(filterMonth) ? new Date(filterMonth + '-01T00:00:00').toLocaleString('pt-BR', { month: 'long' }) : '-'}</td>
                      <td className="py-5 px-6 font-bold text-gray-800 flex items-center">
                        <Car className={`w-5 h-5 mr-3 ${colors.positive}`} /> Uber 
                        <span className="ml-3 text-xs bg-white border border-gray-200 text-gray-500 px-2 py-1 rounded shadow-sm font-normal">Automático</span>
                      </td>
                      <td className={`py-5 px-6 text-right font-bold ${colors.positive}`}>{formatCurrency(uberLucroMes)}</td>
                      <td className="py-5 px-6 text-center text-gray-400 text-sm">--</td>
                    </tr>
                    {receitasList.map(r => (
                      <tr key={r.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                        <td className="py-4 px-6 text-sm text-gray-600">{r.data ? r.data.split('-').reverse().join('/') : '-'}</td>
                        <td className="py-4 px-6 font-medium text-gray-800">
                          {r.nome}
                          {r.responsavel && <span className="ml-2 text-[10px] bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full uppercase tracking-widest">{r.responsavel}</span>}
                          {r.fixa_id && <span className="ml-2 text-[10px] bg-[#7A8B76]/15 text-[#7A8B76] px-2 py-0.5 rounded-full font-semibold uppercase tracking-wider">FIXA</span>}
                        </td>
                        <td className={`py-4 px-6 text-right font-medium ${colors.positive}`}>{formatCurrency(r.valor)}</td>
                        <td className="py-4 px-6 text-center flex items-center justify-center space-x-2">
                          <button onClick={() => openEditReceita(r)} className="text-gray-300 hover:text-[#C87941] transition-colors"><Edit3 className="w-4 h-4 mx-auto" /></button>
                          <button onClick={() => handleDeleteReceita(r.id)} className="text-gray-300 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4 mx-auto" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* CONTAS FIXAS */}
          {currentPage === 'fixed' && (
            <div className="space-y-6 animate-fade-in">
              <div className="flex justify-between items-center mb-6">
                <div>
                  <p className="text-gray-500 font-light">Contas que se repetem todo mês. Elas são projetadas automaticamente.</p>
                  <p className="text-2xl font-bold text-[#A35C5C] mt-1">Total Estimado: {formatCurrency(contasFixasList.reduce((acc, c) => acc + (c.valor_estimado || 0), 0))}</p>
                </div>
                <button onClick={openNewFixaModal} className={`${colors.action} text-white px-6 py-2.5 rounded-md font-medium shadow-sm transition-all text-sm tracking-wide`}>+ Configurar Conta Fixa</button>
              </div>
              <div className="bg-white border border-gray-100 shadow-sm rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-gray-100 bg-gray-50/50 text-gray-500 text-xs uppercase tracking-wider">
                      <th className="py-4 px-6 font-medium">Nome</th>
                      <th className="py-4 px-6 font-medium">Dia do Vencimento</th>
                      <th className="py-4 px-6 font-medium">Tipo</th>
                      <th className="py-4 px-6 font-medium text-right">Valor Estimado</th>
                      <th className="py-4 px-6 font-medium text-center w-28">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contasFixasList.map(fixa => (
                      <tr key={fixa.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                        <td className="py-4 px-6 font-medium text-gray-800">{fixa.nome}</td>
                        <td className="py-4 px-6 text-sm text-gray-600">Dia {fixa.dia_vencimento}</td>
                        <td className="py-4 px-6">
                          <span className={`whitespace-nowrap inline-block text-[10px] px-2 py-1 rounded border ${fixa.tipo_valor === 'FIXO' ? 'bg-gray-50 border-gray-200 text-gray-600' : 'bg-orange-50 border-orange-200 text-orange-600'}`}>{fixa.tipo_valor}</span>
                        </td>
                        <td className="py-4 px-6 text-right font-medium text-gray-800">{formatCurrency(fixa.valor_estimado)}</td>
                        <td className="py-4 px-6 text-center flex items-center justify-center space-x-2">
                          <button onClick={() => openEditFixa(fixa)} className="text-gray-300 hover:text-[#C87941] transition-colors"><Edit3 className="w-4 h-4 mx-auto" /></button>
                          <button onClick={() => handleDeleteFixa(fixa.id)} className="text-gray-300 hover:text-red-500 transition-colors"><Trash2 className="w-4 h-4 mx-auto" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          
          {currentPage === 'reports' && (
            <div className="animate-fade-in">
              <ReportsHub 
                globalSettings={settings} 
                globalDashboard={dashboard} 
                globalReliefData={reliefDataState} 
                formatCurrency={formatCurrency}
              />
            </div>
          )}
        </div>
      </main>

      {/* =========================================
          MODAIS CUSTOMIZADOS COM BACKDROP BLUR
      ========================================= */}
      
      {/* Modal Novo Uber Log (REMOVIDO) */}

      {/* Outros Modais - Restante Simplificado (Contas Pagar, Receitas) */}
      {isUnpayModalOpen && despesaToUnpay && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm shadow-2xl p-6 animate-fade-in-up">
            <h2 className="text-xl font-light text-gray-800 mb-2">Desfazer Pagamento?</h2>
            <p className="text-sm text-gray-500 mb-6">A conta <strong className="text-gray-800">{despesaToUnpay.nome}</strong> voltará para o status pendente.</p>
            <div className="flex gap-3">
              <button onClick={() => setIsUnpayModalOpen(false)} className="flex-1 py-3 bg-gray-100 rounded-md text-gray-600 font-medium hover:bg-gray-200 transition-colors">Cancelar</button>
              <button onClick={confirmUnpayDespesa} className="flex-1 py-3 bg-[#A35C5C] hover:bg-[#8e5050] text-white rounded-md font-medium transition-colors">Confirmar</button>
            </div>
          </div>
        </div>
      )}
      {isHistoryModalOpen && despesaHistory && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm shadow-2xl p-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-light text-gray-800">Histórico de Pagamentos</h2>
              <button onClick={() => setIsHistoryModalOpen(false)} className="text-gray-500 hover:text-gray-800"><X className="w-5 h-5"/></button>
            </div>
            <p className="text-sm font-medium text-gray-700 mb-4">{despesaHistory.nome} <br/><span className="text-xs font-normal text-gray-500">Total: {formatCurrency(despesaHistory.valor)}</span></p>
            
            {pagamentosHistory.length === 0 ? (
              <p className="text-sm text-gray-500 text-center py-4">Nenhum pagamento registrado.</p>
            ) : (
              <div className="space-y-3 max-h-64 overflow-y-auto">
                {pagamentosHistory.map(pag => (
                  <div key={pag.id} className="flex justify-between items-center bg-gray-50 p-3 rounded-lg border border-gray-100">
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-gray-700">{formatCurrency(pag.valor)}</span>
                      <span className="text-xs text-gray-500">{pag.data_pagamento.split('T')[0].split('-').reverse().join('/')}</span>
                    </div>
                    <button onClick={() => deletePagamento(pag.id)} title="Excluir Pagamento" className="text-red-400 hover:text-red-600 p-1"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {isPayModalOpen && despesaToPay && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm shadow-2xl p-6 animate-fade-in-up">
            <h2 className="text-xl font-light text-gray-800 mb-1">Confirmar Pagamento</h2>
            <form onSubmit={confirmPayDespesa} className="space-y-4 mt-4">
              <input type="number" step="0.01" value={payForm.valor} onChange={e => setPayForm({...payForm, valor: e.target.value})} className="w-full p-3 border-b-2 border-gray-200 bg-gray-50 text-lg" required />
              <input type="date" value={payForm.data_pagamento} onChange={e => setPayForm({...payForm, data_pagamento: e.target.value})} className="w-full p-3 border-b-2 border-gray-200 bg-gray-50" required />
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setIsPayModalOpen(false)} className="flex-1 py-3 bg-gray-100 rounded-md">Cancelar</button>
                <button type="submit" className={`flex-1 py-3 text-white ${colors.bgPositive} rounded-md`}>Confirmar</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {isNewDespesaModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-md shadow-2xl p-6">
            <div className="flex justify-between">
              <h2 className="text-xl font-light">{editingDespesaId ? 'Editar Despesa' : 'Nova Despesa'}</h2>
              <button onClick={()=>setIsNewDespesaModal(false)}><X className="w-5 h-5"/></button>
            </div>
            <form onSubmit={handleCreateDespesa} className="space-y-4 mt-4">
              <input type="text" placeholder="Nome" value={newDespesaForm.nome} onChange={e => setNewDespesaForm({...newDespesaForm, nome: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="number" placeholder="Valor" value={newDespesaForm.valor} onChange={e => setNewDespesaForm({...newDespesaForm, valor: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="date" value={newDespesaForm.vencimento} onChange={e => setNewDespesaForm({...newDespesaForm, vencimento: e.target.value})} className="w-full p-3 border rounded" required />
              <select value={newDespesaForm.categoria} onChange={e => setNewDespesaForm({...newDespesaForm, categoria: e.target.value})} className="w-full p-3 border rounded">
                {(settings.categorias_despesas ? settings.categorias_despesas.split(',') : ['Outros']).map(c => c.trim()).map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {!editingDespesaId && (
                <label className="flex items-center gap-2.5 p-3 rounded border border-gray-200 bg-gray-50/70 cursor-pointer select-none hover:bg-gray-100/70 transition-colors">
                  <input
                    type="checkbox"
                    checked={Boolean(newDespesaForm.ja_paga)}
                    onChange={e => setNewDespesaForm({ ...newDespesaForm, ja_paga: e.target.checked })}
                    className="w-4 h-4 rounded border-gray-300 text-[#7A8B76] accent-[#7A8B76] focus:ring-[#7A8B76] cursor-pointer"
                  />
                  <span className="text-sm text-gray-700">Paga</span>
                </label>
              )}
              <button type="submit" className={`w-full py-3 text-white ${colors.action} rounded`}>Salvar</button>
            </form>
          </div>
        </div>
      )}
      {isNewReceitaModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
           <div className="bg-white rounded-xl w-full max-w-md shadow-2xl p-6">
            <div className="flex justify-between"><h2 className="text-xl font-light">Nova Receita</h2><button onClick={()=>setIsNewReceitaModal(false)}><X className="w-5 h-5"/></button></div>
            <form onSubmit={handleCreateReceita} className="space-y-4 mt-4">
              <input type="text" placeholder="Nome" value={newReceitaForm.nome} onChange={e => setNewReceitaForm({...newReceitaForm, nome: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="number" placeholder="Valor" value={newReceitaForm.valor} onChange={e => setNewReceitaForm({...newReceitaForm, valor: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="date" value={newReceitaForm.data} onChange={e => setNewReceitaForm({...newReceitaForm, data: e.target.value})} className="w-full p-3 border rounded" required />
              <select value={newReceitaForm.responsavel} onChange={e => setNewReceitaForm({...newReceitaForm, responsavel: e.target.value})} className="w-full p-3 border rounded" required>
                {settings.responsaveis.split(',').map(r => r.trim()).map(r => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
              <button type="submit" className={`w-full py-3 text-white ${colors.action} rounded`}>Salvar</button>
            </form>
          </div>
        </div>
      )}
      {isNewFixaModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
           <div className="bg-white rounded-xl w-full max-w-md shadow-2xl p-6">
            <div className="flex justify-between"><h2 className="text-xl font-light">Nova Conta Fixa</h2><button onClick={()=>setIsNewFixaModal(false)}><X className="w-5 h-5"/></button></div>
            <form onSubmit={handleCreateFixa} className="space-y-4 mt-4">
              <input type="text" placeholder="Nome" value={newFixaForm.nome} onChange={e => setNewFixaForm({...newFixaForm, nome: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="number" placeholder="Valor Estimado" value={newFixaForm.valor_estimado} onChange={e => setNewFixaForm({...newFixaForm, valor_estimado: e.target.value})} className="w-full p-3 border rounded" required />
              <input type="number" min="1" max="31" placeholder="Vencimento" value={newFixaForm.dia_vencimento} onChange={e => {
                let val = e.target.value;
                if (parseInt(val) > 31) val = '31';
                setNewFixaForm({...newFixaForm, dia_vencimento: val});
              }} className="w-full p-3 border rounded" required />
              <select value={newFixaForm.tipo_valor} onChange={e => setNewFixaForm({...newFixaForm, tipo_valor: e.target.value})} className="w-full p-3 border rounded">
                <option value="FIXO">Valor Fixo</option>
                <option value="VARIAVEL">Valor Variável</option>
                <option value="PARCELAMENTO">Parcelamento</option>
              </select>
              <select value={newFixaForm.categoria} onChange={e => setNewFixaForm({...newFixaForm, categoria: e.target.value})} className="w-full p-3 border rounded">
                {(settings.categorias_despesas ? settings.categorias_despesas.split(',') : ['Outros']).map(c => c.trim()).map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {newFixaForm.tipo_valor === 'PARCELAMENTO' ? (
                <div className="flex gap-4">
                  {!editingFixaId && (
                    <div className="w-1/3">
                      <label className="block text-xs text-gray-500 mb-1">Entrada (Opcional)</label>
                      <input type="number" placeholder="Ex: 500" value={newFixaForm.valor_entrada || ''} onChange={e => setNewFixaForm({...newFixaForm, valor_entrada: e.target.value})} className="w-full p-3 border rounded" />
                    </div>
                  )}
                  <div className={!editingFixaId ? "w-1/3" : "w-1/2"}>
                    <label className="block text-xs text-gray-500 mb-1">Total de Parcelas</label>
                    <input type="number" placeholder="Ex: 12" value={newFixaForm.parcelas_totais} onChange={e => setNewFixaForm({...newFixaForm, parcelas_totais: e.target.value})} className="w-full p-3 border rounded" required />
                  </div>
                  <div className={!editingFixaId ? "w-1/3" : "w-1/2"}>
                    <label className="block text-xs text-gray-500 mb-1">Mês Inicial</label>
                    <input type="month" value={newFixaForm.mes_inicio} onChange={e => setNewFixaForm({...newFixaForm, mes_inicio: e.target.value})} className="w-full p-3 border rounded" required />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs text-gray-500 mb-1">Mês Inicial (Opcional, para começar a projetar a partir daqui)</label>
                  <input type="month" value={newFixaForm.mes_inicio || ''} onChange={e => setNewFixaForm({...newFixaForm, mes_inicio: e.target.value})} className="w-full p-3 border rounded" />
                </div>
              )}
              <button type="submit" className={`w-full py-3 text-white ${colors.action} rounded`}>Salvar</button>
            </form>
          </div>
        </div>
      )}
      {isDeleteFixaModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-sm shadow-2xl p-6 animate-fade-in-up">
            <h2 className="text-xl font-light text-gray-800 mb-2">Excluir Conta Fixa</h2>
            <p className="text-sm text-gray-500 mb-6">
              Tem certeza que deseja excluir esta conta? Isso também apagará as projeções pendentes desta conta nos próximos meses. (As contas já pagas serão mantidas no histórico).
            </p>
            <div className="flex gap-3">
              <button onClick={() => { setIsDeleteFixaModalOpen(false); setFixaToDelete(null); }} className="flex-1 py-3 bg-gray-100 text-gray-700 rounded-md font-medium hover:bg-gray-200 transition">Cancelar</button>
              <button onClick={confirmDeleteFixa} className="flex-1 py-3 bg-red-500 text-white rounded-md font-medium hover:bg-red-600 transition">Excluir</button>
            </div>
          </div>
        </div>
      )}
      {isSettingsModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl w-full max-w-4xl shadow-2xl overflow-hidden flex h-[600px] animate-fade-in-up">
            
            {/* Sidebar das Configurações */}
            <div className={`${colors.sidebar} w-64 p-6 flex flex-col text-white`}>
              <div className="flex items-center mb-8">
                <h2 className="text-xl font-light tracking-widest uppercase">Ajustes</h2>
              </div>
              <nav className="space-y-2 flex-1">
                <button type="button" onClick={() => setActiveSettingsTab('geral')} className={`w-full text-left px-4 py-2 rounded transition-all ${activeSettingsTab === 'geral' ? 'bg-white/10 font-medium' : 'text-gray-400 hover:text-white'}`}>Geral</button>
                <button type="button" onClick={() => { setActiveSettingsTab('receitas_fixas'); if (!editingReceitaFixaId && !receitaFixaForm.nome) resetReceitaFixaForm(); }} className={`w-full text-left px-4 py-2 rounded transition-all ${activeSettingsTab === 'receitas_fixas' ? 'bg-white/10 font-medium' : 'text-gray-400 hover:text-white'}`}>Receitas Fixas</button>
                <button type="button" onClick={() => setActiveSettingsTab('uber')} className={`w-full text-left px-4 py-2 rounded transition-all ${activeSettingsTab === 'uber' ? 'bg-white/10 font-medium' : 'text-gray-400 hover:text-white'}`}>Uber Hub</button>
                <button type="button" onClick={() => setActiveSettingsTab('categorias')} className={`w-full text-left px-4 py-2 rounded transition-all ${activeSettingsTab === 'categorias' ? 'bg-white/10 font-medium' : 'text-gray-400 hover:text-white'}`}>Categorias</button>
              </nav>
            </div>

            {/* Conteúdo das Configurações */}
            <div className="flex-1 flex flex-col bg-[#F9F8F6] relative">
              <div className="flex-1 p-10 overflow-y-auto">
                <button onClick={() => setIsSettingsModalOpen(false)} className="absolute top-6 right-6 text-gray-400 hover:text-gray-700 z-10"><X className="w-6 h-6"/></button>

                {activeSettingsTab === 'receitas_fixas' && (
                  <div className="space-y-6 animate-fade-in mt-2">
                    <div>
                      <h3 className="text-xl font-medium text-gray-800 border-b pb-2">Receitas Fixas (Salários CLT / Recorrentes)</h3>
                      <p className="text-xs text-gray-500 mt-2">
                        Cadastre salários ou rendas fixas mensais. O sistema lançará automaticamente nos meses posteriores a partir do mês inicial definido.
                      </p>
                    </div>

                    <form onSubmit={handleSaveReceitaFixa} className="bg-white p-5 rounded-xl border border-gray-200 shadow-sm space-y-4">
                      <h4 className="text-sm font-semibold text-gray-700 uppercase tracking-wider">
                        {editingReceitaFixaId ? 'Editar Receita Fixa' : 'Nova Receita Fixa'}
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Descrição</label>
                          <input
                            type="text"
                            placeholder="Ex: Salário CLT"
                            value={receitaFixaForm.nome}
                            onChange={e => setReceitaFixaForm({ ...receitaFixaForm, nome: e.target.value })}
                            className="w-full px-3 py-2.5 border border-gray-200 rounded-md bg-white text-sm focus:outline-none focus:border-[#C87941]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Valor Mensal (R$)</label>
                          <input
                            type="number"
                            step="0.01"
                            placeholder="Ex: 2500.00"
                            value={receitaFixaForm.valor}
                            onChange={e => setReceitaFixaForm({ ...receitaFixaForm, valor: e.target.value })}
                            className="w-full px-3 py-2.5 border border-gray-200 rounded-md bg-white text-sm focus:outline-none focus:border-[#C87941]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Dia do Recebimento</label>
                          <input
                            type="number"
                            min="1"
                            max="31"
                            placeholder="Ex: 5"
                            value={receitaFixaForm.dia_recebimento}
                            onChange={e => {
                              let val = e.target.value;
                              if (parseInt(val, 10) > 31) val = '31';
                              setReceitaFixaForm({ ...receitaFixaForm, dia_recebimento: val });
                            }}
                            className="w-full px-3 py-2.5 border border-gray-200 rounded-md bg-white text-sm focus:outline-none focus:border-[#C87941]"
                            required
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-gray-600 mb-1">Responsável</label>
                          <select
                            value={receitaFixaForm.responsavel}
                            onChange={e => setReceitaFixaForm({ ...receitaFixaForm, responsavel: e.target.value })}
                            className="w-full px-3 py-2.5 border border-gray-200 rounded-md bg-white text-sm focus:outline-none focus:border-[#C87941]"
                          >
                            {(settings.responsaveis ? settings.responsaveis.split(',') : ['Davi', 'Larissa']).map(r => r.trim()).filter(Boolean).map(r => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-xs font-medium text-gray-600 mb-1">Gerar Lançamentos a partir do Mês</label>
                          <input
                            type="month"
                            value={receitaFixaForm.mes_inicio}
                            onChange={e => setReceitaFixaForm({ ...receitaFixaForm, mes_inicio: e.target.value })}
                            className="w-full md:w-1/2 px-3 py-2.5 border border-gray-200 rounded-md bg-white text-sm focus:outline-none focus:border-[#C87941]"
                            required
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        {editingReceitaFixaId && (
                          <button
                            type="button"
                            onClick={resetReceitaFixaForm}
                            className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-md text-sm font-medium transition-all"
                          >
                            Cancelar
                          </button>
                        )}
                        <button
                          type="submit"
                          className={`${colors.action} text-white px-5 py-2 rounded-md text-sm font-medium shadow-sm transition-all`}
                        >
                          {editingReceitaFixaId ? 'Salvar Alterações' : '+ Adicionar Receita Fixa'}
                        </button>
                      </div>
                    </form>

                    <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                      <div className="px-5 py-3 bg-gray-50 border-b border-gray-100 flex justify-between items-center">
                        <span className="text-xs font-semibold uppercase tracking-wider text-gray-500">Receitas Fixas Cadastradas</span>
                        <span className="text-xs font-bold text-[#7A8B76]">
                          Total: {formatCurrency(receitasFixas.reduce((acc, r) => acc + (Number(r.valor) || 0), 0))}
                        </span>
                      </div>
                      {receitasFixas.length === 0 ? (
                        <div className="p-6 text-center text-sm text-gray-400">
                          Nenhuma receita fixa cadastrada ainda.
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100">
                          {receitasFixas.map(fixa => (
                            <div key={fixa.id} className="px-5 py-3.5 flex items-center justify-between hover:bg-gray-50/60 transition-colors">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-medium text-gray-800 text-sm">{fixa.nome}</span>
                                  {fixa.responsavel && (
                                    <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                      {fixa.responsavel}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-gray-400 mt-0.5">
                                  Todo dia {fixa.dia_recebimento} {fixa.mes_inicio ? `• Desde ${fixa.mes_inicio.split('-').reverse().join('/')}` : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-4">
                                <span className={`font-semibold text-sm ${colors.positive}`}>{formatCurrency(fixa.valor)}</span>
                                <div className="flex items-center gap-2">
                                  <button type="button" onClick={() => handleEditReceitaFixa(fixa)} className="text-gray-400 hover:text-[#C87941] transition-colors" title="Editar">
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button type="button" onClick={() => handleDeleteReceitaFixa(fixa.id)} className="text-gray-400 hover:text-red-500 transition-colors" title="Excluir">
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <form id="settings-form" onSubmit={handleSaveSettings} className="space-y-8 mt-2">
                  
                  {activeSettingsTab === 'geral' && (
                    <div className="space-y-6 animate-fade-in">
                      <h3 className="text-xl font-medium text-gray-800 border-b pb-2">Metas Pessoais e Responsáveis</h3>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Meta de Faturamento Pessoal (Davi)</label>
                        <input type="number" step="0.01" value={settings.meta_faturamento_pessoal} onChange={e => setSettings({...settings, meta_faturamento_pessoal: e.target.value})} className="w-full md:w-1/2 px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" />
                        <p className="text-xs text-gray-400 mt-1">Sua meta principal para recebimentos.</p>
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Responsáveis (Ex: Davi, Larissa)</label>
                        <TagInput value={settings.responsaveis} onChange={val => setSettings({...settings, responsaveis: val})} placeholder="Digite e aperte Enter..." />
                        <p className="text-xs text-gray-400 mt-1">Usado para separar as receitas de cada pessoa na família.</p>
                      </div>
                    </div>
                  )}

                  {activeSettingsTab === 'uber' && (
                    <div className="space-y-6 animate-fade-in">
                      <h3 className="text-xl font-medium text-gray-800 border-b pb-2">Metas do Uber Hub</h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-2">Meta Mensal (R$)</label>
                          <input type="number" step="0.01" value={settings.meta_mes_uber} onChange={e => setSettings({...settings, meta_mes_uber: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-2">Meta por Hora (R$/h)</label>
                          <input type="number" step="0.01" value={settings.meta_hora_uber} onChange={e => setSettings({...settings, meta_hora_uber: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-2">Meta por Km (R$/km)</label>
                          <input type="number" step="0.01" value={settings.meta_km_uber} onChange={e => setSettings({...settings, meta_km_uber: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-2">Jornada Semanal (Dias)</label>
                          <input type="number" min="1" max="7" value={settings.jornada_semanal_uber} onChange={e => setSettings({...settings, jornada_semanal_uber: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" />
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-gray-700 mb-2">Próxima Troca de Óleo (Km)</label>
                          <input type="number" value={settings.km_troca_oleo} onChange={e => setSettings({...settings, km_troca_oleo: e.target.value})} className="w-full px-4 py-3 border border-gray-200 rounded-md bg-white focus:outline-none focus:border-[#C87941]" placeholder="Ex: 50000" />
                          <p className="text-xs text-gray-400 mt-1">Avisa quando faltarem 1.000km.</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeSettingsTab === 'categorias' && (
                    <div className="space-y-6 animate-fade-in">
                      <h3 className="text-xl font-medium text-gray-800 border-b pb-2">Categorias de Despesas</h3>
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Gerencie as Categorias (Ex: Moradia, Lazer)</label>
                        <TagInput value={settings.categorias_despesas} onChange={val => setSettings({...settings, categorias_despesas: val})} placeholder="Digite a categoria e Enter..." />
                        <p className="text-xs text-gray-400 mt-1">Essas categorias aparecerão ao registrar uma nova despesa ou conta fixa.</p>
                      </div>
                    </div>
                  )}

                </form>
              </div>

              <div className="p-6 border-t border-gray-200 bg-gray-50 flex justify-end shrink-0">
                <button type="submit" form="settings-form" className={`${colors.action} text-white px-8 py-3 rounded-md font-medium shadow-sm hover:shadow-md transition-all`}>
                  Salvar Mudanças
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Toast Notification */}
      {toast && (
        <div className="fixed top-10 right-10 z-50 animate-fade-in-up">
          <div className="bg-[#7A8B76] text-white px-6 py-4 rounded-md shadow-lg flex items-center gap-3">
            <CheckCircle className="w-5 h-5" />
            <span className="font-medium tracking-wide">{toast}</span>
          </div>
        </div>
      )}
      {deleteReceitaId && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl relative animate-fade-in-up border border-gray-100">
            <h2 className="text-xl font-light text-gray-800 mb-2">Confirmar Exclusão</h2>
            <p className="text-sm text-gray-500 mb-6">Tem certeza que deseja excluir esta receita? Essa ação não pode ser desfeita.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteReceitaId(null)} className="flex-1 py-2.5 border border-gray-200 text-gray-600 rounded-md font-medium hover:bg-gray-50 transition">Cancelar</button>
              <button onClick={confirmDeleteReceita} className="flex-1 py-2.5 bg-red-500 text-white rounded-md font-medium hover:bg-red-600 transition shadow-sm">Excluir</button>
            </div>
          </div>
        </div>
      )}

      {isExitModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl relative animate-fade-in-up border border-gray-100 text-center">
            <div className="w-12 h-12 rounded-full bg-[#C87941]/10 text-[#C87941] flex items-center justify-center mx-auto mb-4">
              <LogOut className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-light text-gray-800 mb-2">Deseja sair do sistema?</h2>
            <p className="text-sm text-gray-500 mb-6">
              {syncStatus?.modo === 'dev'
                ? 'Todas as alterações no banco de desenvolvimento foram salvas.'
                : 'Ao sair, qualquer alteração pendente será sincronizada com o Google Drive e a trava de uso será liberada com segurança.'}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={isExiting}
                onClick={() => setIsExitModalOpen(false)}
                className="flex-1 py-2.5 border border-gray-200 text-gray-600 rounded-md font-medium hover:bg-gray-50 transition disabled:opacity-50"
              >
                Ficar
              </button>
              <button
                type="button"
                disabled={isExiting}
                onClick={handleConfirmExit}
                className={`flex-1 py-2.5 ${colors.action} text-white rounded-md font-medium transition shadow-sm disabled:opacity-60`}
              >
                {isExiting ? 'Sincronizando...' : 'Sair agora'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
