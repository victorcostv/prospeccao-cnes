// =============================================================================
//  TELA DO CNES — profissionais por cidade (a busca de sempre)
// =============================================================================
//  app.tela_cnes: estado, cidades e raio; natureza e ocupação; as duas
//  visões do resultado (por profissional e por vínculo). O filtro de ocupação
//  continua valendo depois da busca e refiltra na hora, sem buscar de novo.

import { h, limpar, numero, semAcento, juntar, ordenarPor, cmpTexto, SIGLAS_UF, emParalelo, emLista } from "../util.js";
import { cartao, secao, legenda, aviso, colunas, expansor, botao, carregando, MultiSelecao, Deslizante, Segmentado, Progresso } from "../ui.js";
import { comONossoSistema, SITUACOES } from "../banco.js";
import { ctx } from "../contexto.js";
import { municipioDaFoto, indiceCnes, cbo as tabelaCbo, descreverCbo, ocupacoesConhecidas, nomesDasUnidades, prefs } from "../dados.js";
import { aoVivo, NATUREZAS, estabelecimentosAoVivo, profissionaisDaUnidade, fichaDaUnidade, SIM_NAO } from "../cnes.js";
import { cartaoOnde } from "./onde.js";
import { botoesDeBaixar, copiarParaWhatsapp, filtroDeGrupo, tabela } from "./comum.js";
import { nomesNaFoto } from "./unidade.js";

export const subtitulo = "Profissionais de saúde cadastrados no CNES, por cidade, raio de distância e ocupação, com o CRM e o que o nosso sistema sabe de cada um. Dados públicos do DATASUS.";

const TERMOS_SUGERIDOS = ["Médico", "Enfermeiro", "Técnico de enfermagem", "Pediatra", "Clínico", "Cirurgião", "Anestesiologista",
  "Ginecologista", "Obstetra", "Ortopedista", "Cardiologista", "Neurologista", "Psiquiatra", "Radiologia", "Urologista",
  "Oftalmologista", "Dermatologista", "Endocrinologista", "Gastroenterologista", "Nefrologista", "Oncologista",
  "Otorrinolaringologista", "Pneumologista", "Infectologista", "Geriatra", "Neonatologista", "Psicólogo", "Fisioterapeuta",
  "Nutricionista", "Farmacêutico", "Assistente social", "Fonoaudiólogo", "Dentista", "Biomédico", "Terapeuta ocupacional"];
const SUBVINCULOS_SEM_NOVIDADE = new Set(["NAO SE APLICA", "PROPRIO", "SERVIDOR PROPRIO"]);
const ORDEM_POR_PROFISSIONAL = ["Nome", "No nosso sistema", "Telefone", "Ocupações", "Nº de unidades", "Horas por semana (total)",
  "Unidades e horas", "Unidades", "Contratação", "Vínculos", "Plantões com a PRC", "Último plantão", "Onde fez plantão com a PRC",
  "CRM", "Distância mínima (km)", "Municípios", "Naturezas", "Ativo no cadastro", "CNS"];
const VISOES = ["Por profissional (quantas e quais unidades)", "Por vínculo"];

const COMO_LER = [
  ["Nº de unidades", "em quantas unidades a pessoa está cadastrada no recorte. Quem roda várias unidades costuma ser plantonista e aceitar mais um plantão."],
  ["Horas por semana (só com o CNES ao vivo)", "a carga horária cadastrada no CNES em cada unidade. Plantonista costuma ter 12h ou 24h por unidade; quem soma poucas horas tem mais espaço na agenda. É o que está cadastrado, não a escala de verdade."],
  ["Contratação (ao vivo)", "VINCULO EMPREGATICIO é contratação direta (CLT ou servidor); AUTONOMO é quem presta serviço por conta própria, em geral como pessoa jurídica — o perfil de quem pega plantão; INTERMEDIADO é por empresa, OS ou cooperativa; BOLSA é residência ou programa de governo."],
  ["CRM", "do CNES; quando o CNES não traz, do nosso cadastro."],
  ["No nosso sistema, Telefone e Plantões com a PRC", "do nosso banco, ligados pelo nome. Só tem telefone quem está no nosso cadastro (e com o banco aberto pela senha)."],
  ["Unidade", "sem o CNES ao vivo, a unidade aparece pelo código CNES; o link da ficha mostra nome, endereço e telefone."],
];

