// =============================================================================
//  DADOS — o que o site lê da pasta dados/ e o que fica guardado no navegador
// =============================================================================
//  Tudo é lido na hora em que a tela precisa e fica na memória enquanto a
//  página estiver aberta. Os arquivos .json.gz são abertos aqui mesmo
//  (DecompressionStream), sem depender de o servidor comprimir.

import { gunzip } from "./cripto.js";
import { norm, SIGLAS_UF, CODIGO_DA_SIGLA, cmpTexto, distanciaKm } from "./util.js";

const promessas = new Map();

async function buscar(caminho) {
  let ultimoErro;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const r = await fetch(caminho, { cache: "default" });
      if (r.status === 404) { const e = new Error(`não encontrado: ${caminho}`); e.naoExiste = true; throw e; }
      if (!r.ok) throw new Error(`${r.status} ao ler ${caminho}`);
      return new Uint8Array(await r.arrayBuffer());
    } catch (erro) {
      ultimoErro = erro;
      if (erro.naoExiste) throw erro;
      await new Promise((ok) => setTimeout(ok, 600 * (tentativa + 1)));
    }
  }
  throw ultimoErro;
}

/** Lê um JSON da pasta do site (comprimido ou não), uma vez só. */
export function lerJson(caminho) {
  if (!promessas.has(caminho)) {
    const p = (async () => {
      let bytes = await buscar(caminho);
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
      return JSON.parse(new TextDecoder().decode(bytes));
    })();
    p.catch(() => promessas.delete(caminho));        // erro não fica guardado
    promessas.set(caminho, p);
  }
  return promessas.get(caminho);
}

export function esquecer(prefixo) {
  for (const k of [...promessas.keys()]) if (k.startsWith(prefixo)) promessas.delete(k);
}

// -----------------------------------------------------------------------------
// Municípios e coordenadas (o raio)
// -----------------------------------------------------------------------------

let municipiosProntos = null;

/** {porCodigo: Map(cód6 -> {codigo, ibge7, nome, uf, lat, lon}), porUF: Map(sigla -> [...]), porRotulo} */
export function municipios() {
  if (!municipiosProntos) {
    municipiosProntos = lerJson("dados/municipios.json").then((linhas) => {
      const porCodigo = new Map(), porUF = new Map(), porRotulo = new Map();
      for (const [codigo, ibge7, nome, uf, lat, lon] of linhas) {
        const m = { codigo, ibge7, nome, uf, lat, lon };
        porCodigo.set(codigo, m);
        if (!porUF.has(uf)) porUF.set(uf, []);
        porUF.get(uf).push(m);
        porRotulo.set(norm(`${nome}/${uf}`), codigo);
      }
      for (const lista of porUF.values()) lista.sort((a, b) => cmpTexto(norm(a.nome), norm(b.nome)));
      return { porCodigo, porUF, porRotulo, rotulos: linhas.map(([, , nome, uf]) => `${nome}/${uf}`).sort((a, b) => cmpTexto(norm(a), norm(b))) };
    });
  }
  return municipiosProntos;
}

/** 'Duque de Caxias/RJ' -> '330170' */
export async function codigoDoMunicipio(cidade) {
  const m = await municipios();
  return m.porRotulo.get(norm(cidade)) || null;
}

/** As vizinhas dentro do raio: [[código, nome, uf, km]], da mais perto para a mais longe. */
export function cidadesNoRaio(codigosBase, raioKm, mun) {
  const base = codigosBase.map((c) => mun.porCodigo.get(c)).filter(Boolean);
  if (!base.length) return [];
  const escolhidas = new Set(codigosBase);
  const vizinhas = [];
  for (const [codigo, info] of mun.porCodigo) {
    if (escolhidas.has(codigo)) continue;
    let menor = Infinity;
    for (const b of base) menor = Math.min(menor, distanciaKm(b.lat, b.lon, info.lat, info.lon));
    if (menor <= raioKm) vizinhas.push([codigo, info.nome, info.uf, menor]);
  }
  return vizinhas.sort((a, b) => a[3] - b[3]);
}

// -----------------------------------------------------------------------------
// Ocupações (CBO) e mapas
// -----------------------------------------------------------------------------

export const cbo = () => lerJson("dados/cbo.json");
export const ocupacoesConhecidas = () => lerJson("dados/ocupacoes.json");

export function eMedico(c) {
  return /^(225|2231)/.test(String(c ?? "").trim().toUpperCase());
}

export function descreverCbo(c, tabela) {
  c = String(c ?? "").trim();
  if (tabela[c]) return tabela[c];
  return eMedico(c) ? `MÉDICO (CBO ${c})` : `CBO ${c}`;
}

const mapasProntos = new Map();

/** Contornos do Brasil ('brasil') ou de um estado: o arquivo do site ou, para
 *  os estados que não vêm com ele, a malha do IBGE (uma vez por visita). */
export function mapa(codigo) {
  if (!mapasProntos.has(codigo)) {
    const p = contornos(codigo);
    p.catch(() => mapasProntos.delete(codigo));
    mapasProntos.set(codigo, p);
  }
  return mapasProntos.get(codigo);
}

