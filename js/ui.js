// =============================================================================
//  COMPONENTES DE TELA — o equivalente aos widgets do Streamlit
// =============================================================================
//  Cartão, seção, caixa de escolha com busca (selectbox), lista de escolha com
//  etiquetas (multiselect), controle deslizante (slider), caixa de marcar,
//  controle segmentado (radio), expansor, tabela que ordena pelo título,
//  barra de progresso, avisos e o botão de copiar para o WhatsApp.

import { h, semAcento, limpar, numero, cmpLeitura, brDoDia, esc } from "./util.js";

/** As opções que batem com o texto, as mais parecidas primeiro: igual, começa
 *  com o texto, alguma palavra começa com ele e, por fim, contém em qualquer lugar. */
function filtrarOpcoes(lista, q, formatar, limite, pular = null) {
  const alvo = semAcento(q).trim();
  if (!alvo) {
    const saida = [];
    for (const o of lista) { if (pular && pular(o)) continue; saida.push(o); if (saida.length >= limite) break; }
    return saida;
  }
  const grupos = [[], [], [], []];
  for (const o of lista) {
    if (pular && pular(o)) continue;
    const t = semAcento(formatar(o));
    const i = t.indexOf(alvo);
    if (i < 0) continue;
    const g = t === alvo ? 0 : i === 0 ? 1 : /[\s(/\-·]/.test(t[i - 1]) ? 2 : 3;
    grupos[g].push(o);
  }
  return grupos.flat().slice(0, limite);
}

export function cartao(...filhos) {
  return h("section", { class: "cartao" }, ...filhos);
}

export function secao(titulo, descricao = "") {
  const desc = h("p", { class: "secao-desc" });
  if (descricao instanceof Node) desc.append(descricao); else desc.textContent = descricao;
  return [h("p", { class: "secao" }, titulo), desc];
}

/** Legenda (st.caption). Aceita texto ou {html}. */
export function legenda(conteudo) {
  const p = h("p", { class: "legenda" });
  if (conteudo && typeof conteudo === "object" && "html" in conteudo) p.innerHTML = conteudo.html;
  else if (conteudo instanceof Node) p.append(conteudo);
  else p.textContent = conteudo ?? "";
  return p;
}

export function aviso(tipo, ...textos) {
  return h("div", { class: `aviso ${tipo}`, role: tipo === "erro" ? "alert" : "status" },
    ...textos.filter(Boolean).map((t) => (t instanceof Node ? t : h("p", {}, t))));
}

export function colunas(classe, ...filhos) {
  return h("div", { class: `colunas ${classe || ""}` }, ...filhos);
}

export function expansor(titulo, filhos, aberto = false) {
  return h("details", { class: "expansor", open: aberto },
    h("summary", {}, titulo), h("div", { class: "expansor-corpo" }, ...[].concat(filhos)));
}

export function botao(rotulo, { primario = false, aoClicar, desabilitado = false, pequeno = false, titulo } = {}) {
  return h("button", {
    type: "button", class: `botao${primario ? " primario" : ""}${pequeno ? " pequeno" : ""}`,
    disabled: desabilitado, onclick: aoClicar, title: titulo,
  }, rotulo);
}

export function carregando(texto) {
  return h("div", { class: "carregando", role: "status" }, texto);
}

function rotuloDoCampo(rotulo, ajuda, paraId) {
  if (!rotulo) return null;
  return h("label", { class: "campo-rotulo", for: paraId },
    rotulo, ajuda ? h("span", { class: "ajuda", tabindex: "0", "data-ajuda": ajuda, "aria-label": ajuda }, "?") : null);
}

let contadorId = 0;
const novoId = () => `campo-${++contadorId}`;

// -----------------------------------------------------------------------------
// Controle segmentado (st.radio horizontal)
// -----------------------------------------------------------------------------

export function Segmentado({ opcoes, valor, formatar = String, aoMudar, rotulo = "" }) {
  let atual = opcoes.includes(valor) ? valor : opcoes[0];
  const grupo = h("div", { class: "segmentado", role: "group", "aria-label": rotulo });
  function desenhar() {
    limpar(grupo);
    for (const o of opcoes) {
      grupo.append(h("button", {
        type: "button", "aria-pressed": String(o === atual),
        onclick: () => { if (o !== atual) { atual = o; desenhar(); aoMudar && aoMudar(o); } },
      }, formatar(o)));
    }
  }
  desenhar();
  return {
    el: grupo,
    get valor() { return atual; },
    set valor(v) { atual = v; desenhar(); },
    redesenhar(novas, f) { opcoes = novas; if (f) formatar = f; if (!opcoes.includes(atual)) atual = opcoes[0]; desenhar(); },
  };
}

// -----------------------------------------------------------------------------
// Caixa de marcar (st.checkbox)
// -----------------------------------------------------------------------------

export function Caixa({ rotulo, valor = false, aoMudar, ajuda }) {
  const entrada = h("input", { type: "checkbox" });
  entrada.checked = Boolean(valor);
  entrada.addEventListener("change", () => aoMudar && aoMudar(entrada.checked));
  const el = h("label", { class: "caixa", title: ajuda || null }, entrada, h("span", {}, rotulo,
    ajuda ? h("span", { class: "ajuda", style: { marginLeft: "6px" }, "data-ajuda": ajuda, tabindex: "0" }, "?") : null));
  return { el, get valor() { return entrada.checked; }, set valor(v) { entrada.checked = Boolean(v); } };
}

// -----------------------------------------------------------------------------
// Campo de texto (st.text_input)
// -----------------------------------------------------------------------------

export function Texto({ rotulo, valor = "", placeholder = "", ajuda, aoMudar, tipo = "text", atraso = 350 }) {
  const id = novoId();
  const entrada = h("input", { id, class: "entrada", type: tipo, placeholder, autocomplete: tipo === "password" ? "current-password" : "off", spellcheck: "false" });
  entrada.value = valor;
  let temporizador;
  entrada.addEventListener("input", () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => aoMudar && aoMudar(entrada.value), atraso);
  });
  entrada.addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(temporizador); aoMudar && aoMudar(entrada.value, true); } });
  const el = h("div", { class: "campo" }, rotuloDoCampo(rotulo, ajuda, id), entrada);
  return { el, entrada, get valor() { return entrada.value; }, set valor(v) { entrada.value = v; } };
}

