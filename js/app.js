// =============================================================================
//  PROSPECÇÃO CNES — montagem da página
// =============================================================================
//  O seletor de tela do topo (o mesmo st.radio do app.py), o subtítulo de
//  cada tela, a barra com o estado do banco da PRC e as configurações.

import { h, limpar } from "./util.js";
import { aviso, legenda, botao, Texto, Segmentado } from "./ui.js";
import { ctx } from "./contexto.js";
import { prefs, indiceCnes } from "./dados.js";
import { abrirSozinho, fecharBanco, pacotePrc, repositorioDoSite } from "./acesso.js";
import { proxyConfigurado, testarProxy, reiniciarTesteDoProxy, aoVivo } from "./cnes.js";
import { carregarGuardados } from "./pf.js";
import * as telaBanco from "./telas/banco.js";
import * as telaMapa from "./telas/mapa.js";
import * as telaCidade from "./telas/cidade.js";
import * as telaUnidades from "./telas/unidades.js";
import * as telaUnidade from "./telas/unidade.js";
import * as telaPncp from "./telas/pncp.js";

const MODOS = [
  ["banco", "Banco de dados (PRC)", telaBanco],
  ["mapa", "Mapa", telaMapa],
  ["cidade", "Profissionais por cidade", telaCidade],
  ["unidades", "Unidades por cidade", telaUnidades],
  ["unidade", "Profissionais por unidade", telaUnidade],
  ["pncp", "Credenciados (PNCP)", telaPncp],
];
const PORCHAVE = Object.fromEntries(MODOS.map((m) => [m[0], m]));

const elTela = document.getElementById("tela");
const elSubtitulo = document.getElementById("subtitulo");
const elModos = document.getElementById("modos");
const elStatus = document.getElementById("status-banco");

let modo = PORCHAVE[location.hash.slice(1)] ? location.hash.slice(1) : "banco";
let seletor;

async function mostrarTela() {
  const [, , tela] = PORCHAVE[modo];
  elSubtitulo.textContent = tela.subtitulo;
  try {
    await tela.desenhar(elTela);
  } catch (erro) {
    console.error(erro);
    limpar(elTela).append(aviso("erro", `Esta tela deu um erro inesperado (${erro.message}). Recarregue a página; se repetir, guarde esta mensagem.`));
  }
}

function trocarModo(novo) {
  if (novo === modo) return;
  modo = novo;
  history.replaceState(null, "", `#${modo}`);
  if (seletor) seletor.valor = modo;
  mostrarTela();
}

function atualizarStatus() {
  limpar(elStatus);
  const aberto = Boolean(ctx.banco);
  elStatus.append(h("span", { class: `ponto ${aberto ? "verde" : ""}` }), aberto ? "Banco da PRC aberto" : "Banco da PRC fechado");
  elStatus.title = aberto ? "Os telefones e plantões da PRC estão aparecendo nas listas." : "Abra com a senha na tela Banco de dados.";
}

// --- configurações -------------------------------------------------------------

