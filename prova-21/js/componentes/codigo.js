// codigo.js — editor de código Python com execução no navegador (Pyodide) e teste dos exemplos.
import { h, esc, confirmar, toast } from '../util.js';
import { b64ParaBytes, canvasCinza } from './imagens.js';
import { realcarPython, htmlCodigoRealcado } from './sintaxe.js';

const PARES = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
const FECHA = new Set([')', ']', '}', '"', "'"]);

/** Formata literais np.array([...], dtype=...) como matrizes alinhadas, para exibir os exemplos. */
export function formatarLiteral(s) {
  let out = '', i = 0;
  while (i < s.length) {
    const k = s.indexOf('np.array(', i);
    if (k < 0) { out += s.slice(i); break; }
    out += s.slice(i, k);
    let j = k + 9, prof = 0, ini = j;
    for (; j < s.length; j++) {
      if (s[j] === '[') prof++;
      else if (s[j] === ']') { prof--; if (prof === 0) { j++; break; } }
    }
    const lista = s.slice(ini, j);
    const fim = s.indexOf(')', j);
    const resto = s.slice(j, fim); // ", dtype=np.uint8"
    try {
      const m = JSON.parse(lista);
      out += matrizTexto(m) + (resto.includes('float') ? '  (float64)' : '');
    } catch (e) { out += s.slice(k, fim + 1); }
    i = fim + 1;
  }
  return out;
}

function numTxt(x) { return Number.isInteger(x) ? String(x) : String(Math.round(x * 10000) / 10000); }

function matrizTexto(m) {
  if (!Array.isArray(m[0])) return '[' + m.map(numTxt).join(', ') + ']';
  const cel = m.map(l => l.map(numTxt));
  const larg = Math.max(...cel.flat().map(x => x.length));
  return '\n' + cel.map(l => '    [ ' + l.map(x => x.padStart(larg)).join('  ') + ' ]').join('\n') + '\n';
}

