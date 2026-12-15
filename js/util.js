// =============================================================================
//  UTILIDADES — texto, telefone, datas, distância e montagem de HTML
// =============================================================================
//  Tradução direta das funções pequenas do banco.py, do pncp.py e do app.py.
//  Os nomes seguem os originais (norm, nome_bonito...) em camelCase.

const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e"]);

export const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
export const TURNOS = ["Dia", "Noite"];

export const UFS = {
  "RIO DE JANEIRO": "33", "MINAS GERAIS": "31", "SÃO PAULO": "35", "PARANÁ": "41",
  "RIO GRANDE DO SUL": "43", "ESPÍRITO SANTO": "32",
  "ACRE": "12", "ALAGOAS": "27", "AMAPÁ": "16", "AMAZONAS": "13", "BAHIA": "29",
  "CEARÁ": "23", "DISTRITO FEDERAL": "53", "GOIÁS": "52", "MARANHÃO": "21",
  "MATO GROSSO": "51", "MATO GROSSO DO SUL": "50", "PARÁ": "15", "PARAÍBA": "25",
  "PERNAMBUCO": "26", "PIAUÍ": "22", "RIO GRANDE DO NORTE": "24", "RONDÔNIA": "11",
  "RORAIMA": "14", "SANTA CATARINA": "42", "SERGIPE": "28", "TOCANTINS": "17",
};
export const SIGLAS_UF = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL",
  "28": "SE", "29": "BA", "31": "MG", "32": "ES", "33": "RJ", "35": "SP", "41": "PR",
  "42": "SC", "43": "RS", "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};
export const CODIGO_DA_SIGLA = Object.fromEntries(Object.entries(SIGLAS_UF).map(([c, s]) => [s, c]));
export const NOME_DO_ESTADO = Object.fromEntries(Object.entries(UFS).map(([n, c]) => [c, nomeBonito(n)]));

// --- texto -------------------------------------------------------------------

/** Maiúsculo, sem acento e com espaços simples (banco.norm). */
export function norm(texto) {
  return String(texto ?? "").toUpperCase().normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ").trim();
}

/** Minúsculo e sem acento, sem mexer nos espaços (app.sem_acento). */
export function semAcento(texto) {
  return String(texto ?? "").toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
}

/** Minúsculo, sem acento e com espaços simples (pncp.normalizar). */
export function normalizar(texto) {
  return semAcento(texto).replace(/\s+/g, " ").trim();
}

/** 'MARIA DA SILVA' -> 'Maria da Silva' */
export function nomeBonito(nome) {
  const palavras = String(nome ?? "").replace(/\s+/g, " ").trim().toLowerCase().split(" ");
  return palavras.map((p, i) => (i && PARTICULAS.has(p)) ? p : p.slice(0, 1).toUpperCase() + p.slice(1)).join(" ");
}

export function soDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

/** Os valores distintos, em ordem, com " | " (e "e mais N" passando do limite). */
export function juntar(valores, limite = null) {
  const itens = [...new Set([...valores].map((v) => String(v ?? "").trim()).filter(Boolean))].sort(cmpTexto);
  if (limite && itens.length > limite) {
    return itens.slice(0, limite).join(" | ") + ` e mais ${itens.length - limite}`;
  }
  return itens.join(" | ");
}

/** ['RJ', 'MG', 'SP'] -> 'RJ, MG e SP' */
export function emLista(itens) {
  itens = [...itens];
  if (itens.length <= 1) return itens.join("");
  return itens.slice(0, -1).join(", ") + " e " + itens[itens.length - 1];
}

/** 1234 -> '1.234' */
export function numero(n) {
  return Math.trunc(Number(n) || 0).toLocaleString("pt-BR");
}

export function plural(n, um, varios) {
  return `${numero(n)} ${n === 1 ? um : varios}`;
}

// Comparação como a do Python/pandas (pelo código de cada letra), para a
// ordem das listas sair igual à da ferramenta original.
export function cmpTexto(a, b) {
  a = String(a ?? ""); b = String(b ?? "");
  return a < b ? -1 : a > b ? 1 : 0;
}

// Comparação para a pessoa ler (tabela clicada pelo título): acento no lugar certo.
const COLLATOR = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
export function cmpLeitura(a, b) {
  return COLLATOR.compare(String(a ?? ""), String(b ?? ""));
}

// --- telefone ----------------------------------------------------------------

/** Todos os números com cara de telefone brasileiro numa célula. */
export function numerosDeTelefone(texto) {
  const achados = [];
  for (const pedaco of String(texto ?? "").split(/[/;,|]| ou | e /)) {
    let d = pedaco.replace(/\D/g, "");
    if (d.startsWith("55") && (d.length === 12 || d.length === 13)) d = d.slice(2);
    if (d.startsWith("0") && (d.length === 11 || d.length === 12)) d = d.slice(1);
    if (d.length === 10 || d.length === 11) achados.push(d);
  }
  return achados;
}

/** Prefere o celular (11 dígitos com 9 depois do DDD). */
export function melhorTelefone(texto) {
  const numeros = numerosDeTelefone(texto);
  const celulares = numeros.filter((n) => n.length === 11 && n[2] === "9");
  return (celulares.length ? celulares : numeros.length ? numeros : [""])[0];
}