// -----------------------------------------------------------------------------
// Caixa de escolha com busca (st.selectbox)
// -----------------------------------------------------------------------------

export function Selecao({ rotulo, opcoes = [], valor = null, formatar = (v) => String(v ?? ""), placeholder = "Escolha",
  ajuda, aoMudar, limite = 400, desabilitado = false }) {
  let lista = opcoes, atual = lista.includes(valor) ? valor : null;
  let filtradas = [], ativo = -1;
  const id = novoId();
  const entrada = h("input", { id, type: "text", class: "combo-entrada", autocomplete: "off", spellcheck: "false", placeholder, role: "combobox", "aria-expanded": "false", disabled: desabilitado });
  const painel = h("div", { class: "combo-painel", role: "listbox", hidden: true });
  const caixa = h("div", { class: "combo" }, entrada, h("span", { class: "combo-seta" }), painel);
  const el = h("div", { class: "campo" }, rotuloDoCampo(rotulo, ajuda, id), caixa);

  const mostrarAtual = () => { entrada.value = atual == null ? "" : formatar(atual); };
  mostrarAtual();

  function desenhar() {
    limpar(painel);
    if (!filtradas.length) { painel.append(h("div", { class: "combo-nota" }, "Nenhuma opção com esse texto.")); return; }
    filtradas.forEach((o, i) => {
      const item = h("div", { class: `combo-item${i === ativo ? " ativo" : ""}${o === atual ? " marcado" : ""}`, role: "option" }, formatar(o));
      item.addEventListener("mousedown", (e) => { e.preventDefault(); escolher(o); });
      item.addEventListener("mousemove", () => { if (ativo !== i) { ativo = i; marcarAtivo(); } });
      painel.append(item);
    });
    if (filtradas.length >= limite) painel.append(h("div", { class: "combo-nota" }, `Mostrando as primeiras ${numero(limite)}. Digite para filtrar.`));
  }
  function marcarAtivo() {
    [...painel.querySelectorAll(".combo-item")].forEach((n, i) => n.classList.toggle("ativo", i === ativo));
    const n = painel.querySelectorAll(".combo-item")[ativo];
    if (n) n.scrollIntoView({ block: "nearest" });
  }
  function filtrar(q) {
    filtradas = filtrarOpcoes(lista, q, formatar, limite);
    ativo = filtradas.length ? (q.trim() ? 0 : Math.max(0, filtradas.indexOf(atual))) : -1;
    desenhar();
    if (ativo >= 0) marcarAtivo();
  }
  function abrir() { painel.hidden = false; entrada.setAttribute("aria-expanded", "true"); }
  function fechar() { painel.hidden = true; entrada.setAttribute("aria-expanded", "false"); }
  function escolher(o) {
    const mudou = o !== atual;
    atual = o; mostrarAtual(); fechar(); entrada.blur();
    if (mudou && aoMudar) aoMudar(o);
  }
  entrada.addEventListener("focus", () => { entrada.value = ""; entrada.placeholder = atual == null ? placeholder : formatar(atual); abrir(); filtrar(""); });
  entrada.addEventListener("input", () => { abrir(); filtrar(entrada.value); });
  entrada.addEventListener("blur", () => { fechar(); entrada.placeholder = placeholder; mostrarAtual(); });
  entrada.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (painel.hidden) { abrir(); filtrar(entrada.value); } ativo = Math.min(filtradas.length - 1, ativo + 1); marcarAtivo(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); ativo = Math.max(0, ativo - 1); marcarAtivo(); }
    else if (e.key === "Enter") { e.preventDefault(); if (filtradas[ativo] !== undefined) escolher(filtradas[ativo]); }
    else if (e.key === "Escape") { fechar(); entrada.blur(); }
  });
  return {
    el,
    get valor() { return atual; },
    set valor(v) { atual = lista.includes(v) ? v : null; mostrarAtual(); },
    definirOpcoes(novas, v = atual) { lista = novas; atual = lista.includes(v) ? v : null; mostrarAtual(); },
    set desabilitado(d) { entrada.disabled = d; },
  };
}

