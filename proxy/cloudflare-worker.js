// =============================================================================
//  PROXY DO CNES — para a Prospecção CNES consultar o portal ao vivo
// =============================================================================
//  O portal do CNES (cnes.datasus.gov.br) não deixa outros sites o
//  consultarem pelo navegador (CORS). Este Worker do Cloudflare repassa só as
//  consultas /services/... do CNES e devolve a resposta com a permissão para
//  o site da ferramenta. Não é um proxy aberto: só fala com o CNES e só
//  responde ao endereço do site.
//
//  Como publicar (grátis, uns 3 minutos):
//    1. dash.cloudflare.com -> Workers & Pages -> Create -> Create Worker
//    2. dê um nome (ex.: cnes-proxy) -> Deploy -> Edit code
//    3. apague o código de exemplo, cole este arquivo inteiro -> Deploy
//    4. copie o endereço (https://cnes-proxy.SEU-USUARIO.workers.dev) e cole
//       nas configurações do site (engrenagem) -> Testar e salvar
//
//  O Worker roda no ponto do Cloudflare mais perto de quem usa (no Brasil,
//  Rio ou São Paulo), então o CNES vê um acesso daqui.

const SITES_PERMITIDOS = [
  "https://victorcostv.github.io",
  "http://localhost:8000",
];

export default {
  async fetch(pedido) {
    const origem = pedido.headers.get("Origin") || "";
    const permitido = SITES_PERMITIDOS.includes(origem) ? origem : SITES_PERMITIDOS[0];
    const cors = {
      "Access-Control-Allow-Origin": permitido,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, Cache-Control, Pragma",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    if (pedido.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(pedido.url);
    if (pedido.method !== "GET" || !url.pathname.startsWith("/services/")) {
      return new Response("Este proxy só repassa consultas /services/ do CNES.", { status: 404, headers: cors });
    }
    const alvo = `https://cnes.datasus.gov.br${url.pathname}${url.search}`;
    const resposta = await fetch(alvo, {
      headers: {
        "Accept": "application/json",
        "Referer": "https://cnes.datasus.gov.br/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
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
