// =============================================================================
//  CREDENCIADOS NO PNCP — quem as prefeituras já contrataram sem disputa
// =============================================================================
//  Tradução do pncp.py. Os quatro passos são os mesmos:
//    1. processos de credenciamento (e inexigibilidade) no PNCP, pelo objeto;
//    2. quem foi credenciado: contratos do órgão e, sem contrato, resultados;
//    3. os profissionais dessas empresas no CNES (a foto que vai com o site,
//       pelo CNPJ da unidade ou da mantenedora);
//    4. o cadastro da Receita (BrasilAPI, com o minhareceita de reserva).
//  O PNCP e a BrasilAPI liberam o acesso do navegador, então isto roda aqui
//  mesmo, ao vivo. O contato da ficha do CNES só vem com o proxy do CNES.

import { normalizar, soDigitos, formatarDocumento, formatarTelefoneLivre, emParalelo, espera, juntar, ordenarPor, cmpTexto, SIGLAS_UF } from "./util.js";
import { cnpjsDoEstado, municipioDaFoto, indiceCnes, cbo as tabelaCbo, descreverCbo, eMedico } from "./dados.js";
import { aoVivo, fichaDaUnidade, URL_FICHA_CNES } from "./cnes.js";

const URL_CONSULTA = "https://pncp.gov.br/api/consulta/v1";
const URL_INTEGRACAO = "https://pncp.gov.br/api/pncp/v1";
const URL_EDITAL = (cnpj, ano, seq) => `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`;
const URL_CONTRATO = (cnpj, ano, seq) => `https://pncp.gov.br/app/contratos/${cnpj}/${ano}/${seq}`;
const URLS_RECEITA = [(c) => `https://brasilapi.com.br/api/cnpj/v1/${c}`, (c) => `https://minhareceita.org/${c}`];

export const MODALIDADES = { "Credenciamento": 12, "Inexigibilidade": 9 };
export const PALAVRAS_PADRAO = ["médico", "plantão", "plantões", "plantonista", "serviços de saúde", "profissionais de saúde", "especialidades médicas", "consultas médicas"];
export const DESCARTAR_PADRAO = ["aquisição", "medicamento", "material", "equipamento", "veículo", "locação", "software", "show", "artístic", "curso", "capacitação"];
export const PORTES = ["Até 3 profissionais", "Pessoa física", "Sem cadastro no CNES do estado", "De 4 a 20 profissionais", "Mais de 20 profissionais"];

const TAMANHO_PAGINA = 50;
const LIMITE_PAGINAS = 100;
const MAX_WORKERS = 4;
const LIMITE_RESULTADOS = 150;
const LIMITE_CONSULTAS_CNES = 300;
const LIMITE_CONSULTAS_RECEITA = 300;

// --- rede --------------------------------------------------------------------

// Esperas entre as tentativas. O PNCP oscila e, quando está sobrecarregado,
// responde erro sem a permissão de acesso do navegador (CORS): para o
// navegador isso parece "falha de rede", sem dizer o código nem quanto
// esperar. Por isso as esperas aqui são mais longas que as do Python.
const ESPERAS = [1500, 4000, 8000, 15000];

// As listas do PNCP (processos e contratos) levam de 20 a 60 segundos por
// página nos órgãos grandes. Com 40 s, metade das páginas era cortada perto
// do fim e pedida de novo; com 90 s quase todas chegam na primeira vez.
const TEMPO_LISTA = 90000;

// No máximo MAX_WORKERS consultas ao PNCP ao mesmo tempo, somando todas as
// partes da busca (o mesmo limite do Python, por ser servidor público). As
// páginas de um mesmo órgão podem ir juntas, dentro desse limite.
let pncpEmVoo = 0;
const pncpFila = [];
function pegarVaga() {
  if (pncpEmVoo < MAX_WORKERS) { pncpEmVoo++; return Promise.resolve(); }
  return new Promise((ok) => pncpFila.push(ok));
}
function soltarVaga() {
  const proximo = pncpFila.shift();
  if (proximo) proximo(); else pncpEmVoo--;
}

