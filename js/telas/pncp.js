// =============================================================================
//  TELA DO PNCP — quem as prefeituras já credenciaram
// =============================================================================
//  app.tela_pncp: a busca mora no js/pncp.js; aqui ficam os campos, a barra de
//  progresso e as três visões do resultado.

import { h, limpar, numero, SIGLAS_UF, ibge7 } from "../util.js";
import { cartao, secao, legenda, aviso, colunas, expansor, botao, MultiSelecao, Caixa, Texto, Segmentado, Progresso } from "../ui.js";
import { ctx } from "../contexto.js";
import { buscarCredenciados, MODALIDADES, PALAVRAS_PADRAO, DESCARTAR_PADRAO, PORTES } from "../pncp.js";
import { cartaoOnde } from "./onde.js";
import { botoesDeBaixar, tabela } from "./comum.js";

export const subtitulo = "Empresas e médicos que prefeituras já credenciaram para serviço de saúde, com os profissionais e o contato que constam no CNES e na Receita. Dados públicos do PNCP, do DATASUS e da Receita Federal.";

const VISOES = ["Por credenciado", "Por profissional", "Por processo"];
const MESES = [3, 6, 12, 24];
let ultimo = null;

export async function desenhar(raiz) {
  limpar(raiz);
  let meses = ctx.lembrar("pncp_meses", 12);
  let tipos = ctx.lembrar("pncp_tipos", Object.keys(MODALIDADES));
  let palavras = ctx.lembrar("pncp_palavras", PALAVRAS_PADRAO.join(", "));
  let descartar = ctx.lembrar("pncp_descartar", DESCARTAR_PADRAO.join(", "));
  let receita = ctx.lembrar("pncp_receita", true);
  const onde = await cartaoOnde({ pncp: true, aoMudar: () => atualizarResumo() });
  const resumo = h("div"), progresso = h("div"), resultado = h("div");
  const botaoBuscar = botao("Buscar credenciados", { primario: true });
  raiz.append(onde.el, cartao(
    ...secao("O que procurar", "Processos publicados no PNCP cujo objeto fala de serviço médico."),
    colunas("",
      h("div", { class: "campo" }, h("label", { class: "campo-rotulo" }, "Publicados nos últimos"),
        Segmentado({ opcoes: MESES, valor: meses, formatar: (m) => `${m} meses`, aoMudar: (v) => { meses = v; ctx.guardar("pncp_meses", v); atualizarResumo(); } }).el),
      MultiSelecao({ rotulo: "Tipo de processo", opcoes: Object.keys(MODALIDADES), valor: tipos,
        ajuda: "Muita prefeitura registra o credenciamento como inexigibilidade. Tirar a inexigibilidade deixa a busca bem mais rápida, mas perde esses casos.",
        aoMudar: (v) => { tipos = v; ctx.guardar("pncp_tipos", v); atualizarResumo(); } }).el),
    Texto({ rotulo: "Palavras no objeto do processo — basta uma aparecer", valor: palavras,
      ajuda: "Separe por vírgula. Acento e maiúscula não importam, e cada palavra vale como “contém”: médico traz médicos e médico-hospitalar.",
      aoMudar: (v) => { palavras = v; ctx.guardar("pncp_palavras", v); } }).el,
    expansor("Ajustes da busca", [
      Texto({ rotulo: "Descartar processos que tenham", valor: descartar, ajuda: "Tira compras e outros objetos que não são serviço médico, comuns em inexigibilidade.",
        aoMudar: (v) => { descartar = v; ctx.guardar("pncp_descartar", v); } }).el,
      Caixa({ rotulo: "Completar com o cadastro da Receita: sócios, telefone e e-mail da empresa", valor: receita,
        ajuda: "Uma consulta por empresa na BrasilAPI, que publica os dados abertos do CNPJ. Deixa a busca um pouco mais lenta.",
        aoMudar: (v) => { receita = v; ctx.guardar("pncp_receita", v); } }).el,
    ]),
  ), resumo, h("div", { class: "acao-principal" }, botaoBuscar), progresso, resultado);

  function recorte() {
    const o = onde.valor();
    let locais, ufsCnes, ondeTexto;
    if (o.codigos.length) {
      locais = o.codigos.map((c) => [SIGLAS_UF[c.slice(0, 2)] || o.sigla, (o.mun.porCodigo.get(c) || {}).ibge7 || ibge7(c)]);
      ufsCnes = [...new Set(locais.map(([u]) => u).filter(Boolean))].sort();
      ondeTexto = `${o.codigos.length} cidade(s)`;
    } else {
      locais = [[o.sigla, null]]; ufsCnes = [o.sigla]; ondeTexto = `o estado inteiro (${o.sigla})`;
    }
    return { o, locais, ufsCnes, ondeTexto };
  }
  function atualizarResumo() {
    const { o, locais, ondeTexto } = recorte();
    limpar(resumo);
    botaoBuscar.disabled = !tipos.length;
    if (!tipos.length) return;
    const consultas = locais.length * tipos.length * (meses > 12 ? 2 : 1);
    resumo.append(legenda(`${ondeTexto} × ${tipos.length} tipo(s) de processo = ${numero(consultas)} consultas iniciais ao PNCP, mais os contratos de cada órgão encontrado.`));
    if (!o.codigos.length && tipos.includes("Inexigibilidade")) resumo.append(aviso("alerta", "O estado inteiro com inexigibilidade traz milhares de processos para filtrar e pode levar vários minutos. Se puder, escolha cidades ou tire a inexigibilidade."));
  }
  atualizarResumo();

  botaoBuscar.addEventListener("click", async () => {
    const { locais, ufsCnes, ondeTexto } = recorte();
    botaoBuscar.disabled = true;
    limpar(resultado);
    const prog = Progresso();
    limpar(progresso).append(prog.el);
    const recados = [];
    try {
      const res = await buscarCredenciados({
        locais, ufsCnes, meses, modalidades: tipos, palavras, descartar, consultarReceita: receita,
        avisar: (m) => { recados.push(m); prog.texto(m); }, aoAvancar: (f, t) => prog.avancar(f, t),
      });
      res.recados = recados;
      res.recorte = `${ondeTexto}, últimos ${meses} meses, ${tipos.map((t) => t.toLowerCase()).join(" e ")}`;
      ultimo = res;
    } catch (e) {
      resultado.append(aviso("erro", `A busca parou por um erro inesperado (${e.message}). Tente de novo; se repetir, guarde esta mensagem.`));
    } finally {
      limpar(progresso);
      botaoBuscar.disabled = false;
    }
    if (ultimo) mostrarResultado(resultado, ultimo);
  });
  if (ultimo) mostrarResultado(resultado, ultimo);
}

