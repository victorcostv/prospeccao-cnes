// =============================================================================
//  CNES — de onde vêm as unidades e os profissionais
// =============================================================================
//  Dois caminhos, escolhidos sozinhos:
//
//    AO VIVO  (quando há um proxy configurado): as mesmas consultas da
//             ferramenta em Python ao portal do CNES (cnes.datasus.gov.br),
//             com nome, tipo, endereço e telefone das unidades, horas e
//             vínculo de cada profissional. O navegador não pode consultar o
//             CNES direto (o portal não libera o acesso de outros sites, o tal
//             CORS), por isso o proxy: um pedacinho de código no Cloudflare ou
//             no n8n que repassa a consulta (ver a pasta proxy/).
//
//    FOTO     (sem proxy): o arquivo mensal do DATASUS que vai junto com o
//             site, um por município. Traz quem está em cada unidade (pelo
//             código CNES), a ocupação e o CRM — sem horas, sem vínculo e,
//             por enquanto, sem o nome das unidades.

import { prefs, municipioDaFoto, nomesDasUnidades, cbo as tabelaCbo, descreverCbo, eMedico, municipios } from "./dados.js";
import { norm, SIGLAS_UF, emParalelo } from "./util.js";

export const NATUREZAS = {
  "1": "Administração Pública",
  "2": "Entidades Empresariais (hospitais e clínicas privadas)",
  "3": "Entidades sem Fins Lucrativos (OSS, filantrópicas, Santas Casas)",
  "4": "Pessoas Físicas (consultórios individuais)",
  "5": "Organizações Internacionais e outras",
};
export const NATUREZAS_CURTAS = { "1": "Pública", "2": "Privada", "3": "Sem fins lucrativos", "5": "Outras" };
export const SIM_NAO = { S: "Sim", N: "Não" };
export const URL_FICHA_CNES = (id) => `https://cnes2.datasus.gov.br/Exibe_Ficha_Estabelecimento.asp?VCo_Unidade=${id}`;

// -----------------------------------------------------------------------------
// O proxy (modo ao vivo)
// -----------------------------------------------------------------------------

export function proxyConfigurado() {
  return String(prefs.get("proxyCnes", "") || "").trim();
}

let aoVivoConfirmado = null;          // null = não testado ainda nesta visita

export function aoVivo() {
  return Boolean(proxyConfigurado()) && aoVivoConfirmado !== false;
}

/** O endereço do proxy para um caminho do CNES ('/services/...').
 *  Aceita '{caminho}' no endereço (ex.: n8n: .../webhook/cnes?caminho={caminho});
 *  sem ele, o caminho vai colado no fim (ex.: Cloudflare Worker). */
export function urlNoProxy(caminho, base = proxyConfigurado()) {
  base = base.trim();
  if (base.includes("{caminho}")) {
    const dentroDaConsulta = base.indexOf("?") >= 0 && base.indexOf("?") < base.indexOf("{caminho}");
    return base.replace("{caminho}", dentroDaConsulta ? encodeURIComponent(caminho) : caminho);
  }
  return base.replace(/\/+$/, "") + caminho;
}

