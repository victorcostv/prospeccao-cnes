// =============================================================================
//  EXCEL E CSV — os arquivos só são gerados no clique (a lista pode ser grande)
// =============================================================================
//  CSV com ponto e vírgula e acentos que o Excel brasileiro abre direto
//  (UTF-8 com BOM, como o to_csv(sep=";", encoding="utf-8-sig") do original).
//  Excel pela SheetJS, carregada só na primeira vez que alguém pede.

import { baixarArquivo } from "./util.js";
import { formatarCelula } from "./ui.js";

const URL_SHEETJS = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
let carregandoSheetJs = null;

export function sheetJs() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!carregandoSheetJs) {
    carregandoSheetJs = new Promise((ok, falha) => {
      const script = document.createElement("script");
      script.src = URL_SHEETJS;
      script.onload = () => ok(window.XLSX);
      script.onerror = () => { carregandoSheetJs = null; falha(new Error("Não consegui carregar o leitor de planilhas (SheetJS). Confira a internet.")); };
      document.head.append(script);
    });
  }
  return carregandoSheetJs;
}

function valorParaArquivo(coluna, valor) {
  if (valor == null || (typeof valor === "number" && Number.isNaN(valor))) return "";
  if (typeof valor === "number" && coluna !== "Último plantão") return valor;
  return formatarCelula(coluna, valor);
}

export function baixarCsv(nome, linhas, colunas) {
  const escapar = (v) => {
    const t = String(v ?? "");
    return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const corpo = [colunas.map(escapar).join(";")]
    .concat(linhas.map((l) => colunas.map((c) => {
      const v = valorParaArquivo(c, l[c]);
      return escapar(typeof v === "number" ? String(v).replace(".", ",") : v);
    }).join(";")))
    .join("\r\n");
  baixarArquivo(nome, "﻿" + corpo, "text/csv;charset=utf-8");
}

/** abas = [[nome da aba, linhas, colunas], ...] */
export async function baixarExcel(nome, abas) {
  const XLSX = await sheetJs();
  const livro = XLSX.utils.book_new();
  for (const [aba, linhas, colunas] of abas) {
    const dados = linhas.length
      ? linhas.map((l) => Object.fromEntries(colunas.map((c) => [c, valorParaArquivo(c, l[c])])))
      : [{ "(sem resultados)": "" }];
    const folha = XLSX.utils.json_to_sheet(dados, { header: linhas.length ? colunas : ["(sem resultados)"] });
    folha["!cols"] = (linhas.length ? colunas : ["(sem resultados)"]).map((c) => ({
      wch: Math.min(60, Math.max(c.length + 2, ...linhas.slice(0, 200).map((l) => String(valorParaArquivo(c, l[c]) ?? "").length + 1))),
    }));
    XLSX.utils.book_append_sheet(livro, folha, String(aba).slice(0, 31));
  }
  XLSX.writeFile(livro, nome, { compression: true });
}