async function get(url, { tentativas = 5, tempo = 40000 } = {}) {
  const limitar = url.startsWith("https://pncp.gov.br/");
  let estouros = 0;
  for (let t = 0; t < tentativas; t++) {
    const ctrl = new AbortController();
    let expirou = false;
    if (limitar) await pegarVaga();
    const relogio = setTimeout(() => { expirou = true; ctrl.abort(); }, tempo);
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" }, signal: ctrl.signal });
      if (r.status === 200) {
        try { return [await r.json(), 200]; } catch { return [null, -2]; }
      }
      if (![429, 500, 502, 503, 504].includes(r.status) || t === tentativas - 1) return [null, r.status];
    } catch {
      // Duas vezes sem resposta no tempo todo: o servidor travou nessa consulta.
      if (expirou) estouros++;
      if (t === tentativas - 1 || estouros >= 2) return [null, -1];
    } finally {
      clearTimeout(relogio);
      if (limitar) soltarVaga();
    }
    await espera(ESPERAS[Math.min(t, ESPERAS.length - 1)] * (0.8 + Math.random() * 0.4));
  }
  return [null, -1];
}

const cachePncp = new Map();

function consultaUrl(caminho, params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ""));
  return `${caminho}?${q}`;
}

function ymd(d) {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

function janelas(inicio, fim, dias = null) {
  const lista = [];
  let atual = new Date(inicio);
  while (atual <= fim) {
    let final;
    if (dias) final = new Date(Math.min(fim, atual.getTime() + (dias - 1) * 86400000));
    else {
      const proximo = new Date(Date.UTC(atual.getUTCFullYear(), atual.getUTCMonth() + 1, 1));
      final = new Date(Math.min(fim, proximo.getTime() - 86400000));
    }
    lista.push([new Date(atual), final]);
    atual = new Date(final.getTime() + 86400000);
  }
  return lista;
}

/** Lê todas as páginas de uma lista do PNCP. A primeira diz quantas são; as
 *  outras vão em paralelo (dentro do limite de consultas simultâneas). Uma
 *  página que falha deixa o resultado "parcial", com o que as outras trouxeram. */
async function paginar(caminho, params) {
  for (const tamanho of [TAMANHO_PAGINA, null]) {
    const pedir = (pagina) => get(consultaUrl(caminho, tamanho ? { ...params, pagina, tamanhoPagina: tamanho } : { ...params, pagina }), { tempo: TEMPO_LISTA });
    const [dados, codigo] = await pedir(1);
    if (codigo === 204) return [[], "ok", codigo];
    if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
      if (codigo === 400 && tamanho) continue;
      return [[], "erro", codigo];
    }
    const itens = [...(dados.data || [])];
    const total = Number(dados.totalPaginas || 1);
    if (total <= 1 || !itens.length) return [itens, "ok", 200];
    const ultima = Math.min(total, LIMITE_PAGINAS);
    const outras = await emParalelo(Array.from({ length: ultima - 1 }, (_, i) => i + 2), MAX_WORKERS, pedir);
    let parcial = total > LIMITE_PAGINAS;
    for (const resposta of outras) {
      const [d, c] = Array.isArray(resposta) ? resposta : [null, -1];
      if (c === 204) continue;
      if (!d || typeof d !== "object" || Array.isArray(d)) { parcial = true; continue; }
      itens.push(...(d.data || []));
    }
    return [itens, parcial ? "parcial" : "ok", 200];
  }
  return [[], "erro", 400];
}

async function paginarPeriodo(caminho, params, inicio, fim) {
  const itens = [], situacoes = [];
  for (const [ini, fimJ] of janelas(inicio, fim, 366)) {
    const [lidos, situacao, codigo] = await paginar(caminho, { ...params, dataInicial: ymd(ini), dataFinal: ymd(fimJ) });
    if (situacao === "erro" && (codigo === 400 || codigo === 422)) {
      for (const [iniM, fimM] of janelas(ini, fimJ)) {
        const [l, s] = await paginar(caminho, { ...params, dataInicial: ymd(iniM), dataFinal: ymd(fimM) });
        itens.push(...l); situacoes.push(s);
      }
      continue;
    }
    itens.push(...lidos); situacoes.push(situacao);
  }
  if (situacoes.length && situacoes.every((s) => s === "erro")) return [itens, "erro"];
  if (situacoes.some((s) => s !== "ok")) return [itens, "parcial"];
  return [itens, "ok"];
}

