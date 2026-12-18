/* py-worker.js — interpretador Python (Pyodide) em um Web Worker, para não travar a página.
 * Mensagens recebidas:
 *   {tipo:'init', indexURL, preludio}
 *   {tipo:'professor', preludioTestes, referencias}      (somente na página do professor)
 *   {tipo:'run', id, codigo, testes (JSON|null), professor:boolean}
 * Mensagens enviadas: pronto | erroInit | saida | imagem | fim
 */
let pyodide = null;
let idAtual = null;

self.enviarImagemJS = (h, w, dados, titulo) => {
  let arr = dados;
  if (arr && typeof arr.toJs === 'function') arr = arr.toJs();
  const bytes = new Uint8Array(arr);
  self.postMessage({ tipo: 'imagem', id: idAtual, h, w, dados: bytes, titulo: String(titulo || '') }, [bytes.buffer]);
};

const DRIVER = `
import sys, traceback, json, types, linecache
from js import enviarImagemJS
from pyodide.ffi import to_js

def _hook_imagem(h, w, b, t):
    if _SILENCIO[0]:
        return
    enviarImagemJS(h, w, to_js(b), t)

_enviar_imagem = _hook_imagem
_SILENCIO = [False]
_NS_TESTES = [None]
_ARQ = '<seu código>'

def _formatar_erro(e):
    tb = e.__traceback__
    while tb is not None and tb.tb_frame.f_code.co_filename != _ARQ:
        tb = tb.tb_next
    if tb is None:
        linhas = traceback.format_exception_only(type(e), e)
    else:
        linhas = traceback.format_exception(type(e), e, tb)
    return ''.join(linhas).replace('File "<seu código>"', 'Seu código')

def _preparar_professor(preludio_testes, referencias):
    aux = {'np': np}
    exec(preludio_testes, aux)
    refns = {}
    exec(referencias, refns)
    aux['_ref'] = types.SimpleNamespace(**{k: v for k, v in refns.items() if not k.startswith('__')})
    _NS_TESTES[0] = aux

_BASE = None

def _executar(codigo, testes_json, professor):
    ns = dict(_BASE)
    ns['__name__'] = '__main__'
    if professor and _NS_TESTES[0] is not None:
        for k, v in _NS_TESTES[0].items():
            if k.startswith('_') and not k.startswith('__'):
                ns[k] = v
    linecache.cache[_ARQ] = (len(codigo), None, codigo.splitlines(True), _ARQ)
    out = {'ok': True, 'erro': '', 'testes': None}
    _SILENCIO[0] = bool(professor)
    try:
        exec(compile(codigo, _ARQ, 'exec'), ns)
    except BaseException as e:
        out['ok'] = False
        out['erro'] = _formatar_erro(e)
    if testes_json:
        testes = json.loads(testes_json)
        esp = dict(_NS_TESTES[0]) if (professor and _NS_TESTES[0] is not None) else ns
        try:
            out['testes'] = _rodar_testes(ns, testes, esp)
        except BaseException as e:
            out['testes'] = [{'descricao': t.get('descricao', ''), 'ok': False, 'msg': 'falha ao executar os testes: %s' % e, 'obtido': '', 'esperado': ''} for t in testes]
    _SILENCIO[0] = False
    return json.dumps(out)
`;

async function iniciar(indexURL, preludio) {
  importScripts(indexURL + 'pyodide.js');
  pyodide = await loadPyodide({ indexURL });
  await pyodide.loadPackage('numpy');
  pyodide.setStdout({ batched: s => self.postMessage({ tipo: 'saida', id: idAtual, texto: s + '\n' }) });
  pyodide.setStderr({ batched: s => self.postMessage({ tipo: 'saida', id: idAtual, texto: s + '\n', erro: true }) });
  pyodide.runPython(preludio);
  pyodide.runPython(DRIVER);
  pyodide.runPython('_BASE = dict(globals())');
}

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.tipo === 'init') {
      await iniciar(m.indexURL, m.preludio);
      self.postMessage({ tipo: 'pronto' });
    } else if (m.tipo === 'professor') {
      pyodide.globals.get('_preparar_professor')(m.preludioTestes, m.referencias);
      self.postMessage({ tipo: 'professorPronto' });
    } else if (m.tipo === 'run') {
      idAtual = m.id;
      const t0 = performance.now();
      const r = pyodide.globals.get('_executar')(m.codigo, m.testes || null, !!m.professor);
      self.postMessage({ tipo: 'fim', id: m.id, resultado: JSON.parse(r), ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    if (m.tipo === 'init') self.postMessage({ tipo: 'erroInit', erro: String(err && err.message || err) });
    else self.postMessage({ tipo: 'fim', id: m.id, resultado: { ok: false, erro: String(err && err.message || err), testes: null } });
  }
};
