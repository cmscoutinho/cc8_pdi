// pdi.js — componentes interativos da 3ª avaliação de Processamento de Imagens:
//   Tabela  — tabela numérica (ex.: histograma h(k) e novo nível g(k) da equalização)
//   Pontos  — marcar pontos rotulados em uma grade (ex.: vértices transformados A′, B′, C′)
import { h, esc } from '../util.js';

/* ============================================================
 *  Tabela
 * ============================================================ */
export class Tabela {
  /** op: {cabecalho, colunas:[..], linhas:[{id, rotulo}], valor:{id:[..]}, aoMudar} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.v = {};
    op.linhas.forEach(ln => {
      const atual = (op.valor && Array.isArray(op.valor[ln.id])) ? op.valor[ln.id] : [];
      this.v[ln.id] = op.colunas.map((_, k) => atual[k] === undefined || atual[k] === null ? '' : String(atual[k]));
    });
    this.montar();
  }
  mudou() {
    const c = {}; Object.keys(this.v).forEach(k => { c[k] = this.v[k].slice(); });
    this.op.aoMudar(c);
  }
  montar() {
    const { colunas, linhas, cabecalho } = this.op;
    const inputs = [];
    const tab = h('table', { class: 'tab-pdi' },
      h('tr', {}, h('th', { class: 'tab-rot' }, cabecalho || ''), ...colunas.map(c => h('th', {}, String(c)))));
    linhas.forEach((ln, li) => {
      const tr = h('tr', {}, h('th', { class: 'tab-rot', html: esc(ln.rotulo) }));
      colunas.forEach((_, k) => {
        const inp = h('input', { type: 'text', inputmode: 'numeric', class: 'tab-cel', autocomplete: 'off', spellcheck: 'false', 'aria-label': ln.rotulo + ', k = ' + colunas[k] });
        inp.value = this.v[ln.id][k];
        inp.addEventListener('input', () => {
          inp.value = inp.value.replace(/[^0-9,.\-]/g, '');
          this.v[ln.id][k] = inp.value.trim();
          this.mudou();
        });
        // Enter/setas: navegam entre as células
        inp.addEventListener('keydown', e => {
          const mov = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0], Enter: [0, 1] }[e.key];
          if (!mov) return;
          if ((e.key === 'ArrowRight' && inp.selectionStart < inp.value.length) || (e.key === 'ArrowLeft' && inp.selectionStart > 0)) return;
          e.preventDefault();
          let l = li + mov[0], c = k + mov[1];
          if (e.key === 'Enter' && c >= colunas.length) { c = 0; l++; }
          const alvo = inputs[l] && inputs[l][c];
          if (alvo) { alvo.focus(); alvo.select(); }
        });
        (inputs[li] = inputs[li] || [])[k] = inp;
        tr.append(h('td', {}, inp));
      });
      tab.append(tr);
    });
    this.el.append(h('div', { class: 'tab-pdi-rolagem' }, tab),
      h('p', { class: 'pequeno mudo' }, 'Digite apenas números. Enter ou as setas passam para a próxima célula.'));
  }
}

export function htmlTabela(cfg, v, gabarito) {
  v = v || {};
  let s = '<div class="tab-pdi-rolagem"><table class="tab-pdi leitura"><tr><th class="tab-rot">' + esc(cfg.cabecalho || '') + '</th>' +
    cfg.colunas.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr>';
  cfg.linhas.forEach(ln => {
    const r = v[ln.id] || [], e = gabarito ? (gabarito[ln.id] || []) : null;
    s += '<tr><th class="tab-rot">' + esc(ln.rotulo) + '</th>' + cfg.colunas.map((_, k) => {
      const x = r[k] === undefined || r[k] === null ? '' : String(r[k]).trim();
      const ok = e ? (x !== '' && Number(x.replace(',', '.')) === Number(e[k])) : null;
      return '<td class="' + (ok === null ? '' : ok ? 'ok' : 'nok') + '">' + (x === '' ? '<span class="mudo">—</span>' : esc(x)) +
        (e && !ok ? '<small class="esp"> (' + esc(e[k]) + ')</small>' : '') + '</td>';
    }).join('') + '</tr>';
  });
  return s + '</table></div>';
}

/* ============================================================
 *  Pontos no plano
 * ============================================================ */
const PASSO = 44, MARG = 34;
const CORES = ['#2563eb', '#dc2626', '#059669', '#9333ea'];

function svgPlano(max, desenhar) {
  const lado = MARG * 2 + PASSO * max;
  const X = x => MARG + x * PASSO, Y = y => MARG + (max - y) * PASSO;
  let s = `<svg class="plano" viewBox="0 0 ${lado} ${lado}" width="${lado}" height="${lado}" xmlns="http://www.w3.org/2000/svg">`;
  for (let i = 0; i <= max; i++) {
    s += `<line x1="${X(i)}" y1="${Y(0)}" x2="${X(i)}" y2="${Y(max)}" class="grade"/><line x1="${X(0)}" y1="${Y(i)}" x2="${X(max)}" y2="${Y(i)}" class="grade"/>`;
    s += `<text x="${X(i)}" y="${Y(0) + 18}" class="eixo-num" text-anchor="middle">${i}</text>`;
    if (i) s += `<text x="${X(0) - 10}" y="${Y(i) + 4}" class="eixo-num" text-anchor="end">${i}</text>`;
  }
  s += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(max) + 14}" y2="${Y(0)}" class="eixo"/><line x1="${X(0)}" y1="${Y(0)}" x2="${X(0)}" y2="${Y(max) - 14}" class="eixo"/>`;
  s += `<text x="${X(max) + 16}" y="${Y(0) + 4}" class="eixo-nome">x</text><text x="${X(0) - 4}" y="${Y(max) - 18}" class="eixo-nome">y</text>`;
  s += desenhar(X, Y);
  return s + '</svg>';
}

