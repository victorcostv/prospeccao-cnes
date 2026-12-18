// =============================================================================
//  LEITURA DO .dbc DO DATASUS — o arquivo mensal de profissionais (PF)
// =============================================================================
//  Tradução do pncp.py (ler_dbc e _explodir). O .dbc é um .dbf (tabela do
//  dBase) compactado com o "implode" da PKWare; a descompactação segue o
//  blast.c, de Mark Adler (autor do zlib), com tabelas de consulta direta
//  em vez de ler bit a bit. Roda no navegador (num Web Worker) e no Node.

// --- tabelas fixas do algoritmo (copiadas do blast.c) ---
// Cada byte descreve um trecho de símbolos: os 4 bits de baixo são o tamanho
// do código e os 4 de cima dizem quantos símbolos seguidos têm esse tamanho.
const LITERAIS = [
  11, 124, 8, 7, 28, 7, 188, 13, 76, 4, 10, 8, 12, 10, 12, 10, 8, 23, 8,
  9, 7, 6, 7, 8, 7, 6, 55, 8, 23, 24, 12, 11, 7, 9, 11, 12, 6, 7, 22, 5,
  7, 24, 6, 11, 9, 6, 7, 22, 7, 11, 38, 7, 9, 8, 25, 11, 8, 11, 9, 12,
  8, 12, 5, 38, 5, 38, 5, 11, 7, 5, 6, 21, 6, 10, 53, 8, 7, 24, 10, 27,
  44, 253, 253, 253, 252, 252, 252, 13, 12, 45, 12, 45, 12, 61, 12, 45,
  44, 173,
];
const COMPRIMENTOS = [2, 35, 36, 53, 38, 23];
const DISTANCIAS = [2, 20, 53, 230, 247, 151, 248];
const BASE = [3, 2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264];
const EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
const MAX_BITS = 13;
const JANELA = 4096;               // distância máxima que uma cópia pode alcançar

/** Tabela de consulta direta para um código de Huffman: olhando os próximos
 *  N bits de uma vez, diz o símbolo e quantos bits ele ocupa
 *  ((símbolo << 4) | tamanho). */
function tabelaRapida(compacta) {
  const tamanhos = [];
  for (const b of compacta) for (let k = 0; k <= b >> 4; k++) tamanhos.push(b & 15);
  const contagem = new Array(MAX_BITS + 1).fill(0);
  for (const t of tamanhos) contagem[t]++;
  const deslocamento = new Array(MAX_BITS + 2).fill(0);
  for (let t = 1; t < MAX_BITS; t++) deslocamento[t + 1] = deslocamento[t] + contagem[t];
  const simbolos = new Array(tamanhos.length).fill(0);
  tamanhos.forEach((t, simbolo) => { if (t) simbolos[deslocamento[t]++] = simbolo; });
  const maior = Math.max(...tamanhos);
  const tabela = new Int32Array(1 << maior);
  for (let padrao = 0; padrao < 1 << maior; padrao++) {
    let codigo = 0, primeiro = 0, indice = 0, achou = false;
    for (let t = 1; t <= maior; t++) {
      codigo |= ((padrao >> (t - 1)) & 1) ^ 1;          // o código vem invertido
      const quantos = contagem[t];
      if (codigo < primeiro + quantos) { tabela[padrao] = (simbolos[indice + codigo - primeiro] << 4) | t; achou = true; break; }
      indice += quantos;
      primeiro = (primeiro + quantos) << 1;
      codigo <<= 1;
    }
    if (!achou) throw new Error("tabela de Huffman incompleta");
  }
  return [tabela, (1 << maior) - 1];
}

const [TAB_LIT, MASC_LIT] = tabelaRapida(LITERAIS);
const [TAB_COMP, MASC_COMP] = tabelaRapida(COMPRIMENTOS);
const [TAB_DIST, MASC_DIST] = tabelaRapida(DISTANCIAS);

/** Descompacta o fluxo que começa em dados[inicio], entregando os bytes em
 *  blocos de ~4 MB (cada bloco é uma vista que só vale até o próximo). */