// --- processos -----------------------------------------------------------------

const RE_CONTROLE = /(\d{14})-\d+-(\d+)\/(\d{4})/;

function chaveDoControle(controle) {
  const m = RE_CONTROLE.exec(String(controle ?? ""));
  return m ? `${m[1]}/${Number(m[3])}/${Number(m[2])}` : null;
}

function limpo(v) { return String(v ?? "").replace(/\s+/g, " ").trim(); }

function processo(c) {
  const orgao = c.orgaoEntidade || {}, unidade = c.unidadeOrgao || {};
  let cnpj = soDigitos(orgao.cnpj), ano = c.anoCompra, seq = c.sequencialCompra;
  if (!(cnpj && ano && seq)) {
    const m = RE_CONTROLE.exec(String(c.numeroControlePNCP ?? ""));
    if (!m) return null;
    [cnpj, seq, ano] = [m[1], m[2], m[3]];
  }
  ano = Number(ano); seq = Number(seq);
  return {
    chave: `${cnpj}/${ano}/${seq}`, orgao_cnpj: cnpj, orgao: limpo(orgao.razaoSocial),
    unidade: limpo(unidade.nomeUnidade), municipio: limpo(unidade.municipioNome), uf: limpo(unidade.ufSigla),
    ibge: soDigitos(unidade.codigoIbge), ano, sequencial: seq, numero: limpo(c.numeroCompra),
    processo: limpo(c.processo), modalidade: limpo(c.modalidadeNome), objeto: limpo(c.objetoCompra),
    complemento: limpo(c.informacaoComplementar), situacao: limpo(c.situacaoCompraNome),
    publicacao: String(c.dataPublicacaoPncp || "").slice(0, 10), valor_estimado: c.valorTotalEstimado ?? null,
    link: URL_EDITAL(cnpj, ano, seq),
  };
}

export function listaDePalavras(texto) {
  if (Array.isArray(texto)) texto = texto.join(",");
  return String(texto ?? "").split(/[,;\n]/).map(normalizar).filter(Boolean);
}

function bateObjeto(texto, palavras, descartar) {
  const t = normalizar(texto);
  if (palavras.length && !palavras.some((p) => t.includes(p))) return false;
  return !descartar.some((d) => t.includes(d));
}

async function buscarProcessos(locais, inicio, fim, modalidades, palavras, descartar, aoAvancar) {
  palavras = listaDePalavras(palavras); descartar = listaDePalavras(descartar);
  const consultas = [];
  for (const nome of modalidades) for (const [uf, ibge] of locais) {
    const p = { codigoModalidadeContratacao: MODALIDADES[nome], uf };
    if (ibge) p.codigoMunicipioIbge = ibge;
    consultas.push(p);
  }
  const municipiosPedidos = new Set(locais.map(([, ibge]) => ibge).filter(Boolean));
  const achados = new Map();
  let falhas = 0, parciais = 0, lidos = 0;
  await emParalelo(consultas, MAX_WORKERS, async (params) => {
    const chave = JSON.stringify(["processos", params, ymd(inicio), ymd(fim)]);
    let resultado = cachePncp.get(chave);
    if (!resultado) {
      resultado = await paginarPeriodo(`${URL_CONSULTA}/contratacoes/publicacao`, params, inicio, fim);
      if (resultado[1] === "ok") cachePncp.set(chave, resultado);
    }
    const [itens, situacao] = resultado;
    if (situacao === "erro") falhas++;
    if (situacao === "parcial") parciais++;
    for (const registro of itens) {
      lidos++;
      const p = processo(registro);
      if (!p) continue;
      if (municipiosPedidos.size && p.ibge && !municipiosPedidos.has(p.ibge)) continue;
      if (bateObjeto(`${p.objeto} ${p.complemento}`, palavras, descartar)) achados.set(p.chave, p);
    }
  }, (feitos, total) => aoAvancar && aoAvancar(feitos / total));
  const avisos = [];
  if (falhas) avisos.push(`${falhas} de ${consultas.length} consultas ao PNCP não responderam. O portal oscila; buscar de novo costuma completar o que faltou.`);
  if (parciais) avisos.push(`${parciais} consulta(s) trouxeram só parte dos registros (muitos resultados ou instabilidade). Reduza o período ou escolha cidades para ver tudo.`);
  const processos = [...achados.values()].sort((a, b) => cmpTexto(b.publicacao, a.publicacao));
  return { processos, avisos, lidos };
}

