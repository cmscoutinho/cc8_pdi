// alarme.js — alerta sonoro (Web Audio, sem arquivos) tocado quando uma ocorrência é detectada.
// Navegadores só liberam o som depois de um gesto do usuário: desbloquearAudio() é chamado no clique
// de "Iniciar prova" (e em qualquer clique posterior, por garantia).

let ctx = null;
let repetidor = null;

export function desbloquearAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
    // toca um som inaudível para "destravar" o áudio no Safari/iOS
    const o = ctx.createOscillator(), g = ctx.createGain();
    g.gain.value = 0.0001; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.02);
  } catch (e) { /* sem áudio */ }
}

/** Sirene curta (~1,6 s): dois tons alternados, como um alarme. */
export function tocarAlarme(volume = 0.35) {
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(volume, t0 + 0.03);
    g.gain.setValueAtTime(volume, t0 + 1.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.6);
    g.connect(ctx.destination);
    const o = ctx.createOscillator();
    o.type = 'square';
    for (let i = 0; i < 8; i++) o.frequency.setValueAtTime(i % 2 ? 660 : 990, t0 + i * 0.2);
    // um segundo oscilador desafinado deixa o som mais "áspero" e audível
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    for (let i = 0; i < 8; i++) o2.frequency.setValueAtTime(i % 2 ? 663 : 995, t0 + i * 0.2);
    const g2 = ctx.createGain(); g2.gain.value = 0.4; o2.connect(g2); g2.connect(g);
    o.connect(g);
    o.start(t0); o2.start(t0); o.stop(t0 + 1.62); o2.stop(t0 + 1.62);
  } catch (e) { /* ignore */ }
}

/** Toca agora e repete a cada `intervaloMs` enquanto a ocorrência durar (até `maxVezes`). */
export function iniciarAlarme({ intervaloMs = 4000, maxVezes = 8 } = {}) {
  pararAlarme();
  let n = 1;
  tocarAlarme();
  repetidor = setInterval(() => { if (++n > maxVezes) { pararAlarme(); return; } tocarAlarme(); }, intervaloMs);
}

export function pararAlarme() { clearInterval(repetidor); repetidor = null; }
