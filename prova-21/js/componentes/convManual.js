// convManual.js — imagem pequena com uma janela 3×3 arrastável (com o anel de padding em zeros).
import { h, esc } from '../util.js';

const PAD = 1;

export class ConvManual {
  /** op: {imagem: number[][], alvos:[{r,c,rotulo}], perguntas:[...], valor, aoMudar} */
  constructor(el, op) {
    this.el = el; this.op = op;
    const v = op.valor || {};
    this.v = { janela: v.janela || [op.alvos[0].r, op.alvos[0].c], valores: (v.valores || ['', '', '']).slice() };
    this.montar();
  }
  getValor() { return { janela: this.v.janela.slice(), valores: this.v.valores.slice() }; }
  mudou() { this.op.aoMudar(this.getValor()); }

  montar() {
    const img = this.op.imagem, H = img.length, W = img[0].length;
    const grade = h('div', { class: 'cm-grade', style: { gridTemplateColumns: `repeat(${W + 2 * PAD}, var(--cm-cel))` } });
    this.cels = [];
    for (let i = -PAD; i < H + PAD; i++) {
      for (let j = -PAD; j < W + PAD; j++) {
        const dentro = i >= 0 && j >= 0 && i < H && j < W;
        const alvo = this.op.alvos.find(a => a.r === i && a.c === j);
        const cel = h('div', { class: 'cm-cel' + (dentro ? '' : ' pad'), title: dentro ? `pixel (${i}, ${j})` : 'fora da imagem (padding = 0)' },
          dentro ? String(img[i][j]) : '0', alvo ? h('span', { class: 'cm-alvo' }, alvo.rotulo) : null);
        if (dentro) cel.addEventListener('click', () => this.mover(i, j));
        grade.append(cel);
        this.cels.push({ i, j, cel });
      }
    }
    // rótulos de linhas e colunas
    const topo = h('div', { class: 'cm-indices cm-col', style: { gridTemplateColumns: `repeat(${W + 2 * PAD}, var(--cm-cel))` } },
      ...Array.from({ length: W + 2 * PAD }, (_, k) => h('span', {}, k - PAD >= 0 && k - PAD < W ? String(k - PAD) : '')));
    const lado = h('div', { class: 'cm-indices cm-lin' }, ...Array.from({ length: H + 2 * PAD }, (_, k) => h('span', {}, k - PAD >= 0 && k - PAD < H ? String(k - PAD) : '')));
    this.janela = h('div', { class: 'cm-janela', title: 'Arraste a janela 3×3' });
    const palco = h('div', { class: 'cm-palco' }, grade, this.janela);
    this.palco = palco;
    this.vizinhos = h('div', { class: 'cm-viz' });

    // arrastar a janela (ponteiro)
    let arrastando = null;
    this.janela.addEventListener('pointerdown', e => {
      e.preventDefault();
      arrastando = { x: e.clientX, y: e.clientY, r: this.v.janela[0], c: this.v.janela[1] };
      this.janela.setPointerCapture(e.pointerId);
      this.janela.classList.add('arrastando');
    });
    this.janela.addEventListener('pointermove', e => {
      if (!arrastando) return;
      const t = this.tamCel();
      const r = Math.max(0, Math.min(H - 1, arrastando.r + Math.round((e.clientY - arrastando.y) / t)));
      const c = Math.max(0, Math.min(W - 1, arrastando.c + Math.round((e.clientX - arrastando.x) / t)));
      if (r !== this.v.janela[0] || c !== this.v.janela[1]) { this.v.janela = [r, c]; this.posicionar(); }
    });
    const soltar = () => { if (!arrastando) return; arrastando = null; this.janela.classList.remove('arrastando'); this.mudou(); };
    this.janela.addEventListener('pointerup', soltar);
    this.janela.addEventListener('pointercancel', soltar);
    this.janela.addEventListener('keydown', e => {
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      this.mover(this.v.janela[0] + d[0], this.v.janela[1] + d[1]);
    });
    this.janela.tabIndex = 0;

    const entradas = h('div', { class: 'cm-respostas' }, ...this.op.perguntas.map((p, k) => {
      const inp = h('input', { type: 'text', inputmode: 'decimal', class: 'cm-inp', placeholder: 'valor', spellcheck: 'false' });
      inp.value = this.v.valores[k] || '';
      inp.addEventListener('input', () => { this.v.valores[k] = inp.value.trim(); this.mudou(); });
      return h('label', { class: 'cm-resp' }, h('span', { html: esc(p) }), inp);
    }));

    this.el.append(h('div', { class: 'cm' },
      h('div', { class: 'cm-esq' }, h('div', { class: 'cm-moldura' }, h('div'), topo, lado, palco),
        h('p', { class: 'pequeno mudo' }, 'Arraste o quadro azul (ou clique em um pixel; setas do teclado também funcionam). As células cinza fora da imagem valem 0.')),
      h('div', { class: 'cm-dir' }, h('div', { class: 'pequeno' }, h('b', {}, 'Vizinhança sob a janela')), this.vizinhos, entradas)));
    requestAnimationFrame(() => this.posicionar());
  }

  tamCel() { const c = this.cels[0].cel; return c.getBoundingClientRect().width || 44; }

  mover(r, c) {
    const H = this.op.imagem.length, W = this.op.imagem[0].length;
    this.v.janela = [Math.max(0, Math.min(H - 1, r)), Math.max(0, Math.min(W - 1, c))];
    this.posicionar(); this.mudou();
  }

  posicionar() {
    const [r, c] = this.v.janela;
    const alvo = this.cels.find(x => x.i === r - 1 && x.j === c - 1);
    if (alvo) {
      this.janela.style.left = alvo.cel.offsetLeft + 'px';
      this.janela.style.top = alvo.cel.offsetTop + 'px';
      const t = this.tamCel();
      this.janela.style.width = this.janela.style.height = (3 * t + 4) + 'px';
    }
    this.cels.forEach(x => x.cel.classList.toggle('sob', Math.abs(x.i - r) <= 1 && Math.abs(x.j - c) <= 1));
    const img = this.op.imagem, H = img.length, W = img[0].length;
    const val = (i, j) => (i >= 0 && j >= 0 && i < H && j < W ? img[i][j] : 0);
    this.vizinhos.innerHTML = '<div class="pequeno mudo">centro em (' + r + ', ' + c + ')</div><table class="kernel">' +
      [-1, 0, 1].map(di => '<tr>' + [-1, 0, 1].map(dj => `<td${di === 0 && dj === 0 ? ' class="centro"' : ''}>${val(r + di, c + dj)}</td>`).join('') + '</tr>').join('') + '</table>';
  }
}

export function htmlConvManual(cfg, v) {
  const img = cfg.imagem;
  let s = '<div class="cm-leitura"><table class="kernel pequena">';
  img.forEach((l, i) => { s += '<tr>' + l.map((x, j) => { const a = cfg.alvos.find(t => t.r === i && t.c === j); return `<td${a ? ' class="centro"' : ''}>${x}${a ? '<sup>' + a.rotulo + '</sup>' : ''}</td>`; }).join('') + '</tr>'; });
  s += '</table><ul>';
  cfg.perguntas.forEach((p, k) => { const x = ((v || {}).valores || [])[k]; s += `<li>${esc(p)}: <b>${x ? esc(x) : '<span class="mudo">(vazio)</span>'}</b></li>`; });
  return s + '</ul></div>';
}