// --- quem foi credenciado ---------------------------------------------------------

async function credenciadosPorContrato(processos, aoAvancar) {
  const porOrgao = new Map();
  for (const p of processos) { if (!porOrgao.has(p.orgao_cnpj)) porOrgao.set(p.orgao_cnpj, []); porOrgao.get(p.orgao_cnpj).push(p); }
  const hoje = new Date();
  const chaves = new Set(processos.map((p) => p.chave));
  const achados = [];
  let comErro = 0;
  await emParalelo([...porOrgao.entries()], MAX_WORKERS, async ([cnpj, procs]) => {
    const datas = procs.map((p) => p.publicacao).filter(Boolean).map((d) => new Date(d + "T00:00:00Z"));
    const inicio = datas.length ? new Date(Math.min(...datas)) : new Date(hoje.getTime() - 365 * 86400000);
    const chave = JSON.stringify(["contratos", cnpj, ymd(inicio), ymd(hoje)]);
    let resultado = cachePncp.get(chave);
    if (!resultado) {
      resultado = await paginarPeriodo(`${URL_CONSULTA}/contratos`, { cnpjOrgao: cnpj }, inicio, hoje);
      if (resultado[1] === "ok") cachePncp.set(chave, resultado);
    }
    const [contratos, situacao] = resultado;
    if (situacao === "erro") comErro++;
    for (const c of contratos) {
      const ch = chaveDoControle(c.numeroControlePncpCompra || c.numeroControlePNCPCompra);
      const ni = soDigitos(c.niFornecedor);
      if (!chaves.has(ch) || !ni.replace(/0/g, "")) continue;
      const orgao = soDigitos((c.orgaoEntidade || {}).cnpj) || cnpj;
      const ano = c.anoContrato, seq = c.sequencialContrato;
      achados.push({
        processo: ch, ni, nome: String(c.nomeRazaoSocialFornecedor || "").trim(),
        valor: c.valorGlobal || c.valorInicial, fonte: ano && seq ? URL_CONTRATO(orgao, ano, seq) : "",
        origem: "contrato", vigencia_fim: String(c.dataVigenciaFim || "").slice(0, 10),
      });
    }
  }, (feitos, total) => aoAvancar && aoAvancar(feitos / total));
  return { achados, comErro };
}

async function credenciadosPorResultado(p) {
  const base = `${URL_INTEGRACAO}/orgaos/${p.orgao_cnpj}/compras/${p.ano}/${p.sequencial}/itens`;
  const itens = [];
  for (let pagina = 1; pagina < 5; pagina++) {
    const [dados, codigo] = await get(consultaUrl(base, { pagina, tamanhoPagina: 50 }), { tentativas: 2, tempo: 25000 });
    if (!Array.isArray(dados)) {
      if (pagina === 1) return { achados: [], respondeu: codigo === 204 || codigo === 404 };
      break;
    }
    itens.push(...dados);
    if (dados.length < 50) break;
  }
  const achados = [];
  for (const item of itens) {
    if (!item || typeof item !== "object" || !item.temResultado) continue;
    const [resultados] = await get(`${base}/${item.numeroItem}/resultados`, { tentativas: 2, tempo: 25000 });
    for (const r of Array.isArray(resultados) ? resultados : []) {
      const ni = soDigitos(r.niFornecedor);
      if (!ni.replace(/0/g, "")) continue;
      achados.push({ processo: p.chave, ni, nome: String(r.nomeRazaoSocialFornecedor || "").trim(), valor: r.valorTotalHomologado, fonte: p.link, origem: "resultado", vigencia_fim: "" });
    }
  }
  return { achados, respondeu: true };
}

// --- CNES (a foto do site) -------------------------------------------------------------