const estadoDaTela = { dados: null, recorte: "" };

export async function desenhar(raiz) {
  limpar(raiz);
  const onde = await cartaoOnde({ aoMudar: () => atualizarResumo() });
  const vivo = aoVivo();
  const nomesOk = !vivo && (await temNomes());
  let naturezas = ctx.lembrar("cidade_naturezas", ["1"]);
  let ocupacoes = ctx.lembrar("filtro_ocupacao", []);

  const campoOcup = MultiSelecao({
    rotulo: "Ocupação", opcoes: await opcoesDeOcupacao(), valor: ocupacoes, aceitarNovos: true,
    placeholder: "Digite para filtrar. Ex.: pediatra",
    ajuda: "Vazio traz todas. Cada escolha vale como “contém”: PEDIATRA traz MÉDICO PEDIATRA e MÉDICO PEDIATRA INTENSIVISTA. Pode trocar depois da busca — o resultado é refiltrado na hora.",
    aoMudar: (v) => { ocupacoes = v; ctx.guardar("filtro_ocupacao", v); mostrarResultado(); },
  });
  const blocoNatureza = vivo || nomesOk
    ? MultiSelecao({
      rotulo: "Natureza jurídica das unidades", opcoes: Object.keys(NATUREZAS), valor: naturezas, formatar: (c) => NATUREZAS[c],
      ajuda: vivo ? "Cada natureza marcada é uma consulta a mais por cidade." : "Filtra as unidades da foto pela natureza jurídica.",
      aoMudar: (v) => { naturezas = v; ctx.guardar("cidade_naturezas", v); atualizarResumo(); if (!vivo) mostrarResultado(); },
    }).el
    : legenda("A foto do DATASUS que vai com o site não traz a natureza jurídica das unidades: a busca traz todas. Com o CNES ao vivo (proxy nas configurações), o filtro aparece aqui.");

  const resumoBusca = h("div");
  const botaoBuscar = botao("Buscar", { primario: true });
  const progresso = h("div");
  const resultado = h("div");
  raiz.append(onde.el, cartao(
    ...secao("O que procurar", vivo ? "Natureza jurídica das unidades e ocupação dos profissionais." : "Ocupação dos profissionais."),
    blocoNatureza, campoOcup.el,
    legenda("A lista se completa sozinha: depois de cada busca, as ocupações encontradas na sua região entram nela. Também dá para digitar um termo que não está na lista."),
  ), resumoBusca, h("div", { class: "acao-principal" }, botaoBuscar), progresso, resultado);

  function atualizarResumo() {
    const o = onde.valor();
    limpar(resumoBusca);
    botaoBuscar.disabled = !o.codigos.length;
    if (!o.codigos.length) return;
    if (vivo) {
      const n = o.codigos.length * Math.max(1, naturezas.length);
      resumoBusca.append(legenda(`${numero(o.codigos.length)} cidade(s) × ${numero(Math.max(1, naturezas.length))} natureza(s) = ${numero(n)} consultas iniciais.`));
      if (n > 25) resumoBusca.append(aviso("alerta", "São muitas combinações de uma vez — a busca pode levar vários minutos. Se puder, reduza o raio ou as naturezas."));
    } else {
      resumoBusca.append(legenda(`${numero(o.codigos.length)} cidade(s). A busca usa a foto do CNES que vai com o site (sem consultar o DATASUS).`));
    }
  }
  atualizarResumo();

  botaoBuscar.addEventListener("click", async () => {
    const o = onde.valor();
    if (!o.codigos.length) return;
    botaoBuscar.disabled = true;
    limpar(resultado);
    const prog = Progresso();
    limpar(progresso).append(prog.el);
    try {
      const { linhas, avisos } = vivo ? await buscarAoVivo(o, naturezas.length ? naturezas : ["1"], prog) : await buscarNaFoto(o, prog);
      estadoDaTela.dados = linhas;
      estadoDaTela.avisos = avisos;
      estadoDaTela.comDistancia = Object.keys(o.distancias).length > 0;
      campoOcup.definirOpcoes(await opcoesDeOcupacao(linhas));
    } catch (e) {
      limpar(resultado).append(aviso("erro", `A busca parou por um erro inesperado (${e.message}). Tente de novo.`));
    } finally {
      limpar(progresso);
      botaoBuscar.disabled = false;
    }
    mostrarResultado();
  });

  function mostrarResultado() {
    limpar(resultado);
    if (!estadoDaTela.dados) return;
    let completo = estadoDaTela.dados;
    if (!vivo && nomesOk && naturezas.length) completo = completo.filter((l) => !l._natCodigo || naturezas.includes(l._natCodigo));
    if (!completo.length) { resultado.append(cartao(aviso("info", "Nenhum profissional encontrado para o(s) município(s) escolhido(s)."), ...(estadoDaTela.avisos || []).map((a) => aviso("alerta", a)))); return; }
    if (estadoDaTela.comDistancia) completo = ordenarPor(completo, [[(l) => l["Distância (km)"], true], [(l) => l["Município"], true], [(l) => l["Estabelecimento"], true], [(l) => l["Nome"], true]]);
    const termos = ocupacoes.map(semAcento).filter((t) => t.trim());
    let df = termos.length ? completo.filter((l) => { const o = semAcento(l["Ocupação"]); return termos.some((t) => o.includes(t)); }) : completo;
    const c = cartao();
    for (const a of estadoDaTela.avisos || []) c.append(aviso("alerta", a));
    if (termos.length) {
      c.append(...secao("Resultado", `${numero(df.length)} de ${numero(completo.length)} vínculos batem com o filtro de ocupação.`));
      const achadas = [...new Set(df.map((l) => l["Ocupação"]).filter(Boolean))].sort(cmpTexto);
      if (achadas.length) c.append(legenda(`Ocupações encontradas: ${achadas.slice(0, 8).join(" · ")}${achadas.length > 8 ? ` e mais ${achadas.length - 8}` : ""}`));
      else c.append(aviso("alerta", "Nenhuma ocupação do resultado bate com o que você escolheu. Tente um termo mais curto, como “pediatra” em vez do nome completo."));
    } else c.append(...secao("Resultado", `${numero(completo.length)} vínculos encontrados.`));

    const corpo = h("div");
    const cidades = [...new Set(df.map((l) => l["Município"]).filter(Boolean))].sort(cmpTexto);
    let cidadesSel = [];
    if (cidades.length > 1) c.append(MultiSelecao({ rotulo: "Filtrar por cidade — vazio = todas", opcoes: cidades, valor: [], aoMudar: (v) => { cidadesSel = v; desenharVisao(); } }).el);
    const visao = Segmentado({ opcoes: VISOES, valor: ctx.lembrar("cidade_visao", VISOES[0]), rotulo: "Como quer ver o resultado?", aoMudar: (v) => { ctx.guardar("cidade_visao", v); desenharVisao(); } });
    c.append(visao.el, corpo);
    resultado.append(c);

    function desenharVisao() {
      limpar(corpo);
      const base = cidadesSel.length ? df.filter((l) => cidadesSel.includes(l["Município"])) : df;
      let { lista: porProf, colunas: colsProf } = visaoPorProfissional(base, vivo);
      const vinculos = base;
      const colsVinc = colunasNaoVazias(vinculos, Object.keys(vinculos[0] || {}).filter((k) => !k.startsWith("_")), ["Horas por semana"]);
      if (visao.valor === VISOES[0]) {
        let t = porProf;
        const filtros = h("div", { class: "colunas" });
        const maximo = Math.max(0, ...porProf.map((l) => l["Nº de unidades"]));
        const horasMax = vivo ? Math.max(0, ...porProf.map((l) => l["Horas por semana (total)"] || 0)) : 0;
        const tabelaCorpo = h("div");
        let minimo = 1, faixaHoras = [0, horasMax], mostrar = "Todos";
        if (maximo > 1) filtros.append(Deslizante({ rotulo: "Mostrar só quem tem pelo menos N unidades", min: 1, max: maximo, valor: 1, ajuda: "Quem está em várias unidades costuma ser plantonista e aceitar mais um plantão.", aoMudar: (v) => { minimo = v; desenharTabela(); } }).el);
        if (horasMax > 0) filtros.append(Deslizante({ rotulo: "Horas por semana no CNES, somando as unidades", min: 0, max: horasMax, valor: [0, horasMax], ajuda: "Quem soma poucas horas tem mais espaço na agenda. Plantonista costuma ter 12h ou 24h por unidade.", aoMudar: (v) => { faixaHoras = v; desenharTabela(); } }).el);
        corpo.append(filtros);
        const grupos = {};
        for (const l of porProf) grupos[l["No nosso sistema"]] = (grupos[l["No nosso sistema"]] || 0) + 1;
        const filtroG = ctx.banco ? filtroDeGrupo(SITUACOES, grupos, porProf.length, (v) => { mostrar = v; desenharTabela(); }) : null;
        if (filtroG) corpo.append(filtroG.el);
        corpo.append(tabelaCorpo);
        function desenharTabela() {
          t = porProf.filter((l) => l["Nº de unidades"] >= minimo);
          if (horasMax > 0) t = t.filter((l) => l["Horas por semana (total)"] >= faixaHoras[0] && l["Horas por semana (total)"] <= faixaHoras[1]);
          if (mostrar !== "Todos") t = t.filter((l) => l["No nosso sistema"] === mostrar);
          const comTel = t.filter((l) => l._telefone).length;
          limpar(tabelaCorpo).append(
            tabela(t, colsProf),
            legenda(`${numero(t.length)} profissionais distintos, ${numero(comTel)} com telefone no nosso cadastro. Clique no título de uma coluna para ordenar.`),
            expansor("Como ler as colunas", h("ul", {}, COMO_LER.map(([k, v]) => h("li", {}, h("b", {}, k), `: ${v}`)))),
            botoesDeBaixar("prospeccao_cnes", {
              rotuloExcel: "Baixar Excel (as duas visões)", rotuloCsv: "Baixar CSV (da visão atual)",
              excel: () => [["Por profissional", porProf, colsProf], ["Vínculos", vinculos, colsVinc]], csv: () => [t, colsProf],
            }),
            copiarParaWhatsapp(t),
          );
        }
        desenharTabela();
      } else {
        corpo.append(
          tabela(vinculos, colsVinc),
          legenda(`${numero(vinculos.length)} vínculos exibidos: uma linha por pessoa em cada unidade${vivo ? ", com as horas cadastradas ali" : ""}.`),
          botoesDeBaixar("prospeccao_cnes", {
            rotuloExcel: "Baixar Excel (as duas visões)", rotuloCsv: "Baixar CSV (da visão atual)",
            excel: () => [["Por profissional", porProf, colsProf], ["Vínculos", vinculos, colsVinc]], csv: () => [vinculos, colsVinc],
          }),
        );
      }
    }
    desenharVisao();
  }
  mostrarResultado();
}

