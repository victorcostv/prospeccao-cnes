// =============================================================================
//  TELA DE UMA UNIDADE — quem trabalha nela, pelo CNES
// =============================================================================
//  app.tela_unidade: estado, cidade e unidade, nessa ordem, para a lista ir
//  afunilando. Cada pessoa vem com o que o nosso sistema sabe dela.

import { h, limpar, numero, norm, UFS, NOME_DO_ESTADO, SIGLAS_UF, cmpTexto, formatarTelefoneLivre } from "../util.js";
import { cartao, secao, legenda, aviso, colunas, carregando, Selecao, MultiSelecao, Caixa } from "../ui.js";
import { cruzarComOSistema, SITUACOES, localizacao, unidadesPorEquipe, sugestaoPorEquipe, unidadesParecidas, sugestaoNoCnes } from "../banco.js";
import { ctx } from "../contexto.js";
import { municipios, codigoDoMunicipio, estadoTemFoto, indiceCnes, municipioDaFoto } from "../dados.js";
import { aoVivo, unidadesDoMunicipio, profissionaisDaUnidade, fichaDaUnidade, rotuloDaUnidade, NATUREZAS, URL_FICHA_CNES } from "../cnes.js";
import { botoesDeBaixar, copiarParaWhatsapp, legendaDaBase, filtroDeGrupo, tabela } from "./comum.js";

export const subtitulo = "Quem trabalha numa unidade de saúde, pelo CNES: escolha o estado, a cidade e a unidade. Quem já está no nosso sistema aparece com o telefone e os plantões que fez com a PRC.";

const ORDEM_UF = Object.values(UFS);
const NATUREZAS_UNIDADE = ["Todas", "1", "2", "3", "5"];