function abrirConfiguracoes() {
  const dlg = h("dialog", { class: "dialogo" });
  const fechar = () => { dlg.close(); dlg.remove(); };
  const proxy = Texto({ rotulo: "Endereço do proxy do CNES", valor: proxyConfigurado(), placeholder: "https://cnes-proxy.seu-usuario.workers.dev", atraso: 1e9 });
  const recadoProxy = h("div");
  const testar = botao("Testar e salvar", { pequeno: true, primario: true });
  testar.addEventListener("click", async () => {
    limpar(recadoProxy);
    const valor = proxy.valor.trim();
    if (!valor) { prefs.set("proxyCnes", null); reiniciarTesteDoProxy(); recadoProxy.append(aviso("info", "Sem proxy: as telas usam a foto do CNES que vai com o site.")); return; }
    testar.disabled = true; testar.textContent = "Testando...";
    const r = await testarProxy(valor);
    testar.disabled = false; testar.textContent = "Testar e salvar";
    if (r.ok) { prefs.set("proxyCnes", valor); recadoProxy.append(aviso("ok", r.mensagem, "Salvo neste navegador. As telas do CNES passam a consultar ao vivo.")); }
    else recadoProxy.append(aviso("erro", r.mensagem, "Nada foi salvo."));
  });
  const tirarProxy = botao("Tirar o proxy", { pequeno: true, aoClicar: () => { prefs.set("proxyCnes", null); proxy.valor = ""; reiniciarTesteDoProxy(); limpar(recadoProxy).append(aviso("info", "Proxy retirado deste navegador.")); } });

  const token = Texto({ rotulo: "Token do GitHub (só para quem publica o banco)", tipo: "password", valor: prefs.get("githubToken", ""), placeholder: "github_pat_...", atraso: 1e9 });
  const repo = Texto({ rotulo: "Repositório", valor: repositorioDoSite(), placeholder: "usuario/repositorio", atraso: 1e9 });
  const recadoToken = h("div");
  const salvarToken = botao("Salvar", { pequeno: true, aoClicar: () => {
    prefs.set("githubToken", token.valor.trim() || null);
    prefs.set("githubRepo", repo.valor.trim() || null);
    limpar(recadoToken).append(aviso("ok", token.valor.trim() ? "Token salvo só neste navegador." : "Token apagado deste navegador."));
  } });

  const recadoBanco = h("div");
  const esquecer = botao("Fechar o banco e esquecer a senha neste computador", { pequeno: true, aoClicar: async () => {
    await fecharBanco();
    limpar(recadoBanco).append(aviso("ok", "Pronto. Na próxima vez, o banco pede a senha de novo."));
  } });

  dlg.append(
    h("h2", {}, "Configurações"),
    legenda("Tudo aqui fica guardado só neste navegador."),
    h("div", { class: "dialogo-bloco" },
      h("p", { class: "secao" }, "CNES ao vivo (opcional)"),
      h("p", { class: "secao-desc" }, "Sem proxy, as telas usam a foto mensal do DATASUS que vai com o site: quem está em cada unidade, a ocupação e o CRM, com as unidades pelo código. Com um proxy, as consultas vão ao portal do CNES como na ferramenta em Python, com nome, tipo, endereço e telefone das unidades, horas e vínculo — e todos os estados. O proxy é um pedacinho de código grátis no Cloudflare (ou no n8n): veja a pasta proxy do repositório."),
      proxy.el, h("div", { class: "botoes" }, testar, tirarProxy), recadoProxy),
    h("div", { class: "dialogo-bloco" },
      h("p", { class: "secao" }, "Banco da PRC"),
      h("p", { class: "secao-desc" }, ctx.banco ? `Aberto neste navegador. ${ctx.banco.publicadoEm ? `Publicado em ${ctx.banco.publicadoEm}.` : ""}` : "Fechado. Ele abre com a senha, na tela Banco de dados."),
      ctx.banco ? h("div", { class: "botoes" }, esquecer) : null, recadoBanco),
    h("div", { class: "dialogo-bloco" },
      h("p", { class: "secao" }, "Publicar o banco no site"),
      h("p", { class: "secao-desc" }, "Para o botão Salvar no banco publicar sozinho: um token do GitHub com permissão de escrita (Contents: Read and write) só neste repositório. Sem ele, o site oferece o arquivo para você enviar à mão."),
      token.el, repo.el, h("div", { class: "botoes" }, salvarToken), recadoToken),
    h("div", { class: "botoes", style: { justifyContent: "flex-end" } }, botao("Fechar", { aoClicar: () => { fechar(); mostrarTela(); } })),
  );
  dlg.addEventListener("cancel", () => { fechar(); mostrarTela(); });
  document.body.append(dlg);
  dlg.showModal();
}

// --- início --------------------------------------------------------------------

async function iniciar() {
  seletor = Segmentado({ opcoes: MODOS.map((m) => m[0]), valor: modo, formatar: (k) => PORCHAVE[k][1], aoMudar: trocarModo, rotulo: "O que você quer buscar?" });
  elModos.replaceWith(seletor.el);
  seletor.el.id = "modos";
  document.getElementById("configuracoes").addEventListener("click", abrirConfiguracoes);
  elStatus.addEventListener("click", () => trocarModo("banco"));
  window.addEventListener("hashchange", () => { const k = location.hash.slice(1); if (PORCHAVE[k]) trocarModo(k); });

  let estavaAberto = false;
  ctx.aoMudarBanco((banco) => {
    atualizarStatus();
    const aberto = Boolean(banco);
    if (aberto !== estavaAberto) { estavaAberto = aberto; mostrarTela(); }
  });
  atualizarStatus();
  await Promise.all([pacotePrc(), indiceCnes()]);
  await carregarGuardados();
  const abriu = await abrirSozinho();
  if (!abriu) await mostrarTela();

  const indice = await indiceCnes();
  const lista = (sob) => Object.entries(indice.estados).filter(([, e]) => Boolean(e.sobDemanda) === sob).map(([s, e]) => `${s} ${e.competencia}`).join(", ");
  const trazidos = lista(true);
  document.getElementById("rodape").textContent =
    `Dados públicos do CNES/DATASUS (foto no site: ${lista(false) || "nenhuma"}${trazidos ? `; trazidos do DATASUS neste navegador: ${trazidos}` : ""}${aoVivo() ? "; consultas ao vivo pelo proxy" : ""}), do PNCP, do IBGE e da Receita (BrasilAPI). O banco da PRC fica criptografado e só abre com a senha.`;
}

iniciar();
