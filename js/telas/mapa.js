// =============================================================================
//  TELA DO MAPA — onde estão os médicos, por estado e por município
// =============================================================================
//  app.tela_mapa: o Brasil à esquerda; clicando num estado, o mapa dele à
//  direita, num azul mais escuro onde há mais médicos; clicando no
//  município, a lista dos médicos de lá. Com um raio, a lista junta as
//  cidades em volta (até de estados vizinhos) e o raio pulsa no mapa.

import { h, limpar, numero, norm, cmpTexto, NOME_DO_ESTADO, SIGLAS_UF, emLista, CODIGO_DA_SIGLA } from "../util.js";
import { cartao, secao, legenda, aviso, colunas, carregando, Selecao, Deslizante, Progresso } from "../ui.js";
import { medicosDoMunicipio, SITUACOES } from "../banco.js";
import { ctx } from "../contexto.js";
import { municipios, cidadesNoRaio, indiceCnes, resumoDoEstado, mapa as contornos, municipioDaFoto, cbo as tabelaCbo, descreverCbo, eMedico, nomesDasUnidades } from "../dados.js";
import { aoVivo, unidadesDoMunicipio } from "../cnes.js";
import { mapaDoBrasil, mapaDoEstado } from "../mapa.js";
import { prepararEstado, podeBaixar } from "../pf.js";
import { botoesDeBaixar, copiarParaWhatsapp, legendaDaBase, filtroDeGrupo, tabela } from "./comum.js";
import { nomesNaFoto } from "./unidade.js";

export const subtitulo = "Onde estão os médicos: o Brasil por estado e cada estado por município, num azul mais escuro onde há mais médicos no CNES. Clicando no município, aparecem os nomes, com o que o nosso sistema sabe de cada um.";

const FRASES_SITUACAO = { [SITUACOES[0]]: "já fizeram plantão com a PRC", [SITUACOES[1]]: "estão no cadastro, sem plantão", [SITUACOES[2]]: "estão fora do nosso cadastro" };
const ESTADOS_EM_ORDEM = Object.keys(NOME_DO_ESTADO).sort((a, b) => cmpTexto(norm(NOME_DO_ESTADO[a]), norm(NOME_DO_ESTADO[b])));

