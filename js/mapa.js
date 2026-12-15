// =============================================================================
//  MAPA DOS MÉDICOS — o Brasil por estado e cada estado por município
// =============================================================================
//  Tradução do mapa.py, desenhando em SVG direto (sem Vega): projeção de
//  Mercator, faixas de cor em números redondos, o estado/município escolhido
//  com borda escura e o RADAR — o círculo do raio, medido no globo com a
//  mesma conta da distância entre as sedes, com três ondas que o CSS anima.

import { numero } from "./util.js";
import { dica } from "./ui.js";

export const AZUL = "#0071E3";
export const AZUL_CLARO = "#C9DCF3";
export const SEM_DADOS = "#E6EAF0";
export const SEM_MEDICO = "#E9EDF2";
export const LARANJA = "#FF9500";
export const CORES = ["#D3E5F8", "#A6CBF1", "#72A9E6", "#3F86D8", "#1463C2", "#093E87"];
const RAIO_DA_TERRA = 6371.0;
const NUMEROS_REDONDOS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 15000, 20000, 25000, 30000, 40000, 50000];
const SVG = "http://www.w3.org/2000/svg";

function s(tag, atributos = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(atributos)) if (v != null) el.setAttribute(k, v);
  return el;
}

// --- faixas de cor ------------------------------------------------------------

function arredondarPar(x) {                       // round() do Python (meio vai para o par)
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export function faixas(valores, quantas = CORES.length) {
  const positivos = [...valores].filter((v) => v > 0).sort((a, b) => a - b);
  if (!positivos.length) return [];
  const redondo = (valor) => {
    let melhor = NUMEROS_REDONDOS[0], dist = Infinity;
    for (const n of NUMEROS_REDONDOS) { const d = Math.abs(Math.log(n) - Math.log(valor)); if (d < dist) { dist = d; melhor = n; } }
    return melhor;
  };
  const cortes = [...new Set(Array.from({ length: quantas - 1 }, (_, i) => redondo(positivos[Math.floor((positivos.length * (i + 1)) / quantas)])))].sort((a, b) => a - b);
  const resultado = [];
  let de = 1;
  for (const ate of cortes) {
    if (de <= ate && ate < positivos[positivos.length - 1]) { resultado.push([de, ate]); de = ate + 1; }
  }
  resultado.push([de, null]);
  return resultado;
}

export function rotulo(de, ate) {
  if (ate == null) return `${numero(de)} ou mais`;
  return de === ate ? numero(de) : `${numero(de)} a ${numero(ate)}`;
}

export function faixaDe(valor, lista) {
  if (valor <= 0) return "Nenhum";
  for (const [de, ate] of lista) if (ate == null || valor <= ate) return rotulo(de, ate);
  return rotulo(...lista[lista.length - 1]);
}

export function coresPara(quantas) {
  if (quantas <= 1) return quantas ? CORES.slice(-quantas) : [];
  return Array.from({ length: quantas }, (_, i) => CORES[arredondarPar((i * (CORES.length - 1)) / (quantas - 1))]);
}

// --- projeção -----------------------------------------------------------------

const RAD = Math.PI / 180;
const mx = (lon) => lon * RAD;
const my = (lat) => -Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));

function aneis(feicao) {
  return feicao.t === "M" ? feicao.g : [feicao.g];        // [[anel, buraco...], ...]
}

function limites(feicoes) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const f of feicoes) for (const poligono of aneis(f)) for (const [lon, lat] of poligono[0]) {
    const x = mx(lon), y = my(lat);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { x0, x1, y0, y1 };
}

function projetor(feicoes, largura = 1000, margem = 8) {
  const { x0, x1, y0, y1 } = limites(feicoes);
  const escala = (largura - 2 * margem) / ((x1 - x0) || 1);
  const altura = Math.round((y1 - y0) * escala + 2 * margem);
  const p = (lon, lat) => [(mx(lon) - x0) * escala + margem, (my(lat) - y0) * escala + margem];
  return { p, largura, altura, escala };
}

