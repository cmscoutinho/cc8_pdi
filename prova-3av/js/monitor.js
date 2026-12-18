// monitor.js — detecção de saída da tela cheia, troca de aba/minimização e perda de foco;
// área de transferência: copiar/recortar/colar DENTRO da prova é livre; colar (ou arrastar) conteúdo
// que veio de FORA da prova é bloqueado (aviso + registro informativo, que não conta como ocorrência).
import { toast } from './util.js';

/**
 * op: {
 *   aoIniciarAusencia(tipo)            — chamado imediatamente quando algo ocorre
 *   aoFinalizarAusencia(tipo, duracaoMs) — chamado quando o aluno volta
 *   aoMudarTelaCheia(emTelaCheia)
 *   aoColarExterno(nCaracteres)        — tentativa de colar conteúdo de fora (já bloqueada)
 *   chaveClip                          — chave do sessionStorage para lembrar o que foi copiado na prova
 * }
 */
// Carência no início: na passagem da página inicial para a prova, o navegador entra em tela cheia,
// redesenha a página e pode tirar o foco da janela por um instante (aviso "pressione Esc", troca de
// monitor, animação do sistema). Nada disso é ocorrência. O monitor só passa a registrar quando a
// página está estável — em tela cheia, visível e com foco por CARENCIA_ESTAVEL_MS seguidos — ou,
// no máximo, depois de CARENCIA_MAX_MS. Também ignora perdas de foco mais curtas que FOCO_MIN_MS.
const CARENCIA_ESTAVEL_MS = 1500;
const CARENCIA_MAX_MS = 8000;
const FOCO_MIN_MS = 800;

