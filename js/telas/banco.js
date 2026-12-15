// =============================================================================
//  TELA DO BANCO DE DADOS (PRC) — quem já fez plantão com a gente
// =============================================================================
//  Igual à seção 11 do app.py: "Quem chamar para a vaga" (banco.ranking) e
//  "Quem trabalha na unidade" (nosso sistema + CNES), mais a área de
//  atualização das planilhas, que aqui fica no fim da tela.

import { h, limpar, cmpTexto, numero, norm, brDoDia, DIAS, TURNOS, agoraTexto, SIGLAS_UF, baixarArquivo } from "../util.js";
import { cartao, secao, legenda, aviso, colunas, expansor, botao, carregando, Selecao, MultiSelecao, Caixa, Texto, Segmentado } from "../ui.js";
import {
  ranking, FAIXAS, KM_PERTO, KM_REGIAO, equipeDaUnidade, ONDE_APARECE, localizacao,
  unidadesParecidas, sugestaoNoCnes, unidadesPorEquipe, sugestaoPorEquipe, interpretarPlantoes, interpretarCadastro,
} from "../banco.js";
import { ctx } from "../contexto.js";
import { codigoDoMunicipio, municipios, estadoTemFoto, prefs } from "../dados.js";
import { aoVivo, unidadesDoMunicipio, profissionaisDaUnidade, rotuloDaUnidade } from "../cnes.js";
import { abrirComASenha, pacotePrc, cifrarBanco, publicarNoGithub, aplicarPacoteNovo, repositorioDoSite } from "../acesso.js";
import { lerPlanilha } from "../planilha.js";
import { botoesDeBaixar, copiarParaWhatsapp, legendaDaBase, filtroDeGrupo, tabela } from "./comum.js";

const JANELAS = { "Em todo o histórico": null, "Nos últimos 6 meses": 183, "Nos últimos 60 dias": 60 };
const FRASES_FAIXA = {
  [FAIXAS[1]]: "já atua(m) na unidade",
  [FAIXAS[2]]: `atua(m) até ${KM_PERTO} km`,
  [FAIXAS[3]]: `até ${KM_REGIAO} km`,
  [FAIXAS[4]]: `a mais de ${KM_REGIAO} km`,
  [FAIXAS[5]]: "em outras unidades",
  [FAIXAS[6]]: "sem distância calculada",
};
const FRASES_ONDE = { [ONDE_APARECE[0]]: "estão nos dois", [ONDE_APARECE[1]]: "só no nosso sistema", [ONDE_APARECE[2]]: "só no CNES" };
const VISOES = ["Quem chamar para a vaga", "Quem trabalha na unidade"];

export const subtitulo = "Quem já fez plantão com a PRC, na ordem de quem chamar para uma vaga: primeiro quem atua na própria unidade, depois quem atua perto dela. E a lista pronta para colar no WhatsApp. Também mostra quem trabalha em cada unidade, pelo nosso sistema e pelo CNES.";

export async function desenhar(raiz) {
  limpar(raiz);
  if (ctx.recadoPendente) { raiz.append(cartao(ctx.recadoPendente)); ctx.recadoPendente = null; }
  if (!ctx.banco) {
    raiz.append(await cartaoDoCadeado());
    raiz.append(areaDeImportacao());
    return;
  }
  const corpo = h("div");
  const visao = Segmentado({
    opcoes: VISOES, valor: ctx.lembrar("banco_visao", VISOES[0]), rotulo: "O que você quer ver?",
    aoMudar: (v) => { ctx.guardar("banco_visao", v); mostrar(); },
  });
  raiz.append(visao.el, corpo, areaDeImportacao());
  function mostrar() {
    limpar(corpo);
    if (visao.valor === VISOES[0]) telaVaga(corpo); else telaEquipe(corpo);
  }
  mostrar();
}

// -----------------------------------------------------------------------------
// O cadeado
// -----------------------------------------------------------------------------

