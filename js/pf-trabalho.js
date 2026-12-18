// =============================================================================
//  WEB WORKER: baixa o arquivo PF de um estado pelo proxy e monta a foto
// =============================================================================
//  Roda fora da tela (a página não trava enquanto lê dezenas de MB). Recebe
//  {proxy, uf, codigo, tabelaCbo, guardada} e responde com mensagens:
//    {tipo: "andamento", fracao, texto}
//    {tipo: "mesmo"}                      o mês guardado ainda é o mais novo
//    {tipo: "pronto", info, gz}           a foto, em JSON comprimido (gzip)
//    {tipo: "erro", mensagem}

import { lerDbc } from "./dbc.js";
import { novoMontador, COLUNAS_PF } from "./pf-montar.js";

const MESES_PARA_TRAS = 8;
let ultimoAviso = 0;

function avisar(fracao, texto, sempre = false) {
  const agora = Date.now();
  if (!sempre && agora - ultimoAviso < 150) return;
  ultimoAviso = agora;
  postMessage({ tipo: "andamento", fracao, texto });
}

const mb = (bytes) => `${(bytes / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
const doisDigitos = (n) => String(n).padStart(2, "0");

/** {ano, mes} de k meses antes do mês atual. */
function mesesAntes(k) {
  const hoje = new Date();
  const total = hoje.getFullYear() * 12 + hoje.getMonth() - k;
  return { ano: Math.floor(total / 12), mes: (total % 12) + 1 };
}

/** Tamanho do arquivo no DATASUS (pelo proxy), ou null se ainda não existe. */
async function tamanhoNoDatasus(url) {
  let r;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      r = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (r.status === 200) return Number(r.headers.get("X-Tamanho")) || 0;
      if (r.status === 404) return null;
    } catch { /* tenta de novo */ }
    await new Promise((ok) => setTimeout(ok, 1500 * (tentativa + 1)));
  }
  if (r && r.status === 404) return null;
  throw new Error(r ? `o proxy respondeu ${r.status} (o FTP do DATASUS pode estar fora do ar)` : "não consegui falar com o proxy");
}

async function baixar(url, nome, tamanho) {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`o proxy respondeu ${r.status} ao baixar ${nome}`);
  const total = Number(r.headers.get("X-Tamanho")) || tamanho || 0;
  const leitor = r.body.getReader();
  const partes = [];
  let recebidos = 0;
  for (;;) {
    const { value, done } = await leitor.read();
    if (done) break;
    partes.push(value);
    recebidos += value.length;
    avisar(0.03 + 0.47 * (total ? recebidos / total : 0), `Baixando ${nome} do DATASUS: ${mb(recebidos)}${total ? ` de ${mb(total)}` : ""}...`);
  }
  if (total && recebidos !== total) throw new Error(`o download veio incompleto (${mb(recebidos)} de ${mb(total)}); tente de novo`);
  const dados = new Uint8Array(recebidos);
  let pos = 0;
  for (const p of partes) { dados.set(p, pos); pos += p.length; }
  return dados;
}

onmessage = async ({ data }) => {
  const { proxy, uf, codigo, tabelaCbo, guardada } = data;
  try {
    // 1) o mês mais novo publicado (o DATASUS publica com um ou dois meses de atraso)
    const [mesG, anoG] = guardada ? guardada.split("/").map(Number) : [0, 0];
    let escolhido = null;
    for (let k = 1; k <= MESES_PARA_TRAS; k++) {
      const { ano, mes } = mesesAntes(k);
      if (guardada && ano * 12 + mes <= anoG * 12 + mesG) { postMessage({ tipo: "mesmo" }); return; }
      const nome = `PF${uf}${doisDigitos(ano % 100)}${doisDigitos(mes)}.dbc`;
      avisar(0.01, `Procurando o arquivo mais recente do DATASUS (${doisDigitos(mes)}/${ano})...`, true);
      const tamanho = await tamanhoNoDatasus(`${proxy}/pf/${nome}`);
      if (tamanho !== null) { escolhido = { ano, mes, nome, tamanho }; break; }
    }
    if (!escolhido) throw new Error(`não achei o arquivo de ${uf} dos últimos ${MESES_PARA_TRAS} meses no DATASUS`);
    const competencia = `${doisDigitos(escolhido.mes)}/${escolhido.ano}`;

    // 2) baixar
    const dados = await baixar(`${proxy}/pf/${escolhido.nome}`, escolhido.nome, escolhido.tamanho);

    // 3) ler e montar a foto (a mesma da pasta dados/cnes)
    avisar(0.5, "Lendo o arquivo do DATASUS...", true);
    const montador = novoMontador();
    lerDbc(dados, COLUNAS_PF, montador.registro, (f) => avisar(0.5 + 0.42 * f, `Lendo o arquivo do DATASUS: ${Math.round(f * 100)}%`));
    const pacote = montador.resultado({ uf, codigo, competencia, tabelaCbo });

    // 4) comprimir para guardar no navegador
    avisar(0.94, "Guardando neste navegador...", true);
    const json = new TextEncoder().encode(JSON.stringify(pacote));
    const gz = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    postMessage({ tipo: "pronto", info: pacote.info, gz }, [gz]);
  } catch (erro) {
    postMessage({ tipo: "erro", mensagem: erro && erro.message ? erro.message : String(erro) });
  }
};
