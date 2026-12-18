// render.js — montagem das questões (interativa e somente leitura) e do arquivo de prova
import { h, esc, fmtDataHora, fmtNota } from './util.js';
import { Tabela, htmlTabela, Pontos, htmlPontos } from './componentes/pdi.js';
import { EditorCodigo, htmlCodigo } from './componentes/codigo.js';

const LETRAS = 'ABCDE';
const TIPO_Q = { objetiva: 'Objetiva', interativa: 'Interativa', codigo: 'Implementação' };

export function htmlFigura(fig) {
  if (!fig) return '';
  if (fig.tipo === 'html') return '<div class="figura">' + fig.html + '</div>';
  return '';
}

/** Indica se um item tem alguma resposta (para o mapa de progresso). */
export function itemRespondido(item, v) {
  if (v === undefined || v === null || v === '') return false;
  switch (item.tipo) {
    case 'tabela': return Object.values(v).some(l => Array.isArray(l) && l.some(x => String(x == null ? '' : x).trim() !== ''));
    case 'pontos': return !!v.pts && Object.keys(v.pts).length > 0;
    case 'codigo': return typeof v.codigo === 'string' && v.codigo.trim() !== String((item.config || {}).inicial || '').trim();
    default: return String(v).trim() !== '';
  }
}

export function progressoQuestao(q, respostas) {
  if (q.tipo === 'objetiva') return respostas[q.id] ? 1 : 0;
  if (!q.itens.length) return 0;
  return q.itens.filter(i => itemRespondido(i, respostas[i.id])).length / q.itens.length;
}

function cabecalhoQuestao(q) {
  return h('div', { class: 'questao-cab' },
    h('span', { class: 'num' }, 'Questão ' + q.numero),
    h('span', { class: 'tit' }, q.titulo || ''),
    h('span', { class: 'valor', html: (TIPO_Q[q.tipo] || '') + ' · ' + fmtNota(q.valor) + ' ponto(s)' }));
}

/* ============================================================
 *  Montagem interativa
 * ============================================================ */

/** ctx: {respostas, aoMudar(itemId, valor), python} */
export function montarQuestao(cont, q, ctx) {
  cont.innerHTML = '';
  const caixa = h('article', { class: 'questao q-' + q.tipo });
  caixa.append(cabecalhoQuestao(q), h('div', { class: 'enunciado', html: q.enunciado }));
  if (q.figura) caixa.append(h('div', { html: htmlFigura(q.figura) }));

  if (q.tipo === 'objetiva') {
    const lista = h('div', { class: 'alternativas', role: 'radiogroup' });
    const desenhar = () => {
      lista.innerHTML = '';
      q.alternativas.forEach((a, i) => {
        const marcada = ctx.respostas[q.id] === a.id;
        lista.append(h('label', { class: 'alternativa' + (marcada ? ' marcada' : ''), onclick: () => { ctx.aoMudar(q.id, marcada ? '' : a.id); desenhar(); } },
          h('span', { class: 'letra' }, LETRAS[i]), h('span', { html: a.html })));
      });
    };
    desenhar();
    caixa.append(lista, h('p', { class: 'pequeno mudo', style: { marginTop: '10px' } }, 'Clique novamente na alternativa marcada para desmarcá-la.'));
    cont.append(caixa);
    return;
  }

  q.itens.forEach(item => {
    const bloco = h('section', { class: 'item' });
    bloco.append(h('div', { class: 'rotulo', html: item.rotulo + (/ponto/.test(item.rotulo) ? '' : ` <span class="valor-item">(${fmtNota(item.valor)})</span>`) }));
    const alvo = h('div');
    bloco.append(alvo);
    const cfg = item.config || {};
    const val = ctx.respostas[item.id];
    const mudar = v => ctx.aoMudar(item.id, v);
    switch (item.tipo) {
      case 'texto': {
        const ta = h('textarea', { rows: String(cfg.linhas || 4), spellcheck: 'false' });
        ta.value = val || '';
        ta.addEventListener('input', () => mudar(ta.value));
        alvo.append(ta);
        break;
      }
      case 'escolha': {
        const grupo = h('div', { class: 'alternativas' });
        const desenhar = () => {
          grupo.innerHTML = '';
          (cfg.opcoes || []).forEach((o, i) => {
            const marcada = ctx.respostas[item.id] === o.id;
            grupo.append(h('label', { class: 'alternativa' + (marcada ? ' marcada' : ''), style: { padding: '7px 12px' }, onclick: () => { mudar(marcada ? '' : o.id); desenhar(); } },
              h('span', { class: 'letra' }, String(i + 1)), h('span', {}, o.texto)));
          });
        };
        desenhar();
        alvo.append(grupo);
        break;
      }
      case 'numero': {
        const inp = h('input', { type: 'text', inputmode: 'numeric', class: 'inp-numero', placeholder: cfg.placeholder || '', autocomplete: 'off', spellcheck: 'false' });
        inp.value = val === undefined || val === null ? '' : String(val);
        inp.addEventListener('input', () => mudar(inp.value.trim()));
        alvo.append(inp);
        break;
      }
      case 'tabela': new Tabela(alvo, Object.assign({}, cfg, { valor: val, aoMudar: mudar })); break;
      case 'pontos': new Pontos(alvo, Object.assign({}, cfg, { valor: val, aoMudar: mudar })); break;
      case 'codigo': new EditorCodigo(alvo, { config: cfg, valor: val, aoMudar: mudar, python: ctx.python }); break;
    }
    caixa.append(bloco);
  });
  cont.append(caixa);
}