export function criarMonitor(op) {
  let ativo = false;
  let armado = false;      // false durante a carência inicial (eventos ignorados)
  let timerArmar = null;
  let timerFoco = null;
  const apenasBloqueio = !!op.apenasBloqueio; // prova SAE: só bloqueia colar de fora, sem registrar nada
  const ausencias = {}; // tipo -> início (ms)
  let intervalo = null;

  const inicio = (tipo, desde) => {
    if (!ativo || !armado || ausencias[tipo]) return;
    ausencias[tipo] = desde || Date.now();
    op.aoIniciarAusencia && op.aoIniciarAusencia(tipo);
  };
  const fim = tipo => {
    if (!ausencias[tipo]) return;
    const d = Date.now() - ausencias[tipo];
    delete ausencias[tipo];
    if (ativo) op.aoFinalizarAusencia && op.aoFinalizarAusencia(tipo, d);
  };

  function emTelaCheia() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }

  function onFullscreen() {
    if (!ativo || !armado || document.fullscreenEnabled === false) return;
    if (emTelaCheia()) fim('saiu_tela_cheia'); else inicio('saiu_tela_cheia');
    op.aoMudarTelaCheia && op.aoMudarTelaCheia(emTelaCheia());
  }
  function onVisibilidade() {
    if (!ativo || !armado) return;
    if (document.hidden) { delete ausencias.perdeu_foco; inicio('aba_oculta'); }
    else fim('aba_oculta');
  }
  function verificarFoco() {
    if (!ativo || !armado) return;
    if (document.hidden) return;
    if (!document.hasFocus()) {
      // só vira ocorrência se o foco continuar fora por FOCO_MIN_MS (piscadas do sistema não contam)
      if (ausencias.perdeu_foco || timerFoco) return;
      const desde = Date.now();
      timerFoco = setTimeout(() => { timerFoco = null; if (!document.hidden && !document.hasFocus()) inicio('perdeu_foco', desde); }, FOCO_MIN_MS);
    } else {
      clearTimeout(timerFoco); timerFoco = null;
      fim('perdeu_foco');
    }
  }

  /** Espera a página ficar estável (tela cheia + visível + com foco) antes de começar a registrar. */
  function aguardarEstabilidade() {
    const t0 = Date.now();
    let estavelDesde = 0;
    timerArmar = setInterval(() => {
      if (!ativo) { clearInterval(timerArmar); return; }
      const ok = (document.fullscreenEnabled === false || emTelaCheia()) && !document.hidden && document.hasFocus();
      if (ok) { if (!estavelDesde) estavelDesde = Date.now(); } else estavelDesde = 0;
      if ((estavelDesde && Date.now() - estavelDesde >= CARENCIA_ESTAVEL_MS) || Date.now() - t0 >= CARENCIA_MAX_MS) {
        clearInterval(timerArmar); timerArmar = null;
        armado = true;
        // terminada a carência, o estado atual passa a valer (ex.: a tela cheia foi recusada de fato)
        if (document.hidden) inicio('aba_oculta');
        else if (!document.hasFocus()) verificarFoco();
        if (document.fullscreenEnabled !== false && !emTelaCheia()) { inicio('saiu_tela_cheia'); op.aoMudarTelaCheia && op.aoMudarTelaCheia(false); }
        op.aoArmar && op.aoArmar();
      }
    }, 250);
  }
  function onBlur() { setTimeout(verificarFoco, 250); }

  // ---- área de transferência: livre dentro da prova, bloqueada para conteúdo de fora ----
  // Tudo o que é copiado/recortado na página fica guardado (normalizado). Ao colar, o texto só entra se
  // for igual a algo copiado aqui dentro; qualquer outro conteúdo (outro site, app, histórico de
  // área de transferência do sistema) é recusado.
  const MAX_CLIP = 40, MAX_TAM = 50000;
  const chaveClip = op.chaveClip || 'prova_clip';
  let copiados = [];
  try { copiados = JSON.parse(sessionStorage.getItem(chaveClip) || '[]'); if (!Array.isArray(copiados)) copiados = []; } catch (e) { copiados = []; }
  const norm = t => String(t || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');
  function lembrar(t) {
    const n = norm(t);
    if (!n || n.length > MAX_TAM) return;
    copiados = copiados.filter(x => x !== n); copiados.push(n);
    if (copiados.length > MAX_CLIP) copiados = copiados.slice(-MAX_CLIP);
    try { sessionStorage.setItem(chaveClip, JSON.stringify(copiados)); } catch (e) { /* sem armazenamento: fica só na memória */ }
  }
  const ehInterno = t => { const n = norm(t); return !n || copiados.includes(n); };
  const ehCampo = el => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|number|)$/i.test(el.type || '')));
  function selecionado() {
    const el = document.activeElement;
    if (ehCampo(el)) {
      try { return { campo: true, texto: el.value.slice(el.selectionStart, el.selectionEnd) }; } catch (e) { /* input number não expõe a seleção */ }
      return { campo: true, texto: '' };
    }
    const sel = window.getSelection ? window.getSelection() : null;
    return { campo: false, texto: sel ? sel.toString() : '' };
  }
  let ultimoAviso = 0, ultimoRegistro = 0;
  function recusar(e, n) {
    e.preventDefault(); e.stopPropagation();
    if (Date.now() - ultimoAviso > 1500) { toast('Só é permitido colar o que foi copiado dentro da prova. Conteúdo de fora está bloqueado.', 'aviso', 3500); ultimoAviso = Date.now(); }
    if (!apenasBloqueio && Date.now() - ultimoRegistro > 10000) { ultimoRegistro = Date.now(); op.aoColarExterno && op.aoColarExterno(n || 0); }
  }
  function onCopiar(e) {
    if (!ativo) return;
    const s = selecionado();
    if (!s.texto) return;
    if (s.campo) { lembrar(s.texto); return; } // campos de texto: o navegador copia o próprio valor (recortar continua nativo)
    // texto da página (enunciado, consulta…): grava exatamente o mesmo texto que vai para a área de transferência
    if (e.clipboardData) {
      e.preventDefault();
      e.clipboardData.setData('text/plain', s.texto);
    }
    lembrar(s.texto);
  }
  function onColar(e) {
    if (!ativo) return;
    const dt = e.clipboardData;
    const tipos = Array.from((dt && dt.types) || []);
    if (tipos.includes('Files')) return recusar(e, 0);
    const t = dt ? dt.getData('text/plain') : '';
    if (!ehInterno(t)) recusar(e, t.length);
  }
  function onTecla(e) {
    if (!ativo) return;
    const k = (e.key || '').toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    // atalhos que não fazem sentido durante a prova (ferramentas do desenvolvedor)
    if (k === 'f12' || (mod && e.shiftKey && ['i', 'j', 'c', 'k'].includes(k))) { e.preventDefault(); e.stopPropagation(); return; }
    // imprimir, salvar, código-fonte e recarregar (F5/Ctrl+R): não acontecem por engano durante a prova.
    // (O editor de código não usa nenhuma tecla do navegador como atalho.)
    if ((mod && ['p', 's', 'u', 'r'].includes(k)) || k === 'f5') e.preventDefault();
  }
  function onContexto(e) {
    if (!ativo) return;
    
    e.preventDefault();
  }
  // arrastar e soltar: só vale se o arraste começou dentro da página
  let arrasteInterno = false;
  function onArrasteInicio() { arrasteInterno = true; }
  function onArrasteFim() { setTimeout(() => { arrasteInterno = false; }, 0); }
  function onDrop(e) {
    if (!ativo) return;
    const tipos = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
    if (arrasteInterno || tipos.some(x => x.indexOf('application/x-prova') === 0)) return; // arrastes da própria prova
    if (tipos.includes('Files') || ehCampo(e.target)) recusar(e, ((e.dataTransfer && e.dataTransfer.getData('text/plain')) || '').length);
  }
  function onSobre(e) { if (ativo && !arrasteInterno && Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files')) e.preventDefault(); }
  function onAntesDeSair(e) { if (ativo) { e.preventDefault(); e.returnValue = ''; } }

  return {
    iniciar() {
      if (ativo) return;
      ativo = true;
      document.addEventListener('copy', onCopiar, true);
      document.addEventListener('cut', onCopiar, true);
      document.addEventListener('paste', onColar, true);
      document.addEventListener('keydown', onTecla, true);
      document.addEventListener('contextmenu', onContexto, true);
      document.addEventListener('dragstart', onArrasteInicio, true);
      document.addEventListener('dragend', onArrasteFim, true);
      document.addEventListener('dragover', onSobre, true);
      document.addEventListener('drop', onDrop, true);
      if (apenasBloqueio) return;
      document.addEventListener('fullscreenchange', onFullscreen);
      document.addEventListener('webkitfullscreenchange', onFullscreen);
      document.addEventListener('visibilitychange', onVisibilidade);
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', verificarFoco);
      window.addEventListener('beforeunload', onAntesDeSair);
      intervalo = setInterval(verificarFoco, 1000);
      if (op.semCarencia) { armado = true; if (document.fullscreenEnabled !== false && !emTelaCheia()) inicio('saiu_tela_cheia'); }
      else aguardarEstabilidade();
    },
    /** true depois da carência inicial (o monitor já está registrando). */
    get armado() { return armado; },
    parar() {
      ativo = false;
      clearInterval(intervalo); clearInterval(timerArmar); clearTimeout(timerFoco);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('webkitfullscreenchange', onFullscreen);
      document.removeEventListener('visibilitychange', onVisibilidade);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', verificarFoco);
      document.removeEventListener('copy', onCopiar, true);
      document.removeEventListener('cut', onCopiar, true);
      document.removeEventListener('paste', onColar, true);
      document.removeEventListener('keydown', onTecla, true);
      document.removeEventListener('contextmenu', onContexto, true);
      document.removeEventListener('dragstart', onArrasteInicio, true);
      document.removeEventListener('dragend', onArrasteFim, true);
      document.removeEventListener('dragover', onSobre, true);
      document.removeEventListener('drop', onDrop, true);
      window.removeEventListener('beforeunload', onAntesDeSair);
    },
    /** Encerra ausências em aberto (ex.: antes da entrega) devolvendo [{tipo, duracaoMs}] */
    pendentes() {
      return Object.keys(ausencias).map(t => ({ tipo: t, duracaoMs: Date.now() - ausencias[t] }));
    },
    emTelaCheia
  };
}

export async function entrarTelaCheia() {
  const el = document.documentElement;
  try {
    if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else return false;
    return true;
  } catch (e) { return false; }
}

export function sairTelaCheia() {
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* ignore */ }
}
