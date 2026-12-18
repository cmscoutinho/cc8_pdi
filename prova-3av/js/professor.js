// professor.js — painel do professor: monitoramento, correção, configuração e LLM/exportação
import { $, h, esc, toast, confirmar, baixar, fmtDataHora, fmtHora, fmtDuracao, fmtNota, cabecalhoInstitucional } from './util.js';
import { api, agoraServidor } from './api.js';
import { htmlQuestaoLeitura, htmlVerificacao } from './render.js';
import { Python } from './python.js';
import { desbloquearAudio, tocarAlarme } from './alarme.js';

const app = $('#app');
const LETRAS = 'ABCDE';
let senha = sessionStorage.getItem('prova_pdi3_prof_senha') || '';
let cfg = null;
let abaAtual = 'monitor';
let timerMonitor = null;
let selecionada = null;
let alertasVistos = null; // assinaturas dos alertas de acesso já exibidos (para tocar o som só nos novos)
document.addEventListener('pointerdown', desbloquearAudio, { passive: true });

/* ---------------- IP / computador de acesso ---------------- */
const CHAVE_CIENTE = 'prova_pdi3_prof_ciente';
const lerCiente = () => { try { return JSON.parse(localStorage.getItem(CHAVE_CIENTE) || '{}'); } catch (e) { return {}; } };
const assinaturaAlerta = x => (x.acessos.ips || []).join('|') + '#' + (x.acessos.dispositivos || []).join('|') + '#' + (x.acessos.computadorCompartilhadoCom || []).join('|');

/** Alertas de acesso de uma prova: IPs diferentes, computadores diferentes, computador usado em outra prova. */
const bloqueados = x => (((x.acessos || {}).lista) || []).filter(a => a.acao === 'bloqueado');
function alertasAcesso(x) {
  const a = x.acessos || {}, out = [];
  bloqueados(x).forEach(b => out.push({ grave: true, txt: `⛔ tentativa BLOQUEADA de abrir a prova em outro computador (IP ${b.ip}${b.nav ? ', ' + b.nav : ''}, ${fmtHora(b.ultimo)})` }));
  if (a.alertaIp) out.push({ grave: true, txt: `${a.ips.length} IPs diferentes: ${a.ips.join(', ')}` });
  else if (a.alertaDispositivo) out.push({ grave: true, txt: `${a.nDispositivos} computadores/navegadores diferentes (mesmo IP — pode ser outro computador do laboratório)` });
  if ((a.computadorCompartilhadoCom || []).length) out.push({ grave: false, txt: 'mesmo computador usado também na prova de ' + a.computadorCompartilhadoCom.join(', ') });
  return out;
}

function tabelaAcessos(x) {
  const lista = ((x.acessos || {}).lista || []).slice().sort((a, b) => a.primeiro - b.primeiro);
  if (!lista.length) return h('p', { class: 'mudo pequeno' }, 'Nenhum acesso registrado.');
  const ips = (x.acessos.ips || []), disps = (x.acessos.dispositivos || []);
  const corIp = ip => (ips.length > 1 ? ['#c0392b', '#1f5fbf', '#7d3c98', '#117a65', '#b9770e'][ips.indexOf(ip) % 5] : '');
  const ROT = { inicio: 'início', retomada: 'reaberta na página inicial', recarregou: 'página recarregada', ping: 'durante a prova', entrega: 'entrega', bloqueado: '⛔ BLOQUEADO (outro computador)' };
  return h('table', { class: 'dados' },
    h('tr', {}, ...['IP público', 'Computador / navegador', 'Primeiro acesso', 'Último sinal', 'Última ação'].map(t => h('th', {}, t))),
    ...lista.map(a => h('tr', {},
      h('td', {}, h('b', { style: { color: corIp(a.ip), fontFamily: 'var(--mono)' } }, a.ip)),
      h('td', {}, h('span', { style: { fontFamily: 'var(--mono)' } }, a.disp), disps.length > 1 ? h('span', { class: 'selo vermelho', style: { marginLeft: '6px' } }, 'nº ' + (disps.indexOf(a.disp) + 1)) : null, h('div', { class: 'pequeno mudo' }, a.nav || '')),
      h('td', {}, fmtDataHora(a.primeiro)), h('td', {}, fmtHora(a.ultimo)), h('td', {}, ROT[a.acao] || a.acao))));
}

function modalAcessos(x) {
  const fundo = h('div', { class: 'modal-fundo' });
  const al = alertasAcesso(x);
  fundo.append(h('div', { class: 'modal', style: { maxWidth: '820px' } },
    h('h3', {}, '🌐 Acessos — ' + x.nome),
    h('p', { class: 'pequeno mudo' }, 'Matrícula(s) ' + x.matriculas.join(' / ') + '. O IP é o público (o do roteador): computadores do mesmo laboratório costumam ter o MESMO IP; o identificador “PC-…” distingue o navegador/computador.'),
    ...al.map(a => h('div', { class: 'faixa-estado ' + (a.grave ? 'erro' : 'antes') }, '⚠ ' + a.txt)),
    tabelaAcessos(x),
    h('div', { class: 'acoes' }, h('button', { class: 'btn', onclick: () => fundo.remove() }, 'Fechar'))));
  fundo.addEventListener('click', e => { if (e.target === fundo) fundo.remove(); });
  document.body.append(fundo);
}


const adm = (acao, dados = {}, op) => api(acao, Object.assign({ senha }, dados), op);

const ROT_STATUS = { em_andamento: ['Em andamento', 'andamento'], entregue: ['Entregue', 'entregue'], expirada: ['Expirada (auto)', 'expirada'], excluida: ['Excluída', 'cinza'] };
const ROT_EVENTO = { saiu_tela_cheia: 'tela cheia', aba_oculta: 'aba/minimizar', perdeu_foco: 'foco', retomada: 'retomada', recarregou: 'recarga' };

const selo = status => { const r = ROT_STATUS[status] || [status, 'cinza']; return h('span', { class: 'selo ' + r[1] }, r[0]); };
const seloTipo = x => x.sae ? h('span', { class: 'selo expirada', title: 'prova adaptada: tempo livre, sem registro de ocorrências' }, 'SAE')
  : h('span', { class: 'selo ' + (x.turma ? 'expirada' : 'andamento'), title: x.turma ? 'aberta com o código sem prazo' : '' }, (x.rotuloTipo || x.tipo) + (x.turma ? ' · sem prazo' : ''));

