// codigo.js — editor de código Python no estilo do VS Code, com execução no navegador (Pyodide)
// e teste dos exemplos. Os atalhos foram escolhidos para NÃO coincidir com atalhos do navegador
// (F1, F3, F5, Ctrl+F/H/G/D/L/S, Ctrl+Shift+K/P/B…) nem com o AltGr do teclado ABNT2 (Ctrl+Alt+letra).
import { h, esc, confirmar, toast } from '../util.js';
import { realcarPython, htmlCodigoRealcado } from './sintaxe.js';
import { b64ParaBytes, canvasCinza } from './imagens.js';

const PARES = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
const FECHA = new Set([')', ']', '}', '"', "'"]);
const ABRE_DE = { ')': '(', ']': '[', '}': '{' };
const LINHA_PX = 20, PAD_TOPO = 8, PAD_ESQ = 4;
const IND = '    ';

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


/** Nome da tecla: "Ctrl+Enter", "Alt+Up", "Shift+Alt+L"… (letras pela posição física, e.code). */
function nomesTecla(e) {
  const mods = (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.altKey ? 'Alt+' : '');
  const especiais = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ' ': 'Space', Esc: 'Escape' };
  let k = especiais[e.key] || e.key || '';
  if (k.length === 1) k = k.toUpperCase();
  const porCodigo = { Slash: '/', IntlRo: '/', NumpadDivide: '/', BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlBackslash: '\\', Backquote: '`', Quote: '`', Period: '.' }[e.code] ||
    (/^Key[A-Z]$/.test(e.code || '') ? e.code.slice(3) : '');
  const out = [mods + k];
  if (porCodigo) out.push(mods + porCodigo);
  // no teclado ABNT2, Ctrl+/ é a tecla ";" ao lado do "ç" (como no VS Code em português)
  if (e.code === 'Semicolon' && (e.ctrlKey || e.metaKey)) out.push(mods + '/');
  // Shift + "/" vira "?" em e.key: também aceita o nome com "/"
  if (e.key === '?' && (e.ctrlKey || e.metaKey)) out.push(mods + '/');
  return out;
}

