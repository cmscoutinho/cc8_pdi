// limiarHist.js — histograma com linha de limiar arrastável e prévia da máscara.
import { h } from '../util.js';
import { b64ParaBytes, canvasCinza, pintar, histograma, pngCinza } from './imagens.js';

const LARG = 512, ALT = 170;

export class LimiarHist {
  /** op: {n, imagem(b64), valor:{T}, aoMudar} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.bytes = b64ParaBytes(op.imagem);
    this.hist = histograma(this.bytes);
    this.T = op.valor && op.valor.T !== undefined ? Number(op.valor.T) : null;
    this.montar();
  }

  montar() {
    const n = this.op.n;
    this.cvHist = h('canvas', { class: 'lh-hist', width: String(LARG), height: String(ALT) });
    this.mask = canvasCinza(new Uint8Array(n * n), n, n, 'img-pixel lh-img');
    this.rotT = h('b');
    this.slider = h('input', { type: 'range', min: '0', max: '255', step: '1', class: 'lh-slider' });
    this.slider.value = this.T === null ? 128 : this.T;
    this.slider.addEventListener('input', () => this.definir(Number(this.slider.value)));
    let arr = false;
    const doEvento = e => {
      const r = this.cvHist.getBoundingClientRect();
      return Math.max(0, Math.min(255, Math.round((e.clientX - r.left) / r.width * 255)));
    };
    this.cvHist.addEventListener('pointerdown', e => { arr = true; this.cvHist.setPointerCapture(e.pointerId); this.definir(doEvento(e)); });
    this.cvHist.addEventListener('pointermove', e => { if (arr) this.definir(doEvento(e)); });
    this.cvHist.addEventListener('pointerup', () => { arr = false; });
    this.el.append(h('div', { class: 'lh' },
      h('div', { class: 'lh-imgs' },
        h('figure', {}, canvasCinza(this.bytes, n, n, 'img-pixel lh-img'), h('figcaption', {}, 'Imagem')),
        h('figure', {}, this.mask, h('figcaption', {}, 'Máscara: pixels > T'))),
      h('div', { class: 'lh-dir' }, this.cvHist, this.slider,
        h('div', { class: 'pequeno' }, 'Limiar escolhido: T = ', this.rotT, h('span', { class: 'mudo' }, '  (arraste sobre o histograma ou use o controle deslizante)')))));
    this.desenhar();
  }

  definir(T) {
    this.T = T; this.slider.value = T;
    this.desenhar();
    this.op.aoMudar({ T });
  }

  desenhar() {
    const ctx = this.cvHist.getContext('2d');
    ctx.clearRect(0, 0, LARG, ALT);
    ctx.fillStyle = '#f6f7fb'; ctx.fillRect(0, 0, LARG, ALT);
    const max = Math.max(...this.hist) || 1;
    const bw = LARG / 256;
    for (let i = 0; i < 256; i++) {
      const hh = this.hist[i] / max * (ALT - 18);
      ctx.fillStyle = this.T !== null && i > this.T ? '#7d89c8' : '#2b3a8c';
      ctx.fillRect(i * bw, ALT - 14 - hh, Math.max(1, bw - 0.3), hh);
    }
    ctx.fillStyle = '#555'; ctx.font = '10px sans-serif';
    [0, 64, 128, 192, 255].forEach(x => ctx.fillText(String(x), Math.min(LARG - 18, x * bw), ALT - 2));
    const n = this.op.n, m = new Uint8Array(n * n);
    if (this.T !== null) {
      ctx.strokeStyle = '#d0021b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(this.T * bw + bw / 2, 0); ctx.lineTo(this.T * bw + bw / 2, ALT - 14); ctx.stroke();
      for (let i = 0; i < m.length; i++) m[i] = this.bytes[i] > this.T ? 255 : 0;
      this.rotT.textContent = String(this.T);
    } else this.rotT.textContent = '(não definido)';
    pintar(this.mask, m, n, n);
  }
}

export function htmlLimiarHist(cfg, v) {
  const n = cfg.n, b = b64ParaBytes(cfg.imagem);
  const T = v && v.T !== undefined ? Number(v.T) : null;
  let s = `<div class="as-leitura"><figure><img src="${pngCinza(b, n, n, 2)}" alt=""><figcaption>Imagem</figcaption></figure>`;
  if (T !== null) {
    const m = new Uint8Array(n * n); for (let i = 0; i < m.length; i++) m[i] = b[i] > T ? 255 : 0;
    s += `<figure><img src="${pngCinza(m, n, n, 2)}" alt=""><figcaption>Máscara com <b>T = ${T}</b></figcaption></figure>`;
  } else s += '<p class="mudo">(limiar não posicionado)</p>';
  return s + '</div>';
}
