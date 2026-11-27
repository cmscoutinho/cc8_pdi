// python.js — controla o interpretador Python (Pyodide) que roda em um Web Worker.
// Uma execução por vez; se o código demorar demais (laço infinito), o worker é reiniciado.

export class Python {
  /** op: {indexURL, preludio, professor?: {preludioTestes, referencias}} */
  constructor(op) {
    this.op = op;
    this.estado = 'parado'; // parado | carregando | pronto | erro
    this.ouvintes = new Set();
    this.fila = Promise.resolve();
    this.seq = 0;
  }

  aoMudarEstado(fn) { this.ouvintes.add(fn); fn(this.estado, this.msgErro); return () => this.ouvintes.delete(fn); }
  mudar(e, msg) { this.estado = e; this.msgErro = msg || ''; this.ouvintes.forEach(fn => { try { fn(e, this.msgErro); } catch (x) { /* ignore */ } }); }

  iniciar() {
    if (this.prontoPromise) return this.prontoPromise;
    this.mudar('carregando');
    this.worker = new Worker('js/py-worker.js');
    this.prontoPromise = new Promise((ok, falha) => {
      const tratar = e => {
        const m = e.data;
        if (m.tipo === 'pronto') {
          if (this.op.professor) { this.worker.postMessage(Object.assign({ tipo: 'professor' }, this.op.professor)); return; }
          this.worker.removeEventListener('message', tratar); this.mudar('pronto'); ok();
        } else if (m.tipo === 'professorPronto') {
          this.worker.removeEventListener('message', tratar); this.mudar('pronto'); ok();
        } else if (m.tipo === 'erroInit') {
          this.worker.removeEventListener('message', tratar);
          this.mudar('erro', m.erro); this.prontoPromise = null; this.worker.terminate(); falha(new Error(m.erro));
        }
      };
      this.worker.addEventListener('message', tratar);
      this.worker.addEventListener('error', ev => {
        if (this.estado !== 'carregando') return;
        this.mudar('erro', ev.message || 'não foi possível carregar o Python'); this.prontoPromise = null; falha(new Error(this.msgErro));
      });
      this.worker.postMessage({ tipo: 'init', indexURL: new URL(this.op.indexURL, location.href).href.replace(/\/?$/, '/'), preludio: this.op.preludio });
    });
    return this.prontoPromise;
  }

  reiniciar() {
    try { this.worker && this.worker.terminate(); } catch (e) { /* ignore */ }
    this.worker = null; this.prontoPromise = null;
    return this.iniciar();
  }

  /** Executa código. op: {testes (array|null), professor, timeoutMs, aoSaida(texto, erro), aoImagem({h,w,dados,titulo})} */
  executar(codigo, op = {}) {
    const tarefa = async () => {
      await this.iniciar();
      const id = ++this.seq;
      const timeoutMs = op.timeoutMs || 30000;
      return new Promise(resolve => {
        const w = this.worker;
        const tratar = e => {
          const m = e.data;
          if (m.id !== id) return;
          if (m.tipo === 'saida') op.aoSaida && op.aoSaida(m.texto, !!m.erro);
          else if (m.tipo === 'imagem') op.aoImagem && op.aoImagem(m);
          else if (m.tipo === 'fim') { clearTimeout(t); w.removeEventListener('message', tratar); resolve(Object.assign({ ms: m.ms }, m.resultado)); }
        };
        const t = setTimeout(() => {
          w.removeEventListener('message', tratar);
          this.reiniciar().catch(() => {});
          resolve({ ok: false, tempoEsgotado: true, erro: 'Tempo limite de ' + Math.round(timeoutMs / 1000) + ' s excedido (laço infinito ou código muito lento). O interpretador foi reiniciado.', testes: null });
        }, timeoutMs);
        w.addEventListener('message', tratar);
        w.postMessage({ tipo: 'run', id, codigo, testes: op.testes ? JSON.stringify(op.testes) : null, professor: !!op.professor });
      });
    };
    const p = this.fila.then(tarefa, tarefa);
    this.fila = p.catch(() => {});
    return p;
  }
}

let instancia = null;
/** Interpretador compartilhado da página da prova. */
export function obterPython(op) {
  if (!instancia && op) instancia = new Python(op);
  return instancia;
}
