// =============================================================================
//  TELA DE UNIDADES POR CIDADE — as unidades do CNES, com busca por palavras
// =============================================================================
//  app.tela_unidades: as palavras filtram na hora (banco.ler_busca), sem botão
//  de buscar. Tipo, endereço e telefone vêm da ficha de cada unidade, uma
//  consulta por unidade, por isso só com o CNES ao vivo e até 100 unidades.

import { h, limpar, numero, ordenarPor, cmpTexto, emLista, SIGLAS_UF, formatarTelefoneLivre } from "../util.js";
import { cartao, secao, legenda, aviso, expansor, carregando, MultiSelecao, Caixa, Texto, Selecao } from "../ui.js";
import { lerBusca, bateComABusca } from "../banco.js";
import { norm } from "../util.js";
import { ctx } from "../contexto.js";
import { indiceCnes, nomesDasUnidades } from "../dados.js";
import { aoVivo, unidadesDoMunicipio, fichasDasUnidades, NATUREZAS, NATUREZAS_CURTAS, SIM_NAO, URL_FICHA_CNES } from "../cnes.js";
import { cartaoOnde } from "./onde.js";
import { unidadesDaPrc, mostrarUnidade, rotuloComPrc } from "./unidade.js";
import { botoesDeBaixar, tabela } from "./comum.js";

export const subtitulo = "As unidades de saúde de cada cidade, pelo CNES, com busca por palavras no nome: UPA, hospital, maternidade... Cada unidade vem com o link da ficha, e dá para abrir quem trabalha nela.";

const LIMITE_FICHAS = 100;

