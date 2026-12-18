// =============================================================================
//  PROXY DO CNES — para a Prospecção CNES consultar o portal ao vivo
// =============================================================================
//  O portal do CNES (cnes.datasus.gov.br) e o FTP do DATASUS não deixam
//  outros sites os lerem pelo navegador. Este Worker do Cloudflare repassa só
//  duas coisas, com a permissão para o site:
//    /services/...        consultas do CNES (unidades, profissionais)
//    /pf/PFUFAAMM.dbc     o arquivo mensal de profissionais do estado, do FTP
//                         do DATASUS (o mesmo que a ferramenta em Python baixava)
//  Não é um proxy aberto: só fala com o DATASUS e só responde ao site.
//
//  Como publicar (grátis, uns 3 minutos):
//    1. dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
//    2. dê um nome (ex.: cnes-proxy) -> Deploy -> Edit code
//    3. apague o código de exemplo, cole este arquivo inteiro -> Deploy
//    4. copie o endereço (https://cnes-proxy.SEU-USUARIO.workers.dev) e cole
//       nas configurações do site (engrenagem) -> Testar e salvar
//
//  O Worker roda no ponto do Cloudflare mais perto de quem usa (no Brasil,
//  Rio ou São Paulo), então o DATASUS vê um acesso daqui.

import { connect } from "cloudflare:sockets";

const SITES_PERMITIDOS = [
  "https://victorcostv.github.io",
  "http://localhost:8000",
];
const FTP_SERVIDOR = "ftp.datasus.gov.br";
const FTP_PASTA_PF = "/dissemin/publicos/CNES/200508_/Dados/PF";
const NAVEGADOR = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// --- FTP, só o necessário para baixar um arquivo -----------------------------

function controleFtp(socket) {
  return { leitor: socket.readable.getReader(), escritor: socket.writable.getWriter(), texto: "", dec: new TextDecoder(), enc: new TextEncoder() };
}

// Lê uma resposta do FTP (inclusive as de várias linhas): {codigo, texto}.
async function respostaFtp(c) {
  for (;;) {
    const linhas = c.texto.split("\r\n");
    while (linhas.length > 1) {
      const m = linhas[0].match(/^(\d{3})([ -])/);
      if (!m) { linhas.shift(); continue; }
      if (m[2] === " ") { c.texto = linhas.slice(1).join("\r\n"); return { codigo: Number(m[1]), texto: linhas[0] }; }
      const fim = linhas.findIndex((l, i) => i > 0 && i < linhas.length - 1 && l.startsWith(m[1] + " "));
      if (fim < 0) break;
      c.texto = linhas.slice(fim + 1).join("\r\n");
      return { codigo: Number(m[1]), texto: linhas.slice(0, fim + 1).join("\n") };
    }
    c.texto = linhas.join("\r\n");
    const { value, done } = await c.leitor.read();
    if (done) throw new Error("o FTP do DATASUS fechou a conexão");
    c.texto += c.dec.decode(value, { stream: true });
  }
}

async function comandoFtp(c, linha) {
  await c.escritor.write(c.enc.encode(linha + "\r\n"));
  return respostaFtp(c);
}

async function arquivoPf(base, metodo, cors) {
  const socket = connect({ hostname: FTP_SERVIDOR, port: 21 });
  const c = controleFtp(socket);
  const erro = (texto, status = 502) => { socket.close(); return new Response(texto, { status, headers: cors }); };
  let r = await respostaFtp(c);
  if (r.codigo !== 220) return erro(`FTP do DATASUS: ${r.texto}`);
  r = await comandoFtp(c, "USER anonymous");
  if (r.codigo === 331) r = await comandoFtp(c, "PASS anonymous@");
  if (r.codigo !== 230) return erro(`FTP do DATASUS: ${r.texto}`);
  r = await comandoFtp(c, "TYPE I");
  r = await comandoFtp(c, "CWD " + FTP_PASTA_PF);
  if (r.codigo !== 250) return erro(`FTP do DATASUS: ${r.texto}`);
  let nome = "", tamanho = "";
  for (const variante of [`${base}.dbc`, `${base}.DBC`]) {
    r = await comandoFtp(c, "SIZE " + variante);
    if (r.codigo === 213) { nome = variante; tamanho = r.texto.slice(4).trim(); break; }
  }
  if (!nome) return erro(`${base}.dbc ainda não está no DATASUS.`, 404);
  const cabecalhos = { ...cors, "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Tamanho": tamanho };
  if (metodo === "HEAD") { socket.close(); return new Response(null, { status: 200, headers: cabecalhos }); }

  // modo passivo: o servidor diz em que porta mandar o arquivo
  let servidor = FTP_SERVIDOR, porta = 0;
  r = await comandoFtp(c, "EPSV");
  const epsv = r.codigo === 229 && r.texto.match(/\(\|\|\|(\d+)\|\)/);
  if (epsv) porta = Number(epsv[1]);
  else {
    r = await comandoFtp(c, "PASV");
    const pasv = r.texto.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
    if (!pasv) return erro(`FTP do DATASUS: ${r.texto}`);
    servidor = pasv.slice(1, 5).join(".");
    porta = Number(pasv[5]) * 256 + Number(pasv[6]);
  }
  const dados = connect({ hostname: servidor, port: porta });
  await dados.opened;
  r = await comandoFtp(c, "RETR " + nome);
  if (r.codigo !== 150 && r.codigo !== 125) { dados.close(); return erro(`FTP do DATASUS: ${r.texto}`); }
  return new Response(dados.readable, { status: 200, headers: cabecalhos });
}

// --- o Worker ----------------------------------------------------------------

export default {
  async fetch(pedido) {
    const origem = pedido.headers.get("Origin") || "";
    const permitido = SITES_PERMITIDOS.includes(origem) ? origem : SITES_PERMITIDOS[0];
    const cors = {
      "Access-Control-Allow-Origin": permitido,
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Cache-Control, Pragma",
      "Access-Control-Expose-Headers": "X-Tamanho",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (pedido.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(pedido.url);
    const metodo = pedido.method;

    // O arquivo mensal de profissionais (PF) de um estado: /pf/PFRJ2610.dbc
    const pf = url.pathname.match(/^\/pf\/(PF[A-Za-z]{2}\d{4})\.dbc$/i);
    if (pf && (metodo === "GET" || metodo === "HEAD")) {
      try {
        return await arquivoPf(pf[1].toUpperCase(), metodo, cors);
      } catch (e) {
        return new Response(`Não consegui falar com o FTP do DATASUS (${e.message}).`, { status: 502, headers: cors });
      }
    }

    if (metodo !== "GET" || !url.pathname.startsWith("/services/")) {
      return new Response("Este proxy só repassa consultas /services/ do CNES e o arquivo /pf/ do DATASUS (FTP).", { status: 404, headers: cors });
    }
    const alvo = `https://cnes.datasus.gov.br${url.pathname}${url.search}`;
    const resposta = await fetch(alvo, {
      headers: {
        "Accept": "application/json",
        "Referer": "https://cnes.datasus.gov.br/",
        "User-Agent": NAVEGADOR,
      },
      // 1 hora de cache para o que deu certo, como a ferramenta; erro não fica guardado
      cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 3600, "404": 60, "500-599": -1 } },
    });
    const deuCerto = resposta.status >= 200 && resposta.status < 300;
    return new Response(resposta.body, {
      status: resposta.status,
      headers: {
        ...cors,
        "Content-Type": resposta.headers.get("Content-Type") || "application/json; charset=utf-8",
        "Cache-Control": deuCerto ? "public, max-age=3600" : "no-store",
      },
    });
  },
};
