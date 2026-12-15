// =============================================================================
//  CONTEXTO — o que as telas compartilham enquanto a página está aberta
// =============================================================================
//  O banco da PRC aberto (ou null), a memória dos campos (o "_lembrar" do
//  app.py: a cidade escolhida continua marcada quando você troca de tela) e
//  as unidades do CNES que cada um ligou às nossas neste computador.

import { prefs } from "./dados.js";
import { norm } from "./util.js";

const CHAVE_MEMORIA = "prospeccao-cnes:memoria";

export const ctx = {
  banco: null,
  pacote: null,
  chave: null,
  ouvintes: new Set(),

  definirBanco(banco) {
    this.banco = banco;
    for (const f of this.ouvintes) { try { f(banco); } catch (e) { console.error(e); } }
  },
  aoMudarBanco(f) { this.ouvintes.add(f); return () => this.ouvintes.delete(f); },

  // --- memória dos campos (vale para a aba aberta) ---
  _memoria: null,
  memoria() {
    if (!this._memoria) {
      try { this._memoria = JSON.parse(sessionStorage.getItem(CHAVE_MEMORIA) || "{}"); } catch { this._memoria = {}; }
    }
    return this._memoria;
  },
  lembrar(chave, padrao = null) {
    const v = this.memoria()[chave];
    return v === undefined ? padrao : v;
  },
  guardar(chave, valor) {
    this.memoria()[chave] = valor;
    try { sessionStorage.setItem(CHAVE_MEMORIA, JSON.stringify(this._memoria)); } catch { /* sem espaço */ }
  },

  // --- unidades do CNES ligadas às nossas ---
  ligacoes() {
    const doBanco = (this.banco && this.banco.ligacoes) || {};
    return { ...doBanco, ...prefs.get("ligacoes", {}) };
  },
  salvarLigacao(unidade, estabelecimentos) {
    const minhas = prefs.get("ligacoes", {});
    minhas[norm(unidade)] = estabelecimentos;
    prefs.set("ligacoes", minhas);
    if (this.banco) this.banco.ligacoes = { ...this.banco.ligacoes, [norm(unidade)]: estabelecimentos };
  },
};
