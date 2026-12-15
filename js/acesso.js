// =============================================================================
//  ACESSO AO BANCO DA PRC — abrir com a senha, lembrar, publicar de volta
// =============================================================================

import { lerJson, esquecer, prefs } from "./dados.js";
import { abrirComSenha, abrirComChave, chaveGuardada, guardarChave, esquecerChaves, fecharPacote } from "./cripto.js";
import { carregarBanco, compactarBanco } from "./banco.js";
import { ctx } from "./contexto.js";
import { agoraTexto } from "./util.js";

/** Lê o pacote cifrado (dados/prc.json). null se o site ainda não tem banco. */
export async function pacotePrc() {
  if (!ctx.pacote) {
    try { ctx.pacote = await lerJson("dados/prc.json"); } catch { ctx.pacote = null; }
  }
  return ctx.pacote;
}

/** Tenta abrir sozinho, com a chave lembrada neste computador. */
export async function abrirSozinho() {
  const pacote = await pacotePrc();
  if (!pacote) return false;
  const chave = await chaveGuardada(pacote.sal);
  if (!chave) return false;
  try {
    const dados = await abrirComChave(pacote, chave);
    ctx.chave = chave;
    ctx.definirBanco(carregarBanco(dados));
    return true;
  } catch {
    return false;
  }
}

/** Abre com a senha digitada. Erro com mensagem clara se a senha não serve. */
export async function abrirComASenha(senha, lembrar) {
  const pacote = await pacotePrc();
  if (!pacote) throw new Error("O site ainda não tem o banco da PRC publicado.");
  let resultado;
  try { resultado = await abrirComSenha(pacote, senha); } catch { throw new Error("Senha incorreta. Peça a senha a quem cuida da ferramenta."); }
  ctx.chave = resultado.chave;
  if (lembrar) await guardarChave(pacote.sal, resultado.chave);
  ctx.definirBanco(carregarBanco(resultado.dados));
}

export async function fecharBanco() {
  await esquecerChaves();
  ctx.chave = null;
  ctx.definirBanco(null);
}

// -----------------------------------------------------------------------------
// Publicar o banco atualizado
// -----------------------------------------------------------------------------

/** Cifra o banco em memória. Com senha nova, troca a senha (e o sal). */
export async function cifrarBanco(banco, novaSenha = "") {
  const dados = { ...compactarBanco(banco), publicado_em: agoraTexto() };
  const pacoteAtual = await pacotePrc();
  if (novaSenha) return fecharPacote(dados, { senha: novaSenha });
  if (!ctx.chave || !pacoteAtual) throw new Error("Para salvar um banco novo, escolha uma senha.");
  return fecharPacote(dados, { chave: ctx.chave, sal: pacoteAtual.sal, iteracoes: pacoteAtual.iteracoes });
}

/** O repositório deste site no GitHub ('dono/nome'), pelo endereço do Pages. */
export function repositorioDoSite() {
  const salvo = prefs.get("githubRepo", "");
  if (salvo) return salvo;
  const m = /^([^.]+)\.github\.io$/.exec(location.hostname);
  const pasta = location.pathname.split("/").filter(Boolean)[0];
  return m && pasta ? `${m[1]}/${pasta}` : "";
}

/** Grava dados/prc.json no GitHub (precisa de um token com permissão de
 *  escrita no repositório, guardado só neste navegador). */
export async function publicarNoGithub(pacote) {
  const token = prefs.get("githubToken", "");
  const repo = repositorioDoSite();
  if (!token || !repo) throw new Error("Falta o token do GitHub nas configurações (ícone de engrenagem).");
  const url = `https://api.github.com/repos/${repo}/contents/dados/prc.json`;
  const cab = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  let sha;
  const atual = await fetch(`${url}?ref=main`, { headers: cab });
  if (atual.ok) sha = (await atual.json()).sha;
  else if (atual.status !== 404) throw new Error(`O GitHub respondeu ${atual.status} ao ler o arquivo atual. Confira o token.`);
  const texto = JSON.stringify(pacote);
  const conteudo = btoa(unescape(encodeURIComponent(texto)));
  const r = await fetch(url, {
    method: "PUT", headers: { ...cab, "Content-Type": "application/json" },
    body: JSON.stringify({ message: `Atualiza o banco da PRC (${agoraTexto()})`, content: conteudo, sha, branch: "main" }),
  });
  if (!r.ok) {
    const detalhe = await r.json().catch(() => ({}));
    throw new Error(`O GitHub recusou (${r.status}${detalhe.message ? ": " + detalhe.message : ""}).`);
  }
  ctx.pacote = pacote;
  esquecer("dados/prc.json");
  return true;
}

export async function aplicarPacoteNovo(pacote, chave, lembrar) {
  ctx.pacote = pacote;
  ctx.chave = chave;
  if (lembrar) await guardarChave(pacote.sal, chave);
}