export class EditorCodigo {
  /** op: {config:{funcoes, inicial, exemplos}, valor:{codigo}, aoMudar, python} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.codigo = (op.valor && typeof op.valor.codigo === 'string') ? op.valor.codigo : op.config.inicial;
    this.ultimoTeste = op.valor && op.valor.teste;
    this.montar();
  }

  getValor() { return { codigo: this.codigo, teste: this.ultimoTeste || null }; }
  mudou() { this.op.aoMudar(this.getValor()); }

  montar() {
    const cfg = this.op.config;
    // exemplos do enunciado
    const exemplos = h('details', { class: 'exemplos', open: true }, h('summary', {}, 'Exemplos (usados pelo botão “Testar exemplos”)'),
      ...cfg.exemplos.map((ex, i) => h('div', { class: 'exemplo' },
        h('div', { class: 'ex-tit' }, (i + 1) + '. ' + ex.descricao),
        h('pre', {}, '>>> ' + formatarLiteral(ex.codigo) + '\n\nResultado esperado:' + formatarLiteral(' ' + (ex.modo === 'rotulos' ? 'tupla (n, rotulos) = ' : '') + ex.esperado)))));

    // ---------- editor no estilo VS Code (tema Dark+) ----------
    this.ta = h('textarea', { class: 'vsc-ta', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', wrap: 'off', 'aria-label': 'Editor de código Python' });
    this.ta.value = this.codigo;
    this.hl = h('pre', { class: 'vsc-hl', 'aria-hidden': 'true' });
    this.gutter = h('div', { class: 'vsc-gutter' });
    this.linhaAtiva = h('div', { class: 'vsc-linha-ativa' });
    const area = h('div', { class: 'vsc-area' }, this.linhaAtiva, this.hl, this.ta);
    this.ta.addEventListener('input', () => { this.codigo = this.ta.value; this.atualizar(); this.mudou(); this.marcarModificado(true); });
    this.ta.addEventListener('scroll', () => this.rolar());
    this.ta.addEventListener('keydown', e => this.tecla(e));
    ['keyup', 'click', 'select', 'focus'].forEach(ev => this.ta.addEventListener(ev, () => this.cursor()));
    this.ta.addEventListener('blur', () => this.linhaAtiva.classList.add('sem-foco'));
    this.ta.addEventListener('focus', () => this.linhaAtiva.classList.remove('sem-foco'));

    const nomeArq = (cfg.funcoes && cfg.funcoes[0] ? cfg.funcoes[0] : 'solucao') + '.py';
    this.pontoMod = h('span', { class: 'vsc-mod', title: 'alterações salvas automaticamente' });
    this.btnExec = h('button', { class: 'vsc-acao run', type: 'button', title: 'Executar (Ctrl+Enter)', onclick: () => this.executar(false) }, '▶', h('span', {}, ' Executar'));
    this.btnTeste = h('button', { class: 'vsc-acao teste', type: 'button', title: 'Testar com os exemplos do enunciado', onclick: () => this.executar(true) }, '✓', h('span', {}, ' Testar exemplos'));
    const btnReset = h('button', { class: 'vsc-acao', type: 'button', title: 'Restaurar o código inicial', onclick: async () => {
      if (await confirmar({ titulo: 'Restaurar o código inicial?', mensagem: 'Todo o código escrito nesta questão será apagado.', ok: 'Restaurar', perigo: true })) {
        this.ta.value = this.codigo = cfg.inicial; this.atualizar(); this.mudou();
      }
    } }, '↺');
    this.estado = h('span', { class: 'vsc-status-item py-estado' });
    this.posCursor = h('span', { class: 'vsc-status-item' }, 'Ln 1, Col 1');
    const editor = h('div', { class: 'vsc' },
      h('div', { class: 'vsc-titulo' },
        h('span', { class: 'vsc-bolinhas' }, h('i'), h('i'), h('i')),
        h('span', { class: 'vsc-titulo-txt' }, nomeArq + ' — Prova · Visual Studio Code (simulado)')),
      h('div', { class: 'vsc-abas' },
        h('div', { class: 'vsc-aba ativa' }, h('span', { class: 'vsc-ico-py' }, '🐍'), nomeArq, this.pontoMod),
        h('span', { class: 'espaco' }), this.btnExec, this.btnTeste, btnReset),
      h('div', { class: 'vsc-trilha' }, 'prova', h('span', {}, ' › '), nomeArq, h('span', {}, ' › '), h('span', { class: 'tk-fn' }, (cfg.funcoes || [''])[0])),
      h('div', { class: 'vsc-corpo' }, this.gutter, area),
      h('div', { class: 'vsc-status' },
        h('span', { class: 'vsc-status-item' }, '⎇ prova'), this.estado, h('span', { class: 'espaco' }),
        this.posCursor, h('span', { class: 'vsc-status-item' }, 'Espaços: 4'), h('span', { class: 'vsc-status-item' }, 'UTF-8'),
        h('span', { class: 'vsc-status-item' }, '{ } Python 3.12 (Pyodide)')));
    this.saida = h('pre', { class: 'console' });
    this.imagens = h('div', { class: 'py-imagens' });
    this.resTestes = h('div', { class: 'py-testes' });
    // imagens de exemplo: clicar insere a linha de código que carrega a imagem
    const galeria = (cfg.imagens || []).length ? h('div', { class: 'galeria' },
      h('div', { class: 'galeria-tit' }, '🖼 Imagens de exemplo para usar no código — clique em uma para inserir ', h('code', {}, "img = imagem_exemplo('…')"), ' no editor'),
      h('div', { class: 'galeria-itens' }, ...cfg.imagens.map(im => {
        const b = h('button', { type: 'button', class: 'galeria-item', title: im.descricao },
          canvasCinza(b64ParaBytes(im.b64), im.n, im.n, 'img-pixel galeria-img'), h('code', {}, im.nome), h('small', {}, im.descricao));
        b.addEventListener('click', () => this.inserir(`img = imagem_exemplo('${im.nome}')\nmostrar(img, '${im.nome}')\n`));
        return b;
      }))) : null;
    this.el.append(exemplos, galeria, editor,
      h('div', { class: 'pequeno mudo', style: { margin: '6px 2px 10px' } }, 'Atalhos: Ctrl+Enter executa · Tab / Shift+Tab indenta · Ctrl+/ comenta a linha · parênteses e aspas fecham sozinhos.'),
      h('div', { class: 'py-saida vsc-painel' },
        h('div', { class: 'vsc-painel-abas' }, h('span', {}, 'PROBLEMAS'), h('span', { class: 'ativa' }, 'TERMINAL'), h('span', {}, 'SAÍDA')),
        this.saida, this.imagens, this.resTestes));
    this.atualizar();
    this.saida.innerHTML = '<span class="vsc-prompt">PS C:\\prova&gt;</span> Clique em “▶ Executar” para rodar o código acima. Use print(...) e mostrar(img, "título").';
    if (this.ultimoTeste) this.resTestes.append(h('p', { class: 'pequeno mudo' }, `Último teste: ${this.ultimoTeste.passou}/${this.ultimoTeste.total} exemplo(s) corretos.`));
    const py = this.op.python;
    if (py) this.desliga = py.aoMudarEstado((e, msg) => this.mostrarEstado(e, msg));
    else this.mostrarEstado('erro', 'interpretador indisponível');
  }

  /** Insere texto no fim do código (em uma linha nova) e rola o editor até ele. */
  inserir(txt) {
    const v = this.ta.value;
    const ini = v.length && !v.endsWith('\n') ? '\n' : '';
    this.ta.value = v + ini + txt;
    this.ta.focus();
    this.ta.setSelectionRange(this.ta.value.length, this.ta.value.length);
    this.ta.dispatchEvent(new Event('input'));
    this.ta.scrollTop = this.ta.scrollHeight;
    this.rolar();
    toast('Código da imagem inserido no fim do editor.', 'ok', 2500);
  }