export class EditorCodigo {
  /** op: {config:{funcoes, inicial, exemplos, imagens}, valor:{codigo, teste}, aoMudar, python} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.codigo = (op.valor && typeof op.valor.codigo === 'string') ? op.valor.codigo : op.config.inicial;
    this.ultimoTeste = op.valor && op.valor.teste;
    this.hist = [{ v: this.codigo, a: 0, b: 0, antesA: 0, antesB: 0 }];
    this.pos = 0;
    this.comandos = this.criarComandos();
    this.montar();
  }

  getValor() { return { codigo: this.codigo, teste: this.ultimoTeste || null }; }
  mudou() { this.op.aoMudar(this.getValor()); }

  /* ============================================================
   *  Montagem
   * ============================================================ */
  montar() {
    const cfg = this.op.config;
    const exemplos = h('details', { class: 'exemplos', open: true }, h('summary', {}, 'Exemplos (usados pelo botão “✓ Testar exemplos”)'),
      ...cfg.exemplos.map((ex, i) => h('div', { class: 'exemplo' },
        h('div', { class: 'ex-tit' }, (i + 1) + '. ' + ex.descricao),
        h('pre', {}, '>>> ' + formatarLiteral(ex.codigo) + '\n\nResultado esperado:' + formatarLiteral(' ' + ex.esperado)))));

    this.ta = h('textarea', { class: 'vsc-ta', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', wrap: 'off', 'aria-label': 'Editor de código Python' });
    this.ta.value = this.codigo;
    this.hl = h('pre', { class: 'vsc-hl', 'aria-hidden': 'true' });
    this.marcas = h('div', { class: 'vsc-marcas', 'aria-hidden': 'true' });
    this.gutter = h('div', { class: 'vsc-gutter' });
    this.linhaAtiva = h('div', { class: 'vsc-linha-ativa' });
    this.linhaErro = h('div', { class: 'vsc-linha-erro' });
    this.area = h('div', { class: 'vsc-area' }, this.linhaAtiva, this.linhaErro, this.marcas, this.hl, this.ta);
    this.ta.addEventListener('input', () => { if (!this.editando) this.aposMudanca('digitar'); });
    this.ta.addEventListener('beforeinput', e => {
      if (e.inputType === 'historyUndo') { e.preventDefault(); this.desfazer(); return; }
      if (e.inputType === 'historyRedo') { e.preventDefault(); this.refazer(); return; }
      this.guardarSelecao();
    });
    this.ta.addEventListener('scroll', () => this.rolar());
    this.ta.addEventListener('keydown', e => this.tecla(e));
    ['keyup', 'click', 'select', 'focus', 'mouseup'].forEach(ev => this.ta.addEventListener(ev, () => this.cursor()));
    this.ta.addEventListener('blur', () => this.linhaAtiva.classList.add('sem-foco'));
    this.ta.addEventListener('focus', () => this.linhaAtiva.classList.remove('sem-foco'));

    // widget de localizar / substituir / ir para linha (canto superior direito, como no VS Code)
    this.montarBusca();
    this.montarPaleta();

    const funcao = (cfg.funcoes && cfg.funcoes[0]) || 'solucao';
    const nomeArq = funcao + '.py';
    this.pontoMod = h('span', { class: 'vsc-mod', title: 'alterações salvas automaticamente' });
    this.btnExec = h('button', { class: 'vsc-acao run', type: 'button', title: 'Executar o código (Ctrl+Enter)', onclick: () => this.executar('executar') }, '▶', h('span', {}, ' Executar'));
    this.btnTeste = h('button', { class: 'vsc-acao teste', type: 'button', title: 'Chamar a função com os exemplos do enunciado (Ctrl+Shift+Enter)', onclick: () => this.executar('testar') }, '✓', h('span', {}, ' Testar exemplos'));
    this.btnParar = h('button', { class: 'vsc-acao parar', type: 'button', title: 'Interromper a execução (Alt+P)', style: { display: 'none' }, onclick: () => this.parar() }, '■', h('span', {}, ' Parar'));
    const btnAtalhos = h('button', { class: 'vsc-acao', type: 'button', title: 'Todos os atalhos e comandos (Alt+A)', onclick: () => this.abrirPaleta() }, '⌨');
    const btnReset = h('button', { class: 'vsc-acao', type: 'button', title: 'Restaurar o código inicial', onclick: () => this.restaurar() }, '↺');
    this.estado = h('span', { class: 'vsc-status-item py-estado' });
    this.posCursor = h('span', { class: 'vsc-status-item' }, 'Ln 1, Col 1');
    this.msgStatus = h('span', { class: 'vsc-status-item vsc-msg' });
    this.corpo = h('div', { class: 'vsc-corpo' }, this.gutter, this.area, this.busca, this.paleta);
    const editor = h('div', { class: 'vsc' },
      h('div', { class: 'vsc-titulo' },
        h('span', { class: 'vsc-bolinhas' }, h('i'), h('i'), h('i')),
        h('span', { class: 'vsc-titulo-txt' }, nomeArq + ' — Prova · Visual Studio Code (simulado)')),
      h('div', { class: 'vsc-abas' },
        h('div', { class: 'vsc-aba ativa' }, h('span', { class: 'vsc-ico-py' }, '🐍'), nomeArq, this.pontoMod),
        h('span', { class: 'espaco' }), this.btnExec, this.btnTeste, this.btnParar, btnAtalhos, btnReset),
      h('div', { class: 'vsc-trilha' }, 'prova', h('span', {}, ' › '), nomeArq, h('span', {}, ' › '), h('span', { class: 'tk-fn' }, funcao)),
      this.corpo,
      h('div', { class: 'vsc-status' },
        h('span', { class: 'vsc-status-item' }, '⎇ prova'), this.estado, this.msgStatus, h('span', { class: 'espaco' }),
        this.posCursor, h('span', { class: 'vsc-status-item' }, 'Espaços: 4'), h('span', { class: 'vsc-status-item' }, 'UTF-8'),
        h('span', { class: 'vsc-status-item' }, '{ } Python 3.12 (Pyodide)')));
    this.saida = h('pre', { class: 'console' });
    this.imagens = h('div', { class: 'py-imagens' });
    this.resTestes = h('div', { class: 'py-testes' });
    this.painel = h('div', { class: 'py-saida vsc-painel' },
      h('div', { class: 'vsc-painel-abas' }, h('span', {}, 'PROBLEMAS'), h('span', { class: 'ativa' }, 'TERMINAL'), h('span', {}, 'SAÍDA')),
      this.saida, this.imagens, this.resTestes);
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
      h('div', { class: 'pequeno mudo', style: { margin: '6px 2px 10px' } },
        'Atalhos: Ctrl+Enter executa · Ctrl+Shift+Enter testa os exemplos · Ctrl+/ comenta · Alt+↑/↓ move a linha · Shift+Alt+↓ duplica · Alt+L localiza · Alt+G vai para a linha · Ctrl+Z / Ctrl+Y desfaz e refaz. Copiar e colar funcionam com o que estiver dentro da prova. ',
        h('a', { href: '#', onclick: e => { e.preventDefault(); this.abrirPaleta(); } }, 'Ver todos (Alt+A)')),
      this.painel);
    this.atualizar();
    this.saida.innerHTML = '<span class="vsc-prompt">PS C:\\prova&gt;</span> Pressione Ctrl+Enter (ou “▶ Executar”) para rodar o código. Use print(...) e mostrar(img, "título"). “✓ Testar exemplos” confere a função com os exemplos.';
    if (this.ultimoTeste) this.resTestes.append(h('p', { class: 'pequeno mudo' }, `Último teste: ${this.ultimoTeste.passou}/${this.ultimoTeste.total} exemplo(s) corretos.`));
    const py = this.op.python;
    if (py) this.desliga = py.aoMudarEstado((e, msg) => this.mostrarEstado(e, msg));
    else this.mostrarEstado('erro', 'interpretador indisponível');
  }

  /** Insere texto no fim do código (em uma linha nova) e rola o editor até ele. */
  inserir(txt) {
    const v = this.ta.value;
    const ini = v.length && !v.endsWith('\n') ? '\n' : '';
    this.editar(v.length, v.length, ini + txt, v.length + ini.length + txt.length);
    this.ta.focus();
    this.garantirVisivel();
    toast('Código da imagem inserido no fim do editor.', 'ok', 2500);
  }

  mostrarEstado(e, msg) {
    this.estadoPy = e;
    const t = { parado: '○ Python não iniciado', carregando: '⟳ Carregando Python…', pronto: '✓ Python pronto', erro: '⚠ Erro ao carregar o Python' }[e] || e;
    this.estado.textContent = this.rodando ? '⟳ Executando…' : t;
    this.estado.className = 'vsc-status-item py-estado ' + (this.rodando ? 'carregando' : e);
    this.estado.title = msg || '';
    if (!this.rodando) this.btnExec.disabled = this.btnTeste.disabled = e === 'carregando';
    if (e === 'erro' && !this.avisouErro) {
      this.avisouErro = true;
      this.saida.textContent = 'Não foi possível carregar o interpretador Python (' + (msg || 'erro de rede') + ').\nVerifique a conexão e clique em Executar para tentar novamente. Seu código continua salvo.';
    }
  }

  async restaurar() {
    if (await confirmar({ titulo: 'Restaurar o código inicial?', mensagem: 'Todo o código escrito nesta questão será substituído (dá para desfazer com Ctrl+Z).', ok: 'Restaurar', perigo: true })) {
      this.editar(0, this.ta.value.length, this.op.config.inicial, 0, 0);
      this.ta.focus();
    }
  }

  /* ============================================================
   *  Edição, desfazer/refazer
   * ============================================================ */
  guardarSelecao() { if (!this.editando) this.selAntes = { a: this.ta.selectionStart, b: this.ta.selectionEnd }; }

  /** Substitui [ini, fim) por texto e posiciona a seleção (uma etapa de desfazer). */
  editar(ini, fim, texto, selA, selB = selA, tipo = 'cmd') {
    this.guardarSelecao();
    this.editando = true;
    this.ta.setRangeText(texto, ini, fim);
    this.ta.setSelectionRange(selA, selB);
    this.editando = false;
    this.aposMudanca(tipo);
  }

  aposMudanca(tipo) {
    this.codigo = this.ta.value;
    this.registrar(tipo);
    this.marcarErro(null);
    this.atualizar();
    this.mudou();
    this.marcarModificado(true);
    if (this.busca.classList.contains('aberta')) this.buscar(false);
  }

  registrar(tipo) {
    const ta = this.ta, agora = Date.now();
    const topo = this.hist[this.pos];
    if (topo.v === ta.value) { topo.a = ta.selectionStart; topo.b = ta.selectionEnd; return; }
    const antes = this.selAntes || { a: ta.selectionStart, b: ta.selectionEnd };
    const entrada = { v: ta.value, a: ta.selectionStart, b: ta.selectionEnd, antesA: antes.a, antesB: antes.b, tipo, t: agora };
    this.hist.length = this.pos + 1;
    const agrupa = tipo === 'digitar' && topo.tipo === 'digitar' && agora - topo.t < 900 && this.pos > 0;
    if (agrupa) { entrada.antesA = topo.antesA; entrada.antesB = topo.antesB; this.hist[this.pos] = entrada; }
    else { this.hist.push(entrada); this.pos++; }
    if (this.hist.length > 400) { this.hist.shift(); this.pos--; }
    this.selAntes = null;
  }

  aplicarHist(v, a, b) {
    this.editando = true;
    this.ta.value = v;
    this.ta.setSelectionRange(a, b);
    this.editando = false;
    this.codigo = v;
    this.atualizar(); this.mudou(); this.marcarModificado(true); this.garantirVisivel();
  }
  desfazer() {
    if (this.pos <= 0) { this.status('Nada para desfazer'); return; }
    const atual = this.hist[this.pos];
    this.pos--;
    this.aplicarHist(this.hist[this.pos].v, atual.antesA, atual.antesB);
  }
  refazer() {
    if (this.pos >= this.hist.length - 1) { this.status('Nada para refazer'); return; }
    this.pos++;
    const e = this.hist[this.pos];
    this.aplicarHist(e.v, e.a, e.b);
  }

  /* ============================================================
   *  Desenho: realce, numeração, cursor, marcas
   * ============================================================ */
  atualizar() {
    const v = this.ta.value;
    this.hl.innerHTML = realcarPython(v) + '\n ';
    const n = v.split('\n').length;
    if (n !== this.nLinhas) {
      this.nLinhas = n;
      this.gutter.innerHTML = '';
      for (let i = 1; i <= n; i++) this.gutter.append(h('div', {}, String(i)));
      this.linhaCursor = -1;
    }
    this.cursor();
  }

  rolar() {
    const x = this.ta.scrollLeft, y = this.ta.scrollTop;
    this.hl.style.transform = `translate(${-x}px, ${-y}px)`;
    this.marcas.style.transform = `translate(${-x}px, ${-y}px)`;
    this.gutter.style.transform = `translateY(${-y}px)`;
    this.linhaAtiva.style.transform = `translateY(${(this.linhaCursor || 0) * LINHA_PX - y}px)`;
    if (this.erroLinha) this.linhaErro.style.transform = `translateY(${(this.erroLinha - 1) * LINHA_PX - y}px)`;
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
    const sel = this.ta.selectionEnd - this.ta.selectionStart;
    this.posCursor.textContent = `Ln ${ln + 1}, Col ${col + 1}` + (sel ? ` (${sel} selecionado${sel > 1 ? 's' : ''})` : '');
    this.desenharMarcas();
    this.rolar();
  }

  larguraCaractere() {
    if (!this.cw) {
      const c = document.createElement('canvas').getContext('2d');
      c.font = getComputedStyle(this.hl).font;
      this.cw = c.measureText('0'.repeat(50)).width / 50 || 8.4;
    }
    return this.cw;
  }
  /** Posição (px) de um índice do texto, para desenhar marcas sobre o código. */
  coordenadas(pos) {
    const v = this.ta.value;
    const ini = v.lastIndexOf('\n', pos - 1) + 1;
    const linha = v.slice(0, ini).split('\n').length - 1;
    let col = 0;
    for (let i = ini; i < pos; i++) col = v[i] === '\t' ? col + 4 - (col % 4) : col + 1;
    return { x: PAD_ESQ + col * this.larguraCaractere(), y: PAD_TOPO + linha * LINHA_PX, linha };
  }
  caixa(ini, fim, cls) {
    const p = this.coordenadas(ini), q = this.coordenadas(fim);
    if (p.linha !== q.linha) return null;
    return h('div', { class: 'vsc-marca ' + cls, style: { left: p.x + 'px', top: p.y + 'px', width: Math.max(2, q.x - p.x) + 'px' } });
  }

  desenharMarcas() {
    this.marcas.innerHTML = '';
    // resultados da busca
    if (this.busca && this.busca.classList.contains('aberta') && this.resultados) {
      this.resultados.slice(0, 400).forEach((r, i) => { const c = this.caixa(r, r + this.termoLen, i === this.atualRes ? 'busca atual' : 'busca'); if (c) this.marcas.append(c); });
    }
    // par de chaves/parênteses junto ao cursor
    const ta = this.ta;
    if (ta.selectionStart === ta.selectionEnd) {
      const par = this.parDoCursor();
      if (par) par.forEach(p => { const c = this.caixa(p, p + 1, 'par'); if (c) this.marcas.append(c); });
    }
  }

  /** Posições do delimitador junto ao cursor e do seu par, ou null. */
  parDoCursor() {
    const v = this.ta.value, a = this.ta.selectionStart;
    for (const p of [a - 1, a]) {
      const ch = v[p];
      if (ch && '()[]{}'.includes(ch)) { const q = this.casar(p); if (q !== null) return [p, q]; }
    }
    return null;
  }
  casar(p) {
    const v = this.ta.value, ch = v[p];
    const abre = '([{'.includes(ch);
    const par = abre ? { '(': ')', '[': ']', '{': '}' }[ch] : ABRE_DE[ch];
    let d = 0;
    for (let i = p; abre ? i < v.length : i >= 0; i += abre ? 1 : -1) {
      if (v[i] === ch) d++;
      else if (v[i] === par) { d--; if (d === 0) return i; }
    }
    return null;
  }

  garantirVisivel() {
    const ta = this.ta;
    const p = this.coordenadas(ta.selectionStart);
    const alt = ta.clientHeight;
    if (p.y - ta.scrollTop < LINHA_PX) ta.scrollTop = Math.max(0, p.y - LINHA_PX * 2);
    else if (p.y - ta.scrollTop > alt - LINHA_PX * 2) ta.scrollTop = p.y - alt + LINHA_PX * 3;
    const larg = ta.clientWidth;
    if (p.x - ta.scrollLeft > larg - 40) ta.scrollLeft = p.x - larg + 80;
    else if (p.x < ta.scrollLeft) ta.scrollLeft = Math.max(0, p.x - 40);
    this.rolar();
  }

  /** Destaca (em vermelho) a linha de um erro de compilação ou exceção. */
  marcarErro(linha) {
    if (this.erroLinha && this.gutter.children[this.erroLinha - 1]) this.gutter.children[this.erroLinha - 1].classList.remove('erro');
    this.erroLinha = linha || null;
    this.linhaErro.style.display = linha ? 'block' : 'none';
    if (linha && this.gutter.children[linha - 1]) this.gutter.children[linha - 1].classList.add('erro');
    this.rolar();
  }

  marcarModificado(sim) {
    this.pontoMod.classList.toggle('on', sim);
    clearTimeout(this.tMod);
    if (sim) this.tMod = setTimeout(() => this.pontoMod.classList.remove('on'), 1500);
  }

  status(msg) {
    this.msgStatus.textContent = msg;
    clearTimeout(this.tMsg);
    this.tMsg = setTimeout(() => { this.msgStatus.textContent = ''; }, 2500);
  }

  /* ============================================================
   *  Comandos (com os atalhos do VS Code)
   * ============================================================ */
  criarComandos() {
    const C = (id, nome, teclas, fn, grupo) => ({ id, nome, teclas, fn, grupo });
    return [
      C('executar', 'Executar o código', ['Ctrl+Enter'], () => this.executar('executar'), 'Executar'),
      C('testar', 'Testar exemplos do enunciado', ['Ctrl+Shift+Enter'], () => this.executar('testar'), 'Executar'),
      C('parar', 'Parar a execução', ['Alt+P'], () => this.parar(), 'Executar'),
      C('terminal', 'Mostrar/ocultar o terminal', ["Ctrl+'", 'Ctrl+`'], () => this.painel.classList.toggle('oculto'), 'Executar'),
      C('desfazer', 'Desfazer', ['Ctrl+Z'], () => this.desfazer(), 'Editar'),
      C('refazer', 'Refazer', ['Ctrl+Y', 'Ctrl+Shift+Z'], () => this.refazer(), 'Editar'),
      C('comentar', 'Comentar/descomentar linha (#)', ['Ctrl+/'], () => this.comentar(), 'Editar'),
      C('moverCima', 'Mover linha para cima', ['Alt+Up'], () => this.moverLinhas(-1), 'Editar'),
      C('moverBaixo', 'Mover linha para baixo', ['Alt+Down'], () => this.moverLinhas(1), 'Editar'),
      C('copiarCima', 'Duplicar linha para cima', ['Shift+Alt+Up'], () => this.duplicarLinhas(-1), 'Editar'),
      C('copiarBaixo', 'Duplicar linha para baixo', ['Shift+Alt+Down'], () => this.duplicarLinhas(1), 'Editar'),
      C('apagarLinha', 'Apagar linha', ['Ctrl+Shift+Backspace'], () => this.apagarLinhas(), 'Editar'),
      C('linhaAbaixo', 'Inserir linha abaixo', ['Alt+Enter'], () => this.inserirLinha(1), 'Editar'),
      C('linhaAcima', 'Inserir linha acima', ['Shift+Alt+Enter'], () => this.inserirLinha(-1), 'Editar'),
      C('indentar', 'Aumentar recuo', ['Tab', 'Ctrl+]'], () => this.recuar(1), 'Editar'),
      C('desindentar', 'Diminuir recuo', ['Shift+Tab', 'Ctrl+['], () => this.recuar(-1), 'Editar'),
      C('proxOcorrencia', 'Selecionar a palavra / próxima ocorrência', ['Alt+N'], () => this.proximaOcorrencia(), 'Seleção'),
      C('selLinha', 'Selecionar a linha', ['Alt+M'], () => this.selecionarLinha(), 'Seleção'),
      C('selTudo', 'Selecionar tudo', ['Ctrl+A'], () => { this.ta.select(); this.cursor(); }, 'Seleção'),
      C('par', 'Ir para o par do parêntese/colchete', ['Ctrl+Shift+\\'], () => this.irParaPar(), 'Navegar'),
      C('irLinha', 'Ir para a linha…', ['Alt+G'], () => this.abrirBusca('linha'), 'Navegar'),
      C('localizar', 'Localizar (Enter / Shift+Enter: próximo / anterior)', ['Alt+L'], () => this.abrirBusca('localizar'), 'Localizar'),
      C('substituir', 'Substituir', ['Shift+Alt+L'], () => this.abrirBusca('substituir'), 'Localizar'),
      C('paleta', 'Mostrar todos os atalhos e comandos', ['Alt+A'], () => this.abrirPaleta(), 'Ajuda')
    ];
  }

  tecla(e) {
    const ta = this.ta;
    this.guardarSelecao();
    const nomes = nomesTecla(e);
    // Home "inteligente": alterna entre o primeiro caractere da linha e a coluna 0
    if (nomes[0] === 'Home' || nomes[0] === 'Shift+Home') {
      e.preventDefault();
      const v = ta.value, a = ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd;
      const ini = v.lastIndexOf('\n', a - 1) + 1;
      const primeiro = ini + (v.slice(ini).match(/^[ \t]*/) || [''])[0].length;
      const alvo = a === primeiro ? ini : primeiro;
      if (e.shiftKey) {
        const ancora = ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
        ta.setSelectionRange(Math.min(ancora, alvo), Math.max(ancora, alvo), alvo < ancora ? 'backward' : 'forward');
      } else ta.setSelectionRange(alvo, alvo);
      this.cursor();
      return;
    }
    if (nomes[0] === 'Escape') {
      if (this.busca.classList.contains('aberta')) { e.preventDefault(); this.fecharBusca(); return; }
      if (ta.selectionStart !== ta.selectionEnd) { e.preventDefault(); ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd); this.cursor(); }
      return;
    }
    if (nomes[0] !== 'Tab' && nomes[0] !== 'Shift+Tab') {
      const cmd = this.comandos.find(c => c.teclas.some(t => nomes.includes(t)));
      if (cmd && cmd.id !== 'selTudo') { e.preventDefault(); cmd.fn(); return; }
    }
    if (e.ctrlKey || e.metaKey) return;
    const { selectionStart: a0, selectionEnd: b0, value: v0 } = ta;
    if (!e.altKey) {
      if (FECHA.has(e.key) && a0 === b0 && v0[a0] === e.key) { e.preventDefault(); ta.setSelectionRange(a0 + 1, a0 + 1); this.cursor(); return; }
      if (PARES[e.key]) {
        const prox = v0[a0] || '';
        const aspas = e.key === '"' || e.key === "'";
        const antesLetra = /\w/.test(v0[a0 - 1] || '');
        if (b0 > a0) { e.preventDefault(); this.editar(a0, b0, e.key + v0.slice(a0, b0) + PARES[e.key], a0 + 1, b0 + 1); return; }
        if (!/\w/.test(prox) && !(aspas && antesLetra)) { e.preventDefault(); this.editar(a0, b0, e.key + PARES[e.key], a0 + 1); return; }
      }
      if (e.key === 'Backspace' && a0 === b0 && PARES[v0[a0 - 1]] && PARES[v0[a0 - 1]] === v0[a0]) {
        e.preventDefault(); this.editar(a0 - 1, a0 + 1, '', a0 - 1); return;
      }
      // Backspace no recuo apaga até o nível anterior (4 espaços)
      if (e.key === 'Backspace' && a0 === b0) {
        const iniL = v0.lastIndexOf('\n', a0 - 1) + 1;
        const antes = v0.slice(iniL, a0);
        if (antes.length && /^ +$/.test(antes)) { e.preventDefault(); const n = ((antes.length - 1) % 4) + 1; this.editar(a0 - n, a0, '', a0 - n); return; }
      }
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey || (b0 > a0 && v0.slice(a0, b0).includes('\n'))) this.recuar(e.shiftKey ? -1 : 1);
      else { const col = a0 - (v0.lastIndexOf('\n', a0 - 1) + 1); const n = 4 - (col % 4); this.editar(a0, b0, ' '.repeat(n), a0 + n); }
      return;
    }
    if (e.key === 'Enter' && !e.altKey) {
      e.preventDefault();
      const iniLinha = v0.lastIndexOf('\n', a0 - 1) + 1;
      const linha = v0.slice(iniLinha, a0);
      let ind = (linha.match(/^\s*/) || [''])[0];
      // depois de "def …:", "for …:", "if …:" etc., o recuo aumenta um nível (como no VS Code)
      if (/:\s*(#.*)?$/.test(linha)) ind += IND;
      // depois de return/pass/break/continue, o recuo volta um nível
      else if (/^\s*(return\b|pass\b|break\b|continue\b|raise\b)/.test(linha)) ind = ind.slice(0, Math.max(0, ind.length - 4));
      this.editar(a0, b0, '\n' + ind, a0 + 1 + ind.length);
      this.garantirVisivel();
    }
  }

  /** Intervalo das linhas tocadas pela seleção: {ini, fim} (fim sem o \n final). */
  linhasSelecionadas() {
    const v = this.ta.value, a = this.ta.selectionStart;
    let b = this.ta.selectionEnd;
    if (b > a && v[b - 1] === '\n') b--;
    const ini = v.lastIndexOf('\n', a - 1) + 1;
    let fim = v.indexOf('\n', b); if (fim < 0) fim = v.length;
    return { ini, fim };
  }

  comentar() {
    const v = this.ta.value, { ini, fim } = this.linhasSelecionadas();
    const a = this.ta.selectionStart, b = this.ta.selectionEnd;
    const linhas = v.slice(ini, fim).split('\n');
    const todas = linhas.filter(l => l.trim()).every(l => /^\s*#/.test(l));
    const menorInd = Math.min(...linhas.filter(l => l.trim()).map(l => (l.match(/^ */) || [''])[0].length));
    const novo = linhas.map(l => !l.trim() ? l : todas ? l.replace(/^(\s*)# ?/, '$1') : l.slice(0, menorInd) + '# ' + l.slice(menorInd)).join('\n');
    const d = novo.length - (fim - ini);
    if (a === b) { const desl = todas ? Math.max(ini, a + Math.max(d, -2)) : a + 2; this.editar(ini, fim, novo, desl); }
    else this.editar(ini, fim, novo, ini, fim + d);
  }

  comentarBloco() {
    const ta = this.ta, v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    const sel = v.slice(a, b);
    const m = /^\/\*\s?([\s\S]*?)\s?\*\/$/.exec(sel);
    if (m) this.editar(a, b, m[1], a, a + m[1].length);
    else if (a === b) this.editar(a, b, '/*  */', a + 3);
    else this.editar(a, b, '/* ' + sel + ' */', a, b + 6);
  }

  moverLinhas(dir) {
    const ta = this.ta, v = ta.value, { ini, fim } = this.linhasSelecionadas();
    const a = ta.selectionStart, b = ta.selectionEnd;
    const bloco = v.slice(ini, fim);
    if (dir < 0) {
      if (ini === 0) return;
      const iniAnt = v.lastIndexOf('\n', ini - 2) + 1;
      const anterior = v.slice(iniAnt, ini - 1);
      const desl = anterior.length + 1;
      this.editar(iniAnt, fim, bloco + '\n' + anterior, a - desl, b - desl);
    } else {
      if (fim >= v.length) return;
      let fimProx = v.indexOf('\n', fim + 1); if (fimProx < 0) fimProx = v.length;
      const prox = v.slice(fim + 1, fimProx);
      const desl = prox.length + 1;
      this.editar(ini, fimProx, prox + '\n' + bloco, a + desl, b + desl);
    }
    this.garantirVisivel();
  }

  duplicarLinhas(dir) {
    const ta = this.ta, v = ta.value, { ini, fim } = this.linhasSelecionadas();
    const a = ta.selectionStart, b = ta.selectionEnd;
    const bloco = v.slice(ini, fim);
    const desl = dir > 0 ? bloco.length + 1 : 0;
    this.editar(fim, fim, '\n' + bloco, a + desl, b + desl);
    this.garantirVisivel();
  }

  apagarLinhas() {
    const v = this.ta.value, { ini, fim } = this.linhasSelecionadas();
    let i = ini, f = fim;
    if (f < v.length) f++; else if (i > 0) i--;
    const col = this.ta.selectionStart - ini;
    const resto = v.slice(0, i) + v.slice(f);
    const iniProx = i === ini ? i : resto.lastIndexOf('\n', i - 1) + 1;
    let fimProx = resto.indexOf('\n', iniProx); if (fimProx < 0) fimProx = resto.length;
    const p = Math.min(iniProx + col, fimProx);
    this.editar(i, f, '', p);
  }

  inserirLinha(dir) {
    const v = this.ta.value, { ini, fim } = this.linhasSelecionadas();
    const linha = v.slice(ini, fim);
    let ind = (linha.match(/^\s*/) || [''])[0];
    if (dir > 0) {
      if (/\{\s*$/.test(linha)) ind += IND;
      this.editar(fim, fim, '\n' + ind, fim + 1 + ind.length);
    } else this.editar(ini, ini, ind + '\n', ini + ind.length);
    this.garantirVisivel();
  }

  recuar(dir) {
    const ta = this.ta, v = ta.value, { ini, fim } = this.linhasSelecionadas();
    const a = ta.selectionStart, b = ta.selectionEnd;
    const linhas = v.slice(ini, fim).split('\n');
    let dPrimeira = 0;
    const novo = linhas.map((l, i) => {
      if (dir > 0) { if (!l.trim() && linhas.length > 1) return l; if (i === 0) dPrimeira = 4; return IND + l; }
      const m = (l.match(/^( {1,4}|\t)/) || [''])[0];
      if (i === 0) dPrimeira = -m.length;
      return l.slice(m.length);
    }).join('\n');
    const d = novo.length - (fim - ini);
    if (a === b) this.editar(ini, fim, novo, Math.max(ini, a + dPrimeira));
    else this.editar(ini, fim, novo, Math.max(ini, a + dPrimeira), Math.max(ini, b + d));
  }

  /** Alt+I: refaz o recuo de todas as linhas pelas chaves { } (4 espaços por nível). */
  formatar() {
    const ta = this.ta, v = ta.value;
    const lnCursor = v.slice(0, ta.selectionStart).split('\n').length - 1;
    let nivel = 0, emBloco = false;
    const linhas = v.split('\n').map(l => {
      const t = l.trim();
      if (!t) return '';
      if (emBloco) { const out = IND.repeat(nivel) + (t.startsWith('*') ? ' ' + t : t); if (t.includes('*/')) emBloco = false; return out; }
      // conta chaves fora de textos e comentários
      const limpo = t.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
      const abre = (limpo.match(/[{(]/g) || []).length, fecha = (limpo.match(/[})]/g) || []).length;
      const comecaFechando = /^[})\]]/.test(limpo) ? (limpo.match(/^[})\]]+/)[0].length) : 0;
      const nivelLinha = Math.max(0, nivel - comecaFechando);
      nivel = Math.max(0, nivel + abre - fecha);
      if (/\/\*/.test(limpo.replace(/\/\*.*?\*\//g, '')) || (t.startsWith('/*') && !t.includes('*/'))) emBloco = true;
      return IND.repeat(nivelLinha) + t;
    });
    const novo = linhas.join('\n');
    if (novo === v) { this.status('O código já está formatado'); return; }
    const pos = novo.split('\n').slice(0, lnCursor).join('\n').length + (lnCursor ? 1 : 0) + (linhas[lnCursor] || '').length;
    this.editar(0, v.length, novo, pos);
    this.status('Documento formatado');
  }

  proximaOcorrencia() {
    const ta = this.ta, v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    if (a === b) {
      let i = a, j = a;
      while (i > 0 && /[\w$]/.test(v[i - 1])) i--;
      while (j < v.length && /[\w$]/.test(v[j])) j++;
      if (i === j) return;
      ta.setSelectionRange(i, j);
      this.cursor();
      return;
    }
    const termo = v.slice(a, b);
    let k = v.indexOf(termo, b);
    if (k < 0) k = v.indexOf(termo);
    if (k >= 0) { ta.setSelectionRange(k, k + termo.length); this.garantirVisivel(); this.cursor(); }
    const total = v.split(termo).length - 1;
    this.status(`Ocorrência de “${termo.slice(0, 20)}” (${total} no arquivo) — o editor da prova tem um só cursor`);
  }

  selecionarLinha() {
    const ta = this.ta, v = ta.value;
    const a = ta.selectionStart, b = ta.selectionEnd;
    const ini = v.lastIndexOf('\n', a - 1) + 1;
    let fim = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b : b);
    fim = fim < 0 ? v.length : fim + 1;
    if (b > a && v[b - 1] === '\n' && a === ini) { let f2 = v.indexOf('\n', b); f2 = f2 < 0 ? v.length : f2 + 1; ta.setSelectionRange(ini, f2); }
    else ta.setSelectionRange(ini, fim);
    this.cursor();
  }

  irParaPar() {
    const par = this.parDoCursor();
    if (!par) { this.status('Nenhum parêntese/chave junto ao cursor'); return; }
    const a = this.ta.selectionStart;
    const destino = par[0] === a - 1 || par[0] === a ? par[1] : par[0];
    const p = '([{'.includes(this.ta.value[destino]) ? destino : destino + 1;
    this.ta.setSelectionRange(p, p);
    this.garantirVisivel(); this.cursor();
  }

  /* ============================================================
   *  Localizar / substituir / ir para linha
   * ============================================================ */
  montarBusca() {
    this.inpBusca = h('input', { type: 'text', placeholder: 'Localizar', spellcheck: 'false', autocomplete: 'off' });
    this.inpTroca = h('input', { type: 'text', placeholder: 'Substituir', spellcheck: 'false', autocomplete: 'off' });
    this.inpLinha = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'Número da linha', autocomplete: 'off' });
    this.contBusca = h('span', { class: 'vsc-busca-cont' }, 'Sem resultados');
    this.btnCaixa = h('button', { type: 'button', class: 'vsc-busca-opc', title: 'Diferenciar maiúsculas/minúsculas (Alt+C)', onclick: () => { this.btnCaixa.classList.toggle('on'); this.buscar(false); this.inpBusca.focus(); } }, 'Aa');
    const b = (txt, title, fn) => h('button', { type: 'button', class: 'vsc-busca-btn', title, onclick: fn }, txt);
    this.linhaTroca = h('div', { class: 'vsc-busca-linha troca' }, this.inpTroca,
      b('⇄', 'Substituir (Enter)', () => this.substituir(false)), b('⇉', 'Substituir tudo (Ctrl+Alt+Enter)', () => this.substituir(true)));
    this.linhaBusca = h('div', { class: 'vsc-busca-linha' },
      h('button', { type: 'button', class: 'vsc-busca-btn expandir', title: 'Alternar substituir (Shift+Alt+L)', onclick: () => this.abrirBusca(this.busca.classList.contains('com-troca') ? 'localizar' : 'substituir') }, '›'),
      this.inpBusca, this.btnCaixa, this.contBusca,
      b('↑', 'Resultado anterior (Shift+Enter)', () => this.navegarBusca(-1)), b('↓', 'Próximo resultado (Enter)', () => this.navegarBusca(1)), b('✕', 'Fechar (Esc)', () => this.fecharBusca()));
    this.linhaIr = h('div', { class: 'vsc-busca-linha ir' }, h('span', { class: 'vsc-busca-rot' }, 'Ir para a linha:'), this.inpLinha, b('✕', 'Fechar (Esc)', () => this.fecharBusca()));
    this.busca = h('div', { class: 'vsc-busca' }, this.linhaBusca, this.linhaTroca, this.linhaIr);
    this.inpBusca.addEventListener('input', () => this.buscar(true));
    const teclasWidget = e => {
      const nomes = nomesTecla(e);
      if (nomes.includes('Escape')) { e.preventDefault(); this.fecharBusca(); return true; }
      if (nomes.includes('Alt+L')) { e.preventDefault(); this.abrirBusca('localizar'); return true; }
      if (nomes.includes('Shift+Alt+L')) { e.preventDefault(); this.abrirBusca('substituir'); return true; }
      if (nomes.includes('Alt+C')) { e.preventDefault(); this.btnCaixa.click(); return true; }
      return false;
    };
    this.inpBusca.addEventListener('keydown', e => { if (teclasWidget(e)) return; if (e.key === 'Enter') { e.preventDefault(); this.navegarBusca(e.shiftKey ? -1 : 1); } });
    this.inpTroca.addEventListener('keydown', e => {
      if (teclasWidget(e)) return;
      if (e.key === 'Enter') { e.preventDefault(); this.substituir((e.ctrlKey || e.metaKey) && e.altKey); }
    });
    this.inpLinha.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); this.fecharBusca(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const n = Math.max(1, Math.min(this.nLinhas, parseInt(this.inpLinha.value, 10) || 1));
      const v = this.ta.value;
      let p = 0; for (let i = 1; i < n; i++) p = v.indexOf('\n', p) + 1;
      const ind = (v.slice(p).match(/^[ \t]*/) || [''])[0].length;
      this.fecharBusca();
      this.ta.setSelectionRange(p + ind, p + ind);
      this.garantirVisivel(); this.cursor();
    });
  }

  abrirBusca(modo) {
    const ta = this.ta;
    this.busca.classList.add('aberta');
    this.busca.classList.toggle('modo-linha', modo === 'linha');
    if (modo === 'linha') {
      this.inpLinha.value = '';
      this.inpLinha.placeholder = `Número da linha (1 a ${this.nLinhas})`;
      this.inpLinha.focus();
      return;
    }
    this.busca.classList.toggle('com-troca', modo === 'substituir');
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if (sel && !sel.includes('\n')) this.inpBusca.value = sel;
    this.inpBusca.focus(); this.inpBusca.select();
    this.buscar(false);
    if (modo === 'substituir' && this.inpBusca.value) { this.inpTroca.focus(); this.inpTroca.select(); }
  }

  fecharBusca() {
    this.busca.classList.remove('aberta', 'com-troca', 'modo-linha');
    this.resultados = null;
    this.desenharMarcas();
    this.ta.focus();
  }

  buscar(pularParaPrimeiro) {
    const termo = this.inpBusca.value;
    const v = this.ta.value;
    this.resultados = [];
    this.termoLen = termo.length;
    if (termo) {
      const caixa = this.btnCaixa.classList.contains('on');
      const hay = caixa ? v : v.toLowerCase(), t = caixa ? termo : termo.toLowerCase();
      for (let i = hay.indexOf(t); i >= 0 && this.resultados.length < 2000; i = hay.indexOf(t, i + Math.max(1, t.length))) this.resultados.push(i);
    }
    if (!this.resultados.length) this.atualRes = -1;
    else {
      const a = this.ta.selectionStart;
      const k = this.resultados.findIndex(r => r >= (pularParaPrimeiro ? a : a));
      this.atualRes = k < 0 ? 0 : k;
      if (pularParaPrimeiro) this.selecionarResultado();
    }
    this.contBusca.textContent = !termo ? 'Sem resultados' : this.resultados.length ? `${this.atualRes + 1} de ${this.resultados.length}` : 'Sem resultados';
    this.contBusca.classList.toggle('vazio', !!termo && !this.resultados.length);
    this.desenharMarcas();
  }

  selecionarResultado() {
    const r = this.resultados[this.atualRes];
    if (r === undefined) return;
    this.ta.setSelectionRange(r, r + this.termoLen);
    this.garantirVisivel();
    this.contBusca.textContent = `${this.atualRes + 1} de ${this.resultados.length}`;
    this.cursor();
  }

  navegarBusca(dir) {
    if (!this.busca.classList.contains('aberta')) { this.abrirBusca('localizar'); return; }
    if (!this.resultados || !this.resultados.length) { this.buscar(false); if (!this.resultados.length) return; }
    const a = this.ta.selectionStart;
    if (dir > 0) { const k = this.resultados.findIndex(r => r > a); this.atualRes = k < 0 ? 0 : k; }
    else { let k = -1; this.resultados.forEach((r, i) => { if (r < a) k = i; }); this.atualRes = k < 0 ? this.resultados.length - 1 : k; }
    this.selecionarResultado();
  }

  substituir(tudo) {
    const termo = this.inpBusca.value;
    if (!termo) return;
    this.buscar(false);
    if (!this.resultados.length) return;
    const troca = this.inpTroca.value;
    if (tudo) {
      const v = this.ta.value;
      let out = '', ult = 0;
      this.resultados.forEach(r => { out += v.slice(ult, r) + troca; ult = r + termo.length; });
      out += v.slice(ult);
      const n = this.resultados.length;
      this.editar(0, v.length, out, 0);
      this.status(`${n} ocorrência(s) substituída(s)`);
      this.buscar(false);
      return;
    }
    const a = this.ta.selectionStart, b = this.ta.selectionEnd;
    const atual = this.resultados.includes(a) && b - a === termo.length ? a : this.resultados[this.atualRes];
    this.editar(atual, atual + termo.length, troca, atual + troca.length);
    this.buscar(false);
    if (this.resultados.length) this.navegarBusca(1);
    this.inpTroca.focus();
  }

  /* ============================================================
   *  Paleta de comandos (Alt+A) — também serve como lista de atalhos
   * ============================================================ */
  montarPaleta() {
    this.inpPaleta = h('input', { type: 'text', placeholder: '> digite para filtrar os comandos', spellcheck: 'false', autocomplete: 'off' });
    this.listaPaleta = h('div', { class: 'vsc-paleta-lista' });
    this.paleta = h('div', { class: 'vsc-paleta' }, this.inpPaleta, this.listaPaleta);
    this.inpPaleta.addEventListener('input', () => { this.selPaleta = 0; this.desenharPaleta(); });
    this.inpPaleta.addEventListener('keydown', e => {
      const itens = this.itensPaleta || [];
      if (e.key === 'Escape') { e.preventDefault(); this.fecharPaleta(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); this.selPaleta = Math.min(itens.length - 1, this.selPaleta + 1); this.desenharPaleta(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); this.selPaleta = Math.max(0, this.selPaleta - 1); this.desenharPaleta(); }
      else if (e.key === 'Enter') { e.preventDefault(); const c = itens[this.selPaleta]; this.fecharPaleta(); if (c) setTimeout(() => c.fn(), 0); }
    });
    this.inpPaleta.addEventListener('blur', () => setTimeout(() => { if (!this.paleta.contains(document.activeElement)) this.paleta.classList.remove('aberta'); }, 150));
  }
  abrirPaleta() {
    this.paleta.classList.add('aberta');
    this.inpPaleta.value = '';
    this.selPaleta = 0;
    this.desenharPaleta();
    this.inpPaleta.focus();
  }
  fecharPaleta() { this.paleta.classList.remove('aberta'); this.ta.focus(); }
  desenharPaleta() {
    const f = this.inpPaleta.value.trim().toLowerCase().replace(/^>\s*/, '');
    const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    this.itensPaleta = this.comandos.filter(c => !f || norm(c.nome + ' ' + c.grupo + ' ' + c.teclas.join(' ')).includes(norm(f)));
    this.listaPaleta.innerHTML = '';
    this.itensPaleta.forEach((c, i) => {
      this.listaPaleta.append(h('div', { class: 'vsc-paleta-item' + (i === this.selPaleta ? ' sel' : ''), onmousedown: e => { e.preventDefault(); this.fecharPaleta(); setTimeout(() => c.fn(), 0); } },
        h('span', { class: 'vsc-paleta-grupo' }, c.grupo + ': '), h('span', {}, c.nome), h('span', { class: 'espaco' }),
        ...c.teclas.filter(t => t !== 'Ctrl+`').map(t => h('kbd', {}, t.replace('Up', '↑').replace('Down', '↓')))));
    });
    if (!this.itensPaleta.length) this.listaPaleta.append(h('div', { class: 'vsc-paleta-item vazio' }, 'Nenhum comando encontrado'));
    const sel = this.listaPaleta.children[this.selPaleta];
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
  }

  /* ============================================================
   *  Execução
   * ============================================================ */
  ocupado(sim) {
    this.rodando = sim;
    this.btnExec.disabled = this.btnTeste.disabled = sim;
    this.btnParar.style.display = sim ? '' : 'none';
    const py = this.op.python;
    this.mostrarEstado(py ? py.estado : 'erro', py ? py.msgErro : '');
  }

  /** Interrompe a execução: o interpretador é reiniciado (as variáveis do código são perdidas). */
  parar() {
    if (!this.rodando || !this.op.python) return;
    this.execucaoParada = true;
    this.op.python.reiniciar().catch(() => {});
    this.saida.append(h('span', { class: 'err' }, '\nExecução interrompida (Parar / Alt+P). O Python foi reiniciado.\n'));
    this.ocupado(false);
  }

  async executar(modo) {
    const py = this.op.python;
    if (!py || this.rodando) return;
    this.painel.classList.remove('oculto');
    this.execucaoParada = false;
    this.ocupado(true);
    this.marcarErro(null);
    const cfg = this.op.config;
    const arq = ((cfg.funcoes || ['solucao'])[0]) + '.py';
    const cmd = (modo === 'testar' ? 'python -m testar_exemplos ' : 'python ') + arq;
    this.saida.innerHTML = '';
    this.imagens.innerHTML = ''; this.resTestes.innerHTML = '';
    this.saida.append(h('span', { class: 'vsc-prompt' }, 'PS C:\\prova> '), h('span', { class: 'vsc-cmd' }, cmd), '\n');
    const espera = h('span', { class: 'mudo' }, py.estado === 'pronto' ? '' : 'Carregando o Python (pode levar alguns segundos na primeira vez)…\n');
    this.saida.append(espera);
    let primeira = true;
    const escrever = (txt, erro) => {
      if (this.execucaoParada) return;
      if (primeira) { espera.remove(); primeira = false; }
      this.saida.append(erro ? h('span', { class: 'err' }, txt) : document.createTextNode(txt));
      this.saida.scrollTop = this.saida.scrollHeight;
    };
    try {
      const testes = modo === 'testar' ? cfg.exemplos.map(x => ({ descricao: x.descricao, codigo: x.codigo, esperado: x.esperado, modo: x.modo })) : null;
      const r = await py.executar(this.codigo, { testes, timeoutMs: 30000, aoSaida: escrever, aoImagem: im => { if (!this.execucaoParada) this.mostrarImagem(im); } });
      if (this.execucaoParada) return;
      espera.remove();
      if (r.erro) {
        escrever((primeira ? '' : '\n') + r.erro, true);
        const linhas = [...String(r.erro).matchAll(/line (\d+)/g)];
        if (linhas.length) this.marcarErro(Number(linhas[linhas.length - 1][1]));
      }
      if (primeira && r.ok) this.saida.append(h('span', { class: 'mudo' }, '(execução concluída sem saída de texto' + (r.ms !== undefined ? ' — ' + r.ms + ' ms' : '') + ')\n'));
      else if (r.ok && r.ms !== undefined) this.saida.append(h('span', { class: 'mudo' }, '\n(concluído em ' + r.ms + ' ms)\n'));
      if (modo === 'testar' && r.testes) this.mostrarTestes(r.testes);
    } catch (e) {
      escrever('Não foi possível executar: ' + e.message + '\n', true);
      toast('Não foi possível carregar o Python. Verifique a conexão.', 'erro');
    } finally {
      if (!this.execucaoParada) this.ocupado(false);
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

export { esc };

/** Lista de atalhos do editor (para a janela de atalhos da prova, fora do editor). */
export function listaAtalhos() {
  return EditorCodigo.prototype.criarComandos.call({}).map(c => ({ grupo: c.grupo, nome: c.nome, teclas: c.teclas.filter(t => t !== 'Ctrl+`') }));
}