/** Linhas do CNES ligadas aos CNPJs: as da própria unidade da empresa e as das
 *  unidades que ela mantém (pncp.vinculos_dos_cnpjs). */
async function vinculosDosCnpjs(ufs, cnpjs, avisos, aoAvancar) {
  cnpjs = new Set([...cnpjs].filter((c) => c.length === 14 && c.replace(/0/g, "")));
  const indice = await indiceCnes();
  const tabela = await tabelaCbo();
  const linhas = [], competencias = [];
  let i = 0;
  for (const uf of ufs) {
    i++;
    const info = indice.estados[uf];
    if (!info) { avisos.push(`O site ainda não tem o CNES de ${uf}. O resultado sai sem os profissionais desse estado.`); continue; }
    competencias.push(`${uf} ${info.competencia}`);
    if (!cnpjs.size) continue;
    aoAvancar && aoAvancar((i - 1) / ufs.length, `Abrindo o CNES de ${uf}...`);
    const mapa = await cnpjsDoEstado(uf);
    const municipios = new Set();
    for (const c of cnpjs) for (const m of mapa[c] || []) municipios.add(m);
    for (const codigo of municipios) {
      const d = await municipioDaFoto(codigo);
      if (!d) continue;
      const unidadesDoCnpj = new Map();          // índice da unidade -> CNPJ credenciado
      d.unidades.forEach(([, cpfCnpj, cnpjMan], u) => {
        if (cnpjs.has(cpfCnpj)) unidadesDoCnpj.set(u, cpfCnpj);
        else if (cnpjMan && cnpjs.has(cnpjMan)) unidadesDoCnpj.set(u, cnpjMan);
      });
      if (!unidadesDoCnpj.size) continue;
      for (let k = 0; k < d.vinculos.length; k += 3) {
        const u = d.vinculos[k + 1];
        if (!unidadesDoCnpj.has(u)) continue;
        const [nome, cns, registro] = d.pessoas[d.vinculos[k]];
        const [cnes, cpfCnpj] = d.unidades[u];
        const c = d.cbos[d.vinculos[k + 2]];
        linhas.push({ CPF_CNPJ: cpfCnpj, CNES: cnes, CODUFMUN: codigo, NOMEPROF: nome, CNS_PROF: cns, CBO: c, REGISTRO: registro, CNPJ_CREDENCIADO: unidadesDoCnpj.get(u), OCUPACAO: descreverCbo(c, tabela) });
      }
    }
  }
  return { linhas, competencias };
}

// --- Receita ----------------------------------------------------------------------

const cacheReceita = new Map();
let ultimaReceita = 0;

async function dadosDaReceita(cnpj) {
  cnpj = soDigitos(cnpj);
  if (cnpj.length !== 14) return {};
  if (cacheReceita.has(cnpj)) return cacheReceita.get(cnpj);
  for (const modelo of URLS_RECEITA) {
    const falta = 350 - (Date.now() - ultimaReceita);
    if (falta > 0) await espera(falta);
    ultimaReceita = Date.now();
    const [dados] = await get(modelo(cnpj), { tentativas: 2, tempo: 30000 });
    if (!dados || typeof dados !== "object" || !(dados.razao_social || dados.cnpj)) continue;
    const telefones = ["ddd_telefone_1", "ddd_telefone_2"].map((c) => formatarTelefoneLivre(dados[c]));
    const socios = (dados.qsa || []).filter((s) => s && s.nome_socio).map((s) => String(s.nome_socio).trim());
    const cidade = [String(dados.municipio || "").trim(), String(dados.uf || "").trim()].filter(Boolean).join("/");
    const r = {
      razao_social: String(dados.razao_social || "").trim(), telefone: telefones.filter(Boolean).join(" / "),
      email: String(dados.email || "").trim().toLowerCase(), socios: socios.join(" | "), socios_lista: socios,
      cidade, situacao: String(dados.descricao_situacao_cadastral || "").trim(), atividade: String(dados.cnae_fiscal_descricao || "").trim(),
    };
    cacheReceita.set(cnpj, r);
    return r;
  }
  return {};
}