  mostrarEstado(e, msg) {
    const t = { parado: '○ Python não iniciado', carregando: '⟳ Carregando Python…', pronto: '✓ Python pronto', erro: '⚠ Erro ao carregar o Python' }[e] || e;
    this.estado.textContent = this.rodando ? '⟳ Executando…' : t;
    this.estado.className = 'vsc-status-item py-estado ' + e;
    this.estado.title = msg || '';
    const ocupado = e === 'carregando' || this.rodando;
    this.btnExec.disabled = this.btnTeste.disabled = !!ocupado;
    if (e === 'erro' && !this.avisouErro) {
      this.avisouErro = true;
      this.saida.textContent = 'Não foi possível carregar o interpretador Python (' + (msg || 'erro de rede') + ').\nVerifique a conexão e clique em Executar para tentar novamente. Seu código continua salvo.';
    }
  }

  /** Redesenha realce de sintaxe, numeração e cursor. */
  atualizar() {
    const v = this.ta.value;
    this.hl.innerHTML = realcarPython(v) + '\n ';
    const n = v.split('\n').length;
    if (n !== this.nLinhas) {
      this.nLinhas = n;
      this.gutter.innerHTML = '';
      for (let i = 1; i <= n; i++) this.gutter.append(h('div', {}, String(i)));
    }
    this.cursor();
    this.rolar();
  }

  rolar() {
    const x = this.ta.scrollLeft, y = this.ta.scrollTop;
    this.hl.style.transform = `translate(${-x}px, ${-y}px)`;
    this.gutter.style.transform = `translateY(${-y}px)`;
    this.linhaAtiva.style.transform = `translateY(${(this.linhaCursor || 0) * 20 - y}px)`;
  }

  cursor() {
    const a = this.ta.selectionStart;
    const antes = this.ta.value.slice(0, a);
    const ln = antes.split('\n').length - 1;
    const col = a - (antes.lastIndexOf('\n') + 1);
    if (this.linhaCursor !== ln) {
      const ant = this.gutter.children[this.linhaCursor];
      if (ant) ant.classList.remove('ativa');
      this.linhaCursor = ln;
    }
    const atual = this.gutter.children[ln];
    if (atual) atual.classList.add('ativa');
    this.posCursor.textContent = `Ln ${ln + 1}, Col ${col + 1}`;
    this.rolar();
  }

  marcarModificado(sim) {
    this.pontoMod.classList.toggle('on', sim);
    clearTimeout(this.tMod);
    if (sim) this.tMod = setTimeout(() => this.pontoMod.classList.remove('on'), 1500);
  }

