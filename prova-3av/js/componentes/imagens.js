// imagens.js — imagens em tons de cinza (uint8) enviadas pelo servidor em base64.

export function b64ParaBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Desenha bytes (h×w, tons de cinza) em um canvas do tamanho da imagem; o CSS amplia sem suavizar. */
export function canvasCinza(bytes, h, w, classe = 'img-pixel') {
  const c = document.createElement('canvas');
  c.width = w; c.height = h; c.className = classe;
  pintar(c, bytes, h, w);
  return c;
}

export function pintar(c, bytes, h, w, cor) {
  const ctx = c.getContext('2d');
  const im = ctx.createImageData(w, h);
  for (let i = 0; i < h * w; i++) {
    const v = bytes[i];
    if (cor && v) { im.data[4 * i] = cor[0]; im.data[4 * i + 1] = cor[1]; im.data[4 * i + 2] = cor[2]; }
    else { im.data[4 * i] = v; im.data[4 * i + 1] = v; im.data[4 * i + 2] = v; }
    im.data[4 * i + 3] = 255;
  }
  ctx.putImageData(im, 0, 0);
}

/** PNG (data URL) ampliado, para o arquivo da prova e para as páginas somente leitura. */
export function pngCinza(bytes, h, w, escala = 3) {
  const c = document.createElement('canvas');
  c.width = w * escala; c.height = h * escala;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(canvasCinza(bytes, h, w), 0, 0, w * escala, h * escala);
  return c.toDataURL('image/png');
}

export function histograma(bytes) {
  const hst = new Array(256).fill(0);
  for (let i = 0; i < bytes.length; i++) hst[bytes[i]]++;
  return hst;
}
