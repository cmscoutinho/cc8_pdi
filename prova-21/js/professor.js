// professor.js — painel do professor: monitoramento, correção, configuração e LLM/exportação
import { $, h, esc, toast, confirmar, baixar, fmtDataHora, fmtHora, fmtDuracao, fmtNota, cabecalhoInstitucional } from './util.js';
import { api, agoraServidor } from './api.js';
import { htmlQuestaoLeitura, htmlVerificacao } from './render.js';
import { Python } from './python.js';

const app = $('#app');
const LETRAS = 'ABCDE';
let senha = sessionStorage.getItem('prova_pdi_prof_senha') || '';
let cfg = null;
let abaAtual = 'monitor';
let timerMonitor = null;
let selecionada = null;

const adm = (acao, dados = {}, op) => api(acao, Object.assign({ senha }, dados), op);

const ROT_STATUS = { em_andamento: ['Em andamento', 'andamento'], entregue: ['Entregue', 'entregue'], expirada: ['Expirada (auto)', 'expirada'], excluida: ['Excluída', 'cinza'] };
const ROT_EVENTO = { saiu_tela_cheia: 'tela cheia', aba_oculta: 'aba/minimizar', perdeu_foco: 'foco', retomada: 'retomada', recarregou: 'recarga' };

const selo = status => { const r = ROT_STATUS[status] || [status, 'cinza']; return h('span', { class: 'selo ' + r[1] }, r[0]); };
const seloTipo = x => h('span', {}, h('span', { class: 'selo ' + (x.turma ? 'expirada' : 'andamento') }, x.rotuloTipo || x.tipo), x.sae ? h('span', { class: 'selo vermelho', style: { marginLeft: '4px' }, title: 'Aberta com o código SAE: sem limite de tempo e sem registro de ocorrências' }, 'SAE') : null);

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
    try { cfg = (await adm('adminLogin')).config; sessionStorage.setItem('prova_pdi_prof_senha', senha); painel(); }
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
    h('button', { class: 'btn sec peq', onclick: () => { sessionStorage.removeItem('prova_pdi_prof_senha'); senha = ''; login(); } }, 'Sair'))),
  h('div', { class: 'pagina', style: { maxWidth: '1400px' } },
    h('div', { class: 'abas' }, ...abas.map(([id, rot]) => h('button', { class: id === abaAtual ? 'ativa' : '', onclick: () => { abaAtual = id; painel(); } }, rot))),
    conteudo));
  clearInterval(timerMonitor);
  ({ monitor: abaMonitor, correcao: abaCorrecao, slides: abaSlides, config: abaConfig, llm: abaLLM })[abaAtual](conteudo);
}

function falha(e) {
  if (e.codigo === 'NAO_AUTORIZADO') { sessionStorage.removeItem('prova_pdi_prof_senha'); login(e.message); return; }
  toast(e.message, 'erro', 6000);
}

