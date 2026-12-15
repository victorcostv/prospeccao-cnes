// =============================================================================
//  LEITURA DAS PLANILHAS DO SISTEMA (xlsx, xls, csv ou relatório HTML)
// =============================================================================
//  Igual ao banco.ler_planilha: muitos sistemas exportam "Excel" que na
//  verdade é uma página HTML; isso é reconhecido pelos primeiros bytes. Tudo
//  acontece no navegador: a planilha não é enviada a lugar nenhum.

import { sheetJs } from "./exportar.js";

function decodificar(bytes) {
  for (const cod of ["utf-8", "windows-1252"]) {
    try { return new TextDecoder(cod, { fatal: cod === "utf-8" }).decode(bytes).replace(/^﻿/, ""); } catch { /* tenta a próxima */ }
  }
  return new TextDecoder("latin1").decode(bytes);
}

function limparLinhas(linhas) {
  return linhas.map((linha) => linha.map((celula) => {
    let texto = celula == null ? "" : String(celula).trim();
    if (["nan", "none", "nat"].includes(texto.toLowerCase())) texto = "";
    if (/^-?\d+\.0$/.test(texto)) texto = texto.slice(0, -2);
    return texto;
  }));
}

function tabelaHtml(texto) {
  const doc = new DOMParser().parseFromString(texto, "text/html");
  const linhas = [];
  for (const tr of doc.querySelectorAll("tr")) {
    const linha = [...tr.querySelectorAll("td,th")].map((c) => {
      for (const br of c.querySelectorAll("br")) br.replaceWith(" ");
      return c.textContent.replace(/\s+/g, " ").trim();
    });
    if (linha.some(Boolean)) linhas.push(linha);
  }
  return linhas;
}

function lerCsv(texto) {
  const amostra = texto.slice(0, 5000);
  const separador = [";", ",", "\t"].reduce((a, b) => (amostra.split(b).length > amostra.split(a).length ? b : a));
  const linhas = [];
  let linha = [], campo = "", aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"') { if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === separador) { linha.push(campo); campo = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = "";
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/** A primeira aba da planilha como uma lista de linhas de texto. */
export async function lerPlanilha(arquivo) {
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const ehXlsx = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const ehXls = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (ehXlsx || ehXls) {
    const XLSX = await sheetJs();
    // datas viram AAAA-MM-DD aqui mesmo: o texto formatado da SheetJS segue o
    // formato da célula, que pode ser o americano (m/d/aa) e trocar dia e mês
    const livro = XLSX.read(bytes, { type: "array", cellDates: true });
    const folha = livro.Sheets[livro.SheetNames[0]];
    const p2 = (n) => String(n).padStart(2, "0");
    const linhas = XLSX.utils.sheet_to_json(folha, { header: 1, raw: true, defval: "" }).map((linha) => linha.map((v) => {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        return `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())} ${p2(v.getHours())}:${p2(v.getMinutes())}`;
      }
      return typeof v === "number" ? String(v) : v;
    }));
    return limparLinhas(linhas);
  }
  const texto = decodificar(bytes);
  if (texto.trimStart().startsWith("<") || texto.slice(0, 20000).toLowerCase().includes("<table")) {
    return limparLinhas(tabelaHtml(texto));
  }
  return limparLinhas(lerCsv(texto));
}