export function* explodir(dados, inicio, tamanhoBloco = 1 << 22) {
  const n = dados.length;
  let pos = inicio, buf = 0, nbits = 0;
  const precisa = (k) => {
    while (nbits < k) { buf |= (pos < n ? dados[pos] : 0) << nbits; pos++; nbits += 8; }
  };

  precisa(16);
  const literaisCodificados = buf & 0xff;
  const bitsDicionario = (buf >>> 8) & 0xff;
  buf >>>= 16; nbits -= 16;
  if (literaisCodificados > 1 || bitsDicionario < 4 || bitsDicionario > 6) {
    throw new Error("isto não parece um .dbc do DATASUS (cabeçalho inválido)");
  }

  const saida = new Uint8Array(tamanhoBloco + JANELA + 1024);
  let o = 0;
  for (;;) {
    precisa(16);
    if (buf & 1) {                                   // 1 = copiar trecho já escrito
      buf >>>= 1;
      let e = TAB_COMP[buf & MASC_COMP];
      let t = e & 15;
      buf >>>= t;
      const s = e >> 4;
      const x = EXTRA[s];
      const comprimento = BASE[s] + (buf & ((1 << x) - 1));
      buf >>>= x;
      nbits -= 1 + t + x;
      if (comprimento === 519) break;                // código de fim

      precisa(14);
      e = TAB_DIST[buf & MASC_DIST];
      t = e & 15;
      buf >>>= t;
      const xd = comprimento === 2 ? 2 : bitsDicionario;
      const distancia = ((e >> 4) << xd) + (buf & ((1 << xd) - 1)) + 1;
      buf >>>= xd;
      nbits -= t + xd;

      let de = o - distancia;
      if (de < 0) throw new Error("arquivo .dbc corrompido (distância inválida)");
      for (let k = 0; k < comprimento; k++) saida[o++] = saida[de++];   // cópia que se sobrepõe repete o padrão
    } else if (literaisCodificados) {                // 0 = byte literal
      const e = TAB_LIT[(buf >>> 1) & MASC_LIT];
      const t = e & 15;
      saida[o++] = e >> 4;
      buf >>>= 1 + t; nbits -= 1 + t;
    } else {
      saida[o++] = (buf >>> 1) & 0xff;
      buf >>>= 9; nbits -= 9;
    }
    if (o > tamanhoBloco + JANELA) {               // entrega o bloco e guarda a janela
      yield saida.subarray(0, o - JANELA);
      saida.copyWithin(0, o - JANELA, o);
      o = JANELA;
    }
    if (pos > n + 8) throw new Error("arquivo .dbc terminou antes da hora (download incompleto?)");
  }
  if (o) yield saida.subarray(0, o);
}

// --- cabeçalho e registros do .dbf que sai da descompactação ---

const ESPACO = new Uint8Array(256);
for (const b of [9, 10, 11, 12, 13, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0]) ESPACO[b] = 1;   // o que o .strip() do Python tira

function texto(bytes, ini, fim) {
  while (ini < fim && ESPACO[bytes[ini]]) ini++;
  while (fim > ini && ESPACO[bytes[fim - 1]]) fim--;
  let s = "";
  for (let i = ini; i < fim; i++) s += String.fromCharCode(bytes[i]);   // latin-1
  return s;
}

/** Os campos do .dbf: [{nome, ini, fim}] (posições dentro do registro, já
 *  contando o 1º byte, que marca registro apagado). */
export function camposDoDbc(dados) {
  const dv = new DataView(dados.buffer, dados.byteOffset, dados.byteLength);
  const tamanhoCab = dv.getUint16(8, true);
  const campos = [];
  let pos = 32, ini = 1;
  while (pos + 32 <= tamanhoCab && dados[pos] !== 0x0d) {
    let nome = "";
    for (let k = 0; k < 11 && dados[pos + k] !== 0; k++) nome += String.fromCharCode(dados[pos + k]);
    const tamanho = dados[pos + 16];
    campos.push({ nome: nome.trim(), ini, fim: ini + tamanho });
    ini += tamanho;
    pos += 32;
  }
  return campos;
}

/** Percorre os registros do .dbc chamando aoRegistro(valores), com os valores
 *  das 'colunas' pedidas, na mesma ordem, como texto sem espaços nas pontas
 *  (coluna que não existe no arquivo vem vazia). Devolve quantos registros
 *  foram lidos. aoAvancar recebe a fração já lida, de 0 a 1. */
export function lerDbc(dados, colunas, aoRegistro, aoAvancar) {
  if (dados.length < 32) throw new Error("o arquivo está vazio ou incompleto");
  const dv = new DataView(dados.buffer, dados.byteOffset, dados.byteLength);
  const total = dv.getUint32(4, true);
  const tamanhoCab = dv.getUint16(8, true);
  const tamanhoReg = dv.getUint16(10, true);
  const porNome = new Map(camposDoDbc(dados).map((c) => [c.nome.toUpperCase(), c]));
  const escolhidos = colunas.map((c) => porNome.get(c.toUpperCase()) || null);

  let sobra = null, entregues = 0;
  for (let bloco of explodir(dados, tamanhoCab + 4)) {
    if (sobra) {
      const junto = new Uint8Array(sobra.length + bloco.length);
      junto.set(sobra); junto.set(bloco, sobra.length);
      bloco = junto;
    }
    const inteiros = Math.floor(bloco.length / tamanhoReg) * tamanhoReg;
    for (let i = 0; i < inteiros; i += tamanhoReg) {
      if (entregues >= total) return entregues;
      entregues++;
      if (aoAvancar && entregues % 25000 === 0) aoAvancar(entregues / total);
      if (bloco[i] === 0x2a) continue;               // '*': registro apagado
      const valores = new Array(escolhidos.length);
      for (let k = 0; k < escolhidos.length; k++) {
        const c = escolhidos[k];
        valores[k] = c ? texto(bloco, i + c.ini, i + c.fim) : "";
      }
      aoRegistro(valores);
    }
    sobra = bloco.slice(inteiros);
  }
  return entregues;
}