function procurarContato(objeto) {
  const achado = { telefone: "", email: "", nome: "" };
  const pilha = [objeto];
  while (pilha.length) {
    const atual = pilha.pop();
    if (Array.isArray(atual)) { pilha.push(...atual); continue; }
    if (!atual || typeof atual !== "object") continue;
    for (const [campo, valor] of Object.entries(atual)) {
      if (valor && typeof valor === "object") { pilha.push(valor); continue; }
      const c = normalizar(campo).replace(/_/g, ""), texto = String(valor ?? "").trim();
      if (!texto) continue;
      if (!achado.email && c.includes("email") && texto.includes("@")) achado.email = texto.toLowerCase();
      else if (!achado.telefone && !c.includes("fax") && (c.includes("telefone") || c.includes("fone")) && soDigitos(texto).length >= 8) achado.telefone = texto;
      else if (!achado.nome && (c === "nofantasia" || c === "nomefantasia")) achado.nome = texto;
    }
  }
  return achado;
}

// --- tudo junto ------------------------------------------------------------------------

function porte(tipo, profissionais, temCnes) {
  if (tipo === "PF") return "Pessoa física";
  if (!temCnes) return "Sem cadastro no CNES do estado";
  if (profissionais <= 3) return "Até 3 profissionais";
  if (profissionais <= 20) return "De 4 a 20 profissionais";
  return "Mais de 20 profissionais";
}
const ORDEM_PORTE = { "Até 3 profissionais": 0, "Pessoa física": 1, "Sem cadastro no CNES do estado": 2, "De 4 a 20 profissionais": 3, "Mais de 20 profissionais": 4 };

