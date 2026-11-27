// sintaxe.js — realce de sintaxe Python no estilo do tema "Dark+" do VS Code (sem dependências).
import { esc } from '../util.js';

const CONTROLE = new Set(['for', 'in', 'while', 'if', 'elif', 'else', 'return', 'import', 'from', 'as', 'pass', 'break',
  'continue', 'try', 'except', 'finally', 'raise', 'with', 'yield', 'assert', 'del', 'global', 'nonlocal']);
const ARMAZENAMENTO = new Set(['def', 'class', 'lambda', 'and', 'or', 'not', 'is', 'None', 'True', 'False', 'self']);
const NATIVAS = new Set(['print', 'range', 'len', 'int', 'float', 'abs', 'min', 'max', 'sum', 'round', 'list', 'tuple',
  'dict', 'set', 'enumerate', 'zip', 'sorted', 'str', 'bool', 'type', 'isinstance', 'map', 'filter', 'any', 'all']);
const MODULOS = new Set(['np', 'numpy', 'math']);

const TOKEN = /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|[rRbBfFuU]{0,2}"(?:\\.|[^"\\\n])*"?|[rRbBfFuU]{0,2}'(?:\\.|[^'\\\n])*'?)|(\b\d+(?:\.\d*)?(?:[eE][+-]?\d+)?\b|\.\d+\b)|(@[\w.]+)|([A-Za-z_À-ÿ][\wÀ-ÿ]*)|([()[\]{}])|([+\-*/%=<>!&|^~:,.]+)|(\s+)|([\s\S])/g;

/** Devolve HTML com <span class="tk-…"> para cada token. */
export function realcarPython(codigo) {
  let out = '', m, anterior = '';
  TOKEN.lastIndex = 0;
  let profundidade = 0;
  while ((m = TOKEN.exec(codigo)) !== null) {
    const t = m[0];
    let cls = '';
    if (m[1]) cls = 'com';
    else if (m[2]) cls = 'str';
    else if (m[3]) cls = 'num';
    else if (m[4]) cls = 'dec';
    else if (m[5]) {
      const resto = codigo.slice(TOKEN.lastIndex);
      const chamada = /^\s*\(/.test(resto);
      if (anterior === 'def') cls = 'fn';
      else if (anterior === 'class') cls = 'cls';
      else if (CONTROLE.has(t)) cls = 'ctl';
      else if (ARMAZENAMENTO.has(t)) cls = 'kw';
      else if (MODULOS.has(t)) cls = 'mod';
      else if (chamada) cls = NATIVAS.has(t) ? 'fn' : 'fn';
      else if (anterior === '.' ) cls = 'prop';
      else cls = 'var';
    } else if (m[6]) {
      // cores alternadas para parênteses, como o VS Code
      if ('([{'.includes(t)) { cls = 'br' + (profundidade % 3); profundidade++; }
      else { profundidade = Math.max(0, profundidade - 1); cls = 'br' + (profundidade % 3); }
    } else if (m[7]) cls = 'op';
    out += cls ? `<span class="tk-${cls}">${esc(t)}</span>` : esc(t);
    if (!m[8]) anterior = t;
  }
  return out;
}

/** Bloco somente leitura com numeração de linhas (página do professor, resultado e arquivo da prova). */
export function htmlCodigoRealcado(codigo) {
  const linhas = codigo.split('\n');
  const nums = linhas.map((_, i) => i + 1).join('\n');
  return `<div class="vsc-leitura"><pre class="vsc-leitura-num">${nums}</pre><pre class="vsc-leitura-cod">${realcarPython(codigo)}</pre></div>`;
}
