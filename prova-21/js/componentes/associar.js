// associar.js — arrastar rótulos (filtros) até as imagens que eles geraram.
import { h, esc } from '../util.js';
import { b64ParaBytes, canvasCinza, pngCinza } from './imagens.js';

const TIPO = 'application/x-prova-rotulo';

export class Associar {
  /** op: {n, original, imagens:[{id, png}], opcoes:[{id, rotulo}], valor, aoMudar} */
  constructor(el, op) {
    this.el = el; this.op = op;
    this.v = Object.assign({}, op.valor || {});
    this.selecionado = null;
    this.montar();
  }
  mudou() { this.op.aoMudar(Object.assign({}, this.v)); }

  montar() {
    const { n } = this.op;
    this.banco = h('div', { class: 'as-banco' });
    this.banco.addEventListener('dragover', e => { if (Array.from(e.dataTransfer.types).includes(TIPO)) e.preventDefault(); });
    this.banco.addEventListener('drop', e => {
      const id = e.dataTransfer.getData(TIPO); if (!id) return;
      e.preventDefault();
      Object.keys(this.v).forEach(k => { if (this.v[k] === id) delete this.v[k]; });
      this.desenhar(); this.mudou();
    });
    this.cartoes = this.op.imagens.map((im, i) => {
      const alvo = h('div', { class: 'as-alvo' });
      const cartao = h('div', { class: 'as-cartao' }, h('div', { class: 'as-tit' }, 'Imagem ' + (i + 1)), canvasCinza(b64ParaBytes(im.png), n, n, 'img-pixel as-img'), alvo);
      cartao.addEventListener('dragover', e => { if (Array.from(e.dataTransfer.types).includes(TIPO)) { e.preventDefault(); cartao.classList.add('sobre'); } });
      cartao.addEventListener('dragleave', () => cartao.classList.remove('sobre'));
      cartao.addEventListener('drop', e => {
        cartao.classList.remove('sobre');
        const id = e.dataTransfer.getData(TIPO); if (!id) return;
        e.preventDefault(); this.colocar(im.id, id);
      });
      cartao.addEventListener('click', e => { if (this.selecionado && !e.target.closest('.chip')) { this.colocar(im.id, this.selecionado); } });
      return { im, cartao, alvo };
    });
    this.el.append(h('div', { class: 'as' },
      h('div', { class: 'as-original' }, h('div', { class: 'as-tit' }, 'Original'), canvasCinza(b64ParaBytes(this.op.original), n, n, 'img-pixel as-img')),
      h('div', { class: 'as-grade' }, ...this.cartoes.map(c => c.cartao))),
      h('div', { class: 'pequeno mudo', style: { margin: '10px 0 4px' } }, 'Rótulos — arraste até a imagem (ou clique no rótulo e depois na imagem). Arraste de volta para cá para desfazer.'),
      this.banco);
    this.desenhar();
  }

  colocar(imId, opId) {
    Object.keys(this.v).forEach(k => { if (this.v[k] === opId) delete this.v[k]; });
    this.v[imId] = opId;
    this.selecionado = null;
    this.desenhar(); this.mudou();
  }

  chip(o) {
    const c = h('span', { class: 'chip' + (this.selecionado === o.id ? ' selecionado' : ''), draggable: 'true' }, o.rotulo);
    c.addEventListener('dragstart', e => { e.dataTransfer.setData(TIPO, o.id); e.dataTransfer.effectAllowed = 'move'; });
    c.addEventListener('click', e => { e.stopPropagation(); this.selecionado = this.selecionado === o.id ? null : o.id; this.desenhar(); });
    return c;
  }

  desenhar() {
    const usados = new Set(Object.values(this.v));
    this.banco.innerHTML = '';
    this.op.opcoes.filter(o => !usados.has(o.id)).forEach(o => this.banco.append(this.chip(o)));
    if (!this.banco.children.length) this.banco.append(h('span', { class: 'mudo pequeno' }, '(todos os rótulos foram usados)'));
    this.cartoes.forEach(({ im, alvo, cartao }) => {
      alvo.innerHTML = '';
      const o = this.op.opcoes.find(x => x.id === this.v[im.id]);
      cartao.classList.toggle('preenchido', !!o);
      alvo.append(o ? this.chip(o) : h('span', { class: 'mudo pequeno' }, 'solte um rótulo aqui'));
    });
  }
}

export function htmlAssociar(cfg, v, gabarito) {
  v = v || {};
  const rot = id => (cfg.opcoes.find(o => o.id === id) || {}).rotulo;
  let s = `<div class="as-leitura"><figure><img src="${pngCinza(b64ParaBytes(cfg.original), cfg.n, cfg.n, 2)}" alt=""><figcaption>Original</figcaption></figure>`;
  cfg.imagens.forEach((im, i) => {
    const ok = gabarito ? (v[im.id] === gabarito[im.id] ? ' ✔' : ' ✘ (correto: ' + esc(rot(gabarito[im.id])) + ')') : '';
    s += `<figure><img src="${pngCinza(b64ParaBytes(im.png), cfg.n, cfg.n, 2)}" alt=""><figcaption>Imagem ${i + 1}: <b>${v[im.id] ? esc(rot(v[im.id])) : '(sem rótulo)'}</b>${ok}</figcaption></figure>`;
  });
  return s + '</div>';
}