/* ---------------- Testes das questões de código (Python no navegador do professor) ---------------- */
let pyProf = null, apoioPy = null;
async function pythonProfessor() {
  if (!apoioPy) apoioPy = await adm('adminPython');
  if (!pyProf) pyProf = new Python({ indexURL: (window.PROVA_CONFIG && window.PROVA_CONFIG.PYODIDE_URL) || 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/', preludio: apoioPy.preludio, professor: { preludioTestes: apoioPy.preludioTestes, referencias: apoioPy.referencias } });
  await pyProf.iniciar();
  return pyProf;
}

/** Executa exemplos + testes ocultos das questões de código de uma tentativa e grava o resultado. */
async function rodarTestes(d, aoProgresso) {
  const py = await pythonProfessor();
  const saida = {};
  for (const q of d.questoes.filter(x => x.tipo === 'codigo')) {
    const it = q.itens.find(i => i.tipo === 'codigo');
    const T = apoioPy.tarefas[it.config.tarefa];
    const testes = T.exemplos.map(x => Object.assign({ oculto: false }, x)).concat(T.ocultos.map(x => Object.assign({ oculto: true }, x)));
    const codigo = ((d.respostas || {})[it.id] || {}).codigo || '';
    aoProgresso && aoProgresso('Q' + q.numero);
    if (!codigo.trim() || codigo.trim() === String(it.config.inicial || '').trim()) {
      saida[it.id] = { passou: 0, total: testes.length, erro: 'código em branco (igual ao inicial)', detalhes: testes.map(t => ({ descricao: t.descricao, ok: false, msg: 'sem código', oculto: t.oculto })) };
      continue;
    }
    const r = await py.executar(codigo, { testes, professor: true, timeoutMs: 120000 });
    const det = (r.testes || testes.map(() => null)).map((x, i) => ({ descricao: testes[i].descricao, ok: !!(x && x.ok), msg: x ? x.msg : (r.erro || 'não executado'), oculto: testes[i].oculto }));
    saida[it.id] = { passou: det.filter(x => x.ok).length, total: testes.length, erro: r.tempoEsgotado ? r.erro : (r.ok ? '' : 'erro ao executar o código no nível superior (funções definidas antes do erro foram testadas): ' + String(r.erro || '').trim().split('\n').pop()), detalhes: det };
  }
  await adm('adminSalvarTestes', { id: d.resumo.id, testes: saida });
  return saida;
}

/* ---------------- Ocorrências: desfazer / restaurar ---------------- */
/** Lista de eventos de uma tentativa com botões para desfazer (anular) e restaurar ocorrências. */
function listaOcorrencias(id, eventos, aoMudar) {
  const cont = h('div', { class: 'ocorr-lista' });
  const desenhar = evs => {
    cont.innerHTML = '';
    const contaveis = evs.filter(e => e.contavel);
    const validas = contaveis.filter(e => !e.anulado).length;
    cont.append(h('div', { class: 'linha-flex', style: { marginBottom: '8px' } },
      h('span', { class: 'pequeno' }, `${validas} ocorrência(s) válida(s) de ${contaveis.length} registrada(s).`), h('span', { class: 'espaco' }),
      contaveis.some(e => !e.anulado) ? h('button', { class: 'btn sec peq', onclick: () => mudar({ todas: true, anular: true }, 'Desfazer TODAS as ocorrências deste aluno?') }, 'Desfazer todas') : null,
      contaveis.some(e => e.anulado) ? h('button', { class: 'btn sec peq', onclick: () => mudar({ todas: true, anular: false }, 'Restaurar todas as ocorrências desfeitas?') }, 'Restaurar todas') : null));
    if (!evs.length) cont.append(h('p', { class: 'mudo pequeno' }, 'Nenhum evento registrado.'));
    evs.forEach(e => cont.append(h('div', { class: 'ocorr-item' + (e.anulado ? ' anulada' : '') + (e.contavel ? ' contavel' : '') },
      h('span', { class: 'ocorr-hora' }, fmtDataHora(e.ts)),
      h('span', { class: 'ocorr-det' }, e.detalhe + (e.duracaoSeg ? ` (${e.duracaoSeg} s)` : ''), e.anulado ? h('span', { class: 'selo cinza', style: { marginLeft: '6px' } }, 'desfeita') : null),
      e.contavel ? h('button', { class: 'btn peq ' + (e.anulado ? 'sec' : 'fantasma'), onclick: () => mudar({ linha: e.linha, anular: !e.anulado }) }, e.anulado ? '↺ Restaurar' : '✕ Desfazer') : h('span'))));
  };
  const mudar = async (dados, pergunta) => {
    if (pergunta && !(await confirmar({ titulo: 'Confirmar', mensagem: pergunta, ok: 'Confirmar' }))) return;
    try {
      const r = await adm('adminAnularEvento', Object.assign({ id }, dados));
      desenhar(r.eventos);
      toast(dados.anular ? 'Ocorrência desfeita. Total atualizado: ' + r.resumo.nEventos : 'Ocorrência restaurada. Total: ' + r.resumo.nEventos, 'ok');
      aoMudar && aoMudar(r.resumo);
    } catch (e) { falha(e); }
  };
  desenhar(eventos);
  return cont;
}

async function modalOcorrencias(x, aoMudar) {
  let evs;
  try { evs = (await adm('adminEventos', { id: x.id })).eventos; } catch (e) { falha(e); return; }
  const fundo = h('div', { class: 'modal-fundo' });
  fundo.append(h('div', { class: 'modal', style: { maxWidth: '760px' } },
    h('h3', {}, 'Ocorrências — ' + x.nome),
    h('p', { class: 'pequeno mudo' }, 'Desfazer uma ocorrência (por exemplo, um problema técnico ou uma saída autorizada) a retira da contagem; ela continua no histórico marcada como “desfeita” e pode ser restaurada.'),
    listaOcorrencias(x.id, evs, aoMudar),
    h('div', { class: 'acoes' }, h('button', { class: 'btn', onclick: () => fundo.remove() }, 'Fechar'))));
  fundo.addEventListener('click', e => { if (e.target === fundo) fundo.remove(); });
  document.body.append(fundo);
}

/* ---------------- Login ---------------- */
async function login(msg) {
  app.innerHTML = '';
  const inp = h('input', { type: 'password', placeholder: 'Senha do professor', autocomplete: 'current-password' });
  const erro = h('div', { class: 'faixa-estado erro' + (msg ? '' : ' oculto') }, msg || '');
  const entrar = async () => {
    senha = inp.value;
    try { cfg = (await adm('adminLogin')).config; sessionStorage.setItem('prova_pdi3_prof_senha', senha); painel(); }
    catch (e) { erro.textContent = e.message; erro.classList.remove('oculto'); }
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') entrar(); });
  app.append(cabecalhoInstitucional(null), h('div', { class: 'pagina', style: { maxWidth: '460px' } },
    h('div', { class: 'cartao' }, h('h2', {}, 'Área do professor'), erro, h('label', { class: 'campo' }, 'Senha', inp),
      h('button', { class: 'btn', style: { width: '100%' }, onclick: entrar }, 'Entrar'))));
  inp.focus();
}

function painel() {
  app.innerHTML = '';
  const abas = [['monitor', '📡 Monitoramento'], ['correcao', '✍ Correção'], ['slides', '📄 Slides (consulta)'], ['config', '⚙ Configuração'], ['llm', '🤖 LLM e exportação']];
  const conteudo = h('div');
  app.append(cabecalhoInstitucional(cfg, h('div', { class: 'linha-flex' }, h('span', { class: 'pequeno mudo' }, 'Painel do professor'),
    h('button', { class: 'btn sec peq', onclick: () => { sessionStorage.removeItem('prova_pdi3_prof_senha'); senha = ''; login(); } }, 'Sair'))),
  h('div', { class: 'pagina', style: { maxWidth: '1400px' } },
    h('div', { class: 'abas' }, ...abas.map(([id, rot]) => h('button', { class: id === abaAtual ? 'ativa' : '', onclick: () => { abaAtual = id; painel(); } }, rot))),
    conteudo));
  clearInterval(timerMonitor);
  ({ monitor: abaMonitor, correcao: abaCorrecao, slides: abaSlides, config: abaConfig, llm: abaLLM })[abaAtual](conteudo);
}

function falha(e) {
  if (e.codigo === 'NAO_AUTORIZADO') { sessionStorage.removeItem('prova_pdi3_prof_senha'); login(e.message); return; }
  toast(e.message, 'erro', 6000);
}

/* ---------------- Monitoramento ---------------- */
function projetarCodigo(cod) {
  const fundo = h('div', { class: 'projetor-codigo', onclick: () => { fundo.remove(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } },
    h('div', { class: 'pequeno' }, 'Código de acesso da prova'), h('div', { class: 'codigo' }, cod.split('').join(' ')), h('div', { class: 'pequeno' }, 'clique para fechar'));
  document.body.append(fundo);
  if (fundo.requestFullscreen) fundo.requestFullscreen().catch(() => {});
}

async function abaMonitor(el) {
  const kpis = h('div', { class: 'kpis' });
  const faixa = h('div', { class: 'faixa-estado info' });
  const tab = h('div', { style: { overflowX: 'auto' } });
  const auto = h('input', { type: 'checkbox', checked: true });
  const excl = h('input', { type: 'checkbox' });
  excl.addEventListener('change', () => carregar());
  const caixaAlertas = h('div');
  // código de acesso em destaque: o professor passa aos alunos na hora (quadro/projetor)
  const caixaCodigo = h('div', { class: 'cartao caixa-codigo-acesso' });
  const desenharCodigo = () => {
    caixaCodigo.innerHTML = '';
    if (cfg.exigirCodigoAcesso === false) {
      caixaCodigo.append(h('span', {}, '🔑 Código de acesso: '), h('b', {}, 'desativado'), h('span', { class: 'pequeno mudo' }, ' — qualquer aluno inicia a prova regular sem código (aba Configuração).'));
      return;
    }
    const cod = cfg.codigoAcesso || '';
    caixaCodigo.append(
      h('span', {}, '🔑 Código de acesso da prova'),
      h('b', { class: 'codigo-acesso' + (cod ? '' : ' vazio') }, cod || 'nenhum — ninguém inicia a prova regular'),
      h('span', { class: 'espaco' }),
      cod ? h('button', { class: 'btn sec peq', onclick: () => projetarCodigo(cod) }, '📽 Mostrar em tela cheia') : null,
      h('button', { class: 'btn peq', onclick: async () => {
        if (cod && !(await confirmar({ titulo: 'Gerar um novo código de acesso?', mensagem: 'O código atual (' + cod + ') deixa de valer para iniciar novas provas. Quem já começou continua normalmente.', ok: 'Gerar novo código' }))) return;
        try { const r = await adm('adminCodigoAcesso', {}); cfg = r.config; desenharCodigo(); toast('Novo código de acesso: ' + r.codigoAcesso, 'ok'); } catch (e) { falha(e); }
      } }, cod ? '🎲 Trocar código' : '🎲 Gerar código'));
  };
  el.append(caixaCodigo, faixa, caixaAlertas, h('div', { class: 'linha-flex', style: { marginBottom: '10px' } },
    h('label', { class: 'check' }, auto, 'Atualizar automaticamente (20 s)'),
    h('label', { class: 'check' }, excl, 'Mostrar tentativas excluídas'), h('span', { class: 'espaco' }),
    h('button', { class: 'btn sec peq', onclick: () => carregar() }, '↻ Atualizar agora')), kpis, tab);

  async function carregar() {
    let r;
    try { r = await adm('adminListar', { incluirExcluidas: excl.checked }); } catch (e) { falha(e); return; }
    cfg = r.config;
    desenharCodigo();
    const ts = r.tentativas;
    const agora = agoraServidor();
    faixa.className = 'faixa-estado ' + ({ aberta: 'aberta', antes: 'antes', encerrada: 'encerrada' }[r.estado] || 'info');
    faixa.textContent = { aberta: 'Prova ABERTA', antes: 'Prova ainda não aberta', encerrada: 'Prazo encerrado', nao_configurada: 'Horário não configurado (aba Configuração)' }[r.estado] +
      ' · abertura ' + fmtDataHora(cfg.inicio) + ' · horário máximo ' + fmtDataHora(cfg.fim) + ' · duração ' + cfg.duracaoMin + ' min';
    const ativos = ts.filter(t => t.status !== 'excluida');
    kpis.innerHTML = '';
    const k = (n, t) => h('div', { class: 'kpi' }, h('b', {}, String(n)), h('span', {}, t));
    const porTipo = {};
    ativos.forEach(t => { porTipo[t.tipo] = (porTipo[t.tipo] || 0) + 1; });
    kpis.append(k(ativos.length, 'provas (grupos)'), k(ativos.reduce((a, t) => a + t.matriculas.length, 0), 'alunos'), k(ativos.filter(t => t.status === 'em_andamento').length, 'em andamento'),
      k(ativos.filter(t => t.status === 'entregue' || t.status === 'expirada').length, 'entregues'),
      k(Object.keys(porTipo).sort().map(x => x + ': ' + porTipo[x]).join(' · ') || '—', 'por tipo'),
      k(ativos.reduce((a, t) => a + t.nEventos, 0), 'ocorrências registradas'),
      k(ativos.filter(t => alertasAcesso(t).some(a => a.grave)).length, 'alertas de IP/computador'));
    desenharAlertas(ativos);
    const t = h('table', { class: 'dados' });
    t.append(h('tr', {}, ...['Aluno(s)', 'Prova', 'Status', 'Início', 'Tempo', 'Último salvamento', 'Ocorrências', 'Acesso (IP)', 'Automática', 'Final', 'Ações'].map(x => h('th', {}, x))));
    ts.sort((a, b) => a.criadoEm - b.criadoEm).forEach(x => {
      const oc = Object.entries(x.resumoEventos || {}).map(([k2, v]) => (ROT_EVENTO[k2] || k2) + ': ' + v).join(' · ');
      const opcoes = x.status === 'excluida'
        ? [['restaurar', 'Restaurar tentativa']]
        : [['estender:10', '+10 min'], ['estender:30', '+30 min'], ['forcarEntrega', 'Forçar entrega'], ['liberarTroca', '🔓 Liberar troca de computador'], ['novoCodigo', 'Gerar novo código'],
          ...(x.sae ? [] : [['tornarSAE', 'Converter em prova SAE (apaga respostas)']]), ['excluir', 'Excluir tentativa']];
      const acoes = h('select', { style: { width: 'auto', margin: 0, padding: '4px 6px' } }, h('option', { value: '' }, 'Ações…'), ...opcoes.map(([v, l]) => h('option', { value: v }, l)));
      acoes.addEventListener('change', async () => {
        const [op, min] = acoes.value.split(':');
        const rotulo = acoes.options[acoes.selectedIndex].text;
        acoes.value = '';
        if (!op) return;
        const msgs = { liberarTroca: `A prova de ${x.nome} poderá ser aberta em OUTRO computador uma única vez. O primeiro acesso a partir de agora vira o novo computador da prova, e o computador antigo é desconectado. Use apenas quando tiver certeza de que é o próprio aluno (ex.: o computador dele travou).` };
        if (!(await confirmar({ titulo: 'Confirmar ação', mensagem: msgs[op] || `Aplicar “${rotulo}” para ${x.nome}?`, perigo: ['excluir', 'forcarEntrega', 'tornarSAE'].includes(op) }))) return;
        try { await adm('adminAcao', { id: x.id, op, minutos: Number(min || 0) }); toast('Ação aplicada.', 'ok'); carregar(); } catch (e) { falha(e); }
      });
      let tempo;
      if (x.status !== 'em_andamento') tempo = x.entregueEm ? 'entregue ' + fmtHora(x.entregueEm) : '—';
      else if (x.prazo === null || x.prazo > 1e15) tempo = h('span', { class: 'selo expirada' }, 'sem prazo');
      else { const rest = x.prazo - agora; tempo = h('span', { style: { fontFamily: 'var(--mono)', color: rest < 600000 ? 'var(--vermelho)' : '' } }, rest > 0 ? fmtDuracao(rest) : 'esgotado'); }
      t.append(h('tr', {},
        h('td', {}, h('b', {}, x.nome), h('div', { class: 'pequeno mudo' }, x.matriculas.join(' / ') + ' · ' + x.id + ' · código ' + x.codigo)),
        h('td', {}, seloTipo(x), x.liberarTroca ? h('div', { class: 'pequeno', style: { color: '#8a5a00' } }, '🔓 troca liberada') : null),
        h('td', {}, selo(x.status)),
        h('td', {}, fmtHora(x.criadoEm)),
        h('td', {}, tempo, x.extraMin ? h('div', { class: 'pequeno mudo' }, '+' + x.extraMin + ' min') : null),
        h('td', {}, x.ultimoSalvamento ? 'há ' + fmtDuracao(agora - x.ultimoSalvamento) : '—'),
        h('td', {}, x.sae ? h('span', { class: 'pequeno mudo' }, 'não se aplica (SAE)') : h('button', { class: 'selo-botao', title: 'Ver, desfazer ou restaurar ocorrências', onclick: () => modalOcorrencias(x, () => carregar()) },
          x.nEventos ? h('span', { class: 'selo vermelho' }, String(x.nEventos)) : h('span', { class: 'selo cinza' }, '0'), h('span', { class: 'pequeno' }, ' gerenciar')), oc && !x.sae ? h('div', { class: 'pequeno mudo' }, oc) : null),
        h('td', {}, celulaAcesso(x)),
        h('td', {}, fmtNota(x.notaObj)),
        h('td', {}, h('b', {}, fmtNota(x.notaFinal)), h('div', { class: 'pequeno mudo' }, x.liberado ? 'liberada' : x.statusCorrecao)),
        h('td', {}, acoes, ' ', x.status !== 'excluida' ? h('button', { class: 'btn sec peq', onclick: () => { selecionada = x.id; abaAtual = 'correcao'; painel(); } }, 'Abrir') : null)));
    });
    tab.innerHTML = '';
    tab.append(ts.length ? t : h('div', { class: 'cartao mudo' }, 'Ninguém iniciou a prova ainda.'));
  }
  function celulaAcesso(x) {
    const a = x.acessos || {}, al = alertasAcesso(x);
    const ult = (a.lista || []).slice().sort((p, q) => q.ultimo - p.ultimo)[0];
    const grave = al.some(z => z.grave);
    return h('button', { class: 'selo-botao', title: 'Ver todos os acessos desta prova', onclick: () => modalAcessos(x) },
      h('span', { style: { fontFamily: 'var(--mono)', fontSize: '.82rem' } }, ult ? ult.ip : '—'),
      grave ? h('span', { class: 'selo vermelho pisca', style: { marginLeft: '6px' } }, bloqueados(x).length ? '⛔ acesso bloqueado' : a.alertaIp ? '⚠ ' + a.ips.length + ' IPs' : '⚠ ' + a.nDispositivos + ' computadores') : null,
      !grave && al.length ? h('span', { class: 'selo expirada', style: { marginLeft: '6px' } }, '⚠ PC em 2 provas') : null,
      ult ? h('div', { class: 'pequeno mudo' }, (ult.nav || '') + ' · ' + ult.disp) : null);
  }

  /** Faixa vermelha com os alertas de IP/computador (som quando surge um alerta novo). */
  function desenharAlertas(ativos) {
    const ciente = lerCiente();
    const comAlerta = ativos.filter(x => alertasAcesso(x).length);
    const pendentes = comAlerta.filter(x => ciente[x.id] !== assinaturaAlerta(x));
    caixaAlertas.innerHTML = '';
    if (pendentes.length) {
      caixaAlertas.append(h('div', { class: 'alerta-acesso' },
        h('div', { class: 'alerta-acesso-tit' }, '🚨 Atenção: provas acessadas de IPs ou computadores diferentes'),
        ...pendentes.map(x => h('div', { class: 'alerta-acesso-item' },
          h('b', {}, x.nome), h('span', { class: 'pequeno' }, ' (' + x.matriculas.join(' / ') + ')'), ' — ',
          alertasAcesso(x).map(a => a.txt).join('; '), h('span', { class: 'espaco' }),
          h('button', { class: 'btn sec peq', onclick: () => modalAcessos(x) }, 'Ver acessos'),
          h('button', { class: 'btn sec peq', title: 'Esconder este alerta (volta a aparecer se surgir outro IP/computador)', onclick: () => { const c = lerCiente(); c[x.id] = assinaturaAlerta(x); localStorage.setItem(CHAVE_CIENTE, JSON.stringify(c)); desenharAlertas(ativos); } }, '✓ Ciente')))));
    }
    // som e aviso só para alertas que surgiram desde a última atualização
    const assin = new Set(comAlerta.filter(x => alertasAcesso(x).some(a => a.grave)).map(x => x.id + '@' + assinaturaAlerta(x)));
    if (alertasVistos) {
      const novos = [...assin].filter(a => !alertasVistos.has(a));
      if (novos.length) { tocarAlarme(0.25); toast('🚨 Nova prova acessada de outro IP/computador — veja o alerta no topo.', 'erro', 8000); }
    }
    alertasVistos = assin;
  }

  carregar();
  timerMonitor = setInterval(() => { if (auto.checked) carregar(); }, 20000);
}

/* ---------------- Correção ---------------- */
async function abaCorrecao(el) {
  const lista = h('div', { class: 'lista-correcao' });
  const det = h('div');
  el.append(h('div', { class: 'correcao-layout' }, lista, det));
  let ts = [];
  try { ts = (await adm('adminListar')).tentativas; } catch (e) { falha(e); return; }
  ts.sort((a, b) => a.nome.localeCompare(b.nome));
  const desenharLista = () => {
    lista.innerHTML = '';
    if (!ts.length) lista.append(h('div', { style: { padding: '14px' }, class: 'mudo' }, 'Nenhuma prova.'));
    ts.forEach(x => lista.append(h('button', { class: x.id === selecionada ? 'ativo' : '', onclick: () => { selecionada = x.id; desenharLista(); abrir(x.id); } },
      h('b', {}, x.nome), ' ', seloTipo(x),
      h('small', {}, (ROT_STATUS[x.status] || [x.status])[0] + ' · ' + (x.statusCorrecao === 'corrigida' ? '✔ corrigida' : x.statusCorrecao === 'rascunho' ? '✎ rascunho' : 'pendente') + (x.liberado ? ' · liberada' : '') + ' · nota ' + fmtNota(x.notaFinal)))));
  };
  desenharLista();
  if (selecionada) abrir(selecionada); else det.append(h('div', { class: 'cartao mudo' }, 'Selecione uma prova à esquerda.'));

  async function abrir(id) {
    det.innerHTML = '';
    det.append(h('div', { class: 'cartao' }, 'Carregando…'));
    let d;
    try { d = await adm('adminTentativa', { id }); } catch (e) { falha(e); return; }
    det.innerHTML = '';
    const R = d.resumo, cor = d.correcao || {};
    const discs = d.questoes.filter(q => q.tipo !== 'objetiva');
    const objs = d.questoes.filter(q => q.tipo === 'objetiva');
    const valorObj = objs.reduce((a, q) => a + q.valor, 0);
    const notas = {};
    const totalEl = h('b', { style: { fontSize: '1.4rem', color: 'var(--azul)' } });
    const recalcular = () => {
      let s = d.objetivas.nota;
      discs.forEach(q => {
        const v = parseFloat(String(notas[q.id].nota.value).replace(',', '.'));
        if (!isNaN(v)) s += v; else if (q.tipo === 'interativa') s += d.verificacao[q.id].sugestao;
      });
      totalEl.textContent = fmtNota(s);
    };
    const temCodigo = d.questoes.some(q => q.tipo === 'codigo');
    const btnTestes = h('button', { class: 'btn', onclick: async () => {
      btnTestes.disabled = true; btnTestes.textContent = '⟳ Testando…';
      try {
        await rodarTestes(d, q => { btnTestes.textContent = '⟳ Testando ' + q + '…'; });
        toast('Testes executados e salvos.', 'ok'); abrir(id);
      } catch (e) { falha(e); btnTestes.disabled = false; btnTestes.textContent = '▶ Executar testes de código'; }
    } }, '▶ Executar testes de código');
    det.append(h('div', { class: 'cartao' },
      h('div', { class: 'linha-flex' }, h('h2', { style: { margin: 0 } }, R.nome), seloTipo(R), selo(R.status), R.liberado ? h('span', { class: 'selo entregue' }, 'resultado liberado') : null,
        h('span', { class: 'espaco' }), h('span', {}, 'Nota final: '), totalEl),
      h('p', { class: 'pequeno mudo' }, `Matrículas ${R.matriculas.join(' / ')} · id ${R.id} · código ${R.codigo} · início ${fmtDataHora(R.criadoEm)} · entrega ${fmtDataHora(R.entregueEm)}`),
      h('p', { class: 'pequeno' }, 'Ocorrências: ', h('b', {}, String(R.nEventos)), ' ', Object.entries(R.resumoEventos || {}).map(([k, v]) => (ROT_EVENTO[k] || k) + ': ' + v).join(' · '),
        R.arquivoUrl ? h('span', {}, ' · ', h('a', { href: R.arquivoUrl, target: '_blank' }, 'arquivo da prova (Drive)')) : null),
      temCodigo ? h('div', { class: 'linha-flex' }, btnTestes, h('span', { class: 'pequeno mudo' }, 'Roda o código Python do aluno/grupo neste navegador (Pyodide) com os exemplos do enunciado e os testes ocultos, e salva o resultado para a sugestão de nota e para o arquivo do LLM.')) : null));

    const tObj = h('table', { class: 'dados' }, h('tr', {}, ...['Questão', 'Tema', 'Marcada', 'Correta', ''].map(x => h('th', {}, x))));
    objs.forEach(q => {
      const o = d.objetivas.detalhes[q.id];
      const letra = idA => { const i = q.alternativas.findIndex(a => a.id === idA); return i >= 0 ? LETRAS[i] : '—'; };
      tObj.append(h('tr', {}, h('td', {}, 'Q' + q.numero), h('td', {}, q.titulo), h('td', {}, letra(o.marcada)), h('td', {}, letra(o.correta)),
        h('td', {}, o.acertou ? h('span', { class: 'selo entregue' }, '✔ +' + fmtNota(q.valor)) : h('span', { class: 'selo vermelho' }, '✘'))));
    });
    det.append(h('div', { class: 'cartao' }, h('div', { class: 'linha-flex' }, h('h3', { style: { margin: 0 } }, 'Objetivas (correção automática)'), h('span', { class: 'espaco' }), h('b', {}, fmtNota(d.objetivas.nota) + ' / ' + fmtNota(valorObj))),
      tObj,
      h('details', { class: 'colapso' }, h('summary', {}, 'Ver as questões objetivas como o grupo viu'),
        h('div', { html: objs.map(q => htmlQuestaoLeitura(q, d.respostas, { gabarito: true })).join('') }))));

    discs.forEach(q => {
      const v = d.verificacao[q.id];
      const atual = (cor.discursivas || {})[q.id] || {};
      const auto = q.tipo === 'interativa';
      const nota = h('input', { type: 'number', min: '0', max: String(q.valor), step: '0.05', style: { width: '110px' }, placeholder: auto ? fmtNota(v.sugestao) + ' (auto)' : '' });
      nota.value = atual.nota !== undefined ? atual.nota : '';
      const fb = h('textarea', { rows: '3', placeholder: 'Feedback para o aluno/grupo (aparece na página de resultado)' });
      fb.value = atual.feedback || '';
      notas[q.id] = { nota, fb, origem: atual.origem || 'manual' };
      nota.addEventListener('input', () => { notas[q.id].origem = 'manual'; recalcular(); });
      fb.addEventListener('input', () => { notas[q.id].origem = 'manual'; });
      det.append(h('div', { class: 'cartao' },
        h('details', { class: 'colapso', open: !auto }, h('summary', {}, `Q${q.numero} — ${q.titulo} (valor ${fmtNota(q.valor)})` + (auto ? ` — automática: ${fmtNota(v.sugestao)}` : '')),
          h('div', { html: htmlQuestaoLeitura(q, d.respostas, { gabarito: true }) }),
          h('details', { class: 'colapso' }, h('summary', {}, 'Rubrica'), h('p', { class: 'pequeno' }, q.rubrica)),
          v ? h('div', {}, h('h4', { style: { marginBottom: '4px' } }, auto ? 'Correção automática' : 'Testes do código'),
            h('div', { class: 'pequeno mudo' }, auto ? `Nota automática: ${fmtNota(v.sugestao)} de ${fmtNota(q.valor)}.` : (v.sugestaoMax ? `Sugestão pelos testes: ${fmtNota(v.sugestao)} de ${fmtNota(v.sugestaoMax)} (item de código). ` : '') + (v.obs || '')),
            h('div', { html: htmlVerificacao(Object.assign({}, v, { obs: '' })) })) : null),
        h('div', { class: 'bloco-nota' },
          h('div', {}, h('label', { class: 'campo' }, auto ? 'Nota (vazio = automática)' : 'Nota (0 a ' + fmtNota(q.valor) + ')', nota),
            !auto && v && v.sugestaoMax ? h('button', { class: 'btn sec peq', type: 'button', onclick: () => { nota.value = Math.min(q.valor, v.sugestao); notas[q.id].origem = 'manual'; recalcular(); } }, `Usar sugestão dos testes (${fmtNota(v.sugestao)})`) : null,
            atual.origem === 'llm' ? h('div', { class: 'pequeno', style: { marginTop: '6px' } }, h('span', { class: 'selo expirada' }, 'sugerida pelo LLM')) : null),
          h('label', { class: 'campo' }, 'Feedback', fb))));
    });

    const geral = h('textarea', { rows: '3', placeholder: 'Comentário geral para o aluno/grupo' });
    geral.value = cor.feedbackGeral || '';
    const salvar = async liberar => {
      const disc = {};
      discs.forEach(q => { const n = notas[q.id]; if (String(n.nota.value).trim() !== '') disc[q.id] = { nota: parseFloat(String(n.nota.value).replace(',', '.')), feedback: n.fb.value, origem: n.origem }; });
      const completa = discs.filter(q => q.tipo === 'codigo').every(q => disc[q.id]);
      try {
        const r = await adm('adminSalvarCorrecao', { id, correcao: { discursivas: disc, feedbackGeral: geral.value, status: completa ? 'corrigida' : 'rascunho' } });
        if (liberar) await adm('adminLiberar', { ids: [id], liberado: true });
        toast('Correção salva. Nota final: ' + fmtNota(r.notaFinal) + (liberar ? ' — resultado liberado.' : ''), 'ok');
        const x = ts.find(t => t.id === id); if (x) { x.notaFinal = r.notaFinal; x.statusCorrecao = completa ? 'corrigida' : 'rascunho'; if (liberar) x.liberado = true; }
        desenharLista();
        if (liberar) abrir(id);
      } catch (e) { falha(e); }
    };
    const alAc = alertasAcesso(R);
    det.append(h('div', { class: 'cartao' },
      h('label', { class: 'campo' }, 'Comentário geral', geral),
      h('details', { class: 'colapso', open: alAc.some(a => a.grave) }, h('summary', {}, '🌐 Acessos (IP e computador)' + (alAc.length ? ' — ⚠ ' + alAc.map(a => a.txt).join('; ') : '')),
        tabelaAcessos(R)),
      h('details', { class: 'colapso', open: R.nEventos > 0 }, h('summary', {}, `Eventos e ocorrências (${(d.eventos || []).length}) — desfazer/restaurar`),
        listaOcorrencias(id, d.eventos || [], resumo => { const x = ts.find(t => t.id === id); if (x) x.nEventos = resumo.nEventos; })),
      h('div', { class: 'linha-flex', style: { marginTop: '12px' } },
        h('button', { class: 'btn', onclick: () => salvar(false) }, '💾 Salvar correção'),
        h('button', { class: 'btn sucesso', onclick: () => salvar(true) }, '💾 Salvar e liberar resultado'),
        R.liberado ? h('button', { class: 'btn sec', onclick: async () => { await adm('adminLiberar', { ids: [id], liberado: false }); toast('Resultado ocultado.'); abrir(id); } }, 'Ocultar resultado') : null,
        h('span', { class: 'espaco' }),
        h('button', { class: 'btn sec', onclick: () => { const i = ts.findIndex(t => t.id === id); if (i < ts.length - 1) { selecionada = ts[i + 1].id; desenharLista(); abrir(selecionada); } } }, 'Próxima prova →'))));
    recalcular();
  }
}

/* ---------------- Configuração ---------------- */
const paraLocal = ms => { if (!ms) return ''; const d = new Date(Number(ms)); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

async function abaConfig(el) {
  try { cfg = (await adm('adminLogin')).config; } catch (e) { falha(e); return; }
  const campos = {};
  const campo = (k, rot, tipo = 'text', dica = '') => {
    const i = h('input', { type: tipo });
    i.value = tipo === 'datetime-local' ? paraLocal(cfg[k]) : (cfg[k] ?? '');
    campos[k] = i;
    return h('label', { class: 'campo' }, rot, dica ? h('span', { class: 'dica' }, ' — ' + dica) : null, i);
  };
  const chk = (k, rot) => { const i = h('input', { type: 'checkbox' }); i.checked = !!cfg[k]; campos[k] = i; return h('label', { class: 'check', style: { marginBottom: '10px' } }, i, rot); };
  const area = (k, rot) => { const i = h('textarea', { rows: '3' }); i.value = cfg[k] || ''; campos[k] = i; return h('label', { class: 'campo' }, rot, i); };
  const salvar = async () => {
    const novo = {};
    for (const [k, i] of Object.entries(campos)) {
      if (i.type === 'checkbox') novo[k] = i.checked;
      else if (i.type === 'datetime-local') novo[k] = i.value ? new Date(i.value).getTime() : 0;
      else if (i.type === 'number') novo[k] = Number(i.value);
      else novo[k] = i.value;
    }
    try { cfg = (await adm('adminSalvarConfig', { config: novo })).config; toast('Configuração salva.', 'ok'); } catch (e) { falha(e); }
  };
  const lista = h('textarea', { rows: '8', placeholder: '202301234;Nome do aluno;CC3TA\n202305678;Aluno atendido pelo SAE;CC3TA;SAE' });
  adm('adminAlunos').then(r => { lista.value = r.alunos.map(a => [a.matricula, a.nome, a.turma, a.sae].join(';').replace(/;+$/, '')).join('\n'); }).catch(() => {});
  const novaSenha = h('input', { type: 'password', placeholder: 'Nova senha (mín. 6 caracteres)' });
  el.append(h('div', { class: 'grade-2' },
    h('div', {},
      h('div', { class: 'cartao' }, h('h3', {}, 'Horário'),
        campo('inicio', 'Início (abertura do acesso)', 'datetime-local'),
        campo('fim', 'Horário máximo da prova', 'datetime-local', 'após este horário ninguém começa e todas as provas são encerradas'),
        campo('duracaoMin', 'Duração (minutos)', 'number'),
        campo('toleranciaEnvioMin', 'Tolerância para o envio automático chegar (min)', 'number'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, 'Grupos e tipos de prova'),
        campo('maxIntegrantes', 'Máximo de integrantes por prova', 'number', '1 = só individual; 2 = até dupla; 3 = até trio…'),
        h('p', { class: 'pequeno mudo' }, 'O aluno pode fazer sozinho ou adicionar colegas na página inicial; colegas atrasados podem ser adicionados durante a prova (botão “👥 Integrantes”).'),
        h('p', { class: 'pequeno mudo' }, 'Tipo único (A), carregado automaticamente. A prova tem 2 objetivas, 2 interativas e 1 implementação em Python; 10,0 pontos. Com o código SAE, o aluno recebe a prova adaptada.'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, '🔑 Código de acesso'),
        chk('exigirCodigoAcesso', 'Exigir o código de acesso para iniciar a prova regular (recomendado)'),
        campo('codigoAcesso', 'Código de acesso', 'text', 'informe aos alunos somente na hora da prova; vazio = ninguém inicia até você gerar um'),
        h('p', { class: 'pequeno mudo' }, 'O aluno digita o código no campo “Código de acesso” da página inicial. Retomar uma prova já iniciada não pede o código (a trava por computador protege a retomada). O código da prova sem prazo também dá acesso; o SAE continua com o código próprio. Depois de 6 códigos errados em 10 minutos, a matrícula e o computador ficam bloqueados por 10 minutos. O código aparece em destaque no Monitoramento, onde também pode ser trocado e projetado.'),
        h('div', { class: 'linha-flex' },
          h('button', { class: 'btn sec', type: 'button', onclick: async () => { try { const r = await adm('adminCodigoAcesso', {}); cfg = r.config; campos.codigoAcesso.value = r.codigoAcesso; campos.exigirCodigoAcesso.checked = true; toast('Novo código de acesso: ' + r.codigoAcesso, 'ok'); } catch (e) { falha(e); } } }, '🎲 Gerar código aleatório'),
          h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração'))),
      h('div', { class: 'cartao' }, h('h3', {}, '🔓 Código da prova sem prazo'),
        campo('codigoSemPrazo', 'Código', 'text', 'quem digitar este código no campo “Código” da página inicial faz a prova SEM limite de tempo e mesmo fora do horário (ex.: segunda chamada). Deixe vazio para desativar.'),
        h('p', { class: 'pequeno mudo' }, 'O tipo de prova (A, B ou C) continua sendo escolhido pelo aluno. O monitoramento de ocorrências funciona normalmente. Troque o código depois de usá-lo, se quiser impedir novos acessos.'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, '♿ Prova adaptada (SAE)'),
        campo('codigoSAE', 'Código SAE', 'text', 'quem digitar este código no campo “Código” da página inicial faz a prova adaptada (padrão: SAE)'),
        chk('restringirSAE', 'Aceitar o código só para matrículas marcadas como SAE na lista de alunos (4ª coluna)'),
        h('p', { class: 'pequeno mudo' }, 'A prova SAE segue as diretrizes do SAE/NAC: 6 questões (10,0 pontos), objetivas com 4 alternativas, guia prático junto das questões, as 2 questões de código com o esqueleto pronto e itens a), b), c) com a pontuação de cada um, cabeçalho e quadro de instruções sempre disponíveis, fonte Arial maior com espaçamento 1,5. É individual, não tem limite de tempo nem registro de ocorrências (copiar e colar continuam bloqueados). Pode começar depois do horário máximo, mas não antes da abertura.'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, '🔒 Trava por computador'),
        chk('travarComputador', 'A prova só continua no computador/navegador em que foi iniciada (recomendado)'),
        h('p', { class: 'pequeno mudo' }, 'Quando ligada, ninguém consegue abrir a prova de uma matrícula em outro computador ou navegador enquanto ela estiver em andamento: o acesso é recusado na hora e aparece como alerta no Monitoramento. Se o computador do aluno travar, use “🔓 Liberar troca de computador” nas ações da prova: o próximo acesso vira o novo computador da prova e o antigo é desconectado.'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, '🔊 Alerta sonoro'),
        chk('somAlerta', 'Tocar um alarme no computador do aluno a cada ocorrência (saída da tela cheia, troca de aba, minimização ou perda de foco)'),
        h('p', { class: 'pequeno mudo' }, 'O som toca na hora em que a ocorrência começa e se repete a cada 4 s enquanto ela durar (até 8 vezes). Os navegadores só liberam o som depois de um clique — o clique em “Iniciar prova” já faz isso.'),
        h('button', { class: 'btn sec peq', type: 'button', onclick: async () => { const m = await import('./alarme.js'); m.desbloquearAudio(); setTimeout(() => m.tocarAlarme(), 60); } }, '▶ Ouvir o alarme'), ' ',
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração'))),
    h('div', {},
      h('div', { class: 'cartao' }, h('h3', {}, 'Identificação e instruções'),
        campo('titulo', 'Título da prova'), campo('disciplina', 'Disciplina'), campo('curso', 'Curso'), campo('turma', 'Turma'),
        campo('professor', 'Professor'), campo('periodo', 'Período'),
        area('consulta', 'Regra de consulta (aparece no quadro de instruções)'),
        area('instrucoesExtras', 'Instruções extras'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, 'Lista de alunos (opcional)'),
        h('p', { class: 'pequeno mudo' }, 'Uma linha por aluno: matrícula;nome;turma;SAE (a turma é opcional; escreva SAE na 4ª coluna só para quem faz a prova adaptada).'),
        chk('usarListaAlunos', 'Restringir o acesso às matrículas desta lista'),
        lista,
        h('div', { class: 'linha-flex', style: { marginTop: '8px' } },
          h('button', { class: 'btn sec', onclick: async () => { try { const r = await adm('adminAlunos', { lista: lista.value }); toast(r.alunos.length + ' aluno(s) salvos.', 'ok'); } catch (e) { falha(e); } } }, 'Salvar lista'),
          h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração'))),
      h('div', { class: 'cartao' }, h('h3', {}, 'Senha do professor'), novaSenha,
        h('button', { class: 'btn sec', style: { marginTop: '8px' }, onclick: async () => {
          try { await adm('adminSenha', { novaSenha: novaSenha.value }); senha = novaSenha.value; sessionStorage.setItem('prova_pdi3_prof_senha', senha); toast('Senha alterada.', 'ok'); } catch (e) { falha(e); }
        } }, 'Alterar senha')))));
}

/* ---------------- Slides para a aba Consulta ---------------- */
async function abaSlides(el) {
  let lista = [];
  try { lista = (await adm('adminLogin')).config.materiais || []; } catch (e) { falha(e); return; }
  const cont = h('div');
  const desenhar = () => {
    cont.innerHTML = '';
    if (!lista.length) cont.append(h('p', { class: 'mudo' }, 'Nenhum slide enviado ainda.'));
    lista.forEach((m, i) => {
      const tit = h('input', { type: 'text', value: m.titulo, style: { margin: 0 } });
      tit.addEventListener('change', () => mexer(m.id, { titulo: tit.value }));
      cont.append(h('div', { class: 'linha-flex', style: { borderBottom: '1px solid var(--borda)', padding: '8px 0' } },
        h('span', {}, '📄'), h('div', { style: { flex: '1' } }, tit),
        h('button', { class: 'btn sec peq', disabled: i === 0, onclick: () => mexer(m.id, { mover: -1 }) }, '↑'),
        h('button', { class: 'btn sec peq', disabled: i === lista.length - 1, onclick: () => mexer(m.id, { mover: 1 }) }, '↓'),
        h('button', { class: 'btn perigo peq', onclick: async () => { if (await confirmar({ titulo: 'Remover slide?', mensagem: m.titulo, perigo: true, ok: 'Remover' })) mexer(m.id, { remover: true }); } }, 'Remover')));
    });
  };
  const mexer = async (id, extra) => { try { lista = (await adm('adminMaterial', Object.assign({ id }, extra))).materiais; desenhar(); toast('Slides atualizados.', 'ok'); } catch (e) { falha(e); } };
  const arq = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true });
  const prog = h('div', { class: 'pequeno', style: { marginTop: '8px' } });
  const btn = h('button', { class: 'btn', style: { marginTop: '10px' } }, '⬆ Enviar');
  btn.addEventListener('click', async () => {
    if (!arq.files.length) { toast('Escolha um ou mais arquivos PDF.', 'aviso'); return; }
    btn.disabled = true;
    for (const f of Array.from(arq.files)) {
      if (!/\.pdf$/i.test(f.name)) { toast(f.name + ': envie arquivos PDF.', 'erro'); continue; }
      if (f.size > 20 * 1024 * 1024) { toast(f.name + ': arquivo acima de 20 MB.', 'erro'); continue; }
      prog.textContent = '⟳ Enviando ' + f.name + '…';
      const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
      try { lista = (await adm('adminUploadMaterial', { nome: f.name, titulo: f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '), base64: b64 }, { timeout: 300000 })).materiais; desenhar(); }
      catch (e) { falha(e); }
    }
    prog.textContent = '✔ Envio concluído.';
    arq.value = ''; btn.disabled = false;
  });
  el.append(h('div', { class: 'grade-2' },
    h('div', { class: 'cartao' }, h('h3', {}, 'Slides disponíveis na aba “Consulta”'),
      h('p', { class: 'pequeno mudo' }, 'Os alunos veem estes PDFs dentro da prova (botão “📚 Consulta” → “Slides das aulas”), sem sair da tela cheia. Edite o título direto na caixa; use ↑ ↓ para ordenar.'),
      cont),
    h('div', { class: 'cartao' }, h('h3', {}, 'Enviar slides (PDF)'),
      h('p', { class: 'pequeno mudo' }, 'Os arquivos ficam na pasta da prova no seu Google Drive e são entregues aos alunos pelo próprio Apps Script (não precisam ser públicos). Exporte os slides do PowerPoint como PDF. Limite: 20 MB por arquivo.'),
      arq, btn, prog)));
  desenhar();
}

/* ---------------- LLM e exportação ---------------- */
function abaLLM(el) {
  const progresso = h('div', { class: 'pequeno', style: { margin: '6px 0' } });
  const nomes = h('input', { type: 'checkbox' });
  const texto = h('textarea', { rows: '10', placeholder: 'Cole aqui a resposta do LLM (array JSON)…' });
  const sobres = h('input', { type: 'checkbox' });
  el.append(h('div', { class: 'grade-2' },
    h('div', {},
      h('div', { class: 'cartao' }, h('h3', {}, '1. Executar os testes de código de todas as provas entregues'),
        h('p', { class: 'pequeno mudo' }, 'Roda, neste navegador, o código Python de cada prova com os exemplos do enunciado e os testes ocultos (gabarito). O resultado entra na sugestão de nota e no arquivo do LLM. Na primeira vez, o Python leva alguns segundos para carregar; depois, cerca de um segundo por prova.'),
        progresso, h('button', { class: 'btn', onclick: () => testarTodas(progresso) }, '▶ Executar testes de todas')),
      h('div', { class: 'cartao' }, h('h3', {}, '2. Gerar arquivo para correção por LLM'),
        h('p', {}, 'Gera um único arquivo Markdown com as instruções de correção, as rubricas e o código Python da questão de implementação (Q5) de todas as provas que entregaram, com o resultado dos testes. Objetivas e questões interativas já são corrigidas automaticamente.'),
        h('label', { class: 'check', style: { marginBottom: '10px' } }, nomes, 'Incluir nomes e matrículas (por padrão o arquivo é anônimo, identificado só pelo id da tentativa)'),
        h('button', { class: 'btn', onclick: async () => {
          try { const r = await adm('adminExportLLM', { incluirNomes: nomes.checked }, { timeout: 300000 }); baixar('correcao_codigo_ed.md', r.markdown, 'text/markdown;charset=utf-8'); } catch (e) { falha(e); }
        } }, '⬇ Baixar arquivo (.md)')),
      h('div', { class: 'cartao' }, h('h3', {}, '3. Importar a correção do LLM'),
        h('p', { class: 'pequeno mudo' }, 'Cole o array JSON devolvido pelo LLM. As notas e feedbacks entram como rascunho (marcados “sugerida pelo LLM”) para você revisar na aba Correção antes de liberar.'),
        texto,
        h('label', { class: 'check', style: { margin: '8px 0' } }, sobres, 'Sobrescrever notas que eu já lancei manualmente'),
        h('button', { class: 'btn', onclick: async () => {
          try { const r = await adm('adminImportLLM', { texto: texto.value, sobrescrever: sobres.checked }); toast(`${r.aplicados} nota(s) importada(s); ${r.ignorados} ignorada(s).`, 'ok', 6000); } catch (e) { falha(e); }
        } }, '⬆ Importar'))),
    h('div', {},
      h('div', { class: 'cartao' }, h('h3', {}, 'Notas'),
        h('p', { class: 'pequeno mudo' }, 'Planilha CSV (separador “;”) com integrantes, matrículas, tipo de prova, ocorrências, objetivas, Q3 a Q5 e nota final (máximo 10,0).'),
        h('button', { class: 'btn sec', onclick: async () => { try { const r = await adm('adminExportCSV'); baixar('notas_ed.csv', '﻿' + r.csv, 'text/csv;charset=utf-8'); } catch (e) { falha(e); } } }, '⬇ Exportar notas (CSV)')),
      h('div', { class: 'cartao' }, h('h3', {}, 'Liberação dos resultados'),
        h('p', { class: 'pequeno mudo' }, 'Os alunos só veem a correção depois de liberada (matrícula de qualquer integrante + código de consulta). “Corrigida” = você salvou a correção da prova (questão de código Q5 com nota).'),
        h('div', { class: 'linha-flex' },
          h('button', { class: 'btn sucesso', onclick: () => liberarTodas(true) }, 'Liberar todas as corrigidas'),
          h('button', { class: 'btn sec', onclick: () => liberarTodas(false) }, 'Ocultar todas'))))));
}

async function testarTodas(prog) {
  let ts;
  try { ts = (await adm('adminListar')).tentativas.filter(t => t.status === 'entregue' || t.status === 'expirada'); } catch (e) { falha(e); return; }
  if (!ts.length) { prog.textContent = 'Nenhuma prova entregue.'; return; }
  let n = 0;
  for (const x of ts) {
    prog.textContent = `⟳ ${n + 1}/${ts.length} — ${x.nome}…`;
    try { const d = await adm('adminTentativa', { id: x.id }); await rodarTestes(d); n++; }
    catch (e) { toast(x.nome + ': ' + e.message, 'erro', 6000); }
  }
  prog.textContent = `✔ Testes executados em ${n} de ${ts.length} prova(s).`;
}

async function liberarTodas(lib) {
  try {
    const ts = (await adm('adminListar')).tentativas;
    const ids = ts.filter(t => !lib || t.statusCorrecao === 'corrigida').map(t => t.id);
    if (!(await confirmar({ titulo: lib ? 'Liberar resultados?' : 'Ocultar resultados?', mensagem: `${ids.length} prova(s) serão afetadas.`, ok: 'Confirmar' }))) return;
    const r = await adm('adminLiberar', { ids, liberado: lib });
    toast(r.alterados + ' prova(s) atualizadas.', 'ok');
  } catch (e) { falha(e); }
}

if (senha) adm('adminLogin').then(r => { cfg = r.config; painel(); }).catch(e => login(e.message)); else login();