async function getJson(caminho, { tentativas = 3, base } = {}) {
  let erro;
  for (let t = 0; t < tentativas; t++) {
    try {
      // Na nova tentativa, sem o cache do navegador: um erro guardado não volta.
      const r = await fetch(urlNoProxy(caminho, base), { headers: { Accept: "application/json" }, cache: t ? "reload" : "default" });
      if (r.status === 200) return await r.json();
      // 520 a 524: o Cloudflare não conseguiu falar com o CNES a tempo.
      if (![429, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(r.status)) return null;
      erro = new Error(`CNES respondeu ${r.status}`);
    } catch (e) { erro = e; }
    await new Promise((ok) => setTimeout(ok, 600 * (t + 1)));
  }
  if (erro) console.warn("[CNES]", caminho, erro.message);
  return null;
}

function extrairLista(dados) {
  if (!dados) return [];
  if (Array.isArray(dados)) return dados;
  if (typeof dados === "object") return Object.values(dados).find(Array.isArray) || [];
  return [];
}

/** Testa o proxy: devolve {ok, mensagem}. */
export async function testarProxy(base) {
  if (!base.trim()) return { ok: false, mensagem: "Sem endereço." };
  try {
    const r = await fetch(urlNoProxy("/services/municipios?estado=33", base), { headers: { Accept: "application/json" } });
    if (!r.ok) return { ok: false, mensagem: `O proxy respondeu ${r.status}.` };
    const d = await r.json();
    const n = Array.isArray(d) ? d.length : Object.keys(d || {}).length;
    if (n > 50) { aoVivoConfirmado = true; return { ok: true, mensagem: `Funcionando: o CNES devolveu ${n} municípios do RJ.` }; }
    return { ok: false, mensagem: "O proxy respondeu, mas não veio a lista do CNES." };
  } catch (e) {
    return { ok: false, mensagem: `Não consegui falar com o proxy (${e.message}). Confira o endereço e se ele libera o acesso do site (CORS).` };
  }
}

export function marcarProxyFalhou() { aoVivoConfirmado = false; }
export function reiniciarTesteDoProxy() { aoVivoConfirmado = null; }

// -----------------------------------------------------------------------------
// Unidades de um município
// -----------------------------------------------------------------------------

const cacheUnidades = new Map();

/** Todas as unidades do município, menos consultório de pessoa física
 *  (app._unidades_do_municipio). Cada uma tem id (13 dígitos), cnes,
 *  noFantasia, natJuridica, atendeSus e, na foto, _medicos, _prof e
 *  _pessoas (os nomes, para achar a nossa unidade pela equipe). */
export async function unidadesDoMunicipio(codigo, { comConsultorios = false } = {}) {
  const chave = `${aoVivo() ? "vivo" : "foto"}:${codigo}:${comConsultorios}`;
  if (!cacheUnidades.has(chave)) {
    const p = aoVivo() ? unidadesAoVivo(codigo, comConsultorios) : unidadesDaFoto(codigo);
    p.catch(() => cacheUnidades.delete(chave));
    cacheUnidades.set(chave, p);
  }
  return cacheUnidades.get(chave);
}

async function unidadesAoVivo(codigo, comConsultorios) {
  const dados = await getJson(`/services/estabelecimentos?municipio=${codigo}`);
  if (dados == null) { const e = new Error("O CNES não respondeu"); e.semResposta = true; throw e; }
  return extrairLista(dados)
    .filter((e) => e && e.id && (comConsultorios || String(e.natJuridica) !== "4"))
    .map((e) => ({ ...e, id: String(e.id), cnes: String(e.cnes || ""), noFantasia: String(e.noFantasia || "").replace(/\s+/g, " ").trim(), _cod_municipio: codigo }));
}

async function unidadesDaFoto(codigo) {
  const d = await municipioDaFoto(codigo);
  if (!d) return [];
  const mun = (await municipios()).porCodigo.get(codigo);
  const nomes = await nomesDasUnidades(d.sigla);
  const porCnes = new Map(((nomes && nomes[codigo]) || []).map((n) => [n[0], n]));
  const medicos = d.unidades.map(() => new Set());
  const pessoas = d.unidades.map(() => new Set());
  for (let i = 0; i < d.vinculos.length; i += 3) {
    const p = d.vinculos[i], u = d.vinculos[i + 1], c = d.vinculos[i + 2];
    pessoas[u].add(p);
    if (eMedico(d.cbos[c])) medicos[u].add(p);
  }
  return d.unidades.map(([cnes, cnpj, cnpjMan], i) => {
    const n = porCnes.get(cnes);
    return {
      id: codigo + cnes, cnes,
      noFantasia: n ? n[1] : "", natJuridica: n ? String(n[2] ?? "") : "", atendeSus: n ? n[3] || "" : "",
      noEmpresarial: n ? n[4] || "" : "",
      uf: d.sigla, noMunicipio: mun ? mun.nome : "", _cod_municipio: codigo,
      _cnpj: cnpj, _cnpjMan: cnpjMan,
      _medicos: medicos[i].size, _prof: pessoas[i].size,
      _pessoas: new Set([...pessoas[i]].map((p) => norm(d.pessoas[p][0]))),
      _foto: true,
    };
  }).filter((e) => e._prof > 0);
}

/** Rótulo de uma unidade: 'NOME · CNES 1234567' (ou só o código, na foto sem nomes). */
export function rotuloDaUnidade(e) {
  const nome = (e.noFantasia || e.nome || "").trim();
  return nome ? `${nome} · CNES ${e.cnes}` : `CNES ${e.cnes}`;
}

// -----------------------------------------------------------------------------
// Profissionais de uma unidade
// -----------------------------------------------------------------------------

/** Quem está cadastrado na unidade: [{nome, cbo, ocupacao, vinculo, horas,
 *  chHosp, chAmb, chOutros, cns, cnsMaster, registro, vinculacao, subVinculo, sus}]. */
export async function profissionaisDaUnidade(id) {
  if (aoVivo()) {
    const dados = await getJson(`/services/estabelecimentos-profissionais/${id}`);
    if (dados == null) { const e = new Error("O CNES não respondeu"); e.semResposta = true; throw e; }
    return extrairLista(dados).filter((p) => p && typeof p === "object").map((p) => ({
      nome: p.nome || "", cbo: p.cbo || "", ocupacao: p.dsCbo || "",
      vinculo: p.vinculo || p.vinculacao || "",
      horas: horas(p.chHosp) + horas(p.chAmb) + horas(p.chOutros),
      chHosp: horas(p.chHosp), chAmb: horas(p.chAmb), chOutros: horas(p.chOutros),
      cns: String(p.cns || ""), cnsMaster: String(p.cnsMaster || "").trim(),
      vinculacao: String(p.vinculacao || "").trim(), subVinculo: String(p.subVinculo || "").trim(),
      vinculoBruto: String(p.vinculo || "").trim(), sus: String(p.tpSusNaoSus || "").trim(), registro: "",
    }));
  }
  const codigo = id.slice(0, 6), cnes = id.slice(6);
  const d = await municipioDaFoto(codigo);
  if (!d) return [];
  const u = d.unidades.findIndex((x) => x[0] === cnes);
  if (u < 0) return [];
  const tabela = await tabelaCbo();
  const saida = [];
  for (let i = 0; i < d.vinculos.length; i += 3) {
    if (d.vinculos[i + 1] !== u) continue;
    const [nome, cns, registro] = d.pessoas[d.vinculos[i]];
    const c = d.cbos[d.vinculos[i + 2]];
    saida.push({ nome, cbo: c, ocupacao: descreverCbo(c, tabela), vinculo: "", horas: 0, cns, registro });
  }
  return saida;
}

function horas(valor) {
  const n = parseInt(parseFloat(valor || 0), 10);
  return Number.isNaN(n) ? 0 : n;
}

/** Tipo, endereço, telefone e e-mail da unidade (só ao vivo). */
export async function fichaDaUnidade(id) {
  if (!aoVivo()) return null;
  const dados = await getJson(`/services/estabelecimentos/${id}`);
  return dados && typeof dados === "object" ? dados : null;
}

export async function estabelecimentosAoVivo(codigo, naturezas) {
  const todos = [], vistos = new Set();
  for (const natureza of naturezas) {
    const lista = extrairLista(await getJson(`/services/estabelecimentos?natureza=${natureza}&municipio=${codigo}`));
    for (const e of lista) {
      const id = String(e && e.id || "");
      if (id && !vistos.has(id)) { vistos.add(id); todos.push({ ...e, id, _natureza: NATUREZAS[natureza] || natureza, _cod_municipio: codigo }); }
    }
  }
  return todos;
}

export async function fichasDasUnidades(unidades, limite = 8) {
  const fichas = new Map();
  await emParalelo(unidades, limite, async (e) => {
    const f = await fichaDaUnidade(e.id);
    if (f) fichas.set(e.id, f);
  });
  return fichas;
}

export { SIGLAS_UF };