export async function desenhar(raiz) {
  limpar(raiz);
  const indice = await indiceCnes();
  const temDados = new Set(Object.values(indice.estados).map((e) => e.codigo));
  const mun = await municipios();
  let uf = ctx.lembrar("mapa_uf");
  let municipio = ctx.lembrar("mapa_mun");
  let cbo = ctx.lembrar("mapa_cbo", "");
  let raio = ctx.lembrar("mapa_raio", 0);

  const colBrasil = h("div"), colEstado = h("div"), lista = h("div");
  raiz.append(cartao(
    ...secao("Onde estão os médicos", "Clique num estado para abrir o mapa dele: quanto mais escuro o azul, mais médicos no município. Clique no município para ver os nomes."),
    colunas("mapa", colBrasil, colEstado),
  ), lista);

  async function desenharBrasil() {
    limpar(colBrasil);
    try {
      const feicoes = await contornos("brasil");
      colBrasil.append(mapaDoBrasil(feicoes, { escolhido: uf, nomes: NOME_DO_ESTADO, temDados, aoClicar: escolherEstado }));
    } catch {
      colBrasil.append(legenda("O mapa do Brasil não carregou agora. Escolha o estado na caixa."));
    }
    const baixa = podeBaixar();
    colBrasil.append(h("div", { style: { marginTop: "12px" } }, Selecao({ rotulo: "Estado", opcoes: ESTADOS_EM_ORDEM, valor: uf, formatar: (c) => NOME_DO_ESTADO[c] + (temDados.has(c) ? "" : baixa ? " (vem do DATASUS)" : " (sem dados)"), placeholder: "Clique no mapa ou escolha aqui", aoMudar: escolherEstado }).el));
    const noSite = Object.keys(indice.estados).filter((s) => !indice.estados[s].sobDemanda).sort();
    const trazidos = Object.keys(indice.estados).filter((s) => indice.estados[s].sobDemanda).sort();
    colBrasil.append(legenda(`Estados com a foto do CNES no site: ${emLista(noSite)}.` +
      (trazidos.length ? ` Já trazidos do DATASUS neste navegador: ${emLista(trazidos)}.` : "") +
      (baixa ? " Os outros, mais claros, vêm do DATASUS pelo proxy quando você clica neles (só no primeiro acesso de cada mês)."
        : " Os outros aparecem mais claros: com o proxy do CNES ligado na engrenagem, o site os traz do DATASUS.")));
  }

  function escolherEstado(codigo) {
    if (codigo === uf) return;
    uf = codigo; municipio = null;
    ctx.guardar("mapa_uf", uf); ctx.guardar("mapa_mun", null);
    desenharBrasil(); desenharEstado(); limpar(lista);
  }

  let rodada = 0;
  async function desenharEstado() {
    const minha = ++rodada;
    limpar(colEstado);
    if (!uf) { colEstado.append(legenda("Clique num estado no mapa do Brasil, ou escolha na caixa embaixo dele.")); return; }
    const sigla = SIGLAS_UF[uf];
    if (!temDados.has(uf)) {
      if (!podeBaixar()) {
        colEstado.append(aviso("info", `${NOME_DO_ESTADO[uf]}: a foto do CNES deste estado não vem com o site.`,
          "Com o proxy do CNES (Cloudflare) ligado na engrenagem, o site traz o arquivo do DATASUS na hora — só no primeiro acesso de cada mês."));
        return;
      }
      const prog = Progresso();
      colEstado.append(legenda(`${NOME_DO_ESTADO[uf]}: a foto do CNES deste estado não vem com o site. Trazendo do DATASUS pelo proxy (só no primeiro acesso de cada mês; depois fica guardada neste navegador).`), prog.el);
      prog.avancar(0, "Começando...");
      try {
        await prepararEstado(sigla, (f, t) => { if (minha === rodada) prog.avancar(f, t); });
      } catch (e) {
        if (minha === rodada) limpar(colEstado).append(aviso("erro", `Não consegui trazer ${NOME_DO_ESTADO[uf]} do DATASUS (${e.message}).`, "Tente de novo daqui a pouco: o FTP do DATASUS às vezes sai do ar."));
        return;
      }
      temDados.add(uf);
      desenharBrasil();
      if (minha !== rodada) return;
      limpar(colEstado);
    }
    colEstado.append(carregando(`Abrindo o CNES de ${NOME_DO_ESTADO[uf]}...`));
    let resumo, feicoes;
    try { [resumo, feicoes] = await Promise.all([resumoDoEstado(sigla), contornos(uf)]); } catch (e) {
      if (minha === rodada) limpar(colEstado).append(aviso("erro", `Não consegui abrir o mapa de ${NOME_DO_ESTADO[uf]} (${e.message}).`));
      return;
    }
    if (minha !== rodada) return;
    limpar(colEstado);
    const especialidades = resumo.cbos;
    const opcoes = ["", ...Object.keys(especialidades).sort((a, b) => cmpTexto(especialidades[a][0], especialidades[b][0]))];
    if (!opcoes.includes(cbo)) cbo = "";
    const contagem = {};
    for (const [m, [total, porCbo]] of Object.entries(resumo.mun)) contagem[m] = cbo ? porCbo[cbo] || 0 : total;
    const nomes = {};
    const codigos = (mun.porUF.get(sigla) || []).map((m) => { nomes[m.codigo] = m.nome; return m.codigo; });
    if (!codigos.includes(municipio)) municipio = null;
    const sede = municipio ? mun.porCodigo.get(municipio) : null;
    const raioAtivo = sede ? raio : 0;
    const cidades = municipio ? cidadesDoRaio(municipio, nomes[municipio], raioAtivo, sigla, mun) : [];
    const desenho = mapaDoEstado(feicoes, {
      contagem, nomes, escolhido: municipio,
      radar: raioAtivo ? [sede.lon, sede.lat, raioAtivo] : null,
      noRaio: new Set(cidades.map((c) => c[0])),
      aoClicar: (c) => { municipio = c; ctx.guardar("mapa_mun", c); desenharEstado(); },
    });
    colEstado.append(
      Selecao({ rotulo: "Especialidade", opcoes, valor: cbo, formatar: (c) => (c ? especialidades[c][0] : "Todos os médicos"),
        ajuda: "Pelo CBO cadastrado no CNES. O mapa e a lista passam a contar só essa especialidade.",
        aoMudar: (v) => { cbo = v; ctx.guardar("mapa_cbo", v); desenharEstado(); } }).el,
      desenho,
      Selecao({ rotulo: "Município", opcoes: codigos, valor: municipio, formatar: (c) => nomes[c], placeholder: "Clique no mapa ou digite o nome",
        aoMudar: (v) => { municipio = v; ctx.guardar("mapa_mun", v); desenharEstado(); } }).el,
      Deslizante({ rotulo: "Raio em volta da cidade (km) — 0 = só a cidade escolhida", min: 0, max: 200, passo: 5, valor: raio, desabilitado: !sede, formatar: (v) => `${v} km`,
        ajuda: "Distância em linha reta entre as sedes dos municípios, como nas outras telas. O raio pulsa no mapa em volta da cidade e a lista passa a trazer também as cidades dentro dele, inclusive as de estados vizinhos.",
        aoMudar: (v) => { raio = v; ctx.guardar("mapa_raio", v); desenharEstado(); } }).el,
    );
    if (raioAtivo) colEstado.append(legenda(resumoDoRaio(raioAtivo, cidades, uf, temDados)));
    const total = cbo ? `${numero(especialidades[cbo][1])} cadastrados como ${especialidades[cbo][0]}` : `${numero(resumo.total)} médicos`;
    const trazido = indice.estados[sigla] && indice.estados[sigla].sobDemanda ? " Trazido do DATASUS pelo proxy e guardado neste navegador." : "";
    colEstado.append(legenda(`${NOME_DO_ESTADO[uf]}: ${total} no CNES, competência ${resumo.competencia} (DATASUS). Cada médico conta uma vez em cada município onde está cadastrado. Passe o mouse no mapa para ver o nome do município.${trazido}`));
    if (municipio) mostrarMedicos(lista, { uf, municipio, nome: nomes[municipio], cbo, especialidade: cbo ? especialidades[cbo][0] : "", raio: raioAtivo, cidades, temDados, indice });
    else limpar(lista);
  }

  await desenharBrasil();
  await desenharEstado();
}