export async function desenhar(raiz) {
  limpar(raiz);
  const vivo = aoVivo();
  const indice = await indiceCnes();
  let comNomes = vivo;
  if (!vivo) for (const s of Object.keys(indice.estados)) if (await nomesDasUnidades(s)) { comNomes = true; break; }
  let palavras = ctx.lembrar("unidades_palavras", ""), descartar = ctx.lembrar("unidades_descartar", "");
  let naturezas = ctx.lembrar("unidades_naturezas", ["1", "3"]);
  const onde = await cartaoOnde({ aoMudar: () => atualizar() });
  const resultado = h("div"), abrir = h("div"), unidadeAberta = h("div");
  raiz.append(onde.el, cartao(
    ...secao("O que procurar", comNomes ? "Palavras no nome da unidade e natureza jurídica. A lista muda na hora, sem botão de buscar." : "Palavras no código CNES ou no nome da nossa unidade. A lista muda na hora."),
    Texto({ rotulo: comNomes ? "Palavras no nome da unidade — basta uma aparecer" : "Código CNES ou nome da nossa unidade — basta um aparecer", valor: palavras,
      placeholder: comNomes ? "Ex.: UPA, hospital, pronto socorro, maternidade" : "Ex.: 1234567, nome da nossa unidade",
      ajuda: "Separe por vírgula. Acento e maiúscula não importam, e cada palavra vale pelo começo: hosp traz HOSPITAL e HOSPITALAR. Sigla e nome por extenso valem o mesmo: UPA traz UNIDADE DE PRONTO ATENDIMENTO. Vazio traz todas.",
      aoMudar: (v) => { palavras = v; ctx.guardar("unidades_palavras", v); atualizar(); } }).el,
    comNomes ? MultiSelecao({ rotulo: "Natureza jurídica das unidades — vazio = todas", opcoes: Object.keys(NATUREZAS_CURTAS), valor: naturezas, formatar: (c) => NATUREZAS[c],
      ajuda: "Trocar a natureza não custa consulta: a lista de cada cidade já vem com todas. Consultório de pessoa física não entra.",
      aoMudar: (v) => { naturezas = v; ctx.guardar("unidades_naturezas", v); atualizar(); } }).el
      : legenda("A foto do DATASUS que vai com o site traz as unidades pelo código CNES, sem o nome. Com o CNES ao vivo (proxy nas configurações), aparecem nome, tipo, endereço e telefone, e a busca por palavras vale para o nome."),
    expansor("Ajustes da busca", Texto({ rotulo: "Tirar as unidades que tenham", valor: descartar, placeholder: "Ex.: SAMU, odonto, farmácia", ajuda: "Separe por vírgula. Vale a mesma regra das palavras de cima.",
      aoMudar: (v) => { descartar = v; ctx.guardar("unidades_descartar", v); atualizar(); } }).el),
  ), resultado, abrir, unidadeAberta);

  let rodada = 0;
  async function atualizar() {
    const minha = ++rodada;
    const o = onde.valor();
    limpar(resultado); limpar(abrir); limpar(unidadeAberta);
    if (!o.codigos.length) { resultado.append(cartao(legenda("Escolha pelo menos uma cidade no cartão de cima."))); return; }
    resultado.append(cartao(carregando(`Listando as unidades de ${o.codigos.length} cidade(s) no CNES...`)));
    const unidades = [], semResposta = [], semFoto = new Set();
    for (const codigo of o.codigos) {
      const sigla = SIGLAS_UF[codigo.slice(0, 2)];
      if (!vivo && !indice.estados[sigla]) { semFoto.add(sigla); continue; }
      try { unidades.push(...(await unidadesDoMunicipio(codigo))); } catch { semResposta.push(o.mun.porCodigo.get(codigo)?.nome || codigo); }
    }
    if (minha !== rodada) return;
    const naPrc = await unidadesDaPrc(o.codigos, unidades);
    const busca = lerBusca(palavras), fora = lerBusca(descartar);
    const textos = (e) => [e.noFantasia, e.noEmpresarial, e.cnes, naPrc.get(e.id) || ""];
    const noRecorte = unidades.filter((e) => !comNomes || !naturezas.length || naturezas.includes(String(e.natJuridica)));
    const achadas = noRecorte.filter((e) => bateComABusca(textos(e), busca) && !(fora.length && bateComABusca(textos(e), fora)));
    let fichas = new Map();
    if (vivo && achadas.length && achadas.length <= LIMITE_FICHAS) {
      limpar(resultado).append(cartao(carregando(`Trazendo tipo, endereço e telefone de ${achadas.length} unidade(s) do CNES...`)));
      fichas = await fichasDasUnidades(achadas);
    }
    if (minha !== rodada) return;
    const linhas = tabelaDeUnidades(achadas, fichas, o.distancias, naPrc, vivo);
    mostrarUnidades(linhas, { achadas: achadas.length, noRecorte: noRecorte.length, comFicha: fichas.size, filtrou: busca.length > 0 || fora.length > 0, semResposta, semFoto: [...semFoto], vivo }, (lista) => {
      limpar(abrir); limpar(unidadeAberta);
      if (!lista.length) return;
      const porId = new Map(achadas.map((e) => [e.id, e]));
      const varias = new Set(lista.map((l) => l["Cidade"])).size > 1;
      let soMedicos = ctx.lembrar("unidades_so_medicos", true);
      const ids = lista.map((l) => l._id);
      let aberta = ids.includes(ctx.lembrar("unidades_abrir")) ? ctx.lembrar("unidades_abrir") : null;
      const abrirUnidade = () => { limpar(unidadeAberta); const est = porId.get(aberta); if (est) mostrarUnidade(unidadeAberta, est, soMedicos, naPrc.get(est.id)); };
      abrir.append(cartao(
        ...secao("Quem trabalha numa unidade da lista", "Quem está cadastrado nela no CNES, com o que o nosso sistema sabe de cada pessoa: plantões com a PRC e telefone do cadastro."),
        Selecao({ rotulo: "Unidade", opcoes: ids, valor: aberta, placeholder: `Escolha uma das ${numero(ids.length)} unidades da lista`,
          formatar: (id) => { const e = porId.get(id); const r = rotuloComPrc(e, naPrc); return varias ? `${r} · ${e.noMunicipio}/${e.uf}` : r; },
          aoMudar: (v) => { aberta = v; ctx.guardar("unidades_abrir", v); abrirUnidade(); } }).el,
        Caixa({ rotulo: "Só médicos", valor: soMedicos, ajuda: "O CNES traz a equipe toda: enfermagem, administrativo, limpeza...", aoMudar: (v) => { soMedicos = v; ctx.guardar("unidades_so_medicos", v); abrirUnidade(); } }).el,
      ));
      abrirUnidade();
    });
  }

  function mostrarUnidades(linhas, resumo, aoFiltrar) {
    const c = cartao();
    if (resumo.semResposta.length && !resumo.noRecorte) c.append(...secao("Unidades", "O CNES não respondeu agora."));
    else if (!linhas.length) c.append(...secao("Unidades", resumo.filtrou ? "Nenhuma unidade com essas palavras nas cidades escolhidas." : "Nenhuma unidade dessa natureza nas cidades escolhidas."));
    else if (resumo.filtrou) c.append(...secao("Unidades", `${numero(resumo.achadas)} de ${numero(resumo.noRecorte)} unidades batem com as palavras.`));
    else c.append(...secao("Unidades", `${numero(resumo.achadas)} unidades nas cidades escolhidas.`));
    if (resumo.semResposta.length) c.append(aviso("alerta", `O CNES não respondeu para ${resumo.semResposta.join(", ")}. A lista saiu sem essa(s) cidade(s); tente de novo em instantes.`));
    if (resumo.semFoto.length) c.append(aviso("info", `O site ainda não tem o CNES de ${emLista(resumo.semFoto)}: essas cidades ficaram de fora.`));
    limpar(resultado).append(c);
    if (!linhas.length) { aoFiltrar([]); return; }
    const corpo = h("div");
    let tipos = [], so24 = false;
    const opTipos = [...new Set(linhas.map((l) => l["Tipo"]).filter(Boolean))].sort(cmpTexto);
    if (opTipos.length > 1) c.append(MultiSelecao({ rotulo: "Tipo de unidade — vazio = todos", opcoes: opTipos, valor: [], aoMudar: (v) => { tipos = v; desenhar(); } }).el);
    if (linhas.some((l) => l["Aberta 24h"] === "Sim")) c.append(Caixa({ rotulo: "Só as que funcionam 24 horas", ajuda: "Pela ficha do CNES (unidade sempre aberta). É onde costuma haver plantão.", aoMudar: (v) => { so24 = v; desenhar(); } }).el);
    c.append(corpo);
    function desenhar() {
      let t = linhas;
      if (tipos.length) t = t.filter((l) => tipos.includes(l["Tipo"]));
      if (so24) t = t.filter((l) => l["Aberta 24h"] === "Sim");
      const cols = Object.keys(linhas[0]).filter((k) => !k.startsWith("_") && linhas.some((l) => l[k] != null && l[k] !== ""));
      const notas = [`${numero(t.length)} unidade(s) na lista.`];
      if (resumo.vivo && resumo.achadas > LIMITE_FICHAS) notas.push(`Tipo, endereço e telefone vêm da ficha de cada unidade, uma consulta por unidade: aparecem quando a lista tem até ${LIMITE_FICHAS}. Use palavras para encurtar.`);
      else if (resumo.vivo && resumo.comFicha < resumo.achadas) notas.push(`O CNES não respondeu para ${resumo.achadas - resumo.comFicha} ficha(s): essas unidades saem sem tipo, endereço e telefone.`);
      if (cols.includes("Unidade na PRC")) notas.push(resumo.vivo ? "Unidade na PRC: a nossa unidade que corresponde a ela, escolhida em Quem trabalha na unidade ou, sem escolha, a de nome mais parecido."
        : "Unidade na PRC: a nossa unidade que corresponde a ela, escolhida em Quem trabalha na unidade ou, sem escolha, a que tem mais dos nossos plantonistas cadastrados.");
      limpar(corpo).append(tabela(t, cols), legenda(notas.join(" ")),
        botoesDeBaixar("unidades_por_cidade", { excel: () => [["Unidades", t, cols]], csv: () => [t, cols] }));
      aoFiltrar(t);
    }
    desenhar();
  }
  atualizar();
}