async function temNomes() {
  const indice = await indiceCnes();
  for (const sigla of Object.keys(indice.estados)) if (await nomesDasUnidades(sigla)) return true;
  return false;
}

async function opcoesDeOcupacao(linhas = estadoDaTela.dados) {
  const doResultado = linhas ? [...new Set(linhas.map((l) => String(l["Ocupação"] || "").trim()).filter(Boolean))].sort(cmpTexto) : [];
  const conhecidas = await ocupacoesConhecidas().catch(() => []);
  const opcoes = [], vistas = new Set();
  for (const item of [...doResultado, ...conhecidas, ...TERMOS_SUGERIDOS]) {
    const marca = semAcento(item);
    if (marca && !vistas.has(marca)) { vistas.add(marca); opcoes.push(item); }
  }
  return opcoes;
}

function colunasNaoVazias(linhas, colunas, manter = []) {
  return colunas.filter((c) => manter.includes(c) || linhas.some((l) => l[c] != null && l[c] !== "" && l[c] !== 0 && l[c] !== "0"));
}

// -----------------------------------------------------------------------------
// Busca na foto do DATASUS (sem proxy)
// -----------------------------------------------------------------------------

async function buscarNaFoto(o, prog) {
  const indice = await indiceCnes();
  const tabela = await tabelaCbo();
  const linhas = [], avisos = [], semFoto = new Set();
  let feitos = 0;
  for (const codigo of o.codigos) {
    const sigla = SIGLAS_UF[codigo.slice(0, 2)];
    if (!indice.estados[sigla]) { semFoto.add(sigla); continue; }
    prog.avancar(feitos / o.codigos.length, `Lendo ${o.mun.porCodigo.get(codigo)?.nome || codigo}...`);
    const d = await municipioDaFoto(codigo);
    const nomes = await nomesDasUnidades(sigla);
    const porCnes = new Map(((nomes && nomes[codigo]) || []).map((n) => [n[0], n]));
    const nomesPrc = await nomesNaFoto(codigo);
    const m = o.mun.porCodigo.get(codigo);
    const km = o.distancias[codigo];
    for (let i = 0; i < d.vinculos.length; i += 3) {
      const [nome, cns, registro] = d.pessoas[d.vinculos[i]];
      const [cnes] = d.unidades[d.vinculos[i + 1]];
      const c = d.cbos[d.vinculos[i + 2]];
      const n = porCnes.get(cnes);
      const linha = { "Estado": sigla, "Município": m ? m.nome : codigo };
      if (km != null) linha["Distância (km)"] = Math.round(km);
      Object.assign(linha, {
        "Estabelecimento": n ? n[1] : nomesPrc.get(cnes) || `CNES ${cnes}`,
        "Natureza": n ? NATUREZAS[n[2]] || "" : "",
        "CNES": cnes, "Nome": nome, "CNS": cns, "CRM": registro, "CBO": c, "Ocupação": descreverCbo(c, tabela),
        "Ficha CNES": `https://cnes2.datasus.gov.br/Exibe_Ficha_Estabelecimento.asp?VCo_Unidade=${codigo}${cnes}`,
        _natCodigo: n ? String(n[2]) : "",
      });
      linhas.push(linha);
    }
    feitos++;
    await new Promise((ok) => setTimeout(ok, 0));
  }
  if (semFoto.size) avisos.push(`O site ainda não tem o CNES de ${emLista([...semFoto].sort())}: essas cidades ficaram de fora. Com o proxy do CNES nas configurações, a busca é feita ao vivo.`);
  return { linhas, avisos };
}