/** A escolhida e as cidades a até 'raio' km dela: [[código, nome, km]]. */
function cidadesDoRaio(municipio, nome, raio, sigla, mun) {
  const cidades = [[municipio, nome, 0]];
  if (raio > 0) for (const [codigo, vizinha, uf, km] of cidadesNoRaio([municipio], raio, mun)) cidades.push([codigo, uf === sigla ? vizinha : `${vizinha}/${uf}`, Math.round(km * 10) / 10]);
  return cidades;
}

function resumoDoRaio(raio, cidades, uf, temDados) {
  const vizinhas = cidades.length - 1;
  if (!vizinhas) return `Raio de ${raio} km: nenhuma outra cidade tem a sede dentro dele.`;
  let texto = `Raio de ${raio} km: ${cidades[0][1]} e mais ${vizinhas} cidade${vizinhas > 1 ? "s" : ""} entram na lista`;
  const fora = cidades.filter(([c]) => c.slice(0, 2) !== uf).map(([c]) => c.slice(0, 2));
  if (fora.length) {
    const estados = [...new Set(fora)];
    texto += ` (${fora.length} em ${emLista(estados.map((u) => SIGLAS_UF[u]))}, fora deste mapa)`;
    const semFoto = estados.filter((u) => !temDados.has(u));
    if (semFoto.length) texto += `. ${emLista(semFoto.map((u) => SIGLAS_UF[u]))} ainda não ${semFoto.length > 1 ? "estão" : "está"} neste navegador: as cidades de lá ficam fora da lista` + (podeBaixar() ? " (abra o estado no mapa uma vez para trazê-lo do DATASUS)" : "");
  }
  return texto + ".";
}