function caminho(feicao, p) {
  let d = "";
  for (const poligono of aneis(feicao)) {
    for (const anel of poligono) {
      anel.forEach(([lon, lat], i) => {
        const [x, y] = p(lon, lat);
        d += `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      });
      d += "Z";
    }
  }
  return d;
}

// --- o radar ------------------------------------------------------------------

export function circulo(longitude, latitude, km, pontos = 120) {
  const lat = latitude * RAD, lon = longitude * RAD, angulo = km / RAIO_DA_TERRA;
  const anel = [];
  for (let i = 0; i < pontos; i++) {
    const rumo = (2 * Math.PI * i) / pontos;
    const lat2 = Math.asin(Math.sin(lat) * Math.cos(angulo) + Math.cos(lat) * Math.sin(angulo) * Math.cos(rumo));
    const lon2 = lon + Math.atan2(Math.sin(rumo) * Math.sin(angulo) * Math.cos(lat), Math.cos(angulo) - Math.sin(lat) * Math.sin(lat2));
    anel.push([lon2 / RAD, lat2 / RAD]);
  }
  anel.push(anel[0]);
  return { t: "P", g: [anel] };
}

function gradiente(id, paradas) {
  const g = s("radialGradient", { id, cx: "50%", cy: "50%", r: "50%" });
  for (const [onde, alfa] of paradas) g.append(s("stop", { offset: onde, "stop-color": LARANJA, "stop-opacity": alfa }));
  return g;
}

// --- os dois mapas ------------------------------------------------------------------

/** O Brasil por estado. 'temDados' = Set de códigos com a foto do CNES. */
export function mapaDoBrasil(feicoes, { escolhido, nomes, temDados, aoClicar }) {
  const { p, largura, altura } = projetor(feicoes, 1000, 6);
  const svg = s("svg", { viewBox: `0 0 ${largura} ${altura}`, class: "mapa-svg", role: "img", "aria-label": "Mapa do Brasil por estado" });
  const ordem = feicoes.slice().sort((a, b) => (a.c === escolhido) - (b.c === escolhido));
  for (const f of ordem) {
    const com = temDados.has(f.c);
    const path = s("path", {
      d: caminho(f, p), class: `area${f.c === escolhido ? " escolhido" : ""}${com ? "" : " sem-dados"}`,
      fill: f.c === escolhido ? AZUL : com ? AZUL_CLARO : SEM_DADOS,
    });
    path.addEventListener("mousemove", (e) => dica.mostrar(`<b>${nomes[f.c] || f.c}</b>${com ? "" : "<br>sem a foto do CNES no site"}`, e));
    path.addEventListener("mouseleave", () => dica.esconder());
    path.addEventListener("click", () => { dica.esconder(); aoClicar && aoClicar(f.c); });
    svg.append(path);
  }
  return svg;
}

/** Os municípios do estado, num azul mais escuro conforme a contagem.
 *  radar = [lon, lat, km] ou null; noRaio = Set dos códigos dentro do raio. */
export function mapaDoEstado(feicoes, { contagem, nomes, escolhido, medida = "Médicos", radar = null, noRaio = new Set(), aoClicar }) {
  const { p, largura, altura } = projetor(feicoes, 1000, 8);
  const lista = faixas(Object.values(contagem));
  const dominio = lista.map(([de, ate]) => rotulo(de, ate));
  const cores = coresPara(lista.length);
  const corDe = new Map(dominio.map((d, i) => [d, cores[i]]));
  const svg = s("svg", { viewBox: `0 0 ${largura} ${altura}`, class: "mapa-svg", role: "img", "aria-label": "Mapa do estado por município" });
  const defs = s("defs");
  defs.append(gradiente("radar-brilho", [[0, 0.02], [0.88, 0.04], [1, 0.16]]), gradiente("radar-onda", [[0, 0], [0.6, 0.02], [0.88, 0.16], [1, 0.42]]));
  svg.append(defs);
  let temNenhum = false;
  const ordem = feicoes.slice().sort((a, b) => (a.c.slice(0, 6) === escolhido) - (b.c.slice(0, 6) === escolhido));
  for (const f of ordem) {
    const codigo = f.c.slice(0, 6);
    const n = Number(contagem[codigo] || 0);
    const faixa = faixaDe(n, lista);
    if (faixa === "Nenhum") temNenhum = true;
    const fora = Boolean(radar) && codigo !== escolhido && !noRaio.has(codigo);
    const path = s("path", {
      d: caminho(f, p), fill: faixa === "Nenhum" ? SEM_MEDICO : corDe.get(faixa),
      class: `area${codigo === escolhido ? " escolhido" : ""}${fora ? " fora" : ""}`,
    });
    path.addEventListener("mousemove", (e) => dica.mostrar(`<b>${nomes[codigo] || codigo}</b><br>${medida}: ${numero(n)}`, e));
    path.addEventListener("mouseleave", () => dica.esconder());
    path.addEventListener("click", () => { dica.esconder(); aoClicar && aoClicar(codigo); });
    svg.append(path);
  }
  if (radar) {
    const [lon, lat, km] = radar;
    const d = caminho(circulo(lon, lat, km), p);
    svg.append(s("path", { d, class: "radar-area", fill: "url(#radar-brilho)", stroke: LARANJA, "stroke-width": 2, "vector-effect": "non-scaling-stroke" }));
    const ondas = s("g", { class: "radar-ondas" });
    for (let i = 0; i < 3; i++) ondas.append(s("path", { d, class: "radar-onda", fill: "url(#radar-onda)", stroke: LARANJA, "stroke-width": 2.5 }));
    svg.append(ondas);
    const [cx, cy] = p(lon, lat);
    svg.append(s("circle", { cx: cx.toFixed(1), cy: cy.toFixed(1), r: 7, class: "radar-centro", fill: LARANJA, stroke: "#fff", "stroke-width": 3 }));
  }
  const legenda = document.createElement("div");
  legenda.className = "mapa-legenda";
  const itens = (temNenhum ? [["Nenhum", SEM_MEDICO]] : []).concat(dominio.map((d, i) => [d, cores[i]]));
  legenda.innerHTML = `<span style="font-weight:600;color:var(--rotulo)">${medida}</span>` + itens.map(([d, c]) => `<span><i style="background:${c}"></i>${d}</span>`).join("");
  const caixa = document.createElement("div");
  caixa.append(svg, legenda);
  return caixa;
}