// -----------------------------------------------------------------------------
// Busca ao vivo (com o proxy) — a mesma da ferramenta em Python
// -----------------------------------------------------------------------------

async function buscarAoVivo(o, naturezas, prog) {
  prog.avancar(0, `Procurando estabelecimentos em ${o.codigos.length} cidade(s)...`);
  const estabs = [];
  await emParalelo(o.codigos, 8, async (codigo) => {
    for (const e of await estabelecimentosAoVivo(codigo, naturezas)) estabs.push(e);
  });
  if (!estabs.length) return { linhas: [], avisos: ["Nenhum estabelecimento encontrado para o(s) município(s) e natureza(s) selecionados."] };
  const linhas = [];
  await emParalelo(estabs, 8, async (est) => {
    const profissionais = await profissionaisDaUnidade(est.id).catch(() => []);
    if (!profissionais.length) return;
    const det = (await fichaDaUnidade(est.id).catch(() => null)) || {};
    const km = o.distancias[est._cod_municipio];
    const cab = { "Estado": est.uf || "", "Município": est.noMunicipio || "" };
    if (km != null) cab["Distância (km)"] = Math.round(km);
    Object.assign(cab, {
      "Estabelecimento": est.noFantasia || "", "Natureza": est._natureza || "", "Tipo de Unidade": String(det.dsTpUnidade || "").trim(),
      "CNES": est.cnes || "", "Bairro": String(det.bairro || "").trim(),
      "Endereço": [String(det.noLogradouro || "").trim(), String(det.nuEndereco || "").trim()].filter(Boolean).join(", "),
    });
    for (const p of profissionais) {
      let vinculo = p.vinculoBruto;
      if (p.subVinculo && !SUBVINCULOS_SEM_NOVIDADE.has(p.subVinculo)) vinculo = vinculo ? `${vinculo} (${p.subVinculo})` : p.subVinculo;
      const divisao = [[p.chHosp, "hospitalar"], [p.chAmb, "ambulatorial"], [p.chOutros, "outras"]].filter(([hh]) => hh).map(([hh, t]) => `${hh}h ${t}`).join(" · ");
      linhas.push({ ...cab, "Nome": p.nome, "CNS": p.cns, "CRM": "", "CBO": p.cbo, "Ocupação": p.ocupacao, "Horas por semana": p.horas,
        "Divisão das horas": divisao, "Contratação": p.vinculacao, "Vínculo": vinculo, "Atende SUS": SIM_NAO[p.sus] || "", _cns_master: p.cnsMaster });
    }
  }, (feitos, total) => prog.avancar(feitos / total, `Consultando estabelecimentos... ${feitos}/${total}`));
  // o CRM vem da foto do DATASUS (pelo CNS), sem fazer a busca esperar
  prog.texto("Procurando o CRM dos médicos...");
  const crm = new Map();
  for (const codigo of o.codigos) {
    const d = await municipioDaFoto(codigo).catch(() => null);
    if (d) for (const [, cns, registro] of d.pessoas) if (cns && registro && !crm.has(cns)) crm.set(cns, registro);
  }
  for (const l of linhas) { l["CRM"] = crm.get(l["CNS"]) || crm.get(l._cns_master) || ""; delete l._cns_master; }
  return { linhas, avisos: [] };
}

