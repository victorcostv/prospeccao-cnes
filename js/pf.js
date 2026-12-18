// =============================================================================
//  ESTADOS SOB DEMANDA — a foto do CNES de quem não vem com o site
// =============================================================================
//  O site traz pronta a foto de alguns estados (pasta dados/cnes). Os outros,
//  com o proxy do Cloudflare ligado, vêm do DATASUS na hora: o proxy busca no
//  FTP o arquivo mensal do estado e o navegador o lê (pf-trabalho.js), como a
//  ferramenta em Python fazia no computador. O resultado fica guardado neste
//  navegador (IndexedDB) e só é baixado de novo quando sai um mês mais novo.

import { proxyConfigurado } from "./cnes.js";
import { cbo as tabelaCbo, registrarEstadoSobDemanda } from "./dados.js";
import { gunzip } from "./cripto.js";
import { CODIGO_DA_SIGLA } from "./util.js";

const BANCO = "prospeccao-cnes-datasus";
const CONFERIR_A_CADA = 7 * 24 * 60 * 60 * 1000;     // procura mês novo uma vez por semana

function abrirBanco() {
  return new Promise((ok, falha) => {
    const pedido = indexedDB.open(BANCO, 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("estados", { keyPath: "sigla" });
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => falha(pedido.error);
  });
}

async function noBanco(modo, acao) {
  const db = await abrirBanco();
  try {
    return await new Promise((ok, falha) => {
      const tx = db.transaction("estados", modo);
      const pedido = acao(tx.objectStore("estados"));
      tx.oncomplete = () => ok(pedido && pedido.result);
      tx.onerror = () => falha(tx.error);
      tx.onabort = () => falha(tx.error || new Error("o navegador não guardou"));
    });
  } finally { db.close(); }
}

const lerGuardados = () => noBanco("readonly", (s) => s.getAll()).catch(() => []);
const gravar = (registro) => noBanco("readwrite", (s) => s.put(registro));

async function abrirPacote(blob) {
  const bytes = await gunzip(new Uint8Array(await blob.arrayBuffer()));
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function registrar(registro) {
  await registrarEstadoSobDemanda(registro.sigla, registro.info, () => abrirPacote(registro.blob));
}

/** Na abertura do site: põe no índice os estados já guardados neste navegador
 *  (os dados só são abertos quando alguma tela pede). */
export async function carregarGuardados() {
  for (const registro of await lerGuardados()) {
    try { await registrar(registro); } catch { /* registro estragado: baixa de novo quando pedir */ }
  }
}

/** O proxy serve para baixar o arquivo do DATASUS? (só o Worker do Cloudflare) */
export function podeBaixar() {
  const base = proxyConfigurado();
  return Boolean(base) && !base.includes("{caminho}");
}

const emAndamento = new Map();

/** Garante a foto do estado: guardada neste navegador ou baixada agora pelo
 *  proxy. aoAvancar(fração, texto) mostra o andamento. Devolve o info do
 *  estado (competência, municípios, médicos...). */
export function prepararEstado(sigla, aoAvancar = () => {}) {
  if (emAndamento.has(sigla)) {
    const atual = emAndamento.get(sigla);
    atual.ouvintes.push(aoAvancar);
    return atual.promessa;
  }
  const ouvintes = [aoAvancar];
  const avisar = (f, t) => { for (const o of ouvintes) { try { o(f, t); } catch { /* tela fechada */ } } };
  const promessa = (async () => {
    const guardado = (await lerGuardados()).find((r) => r.sigla === sigla);
    if (guardado && Date.now() - guardado.guardadoEm < CONFERIR_A_CADA) { await registrar(guardado); return guardado.info; }
    if (!podeBaixar()) {
      if (guardado) { await registrar(guardado); return guardado.info; }
      throw new Error("para trazer este estado, ligue o proxy do CNES (Cloudflare) na engrenagem");
    }
    const tabela = await tabelaCbo().catch(() => ({}));
    const resposta = await new Promise((ok, falha) => {
      const trabalhador = new Worker(new URL("./pf-trabalho.js", import.meta.url), { type: "module" });
      trabalhador.onmessage = ({ data }) => {
        if (data.tipo === "andamento") { avisar(data.fracao, data.texto); return; }
        trabalhador.terminate();
        if (data.tipo === "erro") falha(new Error(data.mensagem));
        else ok(data);
      };
      trabalhador.onerror = (e) => { trabalhador.terminate(); falha(new Error(e.message || "o navegador não conseguiu ler o arquivo")); };
      trabalhador.postMessage({
        proxy: proxyConfigurado().trim().replace(/\/+$/, ""),
        uf: sigla, codigo: CODIGO_DA_SIGLA[sigla], tabelaCbo: tabela,
        guardada: guardado ? guardado.info.competencia : null,
      });
    });
    if (resposta.tipo === "mesmo") {
      guardado.guardadoEm = Date.now();
      await gravar(guardado).catch(() => {});
      await registrar(guardado);
      return guardado.info;
    }
    const registro = { sigla, info: resposta.info, guardadoEm: Date.now(), blob: new Blob([resposta.gz], { type: "application/gzip" }) };
    try { await gravar(registro); } catch { avisar(1, "Não deu para guardar neste navegador (sem espaço?): vale só enquanto a página estiver aberta."); }
    await registrar(registro);
    return registro.info;
  })();
  emAndamento.set(sigla, { promessa, ouvintes });
  promessa.then(() => emAndamento.delete(sigla), () => emAndamento.delete(sigla));
  return promessa;
}

/** Apaga as fotos baixadas guardadas neste navegador. */
export async function esquecerEstados() {
  try { await noBanco("readwrite", (s) => s.clear()); } catch { /* nada guardado */ }
}