export async function desenhar(raiz) {
  limpar(raiz);
  const mun = await municipios();
  const vivo = aoVivo();
  const indice = await indiceCnes();
  let uf = ORDEM_UF.includes(ctx.lembrar("onde_uf")) ? ctx.lembrar("onde_uf") : ORDEM_UF[0];
  let cidade = null, natureza = ctx.lembrar("unidade_natureza", "Todas"), unidade = null;
  let soMedicos = ctx.lembrar("unidade_so_medicos", true);
  let unidades = [], rotulosPrc = new Map();

  const caixaCidade = h("div"), caixaUnidade = h("div"), caixaNatureza = h("div"), recado = h("div");
  const resultado = h("div");
  raiz.append(cartao(
    ...secao("Onde procurar", "Estado, cidade e unidade. A lista de unidades é só a da cidade escolhida."),
    colunas("", Selecao({ rotulo: "Estado", opcoes: ORDEM_UF, valor: uf, formatar: (c) => NOME_DO_ESTADO[c],
      aoMudar: (v) => { uf = v; ctx.guardar("onde_uf", v); desenharCidade(); } }).el, caixaCidade),
    h("div", { class: `colunas${vivo ? " um-dois" : ""}` }, vivo ? caixaNatureza : null, caixaUnidade),
    recado,
    Caixa({ rotulo: "Só médicos", valor: soMedicos, ajuda: "O CNES traz a equipe toda: enfermagem, administrativo, limpeza...",
      aoMudar: (v) => { soMedicos = v; ctx.guardar("unidade_so_medicos", v); mostrar(); } }).el,
  ), resultado);

  function desenharCidade() {
    const lista = (mun.porUF.get(SIGLAS_UF[uf]) || []).map((m) => m.codigo);
    const lembrada = ctx.lembrar(`unidade_cidade_${uf}`);
    cidade = lista.includes(lembrada) ? lembrada : null;
    limpar(caixaCidade).append(Selecao({ rotulo: "Cidade", opcoes: lista, valor: cidade, formatar: (c) => mun.porCodigo.get(c).nome, placeholder: "Escolha a cidade",
      aoMudar: (v) => { cidade = v; ctx.guardar(`unidade_cidade_${uf}`, v); carregarUnidades(); } }).el);
    carregarUnidades();
  }

  let rodada = 0;
  async function carregarUnidades() {
    const minha = ++rodada;
    limpar(caixaUnidade); limpar(recado); limpar(resultado); limpar(caixaNatureza);
    unidades = []; unidade = null;
    if (!cidade) return;
    if (!vivo && !indice.estados[SIGLAS_UF[uf]]) {
      recado.append(aviso("info", `O site ainda não tem o CNES de ${NOME_DO_ESTADO[uf]} (a foto do DATASUS que vai junto). Com o proxy do CNES nas configurações, a busca é feita ao vivo.`));
      return;
    }
    caixaUnidade.append(carregando("Listando as unidades da cidade..."));
    try { unidades = await unidadesDoMunicipio(cidade); } catch {
      if (minha === rodada) { limpar(caixaUnidade); recado.append(aviso("alerta", "O CNES não respondeu agora, então não deu para listar as unidades da cidade. Tente de novo em instantes.")); }
      return;
    }
    rotulosPrc = await unidadesDaPrc([cidade], unidades);
    if (minha !== rodada) return;
    if (vivo) {
      caixaNatureza.append(Selecao({ rotulo: "Natureza jurídica", opcoes: NATUREZAS_UNIDADE, valor: NATUREZAS_UNIDADE.includes(natureza) ? natureza : "Todas",
        formatar: (c) => (c === "Todas" ? "Todas" : NATUREZAS[c]), ajuda: "Para encurtar a lista nas cidades grandes. Administração Pública traz as unidades da prefeitura e do estado.",
        aoMudar: (v) => { natureza = v; ctx.guardar("unidade_natureza", v); desenharUnidade(); } }).el);
    }
    desenharUnidade();
  }

  function desenharUnidade() {
    const filtradas = unidades.filter((e) => !vivo || natureza === "Todas" || String(e.natJuridica) === natureza);
    const ordem = vivo ? filtradas.slice().sort((a, b) => cmpTexto(rotuloDaUnidade(a), rotuloDaUnidade(b)))
      : filtradas.slice().sort((a, b) => (rotulosPrc.has(b.id) - rotulosPrc.has(a.id)) || b._medicos - a._medicos || cmpTexto(a.cnes, b.cnes));
    const porId = new Map(ordem.map((e) => [e.id, e]));
    const chave = `unidade_cnes_${cidade}_${natureza}`;
    const lembrada = ctx.lembrar(chave);
    unidade = porId.has(lembrada) ? lembrada : null;
    limpar(caixaUnidade).append(Selecao({
      rotulo: "Unidade", opcoes: [...porId.keys()], valor: unidade,
      formatar: (id) => rotuloComPrc(porId.get(id), rotulosPrc),
      placeholder: `Digite o nome ou o código CNES (${numero(porId.size)} unidades)`,
      aoMudar: (v) => { unidade = v; ctx.guardar(chave, v); mostrar(); },
    }).el);
    if (!vivo) caixaUnidade.append(legenda("Sem o CNES ao vivo, as unidades aparecem pelo código CNES, as com mais médicos primeiro. As nossas aparecem com o nome da PRC."));
    mostrar();
  }

  function mostrar() {
    limpar(resultado);
    const est = unidades.find((e) => e.id === unidade);
    if (est) mostrarUnidade(resultado, est, soMedicos, rotulosPrc.get(est.id));
  }
  desenharCidade();
}

/** Rótulo da unidade com o nome da nossa unidade, quando ela corresponde a uma. */
export function rotuloComPrc(est, rotulosPrc) {
  if (!est) return "";
  const prc = rotulosPrc.get(est.id);
  if (est._foto) {
    const partes = [rotuloDaUnidade(est)];
    if (prc) partes.push(`na PRC: ${prc}`);
    partes.push(`${numero(est._medicos)} médico(s)`, `${numero(est._prof)} profissional(is)`);
    return partes.join(" · ");
  }
  return prc ? `${rotuloDaUnidade(est)} · na PRC: ${prc}` : rotuloDaUnidade(est);
}