async function cartaoDoCadeado() {
  const pacote = await pacotePrc();
  if (!pacote) {
    return cartao(...secao("Banco ainda vazio", "Nenhuma planilha de plantões foi publicada no site."),
      legenda("Quem cuida da ferramenta importa as planilhas do sistema na área logo abaixo."));
  }
  const senha = Texto({ rotulo: "Senha do banco da PRC", tipo: "password", placeholder: "Digite a senha", atraso: 1e9 });
  const lembrar = Caixa({ rotulo: "Lembrar neste computador", valor: false });
  const recado = h("div");
  const entrar = botao("Abrir", { primario: true });
  async function tentar() {
    limpar(recado);
    if (!senha.valor) return;
    entrar.disabled = true; entrar.textContent = "Abrindo...";
    try {
      await abrirComASenha(senha.valor, lembrar.valor);
    } catch (e) {
      recado.append(aviso("erro", e.message));
      entrar.disabled = false; entrar.textContent = "Abrir";
    }
  }
  entrar.addEventListener("click", tentar);
  senha.entrada.addEventListener("keydown", (e) => { if (e.key === "Enter") tentar(); });
  setTimeout(() => senha.entrada.focus(), 50);
  return cartao(
    ...secao("Banco da PRC", "Os plantões e o cadastro (com os telefones) ficam criptografados no site. Com a senha, eles abrem aqui no navegador, sem sair dele."),
    h("div", { class: "cadeado" }, senha.el, entrar),
    h("div", { style: { marginTop: "12px" } }, lembrar.el),
    recado,
    legenda("Peça a senha a quem cuida da ferramenta. As outras telas (mapa, CNES e PNCP) funcionam sem ela, só sem o telefone e os plantões de cada pessoa."),
  );
}

// -----------------------------------------------------------------------------
// Quem chamar para a vaga
// -----------------------------------------------------------------------------

function telaVaga(raiz) {
  const banco = ctx.banco;
  const unidades = [...new Set(banco.plantoes.map((p) => p.unidade))].sort(cmpTexto);
  const funcoes = ["Qualquer", ...[...new Set(banco.plantoes.map((p) => p.especialidade))].sort(cmpTexto)];
  const setores = [...new Set(banco.plantoes.map((p) => p.setor))].filter((s) => s && s !== "—").sort(cmpTexto);
  const temAtivo = [...banco.cadastro.values()].some((c) => c.ativo);
  const e = {
    unidade: unidades.includes(ctx.lembrar("banco_unidade")) ? ctx.lembrar("banco_unidade") : unidades[0],
    funcao: funcoes.includes(ctx.lembrar("banco_funcao")) ? ctx.lembrar("banco_funcao") : "Qualquer",
    dia: ctx.lembrar("banco_dia", "Qualquer"), turno: ctx.lembrar("banco_turno", "Qualquer"),
    janela: ctx.lembrar("banco_janela", "Em todo o histórico"), setor: ctx.lembrar("banco_setor", "Qualquer"),
    esconder: ctx.lembrar("banco_fixos", true), soAtivos: ctx.lembrar("banco_ativos", true),
  };
  const mudar = (campo, chave) => (v) => { e[campo] = v; ctx.guardar(chave, v); atualizar(); };
  const ajustes = [
    Selecao({ rotulo: "Considerar quem fez plantão", opcoes: Object.keys(JANELAS), valor: e.janela, aoMudar: mudar("janela", "banco_janela") }).el,
    setores.length ? Selecao({ rotulo: "Setor", opcoes: ["Qualquer", ...setores], valor: setores.includes(e.setor) ? e.setor : "Qualquer", aoMudar: mudar("setor", "banco_setor") }).el : null,
    Caixa({ rotulo: "Esconder quem é fixo em outra unidade no mesmo dia e turno", valor: e.esconder, aoMudar: mudar("esconder", "banco_fixos"),
      ajuda: "Fixo = fez plantão nesse dia e turno em outra unidade em 3 das últimas 4 semanas. Só vale com dia e turno escolhidos." }).el,
    temAtivo ? Caixa({ rotulo: "Só quem está ativo no cadastro", valor: e.soAtivos, aoMudar: mudar("soAtivos", "banco_ativos") }).el : null,
  ];
  if (!setores.includes(e.setor)) e.setor = "Qualquer";
  raiz.append(cartao(
    ...secao("A vaga", "Unidade e função bastam. Dia e turno deixam a lista mais certeira."),
    colunas("", Selecao({ rotulo: "Unidade da vaga", opcoes: unidades, valor: e.unidade, aoMudar: mudar("unidade", "banco_unidade") }).el,
      Selecao({ rotulo: "Função", opcoes: funcoes, valor: e.funcao, aoMudar: mudar("funcao", "banco_funcao") }).el),
    colunas("", Selecao({ rotulo: "Dia da semana", opcoes: ["Qualquer", ...DIAS], valor: e.dia, aoMudar: mudar("dia", "banco_dia") }).el,
      Selecao({ rotulo: "Turno", opcoes: ["Qualquer", ...TURNOS], valor: e.turno, aoMudar: mudar("turno", "banco_turno") }).el),
    expansor("Ajustes da busca", ajustes),
  ));
  const resultado = h("div");
  raiz.append(resultado);
  function atualizar() {
    const { lista, colunas: cols, resumo } = ranking(banco, e.unidade, {
      especialidade: e.funcao === "Qualquer" ? null : e.funcao,
      dia: e.dia === "Qualquer" ? null : DIAS.indexOf(e.dia),
      turno: e.turno === "Qualquer" ? null : TURNOS.indexOf(e.turno),
      setor: e.setor === "Qualquer" ? null : e.setor,
      janelaDias: JANELAS[e.janela], esconderFixos: e.esconder, soAtivos: temAtivo && e.soAtivos,
    });
    limpar(resultado).append(cartaoDoRanking(lista, cols, resumo, e.funcao));
  }
  atualizar();
}