  tecla(e) {
    const ta = this.ta;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); this.executar(false); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.code === 'Slash' || e.code === 'IntlRo')) { e.preventDefault(); this.comentar(); return; }
    const { selectionStart: a0, selectionEnd: b0, value: v0 } = ta;
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      // fecha parênteses/colchetes/aspas automaticamente e "pula" o fechamento já existente
      if (FECHA.has(e.key) && a0 === b0 && v0[a0] === e.key) { e.preventDefault(); ta.setSelectionRange(a0 + 1, a0 + 1); this.cursor(); return; }
      if (PARES[e.key]) {
        const prox = v0[a0] || '';
        const aspas = e.key === '"' || e.key === "'";
        const antesLetra = /\w/.test(v0[a0 - 1] || '');
        if (b0 > a0) { e.preventDefault(); ta.setRangeText(e.key + v0.slice(a0, b0) + PARES[e.key], a0, b0, 'end'); ta.dispatchEvent(new Event('input')); return; }
        if (!/\w/.test(prox) && !(aspas && antesLetra)) { e.preventDefault(); ta.setRangeText(e.key + PARES[e.key], a0, b0, 'start'); ta.setSelectionRange(a0 + 1, a0 + 1); ta.dispatchEvent(new Event('input')); return; }
      }
      if (e.key === 'Backspace' && a0 === b0 && PARES[v0[a0 - 1]] && PARES[v0[a0 - 1]] === v0[a0]) {
        e.preventDefault(); ta.setRangeText('', a0 - 1, a0 + 1, 'end'); ta.dispatchEvent(new Event('input')); return;
      }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b, value: v } = ta;
      const iniLinha = v.lastIndexOf('\n', a - 1) + 1;
      if (e.shiftKey) {
        const linhaFim = v.indexOf('\n', iniLinha); const fimSel = b > a ? b : (linhaFim < 0 ? v.length : linhaFim);
        const bloco = v.slice(iniLinha, fimSel);
        const novo = bloco.replace(/^( {1,4}|\t)/gm, '');
        ta.setRangeText(novo, iniLinha, fimSel, 'select');
        if (b === a) ta.setSelectionRange(Math.max(iniLinha, a - (bloco.length - novo.length)), Math.max(iniLinha, a - (bloco.length - novo.length)));
      } else if (b > a && v.slice(a, b).includes('\n')) {
        const bloco = v.slice(iniLinha, b);
        ta.setRangeText(bloco.replace(/^/gm, '    '), iniLinha, b, 'select');
      } else ta.setRangeText('    ', a, b, 'end');
      ta.dispatchEvent(new Event('input'));
      return;
    }
    if (e.key === 'Enter') {
      const { selectionStart: a, value: v } = ta;
      const iniLinha = v.lastIndexOf('\n', a - 1) + 1;
      const linha = v.slice(iniLinha, a);
      let ind = (linha.match(/^\s*/) || [''])[0];
      if (/:\s*(#.*)?$/.test(linha)) ind += '    ';
      e.preventDefault();
      ta.setRangeText('\n' + ind, a, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  }

  /** Ctrl+/ : comenta ou descomenta as linhas selecionadas. */
  comentar() {
    const ta = this.ta, v = ta.value;
    const a = ta.selectionStart, b = ta.selectionEnd;
    const ini = v.lastIndexOf('\n', a - 1) + 1;
    let fim = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b); if (fim < 0) fim = v.length;
    const linhas = v.slice(ini, fim).split('\n');
    const todas = linhas.filter(l => l.trim()).every(l => /^\s*#/.test(l));
    const novo = linhas.map(l => !l.trim() ? l : todas ? l.replace(/^(\s*)# ?/, '$1') : l.replace(/^(\s*)/, '$1# ')).join('\n');
    ta.setRangeText(novo, ini, fim, 'select');
    ta.dispatchEvent(new Event('input'));
  }

  async executar(testar) {
    const py = this.op.python;
    if (!py || this.rodando) return;
    this.rodando = true;
    this.btnExec.disabled = this.btnTeste.disabled = true;
    this.mostrarEstado(py.estado, py.msgErro);
    const cmd = (testar ? 'python -m testar_exemplos ' : 'python ') + ((this.op.config.funcoes || ['solucao'])[0]) + '.py';
    this.saida.innerHTML = '';
    this.saida.append(h('span', { class: 'vsc-prompt' }, 'PS C:\\prova> '), h('span', { class: 'vsc-cmd' }, cmd), '\n');
    const espera = h('span', { class: 'mudo' }, py.estado === 'pronto' ? '' : 'Carregando o Python (pode levar alguns segundos na primeira vez)…\n');
    this.saida.append(espera);
    this.imagens.innerHTML = ''; this.resTestes.innerHTML = '';
    let primeira = true;
    const escrever = (txt, erro) => {
      if (primeira) { espera.remove(); primeira = false; }
      if (erro) this.saida.append(h('span', { class: 'err' }, txt)); else this.saida.append(txt);
    };
    try {
      const testes = testar ? this.op.config.exemplos.map(x => ({ descricao: x.descricao, codigo: x.codigo, esperado: x.esperado, modo: x.modo })) : null;
      const r = await py.executar(this.codigo, {
        testes, timeoutMs: 30000,
        aoSaida: escrever,
        aoImagem: im => this.mostrarImagem(im)
      });
      if (r.erro) escrever((primeira ? '' : '\n') + r.erro, true);
      espera.remove();
      if (primeira && r.ok) this.saida.append(h('span', { class: 'mudo' }, '(execução concluída sem saída de texto' + (r.ms !== undefined ? ' — ' + r.ms + ' ms' : '') + ')\n'));
      else if (r.ok && r.ms !== undefined) this.saida.append(h('span', { class: 'mudo' }, '\n(concluído em ' + r.ms + ' ms)\n'));
      if (testar && r.testes) this.mostrarTestes(r.testes);
    } catch (e) {
      this.saida.textContent = 'Não foi possível executar: ' + e.message;
      toast('Não foi possível carregar o Python. Verifique a conexão.', 'erro');
    } finally {
      this.rodando = false;
      this.mostrarEstado(py.estado, py.msgErro);
    }
  }

  mostrarImagem({ h: alt, w, dados, titulo }) {
    const c = document.createElement('canvas');
    c.width = w; c.height = alt; c.className = 'img-pixel py-img';
    const ctx = c.getContext('2d');
    const im = ctx.createImageData(w, alt);
    for (let i = 0; i < w * alt; i++) { im.data[4 * i] = im.data[4 * i + 1] = im.data[4 * i + 2] = dados[i]; im.data[4 * i + 3] = 255; }
    ctx.putImageData(im, 0, 0);
    const esc2 = Math.max(1, Math.min(6, Math.floor(220 / Math.max(w, alt))));
    c.style.width = (w * esc2) + 'px'; c.style.height = (alt * esc2) + 'px';
    this.imagens.append(h('figure', {}, c, h('figcaption', {}, (titulo ? titulo + ' ' : '') + `(${alt}×${w})`)));
  }

  mostrarTestes(lista) {
    const passou = lista.filter(t => t.ok).length;
    this.ultimoTeste = { passou, total: lista.length, em: Date.now() };
    this.mudou();
    this.resTestes.append(h('div', { class: 'py-testes-tit ' + (passou === lista.length ? 'ok' : 'nok') }, `${passou}/${lista.length} exemplo(s) corretos`),
      ...lista.map(t => h('details', { class: 'py-teste ' + (t.ok ? 'ok' : 'nok'), open: !t.ok },
        h('summary', {}, (t.ok ? '✔ ' : '✘ ') + t.descricao + (t.ok ? '' : ' — ' + t.msg)),
        t.ok ? null : h('div', { class: 'py-comp' },
          h('div', {}, h('b', {}, 'Obtido'), h('pre', {}, t.obtido || '—')),
          h('div', {}, h('b', {}, 'Esperado'), h('pre', {}, t.esperado || '—'))))));
  }
}

export function htmlCodigo(cfg, v) {
  const cod = v && typeof v.codigo === 'string' ? v.codigo : '';
  const t = v && v.teste;
  return (cod ? htmlCodigoRealcado(cod) : '<pre class="codigo-lido"><span class="mudo">(sem código)</span></pre>') +
    (t ? `<p class="pequeno mudo">Último “Testar exemplos” feito pelo aluno/grupo: ${t.passou}/${t.total}.</p>` : '');
}