function desenharFigura(fig, rotulos, X, Y, classe) {
  const pts = fig.map(p => X(p[0]) + ',' + Y(p[1])).join(' ');
  let s = `<polygon points="${pts}" class="${classe}"/>`;
  fig.forEach((p, i) => {
    s += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4.5" class="${classe}-v"/>`;
    s += `<text x="${X(p[0]) - 8}" y="${Y(p[1]) - 8}" class="${classe}-r" text-anchor="end">${esc(rotulos[i])}</text>`;
  });
  return s;
}

function desenharMarcados(alvos, pts, X, Y) {
  let s = '';
  const marcados = alvos.map(a => pts[a]);
  if (marcados.every(Boolean)) s += `<polygon points="${marcados.map(p => X(p[0]) + ',' + Y(p[1])).join(' ')}" class="fig-nova"/>`;
  alvos.forEach((a, i) => {
    const p = pts[a]; if (!p) return;
    const cor = CORES[i % CORES.length];
    s += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="7" fill="${cor}" stroke="#fff" stroke-width="2"/>`;
    s += `<text x="${X(p[0]) + 10}" y="${Y(p[1]) - 9}" fill="${cor}" class="pt-rot">${esc(a)}</text>`;
  });
  return s;
}

export class Pontos {
  /** op: {max, figura:[[x,y]..], rotulos:['A',..], alvos:['A′',..], valor:{pts:{A′:[x,y]}}, aoMudar} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.pts = Object.assign({}, (op.valor && op.valor.pts) || {});
    this.atual = op.alvos.find(a => !this.pts[a]) || op.alvos[0];
    this.montar();
  }
  mudou() { this.op.aoMudar({ pts: JSON.parse(JSON.stringify(this.pts)) }); }
  montar() {
    this.botoes = h('div', { class: 'pt-botoes' });
    this.area = h('div', { class: 'pt-area' });
    this.coords = h('div', { class: 'pt-coords' });
    this.el.append(h('div', { class: 'pt-wrap' },
      h('div', {}, this.botoes, this.area),
      h('div', { class: 'pt-lado' }, h('b', {}, 'Pontos marcados'), this.coords,
        h('p', { class: 'pequeno mudo' }, 'Clique em um cruzamento da grade para colocar o vértice escolhido. Clique de novo sobre um ponto marcado para removê-lo.'))));
    this.desenhar();
  }
  desenhar() {
    const { max, figura, rotulos, alvos } = this.op;
    this.botoes.innerHTML = '';
    alvos.forEach((a, i) => {
      this.botoes.append(h('button', { type: 'button', class: 'pt-btn' + (a === this.atual ? ' ativo' : '') + (this.pts[a] ? ' feito' : ''), style: { '--cor': CORES[i % CORES.length] },
        onclick: () => { this.atual = a; this.desenhar(); } }, 'Marcar ' + a));
    });
    this.area.innerHTML = svgPlano(max, (X, Y) => desenharFigura(figura, rotulos, X, Y, 'fig-orig') + desenharMarcados(alvos, this.pts, X, Y));
    const svg = this.area.querySelector('svg');
    svg.addEventListener('click', e => {
      const r = svg.getBoundingClientRect();
      const esc2 = r.width / svg.viewBox.baseVal.width;
      const x = Math.round(((e.clientX - r.left) / esc2 - MARG) / PASSO);
      const y = Math.round(max - ((e.clientY - r.top) / esc2 - MARG) / PASSO);
      if (x < 0 || y < 0 || x > max || y > max) return;
      const ja = alvos.find(a => this.pts[a] && this.pts[a][0] === x && this.pts[a][1] === y);
      if (ja) { delete this.pts[ja]; this.atual = ja; }
      else {
        this.pts[this.atual] = [x, y];
        const prox = alvos.find(a => !this.pts[a]);
        if (prox) this.atual = prox;
      }
      this.mudou(); this.desenhar();
    });
    this.coords.innerHTML = alvos.map((a, i) => `<div><span style="color:${CORES[i % CORES.length]};font-weight:700">${esc(a)}</span> = ${this.pts[a] ? '(' + this.pts[a].join(', ') + ')' : '<span class="mudo">não marcado</span>'}</div>`).join('');
  }
}

export function htmlPontos(cfg, v, gabarito) {
  const pts = (v && v.pts) || {};
  const svg = svgPlano(cfg.max, (X, Y) => desenharFigura(cfg.figura, cfg.rotulos, X, Y, 'fig-orig') + desenharMarcados(cfg.alvos, pts, X, Y));
  const lista = cfg.alvos.map(a => {
    const p = pts[a], e = gabarito && gabarito[a];
    const ok = e ? (!!p && p[0] === e[0] && p[1] === e[1]) : null;
    return `<div class="${ok === null ? '' : ok ? 'ok' : 'nok'}"><b>${esc(a)}</b> = ${p ? '(' + p.join(', ') + ')' : '<span class="mudo">não marcado</span>'}${e && !ok ? ' <small class="esp">(esperado (' + e.join(', ') + '))</small>' : ''}</div>`;
  }).join('');
  return `<div class="pt-wrap leitura"><div class="pt-area">${svg}</div><div class="pt-coords">${lista}</div></div>`;
}