function cartaoDoRanking(lista, cols, resumo, funcao) {
  const nomeFuncao = funcao === "Qualquer" ? "qualquer função" : funcao.toLowerCase();
  const c = cartao();
  if (!lista.length) {
    c.append(...secao("Resultado", `Ninguém de ${nomeFuncao} no histórico com esses filtros.`));
  } else {
    const partes = Object.entries(FRASES_FAIXA).filter(([f]) => resumo.porFaixa[f]).map(([f, frase]) => `${numero(resumo.porFaixa[f])} ${frase}`);
    c.append(...secao("Resultado", `${numero(resumo.total)} profissional(is) de ${nomeFuncao}: ${partes.join("; ")}.`));
    if (!resumo.unidadeLocalizada) c.append(aviso("info", "A unidade da vaga ainda não tem localização, então a lista não separa por distância. Ela se localiza na área de atualização do banco, no fim desta tela."));
    if (resumo.fixosEscondidos) c.append(legenda(`${numero(resumo.fixosEscondidos)} profissional(is) fixo(s) em outra unidade nesse dia e turno ficaram de fora.`));
    c.append(tabela(lista, cols), legenda(`${numero(resumo.comTelefone)} de ${numero(lista.length)} com telefone no cadastro. Clique no título de uma coluna para ordenar.`));
    c.append(botoesDeBaixar("banco_prc", { excel: () => [["Quem chamar", lista, cols]], csv: () => [lista, cols] }));
    c.append(copiarParaWhatsapp(lista));
  }
  const base = legendaDaBase();
  if (base) c.append(base);
  return c;
}

// -----------------------------------------------------------------------------
// Quem trabalha na unidade: nosso sistema + CNES
// -----------------------------------------------------------------------------