function tabelaDeUnidades(unidades, fichas, distancias, naPrc, vivo) {
  const linhas = unidades.map((e) => {
    const ficha = fichas.get(e.id) || {};
    let tipo = String(ficha.dsTpUnidade || "").replace(/\s+/g, " ").trim();
    const subtipo = String(ficha.dsStpUnidade || "").replace(/\s+/g, " ").trim();
    if (subtipo && !norm(tipo).includes(norm(subtipo))) tipo = tipo ? `${tipo} · ${subtipo}` : subtipo;
    const km = distancias[e._cod_municipio];
    const linha = {
      "Cidade": `${e.noMunicipio || ""}/${e.uf || ""}`,
      "Distância (km)": km == null ? null : Math.round(km),
      "Unidade": (e.noFantasia || "").trim() || `CNES ${e.cnes}`,
      "Tipo": tipo,
      "Aberta 24h": SIM_NAO[String(ficha.tpSempreAberto || "").trim()] || "",
      "Natureza": NATUREZAS_CURTAS[String(e.natJuridica)] || "",
      "Atende SUS": SIM_NAO[String(e.atendeSus || "").trim()] || "",
      "Unidade na PRC": naPrc.get(e.id) || "",
    };
    if (!vivo) { linha["Médicos no CNES"] = e._medicos; linha["Profissionais no CNES"] = e._prof; }
    Object.assign(linha, {
      "CNES": e.cnes,
      "Telefone": ficha.nuTelefone ? formatarTelefoneLivre(ficha.nuTelefone) : "",
      "E-mail": String(ficha.noEmail || "").trim().toLowerCase(),
      "Endereço": ["noLogradouro", "nuEndereco"].map((k) => String(ficha[k] || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(", "),
      "Bairro": String(ficha.bairro || "").replace(/\s+/g, " ").trim(),
      "Razão social": String(e.noEmpresarial || "").replace(/\s+/g, " ").trim(),
      "Ficha CNES": URL_FICHA_CNES(e.id),
      _id: e.id,
    });
    return linha;
  });
  return ordenarPor(linhas, vivo
    ? [[(l) => l["Distância (km)"], true], [(l) => l["Cidade"], true], [(l) => l["Unidade"], true]]
    : [[(l) => l["Distância (km)"], true], [(l) => l["Cidade"], true], [(l) => (l["Unidade na PRC"] ? 0 : 1), true], [(l) => l["Médicos no CNES"], false], [(l) => l["CNES"], true]]);
}
