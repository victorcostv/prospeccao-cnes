// =============================================================================
//  CRIPTOGRAFIA DO BANCO DA PRC — a senha nunca sai do navegador
// =============================================================================
//  O arquivo dados/prc.json é público no GitHub Pages, mas o conteúdo vai
//  cifrado: JSON -> gzip -> AES-256-GCM, com a chave tirada da senha pelo
//  PBKDF2-SHA256 (600 mil rodadas). Sem a senha, é ruído.
//
//  "Lembrar neste computador" guarda a CHAVE (não a senha) no IndexedDB, como
//  CryptoKey não exportável: o navegador consegue usá-la para abrir o banco,
//  mas ninguém consegue ler o valor dela.

const enc = new TextEncoder();

function deBase64(texto) {
  const bin = atob(texto);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function paraBase64(bytes) {
  let bin = "";
  const passo = 0x8000;
  for (let i = 0; i < bytes.length; i += passo) bin += String.fromCharCode(...bytes.subarray(i, i + passo));
  return btoa(bin);
}

async function transformar(bytes, fluxo) {
  const resposta = new Response(new Blob([bytes]).stream().pipeThrough(fluxo));
  return new Uint8Array(await resposta.arrayBuffer());
}

export const gzip = (bytes) => transformar(bytes, new CompressionStream("gzip"));
export const gunzip = (bytes) => transformar(bytes, new DecompressionStream("gzip"));

export async function derivarChave(senha, sal, iteracoes) {
  const base = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: iteracoes },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Abre o pacote com a chave. Senha errada (chave errada) dá erro. */
export async function abrirComChave(pacote, chave) {
  const claro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deBase64(pacote.iv) }, chave, deBase64(pacote.dados));
  const json = await gunzip(new Uint8Array(claro));
  return JSON.parse(new TextDecoder().decode(json));
}

export async function abrirComSenha(pacote, senha) {
  if (pacote.formato !== "prc-cripto-1") throw new Error("formato desconhecido do banco da PRC");
  const chave = await derivarChave(senha, deBase64(pacote.sal), pacote.iteracoes);
  return { dados: await abrirComChave(pacote, chave), chave };
}

/** Fecha os dados com a mesma chave (e o mesmo sal) ou com uma senha nova. */
export async function fecharPacote(dados, { chave = null, sal = null, senha = null, iteracoes = 600000 } = {}) {
  let salBytes = sal ? deBase64(sal) : null;
  if (senha) {
    salBytes = crypto.getRandomValues(new Uint8Array(16));
    chave = await derivarChave(senha, salBytes, iteracoes);
  }
  if (!chave || !salBytes) throw new Error("sem chave para fechar o banco");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bruto = await gzip(enc.encode(JSON.stringify(dados)));
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chave, bruto));
  return {
    pacote: {
      formato: "prc-cripto-1", kdf: "PBKDF2-SHA256", iteracoes,
      sal: paraBase64(salBytes), iv: paraBase64(iv), dados: paraBase64(cifrado),
    },
    chave,
  };
}

// --- "Lembrar neste computador" -----------------------------------------------

const BANCO_IDB = "prospeccao-cnes";

function abrirIdb() {
  return new Promise((ok, falha) => {
    const pedido = indexedDB.open(BANCO_IDB, 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("chaves");
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => falha(pedido.error);
  });
}

async function idb(modo, acao) {
  const db = await abrirIdb();
  try {
    return await new Promise((ok, falha) => {
      const tx = db.transaction("chaves", modo);
      const pedido = acao(tx.objectStore("chaves"));
      tx.oncomplete = () => ok(pedido && pedido.result);
      tx.onerror = () => falha(tx.error);
    });
  } finally { db.close(); }
}

export async function guardarChave(sal, chave) {
  try { await idb("readwrite", (s) => { s.clear(); return s.put(chave, sal); }); } catch { /* sem IndexedDB: só não lembra */ }
}

export async function chaveGuardada(sal) {
  try { return (await idb("readonly", (s) => s.get(sal))) || null; } catch { return null; }
}

export async function esquecerChaves() {
  try { await idb("readwrite", (s) => s.clear()); } catch { /* nada a esquecer */ }
}