/** {id da unidade no CNES: nossas unidades que correspondem a ela}, nas cidades
 *  dadas: a escolha guardada ou, sem ela, a sugestão (app.unidades_da_prc). */
export async function unidadesDaPrc(codigos, unidades) {
  const marcas = new Map();
  const banco = ctx.banco;
  if (!banco) return marcas;
  const nossas = [...new Set(banco.plantoes.map((p) => p.unidade))];
  const ligacoes = ctx.ligacoes();
  const porCidade = new Map();
  for (const u of nossas) {
    const cidade = localizacao(u, banco)[2];
    if (!cidade) continue;
    const codigo = await codigoDoMunicipio(cidade);
    if (codigos.includes(codigo)) porCidade.set(u, [cidade, codigo]);
  }
  for (const [u, [cidade, codigo]] of porCidade) {
    let escolhidas = ligacoes[norm(u)];
    if (!escolhidas) {
      const daCidade = unidades.filter((e) => e._cod_municipio === codigo);
      let sugestao = null;
      if (aoVivo()) sugestao = sugestaoNoCnes(unidadesParecidas(u, cidade, daCidade));
      else sugestao = sugestaoPorEquipe(unidadesPorEquipe(banco, u, daCidade));
      escolhidas = sugestao ? [sugestao] : [];
    }
    for (const est of escolhidas) {
      const id = String(est.id);
      marcas.set(id, marcas.has(id) ? `${marcas.get(id)} | ${u}` : u);
    }
  }
  return marcas;
}

/** {código CNES: nome} das unidades de um município na foto: o nome do CNES,
 *  quando o site tem, ou o nome da nossa unidade que corresponde a ela. */
export async function nomesNaFoto(codigo) {
  const mapa = new Map();
  const unidades = await unidadesDoMunicipio(codigo).catch(() => []);
  for (const e of unidades) if (e.noFantasia) mapa.set(e.cnes, e.noFantasia);
  if (ctx.banco && unidades.length) {
    const prc = await unidadesDaPrc([codigo], unidades);
    for (const e of unidades) if (!e.noFantasia && prc.has(e.id)) mapa.set(e.cnes, prc.get(e.id).split(" | ")[0]);
  }
  return mapa;
}

