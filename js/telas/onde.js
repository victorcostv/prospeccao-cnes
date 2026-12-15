// =============================================================================
//  O CARTÃO "ONDE PROCURAR" — o mesmo nas três telas por cidade
// =============================================================================
//  Estado, município(s) e o raio para puxar as vizinhas (app.cartao_onde).
//  A escolha fica lembrada ao trocar de tela.

import { h, limpar, UFS, NOME_DO_ESTADO, SIGLAS_UF, numero } from "../util.js";
import { cartao, secao, legenda, colunas, Selecao, MultiSelecao, Deslizante } from "../ui.js";
import { municipios, cidadesNoRaio } from "../dados.js";
import { ctx } from "../contexto.js";

const ORDEM_UF = Object.values(UFS);

export async function cartaoOnde({ pncp = false, aoMudar }) {
  const mun = await municipios();
  let uf = ORDEM_UF.includes(ctx.lembrar("onde_uf")) ? ctx.lembrar("onde_uf") : ORDEM_UF[0];
  let raio = ctx.lembrar("onde_raio", 0);
  let escolhidas = [];
  let vizinhas = [], vizinhasMarcadas = null;

  const caixaMun = h("div");
  const caixaVizinhas = h("div");
  const nota = h("div");
  const avisar = () => aoMudar && aoMudar();

  function listaDoEstado() {
    return (mun.porUF.get(SIGLAS_UF[uf]) || []).map((m) => m.codigo);
  }
  function desenharMunicipios() {
    const opcoes = listaDoEstado();
    const lembradas = ctx.lembrar(`onde_municipios_${uf}`, []);
    escolhidas = lembradas.filter((c) => opcoes.includes(c));
    const campo = MultiSelecao({
      rotulo: "Município(s)", opcoes, valor: escolhidas, formatar: (c) => mun.porCodigo.get(c).nome,
      ajuda: "Pode escolher vários. Ex.: Belford Roxo, São João de Meriti, Duque de Caxias",
      aoMudar: (v) => { escolhidas = v; ctx.guardar(`onde_municipios_${uf}`, v); vizinhasMarcadas = null; desenharVizinhas(); avisar(); },
    });
    limpar(caixaMun).append(campo.el);
  }
  function desenharVizinhas() {
    limpar(caixaVizinhas);
    vizinhas = raio > 0 && escolhidas.length ? cidadesNoRaio(escolhidas, raio, mun) : [];
    if (raio > 0 && escolhidas.length) {
      if (!vizinhas.length) caixaVizinhas.append(legenda(`Nenhuma cidade vizinha encontrada num raio de ${raio} km.`));
      else {
        const codigos = vizinhas.map((v) => v[0]);
        if (vizinhasMarcadas == null) vizinhasMarcadas = codigos.slice();
        const porCodigo = new Map(vizinhas.map((v) => [v[0], v]));
        caixaVizinhas.append(MultiSelecao({
          rotulo: `${numero(vizinhas.length)} cidade(s) vizinha(s) encontrada(s) — desmarque as que não quiser`,
          opcoes: codigos, valor: vizinhasMarcadas.filter((c) => codigos.includes(c)),
          formatar: (c) => { const [, nome, sigla, km] = porCodigo.get(c); return `${nome}/${sigla} — ${Math.round(km)} km`; },
          aoMudar: (v) => { vizinhasMarcadas = v; avisar(); },
        }).el);
      }
    }
    limpar(nota);
    if (pncp && !escolhidas.length) nota.append(legenda("Sem cidade escolhida, a busca cobre o estado inteiro. Funciona, mas demora mais."));
  }

  const el = cartao(
    ...secao("Onde procurar", pncp ? "Escolha as cidades ou deixe em branco para procurar no estado inteiro." : "Escolha as cidades e, se quiser, alcance as vizinhas por um raio de distância."),
    colunas("",
      Selecao({ rotulo: "Estado", opcoes: ORDEM_UF, valor: uf, formatar: (c) => NOME_DO_ESTADO[c],
        aoMudar: (v) => { uf = v; ctx.guardar("onde_uf", v); vizinhasMarcadas = null; desenharMunicipios(); desenharVizinhas(); avisar(); } }).el,
      caixaMun),
    Deslizante({ rotulo: "Raio para incluir cidades vizinhas (km) — 0 = só as escolhidas", min: 0, max: 200, passo: 5, valor: raio,
      ajuda: "Distância em linha reta entre as sedes dos municípios. Cidades de estados vizinhos também entram.",
      formatar: (v) => `${v} km`,
      aoMudar: (v) => { raio = v; ctx.guardar("onde_raio", v); vizinhasMarcadas = null; desenharVizinhas(); avisar(); } }).el,
    caixaVizinhas, nota,
  );
  desenharMunicipios();
  desenharVizinhas();

  return {
    el,
    valor() {
      const marcadas = (vizinhasMarcadas || []).filter((c) => vizinhas.some((v) => v[0] === c));
      const distancias = {};
      if (raio > 0 && marcadas.length) {
        for (const c of escolhidas) distancias[c] = 0;
        for (const [c, , , km] of vizinhas) if (marcadas.includes(c)) distancias[c] = km;
      }
      return { uf, sigla: SIGLAS_UF[uf], munCodigos: escolhidas.slice(), vizinhasCodigos: marcadas, raio, distancias, mun,
        codigos: [...new Set([...escolhidas, ...marcadas])] };
    },
  };
}