/* ============================================================
 *  Somente leitura (HTML em string)
 * ============================================================ */

export function htmlItemLeitura(item, respostas, gabarito) {
  const v = respostas[item.id];
  const cfg = item.config || {};
  switch (item.tipo) {
    case 'texto':
      return '<div class="resposta-lida">' + (v ? esc(v) : '<span class="mudo">(em branco)</span>') + '</div>';
    case 'escolha': {
      const o = (cfg.opcoes || []).find(x => x.id === v);
      return '<div class="resposta-lida">' + (o ? esc(o.texto) : '<span class="mudo">(não respondido)</span>') + '</div>';
    }
    case 'numero':
      return '<div class="resposta-lida">' + (v !== undefined && v !== null && String(v) !== '' ? esc(v) : '<span class="mudo">(em branco)</span>') + (gabarito ? ` <span class="pequeno mudo">· esperado: <b>${esc(gabarito[item.id])}</b></span>` : '') + '</div>';
    case 'tabela': return htmlTabela(cfg, v, gabarito && gabarito[item.id]);
    case 'pontos': return htmlPontos(cfg, v, gabarito && gabarito[item.id]);
    case 'codigo': return htmlCodigo(cfg, v);
    default: return esc(JSON.stringify(v));
  }
}

/** extras: {gabarito, nota, feedback, verificacao, mostrarVerificacao} */
export function htmlQuestaoLeitura(q, respostas, extras = {}) {
  let s = `<article class="questao" style="margin-bottom:18px"><div class="questao-cab"><span class="num">Questão ${q.numero}</span><span class="tit">${esc(q.titulo || '')}</span><span class="valor">${TIPO_Q[q.tipo] || ''} · ${fmtNota(q.valor)} ponto(s)`;
  if (extras.nota !== undefined && extras.nota !== null) s += ` · <b style="color:var(--azul)">nota: ${fmtNota(extras.nota)}</b>`;
  s += '</span></div>';
  s += `<div class="enunciado">${q.enunciado}</div>` + htmlFigura(q.figura);
  if (q.tipo === 'objetiva') {
    s += '<div class="alternativas">';
    q.alternativas.forEach((a, i) => {
      const marcada = respostas[q.id] === a.id;
      let cls = marcada ? ' marcada' : '';
      if (extras.gabarito && q.correta) { if (a.id === q.correta) cls = ' correta'; else if (marcada) cls = ' errada'; }
      s += `<div class="alternativa${cls}"><span class="letra">${LETRAS[i]}</span><span>${a.html}${marcada ? ' <b>(marcada)</b>' : ''}${extras.gabarito && a.id === q.correta ? ' <b style="color:var(--verde)">✓ correta</b>' : ''}</span></div>`;
    });
    s += '</div>';
    if (!respostas[q.id]) s += '<p class="pequeno mudo">Questão não respondida.</p>';
  } else {
    q.itens.forEach(it => {
      s += `<section class="item"><div class="rotulo">${it.rotulo}${/ponto/.test(it.rotulo) ? '' : ` <span class="valor-item">(${fmtNota(it.valor)})</span>`}</div>${htmlItemLeitura(it, respostas, extras.gabarito ? q.gabarito : null)}</section>`;
    });
  }
  if (extras.verificacao && extras.mostrarVerificacao) s += htmlVerificacao(extras.verificacao);
  if (extras.feedback) s += `<div class="aviso-box" style="margin-top:14px"><b>Comentário do professor:</b><div style="white-space:pre-wrap">${esc(extras.feedback)}</div></div>`;
  return s + '</article>';
}