/** O cartão de uma unidade: cabeçalho com a ficha e a lista de quem trabalha nela. */
export async function mostrarUnidade(raiz, est, soMedicos, nomePrc = "") {
  const vivo = aoVivo();
  const nome = (est.noFantasia || "").replace(/\s+/g, " ").trim();
  limpar(raiz).append(cartao(carregando(`Consultando ${nome || `CNES ${est.cnes}`} no CNES...`)));
  let profissionais, ficha = null;
  try { profissionais = await profissionaisDaUnidade(est.id); } catch {
    limpar(raiz).append(cartao(aviso("alerta", "O CNES não respondeu agora. Tente de novo em instantes."))); return;
  }
  if (vivo) ficha = await fichaDaUnidade(est.id).catch(() => null);
  ficha = ficha || {};
  const nomePrcCurto = nomePrc ? nomePrc.split(" | ")[0] : "";
  const titulo = nome || (nomePrcCurto ? `${nomePrcCurto} (CNES ${est.cnes})` : `CNES ${est.cnes}`);
  const { lista, colunas: cols, resumo } = cruzarComOSistema(
    profissionais.map((p) => ({ nome: p.nome, cbo: p.cbo, ocupacao: p.ocupacao, vinculo: p.vinculo, horas: p.horas })),
    ctx.banco, nome || nomePrcCurto || `CNES ${est.cnes}`, { soMedicos, comHoras: vivo });
  const colsVisiveis = ctx.banco ? cols : cols.filter((c) => !["No nosso sistema", "Telefone", "Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão", "Ativo no cadastro"].includes(c));
  if (!vivo) for (const l of lista) { const p = profissionais.find((x) => norm(x.nome) === norm(l["Nome"])); if (p && !l["CRM"]) l["CRM"] = p.registro; }
  else {
    // Ao vivo o CNES não traz o CRM: vem da foto do DATASUS da cidade, pelo CNS.
    const foto = await municipioDaFoto(String(est._cod_municipio || est.id || "").slice(0, 6)).catch(() => null);
    if (foto && foto.pessoas.length) {
      const crm = new Map();
      for (const [, cns, registro] of foto.pessoas) if (cns && registro && !crm.has(cns)) crm.set(cns, registro);
      for (const l of lista) {
        if (l["CRM"]) continue;
        const p = profissionais.find((x) => norm(x.nome) === norm(l["Nome"]));
        const registro = p && (crm.get(p.cns) || crm.get(p.cnsMaster));
        if (registro) l["CRM"] = registro;
      }
    }
  }

  const c = cartao();
  const endereco = ["noLogradouro", "nuEndereco"].map((k) => String(ficha[k] || "").trim()).filter(Boolean).join(", ");
  const lugar = `${ficha.noMunicipio || est.noMunicipio || ""}/${ficha.uf || est.uf || ""}`;
  const partes = [ficha.dsTpUnidade, endereco, ficha.bairro, lugar, `CNES ${est.cnes}`].map((x) => String(x || "").trim()).filter(Boolean);
  c.append(...secao(titulo, partes.join(" · ")));
  const contato = h("p", { class: "legenda" });
  if (ficha.nuTelefone) contato.append(`Telefone da unidade: ${formatarTelefoneLivre(ficha.nuTelefone)} · `);
  if (ficha.noEmail) contato.append(`e-mail: ${String(ficha.noEmail).toLowerCase()} · `);
  contato.append(h("a", { href: URL_FICHA_CNES(est.id), target: "_blank", rel: "noopener noreferrer" }, "ficha no CNES"));
  if (!vivo) contato.append(" (nome, endereço e telefone da unidade)");
  c.append(contato);
  if (!ctx.banco) c.append(legenda("O banco da PRC está fechado: a lista sai sem telefone e sem plantões. Abra com a senha na tela Banco de dados."));
  if (!lista.length) c.append(aviso("info", `O CNES não tem ${soMedicos ? "médico" : "ninguém"} cadastrado nesta unidade.`));
  else {
    let mostrar = "Todos", escolhidas = [];
    const corpo = h("div");
    const filtro = ctx.banco ? filtroDeGrupo(SITUACOES, resumo.porSituacao, resumo.total, (v) => { mostrar = v; desenharTabela(); }) : null;
    if (filtro) c.append(filtro.el);
    const ocupacoes = [...new Set(lista.flatMap((l) => l["Ocupação no CNES"].split(" | ")).filter(Boolean))].sort(cmpTexto);
    if (ocupacoes.length > 1) c.append(MultiSelecao({ rotulo: "Ocupação — vazio = todas", opcoes: ocupacoes, valor: [], aoMudar: (v) => { escolhidas = v; desenharTabela(); } }).el);
    c.append(corpo);
    const desenharTabela = () => {
      let t = mostrar === "Todos" ? lista : lista.filter((l) => l["No nosso sistema"] === mostrar);
      if (escolhidas.length) t = t.filter((l) => l["Ocupação no CNES"].split(" | ").some((o) => escolhidas.includes(o)));
      limpar(corpo).append(
        tabela(t, colsVisiveis),
        legenda(`${numero(t.length)} pessoa(s), ${numero(t.filter((l) => l._telefone).length)} com telefone no nosso cadastro.${vivo ? " Vínculo AUTONOMO ou PESSOA JURIDICA costuma ser médico PJ, contratado por empresa: o perfil de quem pega plantão." : ""}`),
        botoesDeBaixar("profissionais_da_unidade", { excel: () => [["Profissionais", t, colsVisiveis]], csv: () => [t, colsVisiveis] }),
        copiarParaWhatsapp(t),
      );
    };
    desenharTabela();
  }
  const base = legendaDaBase(ficha.dtCarga ? `CNES: dados carregados em ${ficha.dtCarga}.` : vivo ? "" : "CNES: foto mensal do DATASUS que vai com o site.");
  if (base) c.append(base);
  limpar(raiz).append(c);
}
