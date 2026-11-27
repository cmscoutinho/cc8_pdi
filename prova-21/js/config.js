/**
 * Configuração do front-end.
 * API_URL: cole aqui a URL do Web App do Google Apps Script (termina em /exec).
 * PYODIDE_URL: pasta do interpretador Python (Pyodide). Por padrão, a CDN jsDelivr.
 * No teste local (node local/servidor.js) API_URL vira '/api' automaticamente e, se existir
 * local/pyodide/, PYODIDE_URL vira '/pyodide/'.
 */
window.PROVA_CONFIG = {
  API_URL:
    'https://script.google.com/macros/s/AKfycbz7Ay3-jF0f46PymVW799TuzHgGwrEBUDFLwAVkGow5H9YHHJTxv8ZKnQ4tENK27_Ls/exec',
  PYODIDE_URL: 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/',
};