function telaEquipe(raiz) {
  const banco = ctx.banco;
  const unidades = [...new Set(banco.plantoes.map((p) => p.unidade))].sort(cmpTexto);
  const e = {
    unidade: unidades.includes(ctx.lembrar("banco_unidade")) ? ctx.lembrar("banco_unidade") : unidades[0],
    janela: ctx.lembrar("banco_equipe_janela", "Em todo o histórico"),
    soMedicos: ctx.lembrar("banco_equipe_medicos", true),
    noCnes: [],
  };
  const caixaCnes = h("div");
  const resultado = h("div");
  raiz.append(cartao(
    ...secao("A unidade", "Quem trabalha nela pelo nosso sistema (quem fez plantão) e pelo CNES (quem está cadastrado lá)."),
    Selecao({ rotulo: "Unidade", opcoes: unidades, valor: e.unidade, aoMudar: (v) => { e.unidade = v; ctx.guardar("banco_unidade", v); escolherNoCnes(); } }).el,
    caixaCnes,
    expansor("Ajustes da busca", [
      Selecao({ rotulo: "Considerar quem fez plantão", opcoes: Object.keys(JANELAS), valor: e.janela, aoMudar: (v) => { e.janela = v; ctx.guardar("banco_equipe_janela", v); atualizar(); } }).el,
      Caixa({ rotulo: "Só médicos", valor: e.soMedicos, ajuda: "O CNES traz a equipe toda: enfermagem, administrativo, limpeza...", aoMudar: (v) => { e.soMedicos = v; ctx.guardar("banco_equipe_medicos", v); atualizar(); } }).el,
    ]),
  ), resultado);

  let rodada = 0;
  async function escolherNoCnes() {
    const minha = ++rodada;
    limpar(caixaCnes).append(carregando("Procurando a unidade no CNES..."));
    const cidade = localizacao(e.unidade, banco)[2];
    const codigo = cidade ? await codigoDoMunicipio(cidade) : null;
    const guardadas = ctx.ligacoes()[norm(e.unidade)];
    let candidatos = [], notas = new Map(), sugestao = null, falhou = false, semFoto = false;
    if (codigo) {
      try {
        if (aoVivo()) {
          const lista = await unidadesDoMunicipio(codigo);
          const parecidas = unidadesParecidas(e.unidade, cidade, lista);
          candidatos = parecidas.map(([, est]) => est);
          sugestao = sugestaoNoCnes(parecidas);
        } else if (await estadoTemFoto(SIGLAS_UF[codigo.slice(0, 2)])) {
          const lista = await unidadesDoMunicipio(codigo);
          const porEquipe = unidadesPorEquipe(banco, e.unidade, lista);
          for (const n of porEquipe.notas) notas.set(n.e.id, n);
          const resto = lista.filter((x) => !notas.has(x.id)).sort((a, b) => b._medicos - a._medicos);
          candidatos = [...porEquipe.notas.map((n) => n.e), ...resto];
          sugestao = sugestaoPorEquipe(porEquipe);
          e.nossos = porEquipe.nossos;
        } else semFoto = true;
      } catch { falhou = true; }
    }
    if (minha !== rodada) return;
    const rotulo = (est) => {
      const n = notas.get(est.id);
      const base = rotuloDaUnidade(est);
      if (!est._foto) return base;
      const partes = [base];
      if (n) partes.push(`${numero(n.emComum)} dos nossos ${numero(e.nossos)}`);
      partes.push(`${numero(est._medicos)} médico(s) no CNES`);
      return partes.join(" · ");
    };
    const porId = new Map();
    for (const est of [...(guardadas || []), ...candidatos]) if (!porId.has(est.id)) porId.set(est.id, est);
    const marcadas = guardadas ? guardadas.map((g) => g.id) : sugestao ? [sugestao.id] : [];
    const campo = MultiSelecao({
      rotulo: "Unidade no CNES", opcoes: [...porId.keys()], valor: marcadas,
      formatar: (id) => { const est = porId.get(id); return est ? rotulo(est) : id; },
      placeholder: "Escolha na lista. Digite para filtrar.",
      ajuda: aoVivo()
        ? "As unidades do CNES na cidade, da mais parecida com a nossa para a menos. Dá para marcar mais de uma (por exemplo, as ESF da cidade). A escolha fica guardada neste computador."
        : "Sem o nome das unidades, a mais provável vem primeiro pela equipe: quantos dos nossos plantonistas estão cadastrados nela. Dá para marcar mais de uma. A escolha fica guardada neste computador.",
      aoMudar: (ids) => {
        const escolhidas = ids.map((id) => porId.get(id)).filter(Boolean).map((x) => ({ id: x.id, cnes: x.cnes, nome: x.noFantasia || x.nome || "" }));
        ctx.salvarLigacao(e.unidade, escolhidas);
        e.noCnes = escolhidas;
        atualizar();
      },
    });
    limpar(caixaCnes).append(campo.el);
    if (falhou) caixaCnes.append(aviso("alerta", "O CNES não respondeu agora, então não deu para listar as unidades da cidade. Tente de novo em instantes."));
    else if (!codigo) caixaCnes.append(legenda("Não achei a cidade desta unidade para procurá-la no CNES. A cidade se corrige na área de atualização do banco, no fim da tela."));
    else if (semFoto) caixaCnes.append(legenda(`O site ainda não tem o CNES de ${SIGLAS_UF[codigo.slice(0, 2)]} (a foto do DATASUS que vai junto). Com o proxy do CNES nas configurações, a busca é feita ao vivo.`));
    else if (!guardadas && !marcadas.length) caixaCnes.append(legenda("Nenhuma unidade do CNES ficou parecida o bastante para vir marcada sozinha. Escolha na lista: as mais prováveis estão no topo."));
    else if (!guardadas && !aoVivo()) caixaCnes.append(legenda("Veio marcada pela equipe em comum. Confira pela ficha do CNES se for a primeira vez."));
    e.noCnes = marcadas.map((id) => porId.get(id)).filter(Boolean).map((x) => ({ id: x.id, cnes: x.cnes, nome: x.noFantasia || x.nome || "" }));
    atualizar();
  }

  let rodadaResultado = 0;
  async function atualizar() {
    const minha = ++rodadaResultado;
    limpar(resultado).append(cartao(carregando("Montando a lista...")));
    const linhas = [], falhas = [];
    for (const est of e.noCnes) {
      try {
        const profissionais = await profissionaisDaUnidade(est.id);
        const nome = est.nome || `CNES ${est.cnes}`;
        for (const p of profissionais) linhas.push({ nome: p.nome, cbo: p.cbo, ocupacao: p.ocupacao, estabelecimento: nome });
      } catch { falhas.push(est.nome || `CNES ${est.cnes}`); }
    }
    if (minha !== rodadaResultado) return;
    const { lista, colunas: cols, resumo } = equipeDaUnidade(banco, e.unidade, linhas, { soMedicos: e.soMedicos, janelaDias: JANELAS[e.janela] });
    const c = cartao();
    if (!lista.length) c.append(...secao("Quem trabalha na unidade", "Ninguém com esses filtros, nem no nosso sistema nem no CNES."));
    else {
      const partes = Object.entries(FRASES_ONDE).filter(([o]) => resumo.porOnde[o]).map(([o, frase]) => `${numero(resumo.porOnde[o])} ${frase}`);
      c.append(...secao("Quem trabalha na unidade", `${numero(resumo.total)} pessoa(s): ${partes.join("; ")}.`));
    }
    for (const nome of falhas) c.append(aviso("alerta", `O CNES não respondeu para ${nome}. A lista saiu sem essa unidade; tente de novo em instantes.`));
    if (!e.noCnes.length) c.append(legenda("Sem unidade do CNES escolhida, a lista mostra só o nosso sistema."));
    if (lista.length) {
      const corpo = h("div");
      let mostrar = "Todos";
      const filtro = filtroDeGrupo(ONDE_APARECE, resumo.porOnde, resumo.total, (v) => { mostrar = v; desenharTabela(); });
      if (filtro) c.append(filtro.el);
      c.append(corpo);
      const desenharTabela = () => {
        const visivel = mostrar === "Todos" ? lista : lista.filter((l) => l["Onde aparece"] === mostrar);
        limpar(corpo).append(
          tabela(visivel, cols),
          legenda(`${numero(visivel.filter((l) => l._telefone).length)} de ${numero(visivel.length)} com telefone no cadastro. O telefone vem do nosso cadastro, pelo nome, também para quem só aparece no CNES.`),
          botoesDeBaixar("quem_trabalha_na_unidade", { excel: () => [["Quem trabalha", visivel, cols]], csv: () => [visivel, cols] }),
          copiarParaWhatsapp(visivel),
        );
      };
      desenharTabela();
    }
    const base = legendaDaBase(aoVivo() ? "O CNES é a foto mais recente do cadastro público." : "CNES: foto mensal do DATASUS que vai com o site.");
    if (base) c.append(base);
    limpar(resultado).append(c);
  }
  escolherNoCnes();
}