export function htmlVerificacao(vq) {
  if (!vq || !vq.itens || !vq.itens.length) return vq && vq.obs ? `<p class="pequeno mudo">${esc(vq.obs)}</p>` : '';
  let s = '<table class="verif"><tr><th style="width:34px"></th><th>Verificação</th><th>Resposta</th><th>Esperado</th></tr>';
  vq.itens.forEach(i => {
    const ok = i.ok === true ? '<td class="ok">✔</td>' : i.ok === false ? '<td class="nok">✘</td>' : '<td class="centro">•</td>';
    s += `<tr>${ok}<td>${esc(i.rotulo)}</td><td><pre>${esc(i.obtido)}</pre></td><td><pre>${esc(i.esperado)}</pre></td></tr>`;
  });
  return s + '</table>' + (vq.obs ? `<p class="pequeno mudo">${esc(vq.obs)}</p>` : '');
}

export function nomesDupla(sessao) {
  const n = sessao.nomes || [], m = sessao.matriculas || [];
  const l = n.map((x, i) => x + (m[i] ? ' (' + m[i] + ')' : ''));
  return l.length <= 1 ? (l[0] || '') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1];
}

/** Cabeçalho + quadro de instruções (usado no arquivo da prova). */
export function htmlCabecalhoProva({ config, sessao, logo, data, semInstrucoes }) {
  return `<div class="cab-prova"><div class="cab-prova-topo">${logo ? `<img src="${logo}" alt="CESUPA">` : ''}<div><div class="inst">Centro Universitário do Estado do Pará</div>` +
    `<div class="disc">${esc(config.disciplina || '')}</div></div></div>` +
    `<table class="cab-prova-campos"><tr><td><b>Docente:</b> ${esc(config.professor || '')}</td><td><b>Turma:</b> ${esc(config.turma || '')}</td></tr>` +
    `<tr><td><b>${(sessao.nomes || []).length > 1 ? 'Grupo' : 'Aluno(a)'}:</b> ${esc(nomesDupla(sessao))}</td><td><b>Data:</b> ${esc(data || new Date().toLocaleDateString('pt-BR'))} · <b>${esc(sessao.rotuloTipo || sessao.tipo || '')}</b></td></tr></table>` +
    (semInstrucoes ? '' : `<div class="quadro-instrucoes"><div class="qi-tit">Instruções para a prova</div><ul>${(config.instrucoes || []).map(i => '<li>' + i + '</li>').join('')}</ul></div>`) + '</div>';
}

/* ============================================================
 *  Arquivo de prova (HTML autocontido para download / Drive)
 * ============================================================ */

export async function gerarArquivoProva({ config, sessao, questoes, respostas, entregueEm, nEventos, logo }) {
  let css = '';
  try { css = await (await fetch('css/style.css')).text(); } catch (e) { css = ''; }
  let corpo = `<main class="pagina${sessao.sae ? ' modo-sae' : ''}">` + htmlCabecalhoProva({ config, sessao, logo, data: fmtDataHora(entregueEm || Date.now()) });
  corpo += `<div class="cartao"><p class="pequeno">Identificador: <b>${esc(sessao.tentativaId)}</b>` + (sessao.codigo ? ` · Código de consulta do resultado: <b style="font-family:monospace;font-size:1.1em">${esc(sessao.codigo)}</b>` : '') +
    `<br>Entregue em: ${fmtDataHora(entregueEm || Date.now())}` + (!sessao.sae && nEventos !== undefined ? ` · Ocorrências registradas (saídas de tela cheia/aba/foco): ${nEventos}` : '') + '</p>' +
    `<p class="pequeno mudo">Arquivo gerado automaticamente pela plataforma de avaliação. Guarde-o junto com o código de consulta.</p></div>`;
  questoes.forEach(q => { corpo += htmlQuestaoLeitura(q, respostas); });
  corpo += '</main>';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Prova ${esc(sessao.tipo || '')} — ${esc((sessao.matriculas || []).join('_'))}</title><style>${css}\n.questao{page-break-inside:avoid;margin-bottom:18px}</style></head><body${sessao.sae ? ' class="modo-sae"' : ''}>${corpo}</body></html>`;
}