/* ---------------- Monitoramento ---------------- */
async function abaMonitor(el) {
  const kpis = h('div', { class: 'kpis' });
  const faixa = h('div', { class: 'faixa-estado info' });
  const tab = h('div', { style: { overflowX: 'auto' } });
  const auto = h('input', { type: 'checkbox', checked: true });
  const excl = h('input', { type: 'checkbox' });
  excl.addEventListener('change', () => carregar());
  el.append(faixa, h('div', { class: 'linha-flex', style: { marginBottom: '10px' } },
    h('label', { class: 'check' }, auto, 'Atualizar automaticamente (20 s)'),
    h('label', { class: 'check' }, excl, 'Mostrar tentativas excluídas'), h('span', { class: 'espaco' }),
    h('button', { class: 'btn sec peq', onclick: () => carregar() }, '↻ Atualizar agora')), kpis, tab);

  async function carregar() {
    let r;
    try { r = await adm('adminListar', { incluirExcluidas: excl.checked }); } catch (e) { falha(e); return; }
    cfg = r.config;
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
      k(ativos.reduce((a, t) => a + t.nEventos, 0), 'ocorrências registradas'));
    const t = h('table', { class: 'dados' });
    t.append(h('tr', {}, ...['Aluno(s)', 'Prova', 'Status', 'Início', 'Tempo', 'Último salvamento', 'Ocorrências', 'Automática', 'Final', 'Ações'].map(x => h('th', {}, x))));
    ts.sort((a, b) => a.criadoEm - b.criadoEm).forEach(x => {
      const oc = Object.entries(x.resumoEventos || {}).map(([k2, v]) => (ROT_EVENTO[k2] || k2) + ': ' + v).join(' · ');
      const opcoes = x.status === 'excluida'
        ? [['restaurar', 'Restaurar tentativa']]
        : [['estender:10', '+10 min'], ['estender:30', '+30 min'], ['forcarEntrega', 'Forçar entrega'], ['novoCodigo', 'Gerar novo código'], ['excluir', 'Excluir tentativa']];
      const acoes = h('select', { style: { width: 'auto', margin: 0, padding: '4px 6px' } }, h('option', { value: '' }, 'Ações…'), ...opcoes.map(([v, l]) => h('option', { value: v }, l)));
      acoes.addEventListener('change', async () => {
        const [op, min] = acoes.value.split(':');
        const rotulo = acoes.options[acoes.selectedIndex].text;
        acoes.value = '';
        if (!op) return;
        if (!(await confirmar({ titulo: 'Confirmar ação', mensagem: `Aplicar “${rotulo}” para ${x.nome}?`, perigo: ['excluir', 'forcarEntrega'].includes(op) }))) return;
        try { await adm('adminAcao', { id: x.id, op, minutos: Number(min || 0) }); toast('Ação aplicada.', 'ok'); carregar(); } catch (e) { falha(e); }
      });
      let tempo;
      if (x.status !== 'em_andamento') tempo = x.entregueEm ? 'entregue ' + fmtHora(x.entregueEm) : '—';
      else if (x.prazo === null) tempo = h('span', { class: 'selo expirada' }, 'tempo livre');
      else { const rest = x.prazo - agora; tempo = h('span', { style: { fontFamily: 'var(--mono)', color: rest < 600000 ? 'var(--vermelho)' : '' } }, rest > 0 ? fmtDuracao(rest) : 'esgotado'); }
      t.append(h('tr', {},
        h('td', {}, h('b', {}, x.nome), h('div', { class: 'pequeno mudo' }, x.matriculas.join(' / ') + ' · ' + x.id + ' · código ' + x.codigo)),
        h('td', {}, seloTipo(x)),
        h('td', {}, selo(x.status)),
        h('td', {}, fmtHora(x.criadoEm)),
        h('td', {}, tempo, x.extraMin ? h('div', { class: 'pequeno mudo' }, '+' + x.extraMin + ' min') : null),
        h('td', {}, x.ultimoSalvamento ? 'há ' + fmtDuracao(agora - x.ultimoSalvamento) : '—'),
        h('td', {}, h('button', { class: 'selo-botao', title: 'Ver, desfazer ou restaurar ocorrências', onclick: () => modalOcorrencias(x, () => carregar()) },
          x.nEventos ? h('span', { class: 'selo vermelho' }, String(x.nEventos)) : h('span', { class: 'selo cinza' }, '0'), h('span', { class: 'pequeno' }, ' gerenciar')), oc ? h('div', { class: 'pequeno mudo' }, oc) : null),
        h('td', {}, fmtNota(x.notaObj)),
        h('td', {}, h('b', {}, fmtNota(x.notaFinal)), h('div', { class: 'pequeno mudo' }, x.liberado ? 'liberada' : x.statusCorrecao)),
        h('td', {}, acoes, ' ', x.status !== 'excluida' ? h('button', { class: 'btn sec peq', onclick: () => { selecionada = x.id; abaAtual = 'correcao'; painel(); } }, 'Abrir') : null)));
    });
    tab.innerHTML = '';
    tab.append(ts.length ? t : h('div', { class: 'cartao mudo' }, 'Ninguém iniciou a prova ainda.'));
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
      btnTestes.disabled = true; btnTestes.textContent = '⟳ Carregando Python…';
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
      temCodigo ? h('div', { class: 'linha-flex' }, btnTestes, h('span', { class: 'pequeno mudo' }, 'Roda o código do grupo neste navegador (Python/Pyodide) com os exemplos do enunciado e os testes ocultos, e salva o resultado para a sugestão de nota e para o arquivo do LLM.')) : null));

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
    det.append(h('div', { class: 'cartao' },
      h('label', { class: 'campo' }, 'Comentário geral', geral),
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
  const lista = h('textarea', { rows: '8', placeholder: '202301234;Nome do aluno;CC8MA\n202305678;Outro aluno;CC8NA' });
  adm('adminAlunos').then(r => { lista.value = r.alunos.map(a => [a.matricula, a.nome, a.turma].join(';').replace(/;$/, '')).join('\n'); }).catch(() => {});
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
        h('p', { class: 'pequeno mudo' }, 'Tipos A, B e C: escolhidos na página inicial sem código. Digitando a turma no campo “Código”, aparecem os tipos da turma: CC8MA → CC8MA-1 e CC8MA-2; CC8NA → CC8NA-1 e CC8NA-2. Todos têm a mesma estrutura (2 objetivas, 3 interativas e 1 implementação em Python; 4,0 pontos).'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, '♿ Código SAE'),
        campo('codigoSAE', 'Código SAE', 'text', 'quem digitar este código no campo “Código” da página inicial faz a prova sem limite de tempo (padrão: SAE)'),
        (() => {
          const sel = h('select');
          Object.keys(cfg.rotulosTipo || {}).forEach(t => sel.append(h('option', { value: t }, cfg.rotulosTipo[t])));
          sel.value = cfg.tipoSAE || 'A';
          campos.tipoSAE = sel;
          return h('label', { class: 'campo' }, 'Tipo de prova do SAE', h('span', { class: 'dica' }, ' — carregado automaticamente para quem usa o código SAE'), sel);
        })(),
        h('p', { class: 'pequeno mudo' }, 'Com o código SAE, as opções de tipo somem da página inicial e o aluno recebe o tipo escolhido acima, com as mesmas questões desse tipo. A prova é individual, não tem cronômetro, não exige tela cheia e não registra ocorrências. Pode começar a qualquer momento depois da abertura, inclusive depois do horário máximo. Na lista de provas, ela aparece com a marca SAE. As provas que já existem não mudam.'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração'))),
    h('div', {},
      h('div', { class: 'cartao' }, h('h3', {}, 'Identificação e instruções'),
        campo('titulo', 'Título da prova'), campo('disciplina', 'Disciplina'), campo('curso', 'Curso'), campo('turma', 'Turmas'),
        campo('professor', 'Professor'), campo('periodo', 'Período'),
        area('consulta', 'Regra de consulta (aparece no quadro de instruções)'),
        area('instrucoesExtras', 'Instruções extras'),
        h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração')),
      h('div', { class: 'cartao' }, h('h3', {}, 'Lista de alunos (opcional)'),
        h('p', { class: 'pequeno mudo' }, 'Uma linha por aluno: matrícula;nome;turma (a turma é opcional e serve só como referência).'),
        chk('usarListaAlunos', 'Restringir o acesso às matrículas desta lista'),
        lista,
        h('div', { class: 'linha-flex', style: { marginTop: '8px' } },
          h('button', { class: 'btn sec', onclick: async () => { try { const r = await adm('adminAlunos', { lista: lista.value }); toast(r.alunos.length + ' aluno(s) salvos.', 'ok'); } catch (e) { falha(e); } } }, 'Salvar lista'),
          h('button', { class: 'btn', onclick: salvar }, '💾 Salvar configuração'))),
      h('div', { class: 'cartao' }, h('h3', {}, 'Senha do professor'), novaSenha,
        h('button', { class: 'btn sec', style: { marginTop: '8px' }, onclick: async () => {
          try { await adm('adminSenha', { novaSenha: novaSenha.value }); senha = novaSenha.value; sessionStorage.setItem('prova_pdi_prof_senha', senha); toast('Senha alterada.', 'ok'); } catch (e) { falha(e); }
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
        h('p', { class: 'pequeno mudo' }, 'Roda, neste navegador, o código Python de cada prova com os exemplos do enunciado e os testes ocultos (gabarito). O resultado entra na sugestão de nota e no arquivo do LLM. Pode levar alguns segundos por prova.'),
        progresso, h('button', { class: 'btn', onclick: () => testarTodas(progresso) }, '▶ Executar testes de todas')),
      h('div', { class: 'cartao' }, h('h3', {}, '2. Gerar arquivo para correção por LLM'),
        h('p', {}, 'Gera um único arquivo Markdown com as instruções de correção, as rubricas, o código e as respostas em texto da questão de implementação (Q6) de todas as provas que entregaram, com o resultado dos testes. Objetivas e questões interativas já são corrigidas automaticamente.'),
        h('label', { class: 'check', style: { marginBottom: '10px' } }, nomes, 'Incluir nomes e matrículas (por padrão o arquivo é anônimo, identificado só pelo id da tentativa)'),
        h('button', { class: 'btn', onclick: async () => {
          try { const r = await adm('adminExportLLM', { incluirNomes: nomes.checked }, { timeout: 300000 }); baixar('correcao_codigo_pdi.md', r.markdown, 'text/markdown;charset=utf-8'); } catch (e) { falha(e); }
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
        h('p', { class: 'pequeno mudo' }, 'Planilha CSV (separador “;”) com integrantes, matrículas, tipo de prova, ocorrências, objetivas, Q3 a Q6 e nota final (máximo 4,0).'),
        h('button', { class: 'btn sec', onclick: async () => { try { const r = await adm('adminExportCSV'); baixar('notas_pdi.csv', '﻿' + r.csv, 'text/csv;charset=utf-8'); } catch (e) { falha(e); } } }, '⬇ Exportar notas (CSV)')),
      h('div', { class: 'cartao' }, h('h3', {}, 'Liberação dos resultados'),
        h('p', { class: 'pequeno mudo' }, 'Os alunos só veem a correção depois de liberada (matrícula de qualquer integrante + código de consulta). “Corrigida” = a questão de código (Q6) tem nota.'),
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