// -----------------------------------------------------------------------------
// Visão por profissional (app.visao_por_profissional + banco.com_o_nosso_sistema)
// -----------------------------------------------------------------------------

function visaoPorProfissional(df, vivo) {
  if (!df.length) return { lista: [], colunas: [] };
  const pessoas = new Map();
  for (const l of df) {
    const chave = String(l["CNS"] || "").trim() || "NOME:" + semAcento(l["Nome"]).trim();
    const unidade = `${String(l["Estabelecimento"] || "").trim()} (${String(l["Município"] || "").trim()})`;
    let p = pessoas.get(chave);
    if (!p) pessoas.set(chave, (p = { nome: l["Nome"], cns: l["CNS"], linhas: [], horas: new Map() }));
    p.linhas.push(l);
    p.horas.set(unidade, (p.horas.get(unidade) || 0) + (Number(l["Horas por semana"]) || 0));
  }
  const temDist = df.some((l) => l["Distância (km)"] != null);
  let lista = [];
  for (const p of pessoas.values()) {
    const unidades = [...p.horas.entries()].sort((a, b) => cmpTexto(a[0], b[0]));
    let principal = unidades[0][0], maior = -1;
    for (const [u, hh] of p.horas) if (hh > maior) { maior = hh; principal = u; }
    const linha = {
      "Nome": p.nome,
      "Ocupações": juntar(p.linhas.map((l) => l["Ocupação"])),
      "Nº de unidades": p.horas.size,
      "Horas por semana (total)": [...p.horas.values()].reduce((a, b) => a + b, 0),
      [vivo ? "Unidades e horas" : "Unidades"]: unidades.map(([u, hh]) => (hh ? `${u}: ${hh}h` : u)).join(" | "),
      "Contratação": juntar(p.linhas.map((l) => l["Contratação"])),
      "Vínculos": juntar(p.linhas.map((l) => l["Vínculo"])),
      "CRM": juntar(p.linhas.map((l) => l["CRM"])),
      "Municípios": juntar(p.linhas.map((l) => l["Município"])),
      "Naturezas": juntar(p.linhas.map((l) => l["Natureza"])),
      "CNS": p.cns,
      _unidade: principal,
    };
    if (temDist) linha["Distância mínima (km)"] = Math.min(...p.linhas.map((l) => (l["Distância (km)"] == null ? Infinity : l["Distância (km)"])));
    lista.push(linha);
  }
  lista = ordenarPor(lista, [[(l) => l["Nº de unidades"], false], [(l) => l["Nome"], true]]);
  let colunas = ["Nome", "Ocupações", "Nº de unidades", "Horas por semana (total)", vivo ? "Unidades e horas" : "Unidades", "Contratação", "Vínculos", "CRM", ...(temDist ? ["Distância mínima (km)"] : []), "Municípios", "Naturezas", "CNS"];
  if (!vivo) colunas = colunas.filter((c) => c !== "Horas por semana (total)");
  const junto = comONossoSistema(lista, colunas, ctx.banco);
  const ordenadas = [...ORDEM_POR_PROFISSIONAL.filter((c) => junto.colunas.includes(c)), ...junto.colunas.filter((c) => !ORDEM_POR_PROFISSIONAL.includes(c))];
  const cols = colunasNaoVazias(junto.lista, ordenadas, ["Nome", "Nº de unidades", "No nosso sistema"]);
  if (!ctx.banco) return { lista: junto.lista, colunas: cols.filter((c) => !["No nosso sistema", "Telefone", "Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão", "Ativo no cadastro"].includes(c)) };
  return { lista: junto.lista, colunas: cols };
}