async function contornos(codigo) {
  try {
    return await lerJson(`dados/mapas/${codigo}.json`);
  } catch (erro) {
    if (!erro.naoExiste) throw erro;
  }
  const grande = ["29", "31", "35", "41", "42", "43"].includes(codigo);
  const url = codigo === "brasil"
    ? "https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=UF"
    : `https://servicodados.ibge.gov.br/api/v3/malhas/estados/${codigo}?formato=application/vnd.geo+json&qualidade=${grande ? "minima" : "intermediaria"}&intrarregiao=municipio`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`o IBGE respondeu ${r.status}`);
  const geo = await r.json();
  return geo.features.map((f) => ({ c: f.properties.codarea, t: f.geometry.type[0], g: f.geometry.coordinates }));
}

// -----------------------------------------------------------------------------
// CNES (a foto do DATASUS que vai junto com o site)
// -----------------------------------------------------------------------------

let indicePromessa = null;

/** {estados: {sigla: {codigo, competencia, municipios, medicos, ...}}}: os da
 *  pasta dados/cnes e os que este navegador já trouxe do DATASUS pelo proxy
 *  (marcados com sobDemanda; ver pf.js). */
export function indiceCnes() {
  if (!indicePromessa) indicePromessa = lerJson("dados/cnes/index.json").catch(() => ({ estados: {} }));
  return indicePromessa;
}

export async function estadoTemFoto(sigla) {
  return Boolean((await indiceCnes()).estados[sigla]);
}

// --- estados trazidos do DATASUS pelo navegador (pf.js) ---
const sobDemanda = new Map();          // sigla -> {carregar, pacote}

/** Põe um estado baixado no índice; 'carregar' abre o pacote quando alguma
 *  tela precisar ({resumo, municipios, cnpj}). A foto que vem com o site
 *  tem preferência. */
export async function registrarEstadoSobDemanda(sigla, info, carregar) {
  const indice = await indiceCnes();
  const atual = indice.estados[sigla];
  if (atual && !atual.sobDemanda) return false;
  sobDemanda.set(sigla, { carregar, pacote: null });
  indice.estados[sigla] = { ...info, sobDemanda: true };
  return true;
}

async function pacoteSobDemanda(sigla) {
  const registro = sobDemanda.get(sigla);
  if (!registro) throw new Error(`a foto de ${sigla} não está neste navegador`);
  if (!registro.pacote) {
    registro.pacote = registro.carregar();
    registro.pacote.catch(() => { registro.pacote = null; });
  }
  return registro.pacote;
}

async function eSobDemanda(sigla) {
  const info = (await indiceCnes()).estados[sigla];
  return Boolean(info && info.sobDemanda);
}

export async function resumoDoEstado(sigla) {
  if (await eSobDemanda(sigla)) return (await pacoteSobDemanda(sigla)).resumo;
  return lerJson(`dados/cnes/${sigla}/resumo.json.gz`);
}

export async function cnpjsDoEstado(sigla) {
  if (await eSobDemanda(sigla)) return (await pacoteSobDemanda(sigla)).cnpj;
  return lerJson(`dados/cnes/${sigla}/cnpj.json.gz`);
}

/** Nomes das unidades (opcional: só existe depois de rodar o script com --nomes). */
export async function nomesDasUnidades(sigla) {
  const info = (await indiceCnes()).estados[sigla];
  if (!info || !info.nomes) return null;
  try { return await lerJson(`dados/cnes/${sigla}/unidades.json.gz`); } catch { return null; }
}

/** Um município da foto, já com os índices que as telas usam. */
export async function municipioDaFoto(codigo) {
  const sigla = SIGLAS_UF[codigo.slice(0, 2)];
  if (!(await estadoTemFoto(sigla))) return null;
  const vazio = () => ({ codigo, sigla, pessoas: [], unidades: [], cbos: [], vinculos: [] });
  let d;
  if (await eSobDemanda(sigla)) {
    d = (await pacoteSobDemanda(sigla)).municipios[codigo];
    if (!d) return vazio();
  } else {
    try { d = await lerJson(`dados/cnes/${sigla}/${codigo}.json.gz`); } catch (erro) {
      if (erro.naoExiste) return vazio();
      throw erro;
    }
  }
  if (!d._pronto) {
    d._pronto = true;
    d.codigo = codigo; d.sigla = sigla;
    d.pessoas = d.p; d.unidades = d.u; d.cbos = d.c; d.vinculos = d.v;
  }
  return d;
}

export { SIGLAS_UF, CODIGO_DA_SIGLA };

// -----------------------------------------------------------------------------
// Preferências guardadas no navegador
// -----------------------------------------------------------------------------

const CHAVE_PREFS = "prospeccao-cnes:prefs";

export const prefs = {
  _dados: null,
  _ler() {
    if (!this._dados) {
      try { this._dados = JSON.parse(localStorage.getItem(CHAVE_PREFS) || "{}"); } catch { this._dados = {}; }
    }
    return this._dados;
  },
  get(chave, padrao = null) { const v = this._ler()[chave]; return v === undefined ? padrao : v; },
  set(chave, valor) {
    const d = this._ler();
    if (valor === undefined || valor === null) delete d[chave]; else d[chave] = valor;
    try { localStorage.setItem(CHAVE_PREFS, JSON.stringify(d)); } catch { /* navegador sem espaço */ }
  },
};