// -----------------------------------------------------------------------------
// Lista de escolha com etiquetas (st.multiselect)
// -----------------------------------------------------------------------------

export function MultiSelecao({ rotulo, opcoes = [], valor = [], formatar = (v) => String(v ?? ""), placeholder = "Escolha uma ou mais",
  ajuda, aoMudar, aceitarNovos = false, limite = 400 }) {
  let lista = opcoes, escolhidas = valor.filter((v) => aceitarNovos || lista.includes(v));
  let filtradas = [], ativo = -1;
  const id = novoId();
  const entrada = h("input", { id, type: "text", autocomplete: "off", spellcheck: "false", role: "combobox" });
  const limparTudo = h("button", { type: "button", class: "multi-limpar", title: "Limpar", "aria-label": "Limpar" }, "×");
  const multi = h("div", { class: "multi" });
  const painel = h("div", { class: "combo-painel", role: "listbox", hidden: true });
  const caixa = h("div", { class: "combo" }, multi, painel);
  const el = h("div", { class: "campo" }, rotuloDoCampo(rotulo, ajuda, id), caixa);

  function avisar() { aoMudar && aoMudar(escolhidas.slice()); }
  function desenharEtiquetas() {
    limpar(multi);
    for (const v of escolhidas) {
      const tirar = h("button", { type: "button", "aria-label": `Tirar ${formatar(v)}` }, "×");
      tirar.addEventListener("mousedown", (e) => { e.preventDefault(); escolhidas = escolhidas.filter((x) => x !== v); desenharEtiquetas(); filtrar(entrada.value); avisar(); });
      multi.append(h("span", { class: "etiqueta", title: formatar(v) }, h("span", {}, formatar(v)), tirar));
    }
    entrada.placeholder = escolhidas.length ? "" : placeholder;
    multi.append(entrada);
    if (escolhidas.length) multi.append(limparTudo);
  }
  function desenharPainel() {
    limpar(painel);
    const q = entrada.value.trim();
    if (aceitarNovos && q && !lista.some((o) => semAcento(formatar(o)) === semAcento(q)) && !escolhidas.includes(q)) {
      const novo = h("div", { class: `combo-item${ativo === -2 ? " ativo" : ""}` }, `Adicionar “${q}”`);
      novo.addEventListener("mousedown", (e) => { e.preventDefault(); adicionar(q); });
      painel.append(novo);
    }
    filtradas.forEach((o, i) => {
      const item = h("div", { class: `combo-item${i === ativo ? " ativo" : ""}`, role: "option" }, formatar(o));
      item.addEventListener("mousedown", (e) => { e.preventDefault(); adicionar(o); });
      painel.append(item);
    });
    if (!painel.children.length) painel.append(h("div", { class: "combo-nota" }, lista.length ? "Nenhuma opção com esse texto." : "Sem opções."));
    if (filtradas.length >= limite) painel.append(h("div", { class: "combo-nota" }, `Mostrando as primeiras ${numero(limite)}. Digite para filtrar.`));
  }
  function filtrar(q) {
    filtradas = filtrarOpcoes(lista, q, formatar, limite, (o) => escolhidas.includes(o));
    ativo = filtradas.length ? 0 : (aceitarNovos && q.trim() ? -2 : -1);
    desenharPainel();
  }
  function adicionar(o) {
    if (!escolhidas.includes(o)) escolhidas.push(o);
    entrada.value = "";
    desenharEtiquetas(); entrada.focus(); filtrar(""); avisar();
  }
  const abrir = () => { painel.hidden = false; };
  const fechar = () => { painel.hidden = true; };
  multi.addEventListener("mousedown", (e) => { if (e.target === multi) { e.preventDefault(); entrada.focus(); } });
  limparTudo.addEventListener("mousedown", (e) => { e.preventDefault(); escolhidas = []; desenharEtiquetas(); filtrar(""); avisar(); });
  entrada.addEventListener("focus", () => { abrir(); filtrar(entrada.value); });
  entrada.addEventListener("blur", () => { fechar(); entrada.value = ""; });
  entrada.addEventListener("input", () => { abrir(); filtrar(entrada.value); });
  entrada.addEventListener("keydown", (e) => {
    const itens = painel.querySelectorAll(".combo-item");
    if (e.key === "ArrowDown") { e.preventDefault(); ativo = Math.min(filtradas.length - 1, ativo + 1); desenharPainel(); itens[ativo]?.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "ArrowUp") { e.preventDefault(); ativo = Math.max(0, ativo - 1); desenharPainel(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (ativo >= 0 && filtradas[ativo] !== undefined) adicionar(filtradas[ativo]);
      else if (aceitarNovos && entrada.value.trim()) adicionar(entrada.value.trim());
    } else if (e.key === "Backspace" && !entrada.value && escolhidas.length) {
      escolhidas.pop(); desenharEtiquetas(); filtrar(""); avisar();
    } else if (e.key === "Escape") { fechar(); entrada.blur(); }
  });
  desenharEtiquetas();
  return {
    el,
    get valor() { return escolhidas.slice(); },
    set valor(v) { escolhidas = v.filter((x) => aceitarNovos || lista.includes(x)); desenharEtiquetas(); },
    definirOpcoes(novas, v = escolhidas) { lista = novas; escolhidas = v.filter((x) => aceitarNovos || lista.includes(x)); desenharEtiquetas(); },
  };
}

// -----------------------------------------------------------------------------
// Controle deslizante (st.slider) — um valor ou uma faixa [de, até]
// -----------------------------------------------------------------------------

export function Deslizante({ rotulo, min = 0, max = 100, passo = 1, valor, formatar = (v) => String(v), ajuda, aoMudar, desabilitado = false }) {
  const faixa = Array.isArray(valor);
  let atual = faixa ? valor.slice() : valor ?? min;
  const id = novoId();
  const fundo = h("div", { class: "fundo" }), cheio = h("div", { class: "cheio" });
  const a = h("input", { id, type: "range", min, max, step: passo, disabled: desabilitado, "aria-label": rotulo });
  const b = faixa ? h("input", { type: "range", min, max, step: passo, disabled: desabilitado, "aria-label": `${rotulo} (até)` }) : null;
  const mostrador = h("span", { class: "deslizante-valor" });
  const trilho = h("div", { class: "trilho" }, fundo, cheio, a, b);
  const linha = h("div", { class: `deslizante${desabilitado ? " desabilitado" : ""}` }, trilho, mostrador);
  const el = h("div", { class: "campo" }, rotuloDoCampo(rotulo, ajuda, id), linha);

  function pintar() {
    const total = (max - min) || 1;
    if (faixa) {
      const [de, ate] = atual;
      cheio.style.left = `${((de - min) / total) * 100}%`;
      cheio.style.right = `${100 - ((ate - min) / total) * 100}%`;
      mostrador.textContent = de === ate ? formatar(de) : `${formatar(de)} – ${formatar(ate)}`;
    } else {
      cheio.style.left = "0"; cheio.style.right = `${100 - ((atual - min) / total) * 100}%`;
      mostrador.textContent = formatar(atual);
    }
  }
  function ler() {
    if (faixa) {
      let de = Number(a.value), ate = Number(b.value);
      if (de > ate) [de, ate] = [ate, de];
      atual = [de, ate];
    } else atual = Number(a.value);
    pintar();
  }
  function escrever() {
    if (faixa) { a.value = atual[0]; b.value = atual[1]; } else a.value = atual;
    pintar();
  }
  for (const entrada of [a, b].filter(Boolean)) {
    entrada.addEventListener("input", ler);
    entrada.addEventListener("change", () => { ler(); aoMudar && aoMudar(faixa ? atual.slice() : atual); });
  }
  escrever();
  return {
    el,
    get valor() { return faixa ? atual.slice() : atual; },
    set valor(v) { atual = faixa ? v.slice() : v; escrever(); },
    set desabilitado(d) { a.disabled = d; if (b) b.disabled = d; linha.classList.toggle("desabilitado", d); },
  };
}

// -----------------------------------------------------------------------------
// Barra de progresso
// -----------------------------------------------------------------------------

export function Progresso() {
  const barra = h("div");
  const texto = h("div", { class: "progresso-texto" });
  const el = h("div", { class: "progresso" }, h("div", { class: "progresso-barra" }, barra), texto);
  return {
    el,
    avancar(fracao, mensagem) {
      barra.style.width = `${Math.max(0, Math.min(1, fracao)) * 100}%`;
      if (mensagem != null) texto.textContent = mensagem;
    },
    texto(mensagem) { texto.textContent = mensagem; },
  };
}

// -----------------------------------------------------------------------------
// Tabela (st.dataframe): ordena clicando no título, mostra aos poucos
// -----------------------------------------------------------------------------

const LINKS = { "Link PNCP": "Abrir no PNCP", "Fonte PNCP": "Abrir no PNCP", "Ficha CNES": "Abrir a ficha" };
const DATAS = new Set(["Último plantão"]);
const DINHEIRO = new Set(["Valor estimado (R$)", "Valor nos contratos (R$)"]);
const SITUACAO = { "Já fez plantão com a PRC": "s0", "Nosso sistema e CNES": "s0", "No cadastro, sem plantão": "s1", "Só no nosso sistema": "s1", "Fora do nosso cadastro": "s2", "Só no CNES": "s2" };

export function formatarCelula(coluna, valor) {
  if (valor == null || (typeof valor === "number" && Number.isNaN(valor))) return "";
  if (DATAS.has(coluna)) return typeof valor === "number" ? brDoDia(valor) : String(valor);
  if (DINHEIRO.has(coluna)) return Number(valor).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return String(valor);
}

export function Tabela(linhas, { colunas = null, passo = 300 } = {}) {
  colunas = colunas || (linhas.length ? Object.keys(linhas[0]).filter((c) => !c.startsWith("_")) : []);
  let ordem = null, crescente = true, mostradas = passo, dados = linhas;
  const caixa = h("div", { class: "tabela-caixa" });
  const rodape = h("div");
  const el = h("div", {}, caixa, rodape);
  const numerica = Object.fromEntries(colunas.map((c) => [c, !DATAS.has(c) && linhas.some((l) => typeof l[c] === "number") && linhas.every((l) => l[c] == null || l[c] === "" || typeof l[c] === "number")]));

  function ordenar() {
    if (!ordem) { dados = linhas; return; }
    const c = ordem;
    dados = linhas.slice().sort((x, y) => {
      const a = x[c], b = y[c];
      const va = a == null || a === "" || (typeof a === "number" && Number.isNaN(a));
      const vb = b == null || b === "" || (typeof b === "number" && Number.isNaN(b));
      if (va || vb) return va && vb ? 0 : va ? 1 : -1;
      const r = typeof a === "number" && typeof b === "number" ? a - b : cmpLeitura(a, b);
      return crescente ? r : -r;
    });
  }
  function desenhar() {
    const cab = h("tr", {}, colunas.map((c) => h("th", {
      scope: "col", title: "Clique para ordenar",
      onclick: () => { if (ordem === c) crescente = !crescente; else { ordem = c; crescente = true; } ordenar(); desenhar(); },
    }, c, h("span", { class: "sinal" }, ordem === c ? (crescente ? "↑" : "↓") : ""))));
    const corpo = document.createDocumentFragment();
    for (const l of dados.slice(0, mostradas)) {
      const tr = document.createElement("tr");
      for (const c of colunas) {
        const td = document.createElement("td");
        const v = l[c];
        if (LINKS[c] && v) {
          td.append(h("a", { href: v, target: "_blank", rel: "noopener noreferrer" }, LINKS[c]));
        } else if (SITUACAO[v] && (c === "No nosso sistema" || c === "Onde aparece")) {
          td.append(h("span", { class: `situacao ${SITUACAO[v]}` }, v));
        } else {
          const texto = formatarCelula(c, v);
          td.textContent = texto;
          if (texto.length > 40) td.title = texto;
          if (numerica[c] || DINHEIRO.has(c)) td.className = "num";
        }
        tr.append(td);
      }
      corpo.append(tr);
    }
    limpar(caixa).append(h("table", { class: "tabela" }, h("thead", {}, cab), h("tbody", {}, corpo)));
    limpar(rodape);
    if (dados.length > mostradas) {
      rodape.append(h("div", { class: "tabela-mais" }, botao(`Mostrar mais ${numero(Math.min(passo, dados.length - mostradas))} (de ${numero(dados.length)})`, {
        pequeno: true, aoClicar: () => { mostradas += passo; desenhar(); },
      })));
    }
  }
  desenhar();
  return { el };
}

// -----------------------------------------------------------------------------
// Copiar para a área de transferência (com o jeito antigo de reserva)
// -----------------------------------------------------------------------------

export async function copiarTexto(texto) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(texto); return true; } catch { /* tenta o jeito antigo */ }
  }
  const area = h("textarea", { readonly: true, style: { position: "fixed", opacity: "0" } });
  area.value = texto;
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}

export function botaoCopiar(textoOuFuncao, rotulo) {
  const b = botao(rotulo, { primario: true });
  b.addEventListener("click", async () => {
    const texto = typeof textoOuFuncao === "function" ? textoOuFuncao() : textoOuFuncao;
    const ok = await copiarTexto(texto);
    b.textContent = ok ? "Copiado. Agora é só colar no WhatsApp" : "Não deu para copiar: selecione o texto abaixo";
    setTimeout(() => { b.textContent = rotulo; }, 2500);
  });
  return b;
}

/** Dica que segue o mouse (o tooltip do mapa). */
export const dica = {
  el: null,
  mostrar(html, evento) {
    if (!this.el) this.el = document.getElementById("dica");
    this.el.innerHTML = html;
    this.el.hidden = false;
    this.el.style.left = `${evento.clientX}px`;
    this.el.style.top = `${evento.clientY}px`;
  },
  esconder() { if (this.el) this.el.hidden = true; },
};

export { esc };
