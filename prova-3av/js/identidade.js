// identidade.js — IP público e identificador do computador/navegador do aluno.
// O Apps Script não revela o IP de quem acessa; por isso o próprio navegador consulta o IP público
// (api.ipify.org, com alternativa) e o envia junto com as chamadas da prova. O identificador do
// computador é um número aleatório guardado no localStorage deste navegador.

const CHAVE = 'prova_ed3_dispositivo';
let atual = null;
let promessa = null;

export function idDispositivo() {
  try {
    let d = localStorage.getItem(CHAVE);
    if (!d) {
      const r = crypto.getRandomValues(new Uint8Array(6));
      d = 'PC-' + Array.from(r, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
      localStorage.setItem(CHAVE, d);
    }
    return d;
  } catch (e) { return 'PC-SEM-ARMAZENAMENTO'; }
}

/** "Chrome 131 · Windows" (só para o professor reconhecer o computador). */
export function descreverNavegador() {
  const ua = navigator.userAgent || '';
  const nav = /Edg\/(\d+)/.exec(ua) ? 'Edge ' + /Edg\/(\d+)/.exec(ua)[1]
    : /OPR\/(\d+)/.exec(ua) ? 'Opera ' + /OPR\/(\d+)/.exec(ua)[1]
      : /Firefox\/(\d+)/.exec(ua) ? 'Firefox ' + /Firefox\/(\d+)/.exec(ua)[1]
        : /Chrome\/(\d+)/.exec(ua) ? 'Chrome ' + /Chrome\/(\d+)/.exec(ua)[1]
          : /Version\/(\d+).*Safari/.exec(ua) ? 'Safari ' + /Version\/(\d+)/.exec(ua)[1] : 'Navegador';
  const so = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return nav + (so ? ' · ' + so : '');
}

async function buscarJson(url, ms) {
  const ctrl = new AbortController();
  const tm = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' }); return r.ok ? await r.text() : ''; }
  catch (e) { return ''; } finally { clearTimeout(tm); }
}

async function buscarIp() {
  const t1 = await buscarJson('https://api.ipify.org?format=json', 4000);
  try { const ip = JSON.parse(t1).ip; if (ip) return ip; } catch (e) { /* tenta a alternativa */ }
  const t2 = await buscarJson('https://www.cloudflare.com/cdn-cgi/trace', 4000);
  const m = /(?:^|\n)ip=([^\n]+)/.exec(t2 || '');
  return m ? m[1].trim() : '';
}

/** Inicia (uma vez) a descoberta do IP. Resolve com {ip, disp, nav}. */
export function obterIdentidade() {
  if (!promessa) {
    promessa = buscarIp().then(ip => (atual = { ip, disp: idDispositivo(), nav: descreverNavegador() }));
    // tenta de novo mais tarde se a primeira consulta falhar (rede instável)
    promessa.then(r => { if (!r.ip) setTimeout(() => { promessa = null; obterIdentidade(); }, 60000); });
  }
  return promessa;
}

/** Identidade disponível agora (o IP pode ainda estar vazio). */
export function identidadeAtual() {
  return atual || { ip: '', disp: idDispositivo(), nav: descreverNavegador() };
}