let rodadaLista = 0;
async function mostrarMedicos(raiz, { uf, municipio, nome, cbo, especialidade, raio, cidades, temDados, indice }) {
  const minha = ++rodadaLista;
  const varias = cidades.length > 1;
  limpar(raiz).append(cartao(carregando(varias ? `Montando a lista das ${cidades.length} cidades do raio...` : "Montando a lista de médicos...")));
  const tabelaC = await tabelaCbo();
  const validas = cidades.filter(([c]) => temDados.has(c.slice(0, 2)));
  const linhas = [];
  const vivo = aoVivo();
  for (const [codigo, nomeCidade, km] of validas) {
    const d = await municipioDaFoto(codigo);
    if (!d) continue;
    let nomesUnidades = new Map();
    if (vivo) {
      try { for (const e of await unidadesDoMunicipio(codigo, { comConsultorios: true })) nomesUnidades.set(e.cnes, e.noFantasia); } catch { /* pelo código */ }
    } else {
      nomesUnidades = await nomesNaFoto(codigo);
    }
    for (let i = 0; i < d.vinculos.length; i += 3) {
      const c = d.cbos[d.vinculos[i + 2]];
      if (!eMedico(c) || (cbo && c !== cbo)) continue;
      const [nomeP, cns, registro] = d.pessoas[d.vinculos[i]];
      const [cnes] = d.unidades[d.vinculos[i + 1]];
      const linha = { pessoa: cns || "NOME:" + nomeP, nome: nomeP, ocupacao: descreverCbo(c, tabelaC), unidade: nomesUnidades.get(cnes) || `CNES ${cnes}`, crm: registro };
      if (varias) { linha.cidade = nomeCidade; linha.distancia = km; }
      linhas.push(linha);
    }
    await new Promise((ok) => setTimeout(ok, 0));
  }
  if (minha !== rodadaLista) return;
  const { lista, colunas: cols, resumo } = medicosDoMunicipio(linhas, ctx.banco);
  const colsVisiveis = ctx.banco ? cols : cols.filter((c) => !["No nosso sistema", "Telefone", "Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão", "Ativo no cadastro"].includes(c));
  const sigla = SIGLAS_UF[uf];
  const lugar = `${nome}/${sigla}` + (varias ? ` · raio de ${raio} km` : "");
  const estadosUsados = [...new Set(validas.map(([c]) => SIGLAS_UF[c.slice(0, 2)]))];
  const competencias = [...new Set(estadosUsados.map((s) => indice.estados[s].competencia))];
  const fonte = `CNES: competência ${competencias.length === 1 ? competencias[0] : emLista(estadosUsados.map((s) => `${indice.estados[s].competencia} em ${s}`))} (DATASUS).`;
  const arquivo = "medicos_" + norm(nome).toLowerCase().replace(/ /g, "_") + (varias ? `_raio_${raio}km` : "");
  const c = cartao();
  if (!lista.length) c.append(...secao(lugar, "Nenhum médico com esse filtro no CNES."));
  else {
    const filtro = cbo ? ` como ${especialidade}` : "";
    const onde = varias ? ` em ${validas.length} cidades` + (estadosUsados.length > 1 ? ` (${emLista(estadosUsados)})` : "") : "";
    const partes = ctx.banco ? Object.entries(FRASES_SITUACAO).filter(([s]) => resumo.porSituacao[s]).map(([s, f]) => `${numero(resumo.porSituacao[s])} ${f}`) : [];
    c.append(...secao(lugar, `${numero(resumo.total)} médico(s) cadastrados no CNES${filtro}${onde}` + (partes.length ? `: ${partes.join("; ")}.` : ".")));
    if (!vivo) c.append(legenda("As unidades aparecem pelo código CNES (a foto do DATASUS não traz o nome). Com o CNES ao vivo nas configurações, aparecem os nomes."));
    let mostrar = "Todos";
    const corpo = h("div");
    const filtroG = ctx.banco ? filtroDeGrupo(SITUACOES, resumo.porSituacao, resumo.total, (v) => { mostrar = v; desenharTabela(); }) : null;
    if (filtroG) c.append(filtroG.el);
    c.append(corpo);
    const desenharTabela = () => {
      const t = mostrar === "Todos" ? lista : lista.filter((l) => l["No nosso sistema"] === mostrar);
      limpar(corpo).append(
        tabela(t, colsVisiveis),
        legenda(`${numero(t.filter((l) => l._telefone).length)} de ${numero(t.length)} com telefone no nosso cadastro (pelo nome). Em cada grupo, quem está em mais unidades vem antes: costuma ser plantonista.` + (varias ? ` A distância é da cidade do médico até ${nome}, em linha reta entre as sedes.` : "")),
        botoesDeBaixar(arquivo, { excel: () => [["Médicos", t, colsVisiveis]], csv: () => [t, colsVisiveis] }),
        copiarParaWhatsapp(t),
      );
    };
    desenharTabela();
  }
  const base = legendaDaBase(fonte);
  if (base) c.append(base); else c.append(legenda(fonte));
  limpar(raiz).append(c);
}
