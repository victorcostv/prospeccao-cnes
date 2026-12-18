// =============================================================================
//  PEDAÇOS QUE SE REPETEM NOS RESULTADOS
// =============================================================================
//  A tabela com os botões de Excel e CSV, o filtro por grupo ("Já fez plantão
//  com a PRC"...), a cópia para o WhatsApp e a legenda "Base: ...".

import { h, numero, limpar } from "../util.js";
import { Tabela, legenda, secao, botao, Deslizante, botaoCopiar, Segmentado, aviso } from "../ui.js";
import { baixarCsv, baixarExcel } from "../exportar.js";
import { textoParaWhatsapp } from "../banco.js";
import { ctx } from "../contexto.js";

/** Os dois botões de baixar. excel() devolve [[aba, linhas, colunas]];
 *  csv() devolve [linhas, colunas] (a visão atual). */
export function botoesDeBaixar(nomeBase, { excel, csv, rotuloExcel = "Baixar Excel", rotuloCsv = "Baixar CSV" }) {
  const bExcel = botao(rotuloExcel);
  bExcel.addEventListener("click", async () => {
    const original = bExcel.textContent;
    bExcel.disabled = true; bExcel.textContent = "Montando o Excel...";
    try { await baixarExcel(`${nomeBase}.xlsx`, excel()); }
    catch (e) { alertaNaPagina(bExcel, e.message); }
    finally { bExcel.disabled = false; bExcel.textContent = original; }
  });
  if (!csv) return h("div", { class: "botoes" }, bExcel);
  const bCsv = botao(rotuloCsv, { aoClicar: () => { const [linhas, colunas] = csv(); baixarCsv(`${nomeBase}.csv`, linhas, colunas); } });
  return h("div", { class: "botoes dois" }, bExcel, bCsv);
}

function alertaNaPagina(perto, mensagem) {
  const a = aviso("erro", mensagem);
  perto.closest(".botoes")?.after(a);
  setTimeout(() => a.remove(), 8000);
}

/** "Copiar para o WhatsApp": quantos (de cima para baixo), o botão e o texto. */
export function copiarParaWhatsapp(lista) {
  const caixa = h("div", { class: "whatsapp" });
  caixa.append(...secao("Copiar para o WhatsApp", "Cole numa conversa com você mesmo: cada número vira um link para chamar a pessoa."));
  const comTelefone = lista.filter((l) => l._telefone).length;
  if (!comTelefone) {
    caixa.append(legenda(ctx.banco ? "Ninguém desta lista tem telefone no cadastro." : "Abra o banco da PRC (com a senha) para a lista vir com os telefones do cadastro."));
    return caixa;
  }
  let quantos = Math.min(10, comTelefone);
  const codigo = h("pre", { class: "codigo" });
  const corpo = h("div");
  const texto = () => textoParaWhatsapp(lista, quantos);
  const botaoAqui = h("div", { class: "botoes" });
  function desenhar() {
    codigo.textContent = texto();
    limpar(botaoAqui).append(botaoCopiar(texto, `Copiar ${quantos} para o WhatsApp`));
  }
  if (comTelefone > 1) {
    corpo.append(Deslizante({ rotulo: "Quantos copiar, de cima para baixo", min: 1, max: comTelefone, valor: quantos, aoMudar: (v) => { quantos = v; desenhar(); } }).el);
  }
  corpo.append(botaoAqui, codigo);
  const sem = lista.length - comTelefone;
  if (sem) corpo.append(legenda(`${numero(sem)} pessoa(s) da lista sem telefone no cadastro fica(m) fora da cópia.`));
  caixa.append(corpo);
  desenhar();
  return caixa;
}

/** Rodapé do resultado: de quando são as planilhas importadas. */
export function legendaDaBase(extra = "") {
  const info = (ctx.banco && ctx.banco.info) || {};
  const p = info.plantoes || {}, c = info.cadastro || {};
  const base = [];
  if (p.de) base.push(`plantões de ${p.de} a ${p.ate}, importados em ${p.importado_em}`);
  if (c.importado_em) base.push(`cadastro importado em ${c.importado_em}`);
  if (!base.length && !extra) return null;
  return legenda((base.length ? `Base: ${base.join("; ")}.` : "") + (extra ? ` ${extra}` : ""));
}

/** Filtro "Mostrar: Todos / grupo A (n) / grupo B (n)" quando há o que separar. */
export function filtroDeGrupo(grupos, contagem, total, aoMudar, valor = "Todos") {
  const presentes = grupos.filter((g) => contagem[g]);
  if (presentes.length <= 1) return null;
  const opcoes = ["Todos", ...grupos];
  const cont = { ...contagem, Todos: total };
  return Segmentado({ opcoes, valor, formatar: (o) => `${o} (${numero(cont[o] || 0)})`, aoMudar, rotulo: "Mostrar" });
}

export function tabela(linhas, colunas) {
  return Tabela(linhas, { colunas }).el;
}

export const semPrc = () => !ctx.banco;