function mostrarResultado(raiz, res) {
  const { processos, credenciados, profissionais } = res;
  const c = cartao();
  limpar(raiz).append(c);
  if (!processos.length) {
    c.append(...secao("Resultado", "Nenhum processo bateu com as palavras no período escolhido."),
      legenda("Tente um período maior, incluir a inexigibilidade ou usar palavras mais curtas, como “plantão”."));
    for (const a of res.avisos) c.append(aviso("alerta", a));
    return;
  }
  const comCnes = credenciados.filter((l) => l["Profissionais no CNES"] > 0).length;
  c.append(...secao("Resultado", `${numero(processos.length)} processo(s) encontrados e ${numero(credenciados.length)} credenciado(s) identificados, ${numero(comCnes)} com cadastro no CNES.`));
  if (res.avisos.length) c.append(aviso("info", ...res.avisos));
  const corpo = h("div");
  const visao = Segmentado({ opcoes: VISOES, valor: ctx.lembrar("pncp_visao", VISOES[0]), rotulo: "Como quer ver o resultado?", aoMudar: (v) => { ctx.guardar("pncp_visao", v); desenhar(); } });
  c.append(visao.el, corpo);
  const colsDe = (linhas) => (linhas.length ? Object.keys(linhas[0]).filter((k) => !k.startsWith("_")) : []);
  const planilhaProf = () => profissionais.map((l) => { const { _medico, ...resto } = l; return { ...resto, "Médico": _medico ? "Sim" : "Não" }; });

  function desenhar() {
    limpar(corpo);
    const filtros = h("div"), tabelaCaixa = h("div");
    corpo.append(filtros, tabelaCaixa);
    let portes = [], soMedicos = true, soContato = false;
    const montar = () => {
      let t, rodape;
      if (visao.valor === "Por credenciado") {
        t = portes.length ? credenciados.filter((l) => portes.includes(l["Porte no CNES"])) : credenciados;
        rodape = `${numero(t.length)} credenciado(s). Quem aparece em mais processos está rodando a região — e as empresas com até 3 profissionais costumam ser a PJ do próprio médico.`;
      } else if (visao.valor === "Por profissional") {
        t = profissionais;
        if (soMedicos) t = t.filter((l) => l._medico);
        if (soContato) t = t.filter((l) => ["Telefone (CNES)", "E-mail (CNES)", "Telefone (Receita)", "E-mail (Receita)"].some((k) => l[k]));
        if (portes.length) t = t.filter((l) => portes.includes(l["Porte no CNES"]));
        rodape = `${numero(t.length)} profissional(is). Telefone e e-mail são os da empresa credenciada (ficha do CNES e Receita); quando a pessoa é sócia de uma empresa pequena, costumam ser dela.`;
      } else {
        t = processos;
        rodape = `${numero(t.length)} processo(s). Quando o número de credenciados é zero, a lista costuma estar só no PDF: o link leva aos documentos.`;
      }
      const cols = colsDe(t.length ? t : visao.valor === "Por credenciado" ? credenciados : visao.valor === "Por profissional" ? profissionais : processos);
      limpar(tabelaCaixa);
      if (!t.length) tabelaCaixa.append(legenda("Nada para mostrar nesta visão. As outras visões podem ter resultado."));
      else tabelaCaixa.append(tabela(t, cols), legenda(rodape));
      tabelaCaixa.append(
        botoesDeBaixar("credenciados_pncp", {
          rotuloExcel: "Baixar Excel (as três visões)", rotuloCsv: "Baixar CSV (da visão atual)",
          excel: () => { const p = planilhaProf(); return [["Credenciados", credenciados, colsDe(credenciados)], ["Profissionais", p, colsDe(p)], ["Processos", processos, colsDe(processos)]]; },
          csv: () => [t, cols],
        }),
        legenda("As colunas Fonte PNCP e Ficha CNES mostram de onde veio cada contato. Guarde-as junto com a lista."),
        expansor("Detalhes da busca", h("ul", {},
          h("li", {}, `Recorte: ${res.recorte || ""}`),
          h("li", {}, `Registros lidos no PNCP: ${numero(res.lidos || 0)}`),
          h("li", {}, `Competência do CNES usada: ${res.competencia || "nenhuma (o estado não tem a foto no site)"}`),
          ...(res.recados || []).map((r) => h("li", {}, r)))),
      );
    };
    if (visao.valor === "Por credenciado" && credenciados.length) {
      filtros.append(MultiSelecao({ rotulo: "Filtrar por porte no CNES — vazio = todos", opcoes: PORTES, valor: [], aoMudar: (v) => { portes = v; montar(); } }).el);
    } else if (visao.valor === "Por profissional" && profissionais.length) {
      filtros.append(colunas("um-dois",
        h("div", {}, Caixa({ rotulo: "Só médicos", valor: true, aoMudar: (v) => { soMedicos = v; montar(); } }).el,
          Caixa({ rotulo: "Só com telefone ou e-mail", valor: false, aoMudar: (v) => { soContato = v; montar(); } }).el),
        MultiSelecao({ rotulo: "Filtrar por porte no CNES — vazio = todos", opcoes: PORTES, valor: [], aoMudar: (v) => { portes = v; montar(); } }).el));
    }
    montar();
  }
  desenhar();
}