/** locais = [[sigla, ibge7 ou null]]; ufsCnes = siglas a cruzar com o CNES. */
export async function buscarCredenciados({ locais, ufsCnes, meses, modalidades, palavras, descartar, consultarReceita = true, avisar, aoAvancar }) {
  const avisos = [];
  const etapa = (ini, fim, texto) => (f, t) => aoAvancar && aoAvancar(ini + (fim - ini) * f, t || texto);
  const hoje = new Date();
  const fim = new Date(Date.UTC(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()));
  const inicio = new Date(fim.getTime() - Math.trunc(meses * 30.44) * 86400000);

  const { processos, avisos: avisosP, lidos } = await buscarProcessos(locais, inicio, fim, modalidades, palavras, descartar, etapa(0, 0.30, "Procurando processos no PNCP..."));
  avisos.push(...avisosP);
  if (!processos.length) return { processos: [], credenciados: [], profissionais: [], avisos, competencia: null, lidos };

  const { achados, comErro } = await credenciadosPorContrato(processos, etapa(0.30, 0.55, "Lendo os contratos de cada órgão..."));
  if (comErro) avisos.push(`Os contratos de ${comErro} órgão(s) não puderam ser lidos agora.`);
  const comContrato = new Set(achados.map((a) => a.processo));
  const tentar = processos.filter((p) => !comContrato.has(p.chave)).slice(0, LIMITE_RESULTADOS);
  let semResposta = 0;
  if (tentar.length) {
    const passo = etapa(0.55, 0.70, "Conferindo os resultados dos itens...");
    const resultados = await emParalelo(tentar, MAX_WORKERS, credenciadosPorResultado, (f, t) => passo(f / t));
    for (const r of resultados) {
      if (!r || r.erro) { semResposta++; continue; }
      achados.push(...r.achados);
      if (!r.respondeu) semResposta++;
    }
  }
  if (semResposta) avisos.push(`Em ${semResposta} processo(s) o PNCP não devolveu os itens (é comum). Abra o link do processo para ver os documentos.`);

  const porProcesso = new Map(processos.map((p) => [p.chave, p]));
  const grupos = new Map();
  for (const a of achados) {
    if (!grupos.has(a.ni)) grupos.set(a.ni, { nome: "", processos: new Set(), cidades: new Set(), orgaos: new Set(), fontes: [], valor: 0 });
    const g = grupos.get(a.ni);
    g.nome = g.nome || a.nome;
    g.processos.add(a.processo);
    const p = porProcesso.get(a.processo);
    if (p) { g.cidades.add([p.municipio, p.uf].filter(Boolean).join("/")); g.orgaos.add(p.orgao); }
    if (a.fonte) g.fontes.push(a.fonte);
    const v = Number(a.valor || 0);
    if (!Number.isNaN(v)) g.valor += v;
  }
  const cnpjs = new Set([...grupos.keys()].filter((ni) => ni.length === 14));

  const ufs = [...new Set(ufsCnes)].sort();
  aoAvancar && aoAvancar(0.70, "Abrindo o CNES...");
  const { linhas: vinculos, competencias } = await vinculosDosCnpjs(ufs, cnpjs, avisos, (f, t) => aoAvancar && aoAvancar(0.70 + 0.08 * f, t));

  const unidades = new Map();
  for (const l of vinculos) {
    const co = `${l.CODUFMUN}${l.CNES}`;
    if (co.length !== 13) continue;
    if (!unidades.has(l.CNPJ_CREDENCIADO)) unidades.set(l.CNPJ_CREDENCIADO, []);
    const lista = unidades.get(l.CNPJ_CREDENCIADO);
    if (!lista.includes(co)) { if (l.CPF_CNPJ === l.CNPJ_CREDENCIADO) lista.unshift(co); else lista.push(co); }
  }
  const contatos = new Map();
  if (aoVivo()) {
    const consultar = [...new Set([...unidades.values()].flatMap((l) => l.slice(0, 3)))].slice(0, LIMITE_CONSULTAS_CNES);
    await emParalelo(consultar, 6, async (co) => {
      const ficha = await fichaDaUnidade(co).catch(() => null);
      contatos.set(co, procurarContato(ficha));
    }, (f, t) => aoAvancar && aoAvancar(0.78 + 0.10 * f / t, "Buscando o contato das unidades no CNES..."));
  }

  const receita = new Map();
  if (consultarReceita && cnpjs.size) {
    const lista = [...cnpjs].sort().slice(0, LIMITE_CONSULTAS_RECEITA);
    await emParalelo(lista, 3, async (c) => receita.set(c, await dadosDaReceita(c)),
      (f, t) => aoAvancar && aoAvancar(0.88 + 0.12 * f / t, "Consultando o cadastro da Receita..."));
    if (![...receita.values()].some((r) => r && Object.keys(r).length)) avisos.push("A consulta à Receita (BrasilAPI) não respondeu. Sócios e contato da Receita ficaram em branco.");
  }

  const tabelaCred = [], tabelaProf = [];
  for (const [ni, g] of grupos) {
    const tipo = ni.length === 14 ? "PJ" : "PF";
    const sub = vinculos.filter((l) => l.CNPJ_CREDENCIADO === ni);
    const pessoas = new Set(sub.map((l) => l.CNS_PROF || l.NOMEPROF));
    const medicos = sub.filter((l) => eMedico(l.CBO));
    const listaUnidades = unidades.get(ni) || [];
    const contato = listaUnidades.map((co) => contatos.get(co)).find((c) => c && (c.telefone || c.email)) || { telefone: "", email: "", nome: "" };
    const rec = receita.get(ni) || {};
    const nome = g.nome || rec.razao_social || "";
    const cidades = juntar(g.cidades);
    const pt = porte(tipo, pessoas.size, sub.length > 0);
    tabelaCred.push({
      "Credenciado": nome, "CNPJ / CPF": formatarDocumento(ni), "Porte no CNES": pt,
      "Profissionais no CNES": pessoas.size,
      "Médicos no CNES": juntar(medicos.map((l) => (l.REGISTRO ? `${l.NOMEPROF} (${l.REGISTRO})` : l.NOMEPROF)), 8),
      "Sócios (Receita)": rec.socios || "", "Telefone (CNES)": contato.telefone, "E-mail (CNES)": contato.email,
      "Telefone (Receita)": rec.telefone || "", "E-mail (Receita)": rec.email || "",
      "Credenciado em": cidades, "Órgãos": juntar(g.orgaos), "Nº de processos": g.processos.size,
      "Valor nos contratos (R$)": g.valor ? Math.round(g.valor * 100) / 100 : null,
      "Cidade da empresa (Receita)": rec.cidade || "", "Situação na Receita": rec.situacao || "",
      "Atividade principal": rec.atividade || "", "Unidades no CNES": juntar(listaUnidades.map((co) => co.slice(6))),
      "Ficha CNES": listaUnidades.length ? URL_FICHA_CNES(listaUnidades[0]) : "", "Fonte PNCP": g.fontes[0] || "",
    });
    const socios = rec.socios_lista || [];
    const sociosNorm = new Set(socios.map(normalizar));
    const fontePncp = g.fontes[0] || "";
    const temRec = Object.keys(rec).length > 0;
    const linhaProf = (pessoa, registro, ocupacao, unidade, ct, ficha, via, medico, cns = "") => ({
      "Nome": pessoa, "Registro no conselho": registro, "Ocupação": ocupacao,
      "Telefone (CNES)": ct.telefone || "", "E-mail (CNES)": ct.email || "",
      "Telefone (Receita)": rec.telefone || "", "E-mail (Receita)": rec.email || "",
      "Sócio da empresa": temRec ? (sociosNorm.has(normalizar(pessoa)) ? "Sim" : "Não") : "",
      "Credenciado (empresa)": nome, "CNPJ / CPF": formatarDocumento(ni), "Porte no CNES": pt,
      "Unidade no CNES": unidade, "CNS": cns, "Credenciado em": cidades, "Encontrado via": via,
      "Ficha CNES": ficha, "Fonte PNCP": fontePncp, _medico: medico,
    });
    for (const l of sub) {
      const co = `${l.CODUFMUN}${l.CNES}`;
      const ct = contatos.get(co) || contato;
      const unidade = [ct.nome || "", `(CNES ${l.CNES})`].filter(Boolean).join(" ");
      tabelaProf.push(linhaProf(l.NOMEPROF, l.REGISTRO, l.OCUPACAO, unidade, ct, URL_FICHA_CNES(co), "CNES", eMedico(l.CBO), l.CNS_PROF));
    }
    if (tipo === "PJ" && !sub.length) {
      const atividadeMedica = normalizar(rec.atividade || "").includes("medic");
      for (const s of socios) tabelaProf.push(linhaProf(s, "", "Sócio da empresa (Receita)", "", {}, "", "Receita (sócio)", atividadeMedica));
    } else if (tipo === "PF") {
      tabelaProf.push(linhaProf(nome, "", "Credenciado como pessoa física", "", {}, "", "PNCP (pessoa física)", true));
    }
  }

  const porProcessoCred = new Map();
  for (const a of achados) { if (!porProcessoCred.has(a.processo)) porProcessoCred.set(a.processo, new Set()); porProcessoCred.get(a.processo).add(a.ni); }
  const tabelaProc = processos.map((p) => ({
    "Município": p.municipio, "UF": p.uf, "Órgão": p.orgao, "Modalidade": p.modalidade, "Objeto": p.objeto,
    "Publicado em": p.publicacao, "Situação": p.situacao, "Valor estimado (R$)": p.valor_estimado,
    "Credenciados encontrados": (porProcessoCred.get(p.chave) || new Set()).size, "Link PNCP": p.link,
  }));

  const credenciados = ordenarPor(tabelaCred, [[(l) => l["Nº de processos"], false], [(l) => ORDEM_PORTE[l["Porte no CNES"]], true], [(l) => l["Credenciado"], true]]);
  const vistos = new Set();
  const profissionais = ordenarPor(tabelaProf.filter((l) => {
    const k = [l["CNS"], l["Nome"], l["CNPJ / CPF"], l["Ocupação"]].join("\0");
    if (vistos.has(k)) return false;
    vistos.add(k); return true;
  }), [[(l) => ORDEM_PORTE[l["Porte no CNES"]], true], [(l) => l["Credenciado (empresa)"], true], [(l) => (l["Sócio da empresa"] !== "Sim" ? 1 : 0), true], [(l) => l["Nome"], true]]);

  if (processos.length && !achados.length) avisos.push("Nenhum dos processos encontrados tem credenciado publicado no PNCP ainda. Muitas prefeituras publicam a lista só em PDF: os links da visão Por processo levam a ela.");
  return { processos: tabelaProc, credenciados, profissionais, avisos, competencia: competencias.join(", ") || null, lidos };
}

export { SIGLAS_UF };