export function formatarTelefone(d) {
  d = String(d ?? "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

/** Telefone vindo do CNES ou da Receita (pncp.formatar_telefone). */
export function formatarTelefoneLivre(numero) {
  const n = soDigitos(numero);
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  return String(numero ?? "").trim();
}

/** '21998765432' -> '+55 21 99876-5432': colado no WhatsApp, vira link. */
export function telefoneWhatsapp(d) {
  if (d.length === 11) return `+55 ${d.slice(0, 2)} ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `+55 ${d.slice(0, 2)} ${d.slice(2, 6)}-${d.slice(6)}`;
  return d;
}

/** CNPJ formatado; CPF aparece mascarado (só o miolo). */
export function formatarDocumento(numero) {
  const n = soDigitos(numero);
  if (n.length === 14) return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
  if (n.length === 11) return `***.${n.slice(3, 6)}.${n.slice(6, 9)}-**`;
  return n;
}

const EXCECOES_IBGE = {
  "220191": "2201919", "220198": "2201988", "520393": "5203939", "520396": "5203962",
  "220225": "2202251", "311783": "3117836", "430587": "4305871", "315213": "3152131",
  "261153": "2611533",
};

/** Código do município do CNES (6 dígitos) -> IBGE (7, com o verificador). */
export function ibge7(codigo6) {
  codigo6 = soDigitos(codigo6).slice(0, 6);
  if (EXCECOES_IBGE[codigo6]) return EXCECOES_IBGE[codigo6];
  let soma = 0;
  for (let i = 0; i < codigo6.length; i++) {
    const produto = Number(codigo6[i]) * (i % 2 === 0 ? 1 : 2);
    soma += Math.floor(produto / 10) + (produto % 10);
  }
  return codigo6 + String((10 - (soma % 10)) % 10);
}

export function registroProfissional(conselho, registro) {
  registro = String(registro ?? "").trim();
  if (!/\d/.test(registro) || !registro.replace(/0/g, "")) return "";
  if (String(conselho).trim() === "71") return `CRM ${registro}`;
  return conselho ? `Conselho ${conselho} nº ${registro}` : registro;
}

// --- datas (em dias desde 01/01/1970, para conta rápida) -----------------------

const DIA_MS = 86400000;

export function diaDeData(ano, mes, dia) {
  const ms = Date.UTC(ano, mes - 1, dia);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return Math.round(ms / DIA_MS);
}
export function diaDeIso(texto) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(texto ?? ""));
  return m ? diaDeData(+m[1], +m[2], +m[3]) : null;
}
export function isoDoDia(dia) {
  return new Date(dia * DIA_MS).toISOString().slice(0, 10);
}
export function brDoDia(dia) {
  if (dia == null || Number.isNaN(dia)) return "";
  const [a, m, d] = isoDoDia(dia).split("-");
  return `${d}/${m}/${a}`;
}
/** Segunda = 0 ... domingo = 6 (como o weekday() do Python). */
export function diaDaSemana(dia) {
  return ((dia % 7) + 7 + 3) % 7;
}
export function hoje() {
  const agora = new Date();
  return diaDeData(agora.getFullYear(), agora.getMonth() + 1, agora.getDate());
}
export function agoraTexto() {
  const a = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(a.getDate())}/${p(a.getMonth() + 1)}/${a.getFullYear()} ${p(a.getHours())}:${p(a.getMinutes())}`;
}

// --- distância -----------------------------------------------------------------

/** Distância em linha reta (Haversine), em km — a mesma conta do app.py. */
export function distanciaKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const p1 = lat1 * r, p2 = lat2 * r;
  const dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

// --- HTML ----------------------------------------------------------------------

/** h('div', {class: 'x', onclick: f}, 'texto', outroElemento) */
export function h(tag, atributos, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(atributos || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const f of filhos.flat(Infinity)) {
    if (f == null || f === false) continue;
    el.append(f instanceof Node ? f : document.createTextNode(String(f)));
  }
  return el;
}

export function esc(texto) {
  return String(texto ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function limpar(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function baixarArquivo(nome, conteudo, tipo = "application/octet-stream") {
  const blob = conteudo instanceof Blob ? conteudo : new Blob([conteudo], { type: tipo });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: nome });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

export const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Roda 'tarefa' para cada item, no máximo 'limite' ao mesmo tempo. */
export async function emParalelo(itens, limite, tarefa, aoConcluir) {
  const resultados = new Array(itens.length);
  let proximo = 0, concluidos = 0;
  async function trabalhador() {
    while (proximo < itens.length) {
      const i = proximo++;
      try { resultados[i] = await tarefa(itens[i], i); }
      catch (erro) { resultados[i] = { erro }; }
      concluidos++;
      if (aoConcluir) aoConcluir(concluidos, itens.length, i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, itens.length) }, trabalhador));
  return resultados;
}

/** Agrupa: {chave: [itens]} preservando a ordem de chegada. */
export function agrupar(itens, chaveDe) {
  const mapa = new Map();
  for (const item of itens) {
    const k = chaveDe(item);
    let lista = mapa.get(k);
    if (!lista) mapa.set(k, (lista = []));
    lista.push(item);
  }
  return mapa;
}

/** Ordena por várias chaves: [[função, crescente?], ...]; vazios por último. */
export function ordenarPor(lista, criterios) {
  return lista
    .map((item, i) => [item, i])
    .sort(([a, ia], [b, ib]) => {
      for (const [f, crescente] of criterios) {
        const va = f(a), vb = f(b);
        const vaVazio = va == null || (typeof va === "number" && Number.isNaN(va));
        const vbVazio = vb == null || (typeof vb === "number" && Number.isNaN(vb));
        if (vaVazio || vbVazio) {
          if (vaVazio && vbVazio) continue;
          return vaVazio ? 1 : -1;                     // vazio sempre por último
        }
        let c = typeof va === "string" || typeof vb === "string" ? cmpTexto(va, vb) : va - vb;
        if (c) return crescente ? c : -c;
      }
      return ia - ib;
    })
    .map(([item]) => item);
}
