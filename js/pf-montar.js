// =============================================================================
//  A FOTO DO CNES DE UM ESTADO, A PARTIR DO ARQUIVO PF DO DATASUS
// =============================================================================
//  Faz no navegador o mesmo que o pncp.py (_montar_indice) e o
//  scripts/montar_dados.py (montar_estado) fazem no computador: lê o arquivo
//  mensal de profissionais do estado e monta, numa passada só,
//    - o resumo do mapa (médicos por município e por CBO);
//    - por município: pessoas, unidades, CBOs e vínculos (o que as telas usam);
//    - o índice CNPJ -> municípios (o cruzamento com o PNCP).
//  Entram os médicos de todas as naturezas e, de qualquer ocupação, quem está
//  em unidade com CNPJ (próprio ou de mantenedora) fora da administração
//  pública — exatamente as duas listas da ferramenta em Python.

export const COLUNAS_PF = ["CPF_CNPJ", "CNPJ_MAN", "CNES", "CODUFMUN", "NOMEPROF", "CNS_PROF", "CBO", "CONSELHO", "REGISTRO", "NAT_JUR"];
const [CPF_CNPJ, CNPJ_MAN, CNES, CODUFMUN, NOMEPROF, CNS_PROF, CBO, CONSELHO, REGISTRO, NAT_JUR] = COLUNAS_PF.keys();

const semZerosNasPontas = (texto) => texto.replace(/^0+|0+$/g, "");

/** CBO 225xxx (família dos médicos) e os antigos 2231xx. */
export function cboDeMedico(cbo) {
  const c = String(cbo || "").trim().toUpperCase();
  return c.startsWith("225") || c.startsWith("2231");
}

/** Igual ao pncp.registro_profissional: 'CRM 123456'. */
export function registroProfissional(conselho, registro) {
  registro = String(registro || "").trim();
  if (!/\d/.test(registro) || !semZerosNasPontas(registro)) return "";
  if (String(conselho).trim() === "71") return `CRM ${registro}`;
  return conselho ? `Conselho ${conselho} nº ${registro}` : registro;
}

// chave numérica de um vínculo (pessoa, unidade, CBO): ordenar a chave é
// ordenar o trio, como o sorted() do Python
const U = 65536, C = 4096;

export function novoMontador() {
  const porMunicipio = new Map();
  const unidadeAttr = new Map();          // CNES -> [CPF_CNPJ, CNPJ_MAN]
  const cnpjMunicipios = new Map();
  const medicosPorMun = new Map();        // município -> CBO -> pessoas
  const medicosEstado = new Map();        // CBO -> pessoas
  const todosMedicos = new Set();
  let linhas = 0;

  function guardar(v, deCnpj) {
    const mun = v[CODUFMUN];
    if (!mun) return;
    let b = porMunicipio.get(mun);
    if (!b) porMunicipio.set(mun, (b = { pessoas: new Map(), unidades: new Map(), cbos: new Map(), vinculos: new Set() }));
    const chave = v[CNS_PROF] || "NOME:" + v[NOMEPROF];
    const registro = registroProfissional(v[CONSELHO], v[REGISTRO]);
    let p = b.pessoas.get(chave);
    if (!p) b.pessoas.set(chave, (p = [b.pessoas.size, v[NOMEPROF], v[CNS_PROF], registro]));
    else if (registro && !p[3]) p[3] = registro;
    let u = b.unidades.get(v[CNES]);
    if (u === undefined) b.unidades.set(v[CNES], (u = b.unidades.size));
    let c = b.cbos.get(v[CBO]);
    if (c === undefined) b.cbos.set(v[CBO], (c = b.cbos.size));
    b.vinculos.add((p[0] * U + u) * C + c);
    if (deCnpj) {
      const attr = [v[CPF_CNPJ], semZerosNasPontas(v[CNPJ_MAN]) ? v[CNPJ_MAN] : ""];
      unidadeAttr.set(v[CNES], attr);
      for (const n of attr) {
        if (n.length === 14 && semZerosNasPontas(n)) {
          let ms = cnpjMunicipios.get(n);
          if (!ms) cnpjMunicipios.set(n, (ms = new Set()));
          ms.add(mun);
        }
      }
    }
  }

  function registro(v) {
    if (cboDeMedico(v[CBO])) {                       // o mapa: todas as naturezas
      guardar(v, false);
      const p = v[CNS_PROF] || "NOME:" + v[NOMEPROF];
      let porCbo = medicosPorMun.get(v[CODUFMUN]);
      if (!porCbo) medicosPorMun.set(v[CODUFMUN], (porCbo = new Map()));
      let s = porCbo.get(v[CBO]);
      if (!s) porCbo.set(v[CBO], (s = new Set()));
      s.add(p);
      let e = medicosEstado.get(v[CBO]);
      if (!e) medicosEstado.set(v[CBO], (e = new Set()));
      e.add(p);
      todosMedicos.add(p);
      linhas++;
    }
    // administração pública nunca é credenciada; e só interessa quem tem
    // CNPJ (próprio ou de mantenedora)
    if (v[NAT_JUR].startsWith("1")) return;
    if (v[CPF_CNPJ].length !== 14 && !semZerosNasPontas(v[CNPJ_MAN])) return;
    guardar(v, true);
    linhas++;
  }

  /** O pacote do estado, no mesmo formato dos arquivos da pasta dados/cnes. */
  function resultado({ uf, codigo, competencia, tabelaCbo }) {
    const municipios = {};
    let nVinculos = 0;
    for (const [mun, b] of porMunicipio) {
      const vinculos = [...b.vinculos].sort((a, z) => a - z);
      const v = new Array(vinculos.length * 3);
      vinculos.forEach((k, i) => {
        v[3 * i] = Math.floor(k / (U * C));
        v[3 * i + 1] = Math.floor(k / C) % U;
        v[3 * i + 2] = k % C;
      });
      nVinculos += vinculos.length;
      municipios[mun] = {
        m: mun,
        p: [...b.pessoas.values()].map(([, nome, cns, reg]) => [nome, cns, reg]),
        u: [...b.unidades.keys()].map((cnes) => [cnes, ...(unidadeAttr.get(cnes) || ["", ""])]),
        c: [...b.cbos.keys()],
        v,
      };
    }
    const cbos = {};
    for (const c of [...medicosEstado.keys()].sort()) cbos[c] = [tabelaCbo[c] || `MÉDICO (CBO ${c})`, medicosEstado.get(c).size];
    const mun = {};
    for (const [m, porCbo] of medicosPorMun) {
      const todos = new Set();
      const contagem = {};
      for (const [c, pessoas] of porCbo) { contagem[c] = pessoas.size; for (const p of pessoas) todos.add(p); }
      mun[m] = [todos.size, contagem];
    }
    const cnpj = {};
    for (const [n, ms] of cnpjMunicipios) cnpj[n] = [...ms].sort();
    return {
      info: { codigo, competencia, municipios: porMunicipio.size, medicos: todosMedicos.size, vinculos: nVinculos, linhas_lidas: linhas, nomes: false, sobDemanda: true },
      resumo: { uf, competencia, total: todosMedicos.size, cbos, mun },
      municipios,
      cnpj,
    };
  }

  return { registro, resultado };
}