// -----------------------------------------------------------------------------
// Atualizar o banco (para quem cuida da ferramenta)
// -----------------------------------------------------------------------------

function areaDeImportacao() {
  const corpo = h("div");
  const det = h("details", { class: "expansor", style: { marginTop: "0" } },
    h("summary", {}, "Atualizar o banco (para quem cuida da ferramenta)"),
    h("div", { class: "expansor-corpo" }, corpo));
  let montado = false;
  det.addEventListener("toggle", () => { if (det.open && !montado) { montado = true; montarImportacao(corpo); } });
  return cartao(det);
}

function montarImportacao(raiz) {
  const novo = { plantoes: null, resumoP: null, nomeP: "", cadastro: null, resumoC: null, nomeC: "", incluir: false };
  const locaisEditados = {};
  const recados = h("div");
  const cruzamento = h("div");
  const editor = h("div");
  const resultadoSalvar = h("div");

  raiz.append(legenda(ctx.banco
    ? "Cada planilha importada substitui a anterior. Tudo acontece neste navegador: as planilhas não são enviadas a lugar nenhum. Ao salvar, o banco é criptografado de novo e publicado no site."
    : "Sem o banco aberto, salvar cria um banco novo com a senha que você escolher."));

  const arqP = h("input", { type: "file", accept: ".xlsx,.xls,.csv,.txt,.htm,.html", class: "entrada", style: { paddingTop: "9px" } });
  const arqC = h("input", { type: "file", accept: ".xlsx,.xls,.csv,.txt,.htm,.html", class: "entrada", style: { paddingTop: "9px" } });
  const info = (ctx.banco && ctx.banco.info) || {};
  raiz.append(colunas("",
    h("div", { class: "campo" }, h("label", { class: "campo-rotulo" }, "Plantões no sistema"), arqP,
      info.plantoes ? legenda(`No banco: ${numero(info.plantoes.linhas)} plantões de ${info.plantoes.de} a ${info.plantoes.ate} (${info.plantoes.arquivo}, importado em ${info.plantoes.importado_em}).`) : null),
    h("div", { class: "campo" }, h("label", { class: "campo-rotulo" }, "Cadastro de profissionais"), arqC,
      info.cadastro ? legenda(`No banco: ${numero(info.cadastro.pessoas)} pessoas, ${numero(info.cadastro.com_telefone)} com telefone (${info.cadastro.arquivo}, importado em ${info.cadastro.importado_em}).`) : null),
  ));
  raiz.append(Caixa({ rotulo: "Incluir quem não é médico (enfermagem, técnicos e outros)", valor: false, aoMudar: (v) => { novo.incluir = v; if (arqP.files[0]) lerP(); } }).el);
  raiz.append(recados, cruzamento);

  const mensagens = { p: null, c: null };
  function mostrarRecados() { limpar(recados); for (const m of Object.values(mensagens)) if (m) recados.append(m); }

  async function lerP() {
    const arquivo = arqP.files[0];
    if (!arquivo) return;
    mensagens.p = carregando("Lendo a planilha de plantões..."); mostrarRecados();
    try {
      const { plantoes, resumo } = interpretarPlantoes(await lerPlanilha(arquivo), novo.incluir);
      const fora = [["semData", "sem data"], ["turnoInvalido", "com turno que não é dia nem noite"], ["naoMedicos", "de quem não é médico"], ["semNome", "sem nome"]]
        .filter(([k]) => resumo[k]).map(([k, t]) => `${numero(resumo[k])} ${t}`);
      const detalhe = fora.length ? ` Ficaram de fora: ${fora.join(", ")}.` : "";
      if (!plantoes.length) { mensagens.p = aviso("erro", "Nenhum plantão aproveitável nessa planilha." + detalhe); novo.plantoes = null; }
      else {
        Object.assign(novo, { plantoes, resumoP: resumo, nomeP: arquivo.name });
        mensagens.p = aviso("ok", `Plantões: ${numero(resumo.incluidas)} de ${numero(resumo.lidas)} linhas, de ${brDoDia(resumo.de)} a ${brDoDia(resumo.ate)}, ${numero(resumo.profissionais)} profissionais em ${numero(resumo.unidades)} unidades.` + detalhe);
      }
    } catch (e) { mensagens.p = aviso("erro", e.message || `Não consegui abrir ${arquivo.name}.`); novo.plantoes = null; }
    mostrarRecados(); cruzar(); desenharEditor();
  }
  async function lerC() {
    const arquivo = arqC.files[0];
    if (!arquivo) return;
    mensagens.c = carregando("Lendo a planilha de cadastro..."); mostrarRecados();
    try {
      const { cadastro, resumo } = interpretarCadastro(await lerPlanilha(arquivo));
      if (!cadastro.size) { mensagens.c = aviso("erro", "Nenhuma pessoa encontrada nessa planilha."); novo.cadastro = null; }
      else {
        Object.assign(novo, { cadastro, resumoC: resumo, nomeC: arquivo.name });
        mensagens.c = resumo.colunaTelefone
          ? aviso("ok", `Cadastro: ${numero(resumo.pessoas)} pessoas, ${numero(resumo.comTelefone)} com telefone.` + (resumo.duplicados ? ` ${numero(resumo.duplicados)} nomes repetidos foram juntados.` : ""))
          : aviso("alerta", `Essa planilha não tem coluna de telefone (colunas: ${resumo.colunas.join(", ")}). Dá para importar, mas a lista sai sem WhatsApp.`);
      }
    } catch (e) { mensagens.c = aviso("erro", e.message || `Não consegui abrir ${arquivo.name}.`); novo.cadastro = null; }
    mostrarRecados(); cruzar();
  }
  arqP.addEventListener("change", lerP);
  arqC.addEventListener("change", lerC);

  const baseP = () => novo.plantoes || (ctx.banco ? ctx.banco.plantoes : []);
  const baseC = () => novo.cadastro || (ctx.banco ? ctx.banco.cadastro : new Map());
  function cruzar() {
    limpar(cruzamento);
    const p = baseP(), c = baseC();
    if (!p.length || !c.size) return;
    const pessoas = new Set(p.map((x) => x.chave));
    const achadas = [...pessoas].filter((k) => c.has(k));
    const comTel = achadas.filter((k) => c.get(k).telefone).length;
    cruzamento.append(legenda(`${numero(achadas.length)} de ${numero(pessoas.size)} profissionais dos plantões estão no cadastro (${Math.round((100 * achadas.length) / pessoas.size)}%); ${numero(comTel)} com telefone. A ligação é pelo nome.`));
  }

  raiz.append(editor);
  async function desenharEditor() {
    limpar(editor);
    const p = baseP();
    if (!p.length) return;
    const mun = await municipios();
    const bancoTemp = { locais: { ...((ctx.banco && ctx.banco.locais) || {}), ...locaisEditados }, prcMatch: (ctx.banco && ctx.banco.prcMatch) || {} };
    const linhas = [...new Set(p.map((x) => x.unidade))].sort(cmpTexto).map((u) => {
      const [, , cidade, origem] = localizacao(u, bancoTemp);
      return { unidade: u, cidade: mun.porRotulo.has(norm(cidade)) ? cidade : null, origem: origem || "Falta localizar" };
    }).sort((a, b) => (a.origem !== "Falta localizar") - (b.origem !== "Falta localizar") || cmpTexto(a.unidade, b.unidade));
    const faltam = linhas.filter((l) => l.origem === "Falta localizar").length;
    editor.append(...secao("Localização das unidades", faltam
      ? `${numero(faltam)} unidade(s) sem localização. Escolha a cidade de cada uma: é ela que permite ordenar por distância.`
      : "Todas as unidades têm localização. Dá para corrigir a cidade de qualquer uma."));
    const grade = h("div", { class: "tabela-caixa", style: { maxHeight: "420px", overflow: "auto", padding: "8px 12px" } });
    for (const l of linhas) {
      const sel = Selecao({
        opcoes: mun.rotulos, valor: l.cidade, placeholder: "Escolha a cidade",
        aoMudar: (v) => {
          const m = mun.porCodigo.get(mun.porRotulo.get(norm(v)));
          if (m) locaisEditados[norm(l.unidade)] = { municipio: v, lat: m.lat, lng: m.lon };
          botaoSalvar.disabled = false;
        },
      });
      sel.el.style.marginBottom = "0";
      grade.append(h("div", { style: { display: "grid", gridTemplateColumns: "minmax(0,1.2fr) minmax(0,1fr) 120px", gap: "12px", alignItems: "center", padding: "6px 0", borderBottom: ".5px solid var(--separador)" } },
        h("span", { style: { fontSize: "13.5px" } }, l.unidade), sel.el, h("span", { class: "legenda", style: { margin: 0 } }, l.origem)));
    }
    editor.append(grade);
  }
  desenharEditor();

  const novaSenha = Texto({ rotulo: ctx.banco ? "Trocar a senha (opcional)" : "Senha do banco novo", tipo: "password", placeholder: ctx.banco ? "Deixe em branco para manter a atual" : "Pelo menos 10 caracteres", atraso: 1e9 });
  const botaoSalvar = botao("Salvar no banco", { primario: true });
  raiz.append(h("div", { style: { marginTop: "1.25rem" } }, novaSenha.el), h("div", { class: "botoes" }, botaoSalvar), resultadoSalvar);

  botaoSalvar.addEventListener("click", async () => {
    limpar(resultadoSalvar);
    const senha = novaSenha.valor.trim();
    if (!ctx.banco && senha.length < 10) { resultadoSalvar.append(aviso("erro", "Escolha uma senha de pelo menos 10 caracteres para o banco novo.")); return; }
    if (senha && senha.length < 10) { resultadoSalvar.append(aviso("erro", "A senha nova precisa de pelo menos 10 caracteres.")); return; }
    if (!novo.plantoes && !novo.cadastro && !Object.keys(locaisEditados).length && !senha) {
      resultadoSalvar.append(aviso("info", "Nada mudou: importe uma planilha, corrija uma cidade ou troque a senha.")); return;
    }
    botaoSalvar.disabled = true; botaoSalvar.textContent = "Salvando...";
    try {
      const atual = ctx.banco || { plantoes: [], cadastro: new Map(), locais: {}, ligacoes: {}, prcMatch: {}, info: {} };
      const info = { ...atual.info };
      const feitos = [];
      if (novo.plantoes) {
        info.plantoes = { arquivo: novo.nomeP, importado_em: agoraTexto(), linhas: novo.plantoes.length, de: brDoDia(novo.resumoP.de), ate: brDoDia(novo.resumoP.ate) };
        feitos.push(`${numero(novo.plantoes.length)} plantões`);
      }
      if (novo.cadastro) {
        info.cadastro = { arquivo: novo.nomeC, importado_em: agoraTexto(), pessoas: novo.cadastro.size, com_telefone: [...novo.cadastro.values()].filter((c) => c.telefone).length };
        feitos.push(`${numero(novo.cadastro.size)} pessoas do cadastro`);
      }
      if (Object.keys(locaisEditados).length) feitos.push(`a localização de ${Object.keys(locaisEditados).length} unidade(s)`);
      if (senha) feitos.push("a senha nova");
      const bancoNovo = {
        ...atual,
        plantoes: novo.plantoes || atual.plantoes,
        cadastro: novo.cadastro || atual.cadastro,
        locais: { ...atual.locais, ...locaisEditados },
        ligacoes: ctx.ligacoes(),
        info,
      };
      delete bancoNovo._porPessoa;
      const { pacote, chave } = await cifrarBanco(bancoNovo, senha);
      await aplicarPacoteNovo(pacote, chave, false);
      const eraFechado = !ctx.banco;
      let publicado = false, motivo = "";
      if (prefs.get("githubToken", "")) {
        try { publicado = await publicarNoGithub(pacote); } catch (e) { motivo = e.message; }
      }
      const msg = `Salvo no banco: ${feitos.join(", ")}.`;
      const recado = h("div");
      if (publicado) {
        recado.append(aviso("ok", msg, "Publicado no GitHub. Quem abrir o site vê o banco novo em 1 ou 2 minutos (o tempo de o GitHub Pages atualizar)."));
      } else {
        const baixar = botao("Baixar o prc.json", { aoClicar: () => baixarArquivo("prc.json", JSON.stringify(pacote), "application/json") });
        const repo = repositorioDoSite();
        recado.append(aviso(motivo ? "alerta" : "ok", msg,
          motivo ? `Não deu para publicar sozinho: ${motivo}` : "Ele já vale neste navegador. Para os outros verem, falta publicar no site:",
          h("p", {}, "Baixe o arquivo e envie para a pasta dados do repositório", repo ? [" (", h("a", { href: `https://github.com/${repo}/upload/main/dados`, target: "_blank", rel: "noopener" }, `github.com/${repo}`), ")"] : "",
            ", substituindo o prc.json. Com um token do GitHub nas configurações, isso acontece sozinho."),
          h("div", { class: "botoes" }, baixar)));
      }
      // banco novo: a tela inteira muda (abre), então o recado vai para o topo dela
      if (eraFechado) ctx.recadoPendente = recado; else resultadoSalvar.append(recado);
      ctx.definirBanco(bancoNovo);
    } catch (e) {
      resultadoSalvar.append(aviso("erro", e.message));
    } finally {
      botaoSalvar.disabled = false; botaoSalvar.textContent = "Salvar no banco";
    }
  });
}
