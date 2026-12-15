// =============================================================================
//  BANCO DE DADOS PRC — quem já fez plantão com a gente, pronto para chamar
// =============================================================================
//  Tradução do banco.py para o navegador. A ordem da lista, as faixas, a regra
//  do "fixo" e o cruzamento com o CNES são os mesmos; os comentários de lá
//  valem aqui.
//
//  Representação usada aqui:
//    plantões: [{chave, profissional, unidade, especialidade, setor, turno,
//                dia, data, substituto}], com 'data' em dias desde 1970
//    cadastro: Map(chave -> {chave, nome, telefone, email, crm, especialidade, ativo})

import {
  norm, nomeBonito, formatarTelefone, telefoneWhatsapp, distanciaKm, DIAS,
  agrupar, ordenarPor, cmpTexto, brDoDia, diaDaSemana, diaDeData, diaDeIso,
  melhorTelefone, juntar,
} from "./util.js";

export const NAO_MEDICO = /ENFERMAGEM|TECNIC|FARMAC|ASSISTENTE SOCIAL|SERVICO SOCIAL|COORDENA|RADIOLOG|FISIOTER|NUTRI|PSICOL|FONOAUD|ADMINISTR|RECEP|MAQUEIRO|LABORAT|BIOMED|ODONTO/;

export const KM_PERTO = 50;
export const KM_REGIAO = 150;
export const SEMANAS_FIXO = 3;
export const DIAS_RECENTES = 60;

export const FAIXAS = {
  1: "Já atua na unidade",
  2: `Até ${KM_PERTO} km`,
  3: `Até ${KM_REGIAO} km`,
  4: `Mais de ${KM_REGIAO} km`,
  5: "Outras unidades",
  6: "Sem distância",
};

export const SITUACOES = ["Já fez plantão com a PRC", "No cadastro, sem plantão", "Fora do nosso cadastro"];
export const ONDE_APARECE = ["Nosso sistema e CNES", "Só no nosso sistema", "Só no CNES"];
export const NOTA_MINIMA = 0.6;

// -----------------------------------------------------------------------------
// 1) CARREGAR O PACOTE (o JSON que sai do montar_dados.py, já aberto)
// -----------------------------------------------------------------------------

export function carregarBanco(pacote) {
  const pl = pacote.plantoes || {};
  const base = diaDeIso(pl.base) ?? 0;
  const plantoes = [];
  const n = (pl.nome || []).length;
  for (let i = 0; i < n; i++) {
    const marca = pl.marca[i];
    const profissional = pl.nomes[pl.nome[i]];
    plantoes.push({
      chave: (pl.chaves && pl.chaves[i]) || norm(profissional),
      profissional,
      unidade: pl.unidades[pl.unidade[i]],
      especialidade: pl.especialidades[pl.especialidade[i]],
      setor: pl.setores[pl.setor[i]],
      turno: marca & 1,
      dia: (marca >> 1) & 7,
      data: base + pl.dia[i],
      substituto: Boolean(marca & 16),
    });
  }
  const cadastro = new Map();
  for (const [chave, nome, telefone, email, crm, especialidade, ativo] of pacote.cadastro || []) {
    cadastro.set(chave, { chave, nome, telefone, email, crm, especialidade, ativo });
  }
  return {
    plantoes,
    cadastro,
    locais: pacote.locais || {},
    ligacoes: pacote.ligacoes_cnes || {},
    prcMatch: pacote.prc_match || {},
    info: pacote.info || {},
    publicadoEm: pacote.publicado_em || "",
  };
}

/** O contrário: o banco em memória vira o pacote compacto (para publicar). */
export function compactarBanco(banco) {
  const tabela = () => { const idx = new Map(), lista = []; return { lista, i(v) { if (!idx.has(v)) { idx.set(v, lista.length); lista.push(v); } return idx.get(v); } }; };
  const nomes = tabela(), unidades = tabela(), esps = tabela(), setores = tabela();
  const datas = banco.plantoes.map((p) => p.data);
  const base = datas.length ? Math.min(...datas) : 0;
  const pl = { base: new Date(base * 86400000).toISOString().slice(0, 10), nome: [], unidade: [], especialidade: [], setor: [], dia: [], marca: [], chaves: {} };
  banco.plantoes.forEach((p, i) => {
    pl.nome.push(nomes.i(p.profissional));
    pl.unidade.push(unidades.i(p.unidade));
    pl.especialidade.push(esps.i(p.especialidade));
    pl.setor.push(setores.i(p.setor));
    pl.dia.push(p.data - base);
    pl.marca.push((p.turno & 1) | ((p.dia & 7) << 1) | (p.substituto ? 16 : 0));
    if (p.chave !== norm(p.profissional)) pl.chaves[i] = p.chave;
  });
  pl.nomes = nomes.lista; pl.unidades = unidades.lista; pl.especialidades = esps.lista; pl.setores = setores.lista;
  return {
    versao: 1,
    plantoes: pl,
    cadastro: [...banco.cadastro.values()].map((c) => [c.chave, c.nome, c.telefone, c.email, c.crm, c.especialidade, c.ativo]),
    locais: banco.locais,
    ligacoes_cnes: banco.ligacoes,
    prc_match: banco.prcMatch,
    info: banco.info,
  };
}

// -----------------------------------------------------------------------------
// 2) LOCALIZAÇÃO DAS UNIDADES
// -----------------------------------------------------------------------------

/** [lat, lng, cidade, origem] da unidade, ou [null, null, '', '']. */
export function localizacao(unidade, banco) {
  const chave = norm(unidade);
  const l = banco.locais[chave];
  if (l) return [l.lat ?? null, l.lng ?? null, l.municipio || "", "Escolhida aqui"];
  const m = banco.prcMatch[chave];
  if (m) return [m[0], m[1], m[2], "Do PRC Match"];
  return [null, null, "", ""];
}

function distancia(a, b) {
  if (!a || !b || a[0] == null || a[1] == null || b[0] == null || b[1] == null) return null;
  return distanciaKm(a[0], a[1], b[0], b[1]);
}

// -----------------------------------------------------------------------------
// 3) TELEFONE E WHATSAPP
// -----------------------------------------------------------------------------

/** 'Nome - Unidade - +55 21 99876-5432', uma pessoa por linha. */
export function textoParaWhatsapp(lista, quantidade) {
  return lista.filter((l) => l._telefone).slice(0, quantidade)
    .map((l) => `${l["Nome"]} - ${l._unidade} - ${telefoneWhatsapp(l._telefone)}`).join("\n");
}

function contato(cadastro, chave) {
  return cadastro.get(chave) || { telefone: "", crm: "", ativo: "" };
}

function temAtivo(cadastro) {
  for (const c of cadastro.values()) if (c.ativo) return true;
  return false;
}

/** 'A (12) | B (5) e mais 2' — plantões por unidade, do maior para o menor. */
function ondeResumido(contagens) {
  const ordem = [...contagens.entries()].sort((a, b) => b[1] - a[1] || cmpTexto(a[0], b[0]));
  return ordem.slice(0, 3).map(([u, n]) => `${u} (${n})`).join(" | ") + (ordem.length > 3 ? ` e mais ${ordem.length - 3}` : "");
}

function maisFrequente(valores) {
  const c = new Map();
  for (const v of valores) c.set(v, (c.get(v) || 0) + 1);
  let melhor = null, n = -1;
  for (const [v, k] of c) if (k > n) { melhor = v; n = k; }
  return melhor;
}

// -----------------------------------------------------------------------------
// 4) QUEM CHAMAR PARA A VAGA
// -----------------------------------------------------------------------------

function fixosEmOutraUnidade(p, unidade, dia, turno, referencia) {
  const inicio = referencia - (diaDaSemana(referencia) + 21);
  const janela = p.filter((x) => x.data >= inicio && x.data <= referencia && x.dia === dia
    && x.turno === turno && x.unidade !== unidade);
  if (!janela.length) return new Map();
  const semanas = new Map();                       // "chave\0unidade" -> Set(semanas)
  for (const x of janela) {
    const k = x.chave + "\0" + x.unidade;
    if (!semanas.has(k)) semanas.set(k, new Set());
    semanas.get(k).add(Math.floor((x.data - inicio) / 7));
  }
  const fortes = [...semanas.entries()].filter(([, s]) => s.size >= SEMANAS_FIXO)
    .sort((a, b) => b[1].size - a[1].size || cmpTexto(a[0], b[0]));
  const fixos = new Map();
  for (const [k] of fortes) {
    const [chave, onde] = k.split("\0");
    if (!fixos.has(chave)) fixos.set(chave, onde);
  }
  return fixos;
}

export function ranking(banco, unidade, { especialidade = null, dia = null, turno = null, setor = null,
  janelaDias = null, esconderFixos = true, soAtivos = false } = {}) {
  const { plantoes, cadastro } = banco;
  if (!plantoes.length) return { lista: [], colunas: [], resumo: {} };
  let referencia = -Infinity;
  for (const x of plantoes) if (x.data > referencia) referencia = x.data;
  let p = especialidade ? plantoes.filter((x) => x.especialidade === especialidade) : plantoes;
  if (janelaDias) {
    const ativos = new Set(p.filter((x) => x.data >= referencia - janelaDias).map((x) => x.chave));
    p = p.filter((x) => ativos.has(x.chave));
  }
  if (!p.length) return { lista: [], colunas: [], resumo: { total: 0 } };

  let alvo = localizacao(unidade, banco).slice(0, 2);
  if (alvo[0] == null || alvo[1] == null) alvo = null;
  const distancias = new Map();
  for (const u of new Set(p.map((x) => x.unidade))) {
    distancias.set(u, u === unidade ? 0 : (alvo ? distancia(alvo, localizacao(u, banco).slice(0, 2)) : null));
  }

  const comHorario = dia != null || turno != null;
  const pessoas = new Map();
  for (const x of p) {
    let t = pessoas.get(x.chave);
    if (!t) {
      t = { chave: x.chave, nome: x.profissional, total: 0, recentes: 0, naUnidade: 0, noHorario: 0, noSetor: 0, porUnidade: new Map() };
      pessoas.set(x.chave, t);
    }
    t.total++;
    if (x.data >= referencia - DIAS_RECENTES) t.recentes++;
    if (x.unidade === unidade) t.naUnidade++;
    if (comHorario && (dia == null || x.dia === dia) && (turno == null || x.turno === turno)) t.noHorario++;
    if (setor && x.setor === setor) t.noSetor++;
    t.porUnidade.set(x.unidade, (t.porUnidade.get(x.unidade) || 0) + 1);
  }

  const fixos = dia != null && turno != null ? fixosEmOutraUnidade(p, unidade, dia, turno, referencia) : new Map();
  let linhas = [];
  let escondidos = 0;
  for (const t of pessoas.values()) {
    const ordem = [...t.porUnidade.entries()].sort((a, b) => b[1] - a[1] || cmpTexto(a[0], b[0]));
    t.principal = ordem[0][0];
    t.onde = ondeResumido(t.porUnidade);
    const kms = ordem.map(([u]) => u).filter((u) => u !== unidade && distancias.get(u) != null).map((u) => distancias.get(u));
    t.km = t.naUnidade > 0 ? 0 : (kms.length ? Math.min(...kms) : null);
    t.faixa = t.naUnidade > 0 ? 1 : alvo == null ? 5 : t.km == null ? 6 : t.km <= KM_PERTO ? 2 : t.km <= KM_REGIAO ? 3 : 4;
    t.fixoEm = fixos.get(t.chave) || "";
    if (t.fixoEm && t.naUnidade === 0) escondidos++;
    const c = contato(cadastro, t.chave);
    t.telefone = c.telefone || ""; t.crm = c.crm || ""; t.ativo = c.ativo || "";
    linhas.push(t);
  }
  if (esconderFixos && fixos.size) linhas = linhas.filter((t) => !t.fixoEm || t.naUnidade > 0);
  if (soAtivos && linhas.some((t) => t.ativo === "Não")) linhas = linhas.filter((t) => t.ativo !== "Não");
  for (const t of linhas) t.fixo = t.fixoEm !== "" && t.naUnidade === 0 ? 1 : 0;
  linhas = ordenarPor(linhas, [
    [(t) => t.faixa, true], [(t) => t.fixo, true], [(t) => t.noHorario, false], [(t) => t.noSetor, false],
    [(t) => t.recentes, false], [(t) => t.total, false], [(t) => t.km, true], [(t) => t.nome, true],
  ]);

  const colunas = ["Faixa", "Nome", "Telefone"];
  if (comHorario) colunas.push("No dia e turno da vaga");
  if (setor) colunas.push("No setor");
  colunas.push("Onde atua");
  if (fixos.size && !esconderFixos) colunas.push("Fixo nesse horário em");
  colunas.push("CRM");
  const comAtivo = temAtivo(cadastro);
  if (comAtivo) colunas.push("Ativo no cadastro");

  const lista = linhas.map((t) => ({
    "Faixa": FAIXAS[t.faixa],
    "Nome": t.nome,
    "Telefone": formatarTelefone(t.telefone),
    "No dia e turno da vaga": t.noHorario,
    "No setor": t.noSetor,
    "Onde atua": t.onde,
    "Fixo nesse horário em": t.fixoEm,
    "CRM": t.crm,
    "Ativo no cadastro": t.ativo,
    _unidade: t.principal,
    _telefone: t.telefone,
  }));
  const porFaixa = {};
  for (const l of lista) porFaixa[l["Faixa"]] = (porFaixa[l["Faixa"]] || 0) + 1;
  return {
    lista, colunas,
    resumo: {
      total: lista.length, porFaixa,
      fixosEscondidos: esconderFixos ? escondidos : 0,
      comTelefone: lista.filter((l) => l._telefone).length,
      referencia: brDoDia(referencia),
      unidadeLocalizada: alvo != null,
    },
  };
}

// -----------------------------------------------------------------------------
// 5) QUEM TRABALHA NA UNIDADE — nosso sistema + CNES
// -----------------------------------------------------------------------------

const SIGLAS = [
  [/\bUNIDADE (DE )?PRONTO ATENDIMENTO\b/g, "UPA"],
  [/\bUNIDADE BASICA (DE )?SAUDE\b/g, "UBS"],
  [/\b(ESTRATEGIA|PROGRAMA|UNIDADE) (DE )?SAUDE (DA )?FAMILIA\b/g, "ESF"],
  [/\b(PSF|USF|P S F)\b/g, "ESF"],
  [/\bP\.A\b\.?/g, "PA"],
  [/\bPRONTO ATENDIMENTO\b/g, "PA"],
];
const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e"]);

/** 'UBS 03 - Maria Cecília' -> ['UBS', '3', 'MARIA', 'CECILIA'] */
export function palavras(texto) {
  let t = norm(texto);
  for (const [padrao, sigla] of SIGLAS) t = t.replace(padrao, sigla);
  return (t.match(/[A-Z]+|[0-9]+/g) || [])
    .filter((p) => !PARTICULAS.has(p.toLowerCase()))
    .map((p) => (/^\d+$/.test(p) ? String(Number(p)) : p));
}

/** difflib.SequenceMatcher(None, a, b).ratio() para palavras curtas. */
function razaoDeSemelhanca(a, b) {
  function blocos(a1, a2, b1, b2) {
    let melhorI = a1, melhorJ = b1, tamanho = 0;
    for (let i = a1; i < a2; i++) {
      for (let j = b1; j < b2; j++) {
        let k = 0;
        while (i + k < a2 && j + k < b2 && a[i + k] === b[j + k]) k++;
        if (k > tamanho) { melhorI = i; melhorJ = j; tamanho = k; }
      }
    }
    if (!tamanho) return 0;
    return tamanho + blocos(a1, melhorI, b1, melhorJ) + blocos(melhorI + tamanho, a2, melhorJ + tamanho, b2);
  }
  const total = a.length + b.length;
  return total ? (2 * blocos(0, a.length, 0, b.length)) / total : 1;
}

function parecida(a, b) {
  if (a === b) return 1;
  if (/^\d+$/.test(a) || /^\d+$/.test(b) || Math.min(a.length, b.length) < 3) return 0;
  if (a.startsWith(b) || b.startsWith(a)) return 0.8;
  if (a[0] === b[0] && Math.abs(a.length - b.length) <= 2) {
    const s = razaoDeSemelhanca(a, b);
    return s >= 0.8 ? s : 0;
  }
  return 0;
}

/** De 0 a 1, quanto o nome de uma unidade do CNES lembra a nossa unidade. */
export function notaDeParecenca(unidade, cidade, nomeCnes) {
  const daCidade = new Set(palavras(String(cidade || "").split("/")[0]));
  const propriasNossas = palavras(unidade).filter((p) => !daCidade.has(p));
  const alvo = propriasNossas.length ? propriasNossas : palavras(unidade);
  const nome = palavras(nomeCnes);
  if (!alvo.length || !nome.length) return 0;
  const iniciais = nome.filter((p) => !/^\d+$/.test(p) && p !== "DR" && p !== "DRA").map((p) => p[0]).join("");
  let pontos = 0;
  for (const palavra of alvo) {
    let melhor = Math.max(...nome.map((n) => parecida(palavra, n)));
    if (melhor < 1 && palavra.length >= 3 && /^[A-Z]+$/.test(palavra) && iniciais.includes(palavra)) melhor = 1;
    pontos += melhor;
  }
  const proprias = nome.filter((n) => !daCidade.has(n));
  const base = proprias.length ? proprias : nome;
  let nota = 0.8 * pontos / alvo.length + 0.2 * Math.min(1, pontos / base.length);
  const numeros = new Set(alvo.filter((p) => /^\d+$/.test(p)));
  const numerosCnes = new Set(nome.filter((n) => /^\d+$/.test(n)));
  if (numeros.size && numerosCnes.size && ![...numeros].some((x) => numerosCnes.has(x))) nota *= 0.5;
  const pares = new Set(alvo.slice(0, -1).map((a, i) => a + "\0" + alvo[i + 1]));
  for (let i = 0; i + 1 < nome.length; i++) {
    if (/^\d+$/.test(nome[i + 1]) && pares.has(nome[i] + "\0" + nome[i + 1])) { nota = Math.max(nota, 0.85); break; }
  }
  if (nome.includes("SAMU") && !alvo.includes("SAMU")) nota *= 0.8;
  if (!propriasNossas.length) nota *= 0.5;
  return nota;
}

/** As unidades do CNES (com noFantasia), da mais parecida com a nossa para a menos. */
export function unidadesParecidas(unidade, cidade, estabelecimentos, limite = 1000) {
  const notas = estabelecimentos.map((e) => {
    let nota = notaDeParecenca(unidade, cidade, e.noFantasia);
    if (String(e.natJuridica) === "2") nota *= 0.9;
    return [nota, e];
  });
  notas.sort((a, b) => b[0] - a[0] || cmpTexto(a[1].noFantasia || "", b[1].noFantasia || ""));
  return notas.slice(0, limite);
}

export function sugestaoNoCnes(parecidas) {
  if (!parecidas.length || parecidas[0][0] < NOTA_MINIMA) return null;
  if (parecidas.length > 1 && parecidas[0][0] - parecidas[1][0] < 0.05) return null;
  return parecidas[0][1];
}

/** Quando o site não tem o nome das unidades do CNES (a foto do DATASUS não
 *  traz nomes), a unidade que corresponde à nossa sai de outra pista: quem fez
 *  plantão com a gente nela está cadastrado em qual unidade do CNES? A nota
 *  junta quantos dos nossos aparecem lá com o tamanho da equipe de médicos de
 *  lá, para um hospital enorme não ganhar só por ter muita gente. */
export function unidadesPorEquipe(banco, unidade, unidadesCnes) {
  const nossos = new Set(banco.plantoes.filter((x) => x.unidade === unidade).map((x) => x.chave));
  const notas = [];
  for (const e of unidadesCnes) {
    let emComum = 0;
    for (const chave of e._pessoas || []) if (nossos.has(chave)) emComum++;
    if (!emComum) continue;
    const nota = (emComum * emComum) / (Math.max(1, nossos.size) * Math.max(1, e._medicos || 0));
    notas.push({ nota, emComum, e });
  }
  notas.sort((a, b) => b.nota - a.nota || b.emComum - a.emComum);
  return { nossos: nossos.size, notas };
}

export function sugestaoPorEquipe({ nossos, notas }) {
  if (!notas.length) return null;
  const [a, b] = notas;
  if (a.emComum < 5 || a.emComum < 0.25 * nossos) return null;
  if (b && a.nota < 2 * b.nota) return null;
  return a.e;
}

function medicoNoCnes(cbo) {
  return /^(225|2231)/.test(String(cbo ?? "").trim().toUpperCase());
}
export const ehMedico = medicoNoCnes;

function diasETurnos(p) {
  const horarios = new Map();
  for (const x of p) {
    const k = `${x.chave}\0${x.dia}\0${x.turno}`;
    horarios.set(k, (horarios.get(k) || 0) + 1);
  }
  const ordem = [...horarios.entries()].sort((a, b) => b[1] - a[1] || cmpTexto(a[0], b[0]));
  const textos = new Map();
  for (const [k, n] of ordem) {
    const [chave, dia, turno] = k.split("\0");
    const lista = textos.get(chave) || [];
    if (lista.length < 2) lista.push(`${DIAS[+dia]} ${+turno === 0 ? "de dia" : "à noite"} (${n})`);
    textos.set(chave, lista);
  }
  return new Map([...textos].map(([c, l]) => [c, l.join(", ")]));
}

export function equipeDaUnidade(banco, unidade, cnes, { soMedicos = true, janelaDias = null } = {}) {
  const { plantoes, cadastro } = banco;
  let p = plantoes.filter((x) => x.unidade === unidade);
  if (janelaDias) {
    let maior = -Infinity;
    for (const x of plantoes) if (x.data > maior) maior = x.data;
    p = p.filter((x) => x.data >= maior - janelaDias);
  }
  let c = cnes.map((x) => ({ ...x }));
  if (soMedicos) {
    p = p.filter((x) => !NAO_MEDICO.test(norm(x.especialidade)));
    c = c.filter((x) => medicoNoCnes(x.cbo));
  }
  c = c.map((x) => ({ ...x, chave: norm(x.nome) })).filter((x) => x.chave);

  const nosso = new Map();
  for (const [chave, grupo] of agrupar(p, (x) => x.chave)) {
    let ultimo = -Infinity;
    for (const x of grupo) if (x.data > ultimo) ultimo = x.data;
    nosso.set(chave, { nome: grupo[0].profissional, funcao: maisFrequente(grupo.map((x) => x.especialidade)), plantoes: grupo.length, ultimo });
  }
  const horarios = diasETurnos(p);
  const doCnes = new Map();
  for (const [chave, grupo] of agrupar(c, (x) => x.chave)) {
    doCnes.set(chave, { nomeCnes: grupo[0].nome, ocupacao: juntar(grupo.map((x) => x.ocupacao)), estabelecimento: juntar(grupo.map((x) => x.estabelecimento)) });
  }
  const chaves = [...new Set([...nosso.keys(), ...doCnes.keys()])].sort(cmpTexto);
  if (!chaves.length) return { lista: [], colunas: [], resumo: { total: 0 } };

  let linhas = chaves.map((chave) => {
    const a = nosso.get(chave), b = doCnes.get(chave);
    const ct = contato(cadastro, chave);
    return {
      chave,
      nome: a ? a.nome : nomeBonito(b.nomeCnes),
      onde: a && b ? ONDE_APARECE[0] : a ? ONDE_APARECE[1] : ONDE_APARECE[2],
      funcao: a ? a.funcao : "",
      plantoes: a ? a.plantoes : null,
      ultimo: a ? a.ultimo : null,
      horarios: horarios.get(chave) || "",
      ocupacao: b ? b.ocupacao : "",
      estabelecimento: b ? b.estabelecimento : "",
      telefone: ct.telefone || "", crm: ct.crm || "", ativo: ct.ativo || "",
    };
  });
  linhas = ordenarPor(linhas, [
    [(t) => ONDE_APARECE.indexOf(t.onde), true], [(t) => t.ultimo, false], [(t) => t.plantoes, false],
    [(t) => (t.telefone ? 0 : 1), true], [(t) => t.nome, true],
  ]);

  const colunas = ["Nome", "Onde aparece", "Função no nosso sistema", "Plantões na unidade", "Último plantão", "Dias e turnos"];
  if (c.length) colunas.push("Ocupação no CNES");
  if (new Set(c.map((x) => x.estabelecimento)).size >= 2) colunas.push("Unidade no CNES");
  colunas.push("Telefone", "CRM");
  if (temAtivo(cadastro)) colunas.push("Ativo no cadastro");

  const lista = linhas.map((t) => ({
    "Nome": t.nome,
    "Onde aparece": t.onde,
    "Função no nosso sistema": t.funcao,
    "Plantões na unidade": t.plantoes ?? 0,
    "Último plantão": t.ultimo,
    "Dias e turnos": t.horarios,
    "Ocupação no CNES": t.ocupacao,
    "Unidade no CNES": t.estabelecimento,
    "Telefone": formatarTelefone(t.telefone),
    "CRM": t.crm,
    "Ativo no cadastro": t.ativo,
    _unidade: unidade,
    _telefone: t.telefone,
  }));
  const porOnde = {};
  for (const l of lista) porOnde[l["Onde aparece"]] = (porOnde[l["Onde aparece"]] || 0) + 1;
  return { lista, colunas, resumo: { total: lista.length, porOnde, comTelefone: lista.filter((l) => l._telefone).length } };
}

// -----------------------------------------------------------------------------
// 6) O QUE O NOSSO SISTEMA SABE DE CADA PESSOA (pelo nome)
// -----------------------------------------------------------------------------

/** Índice dos plantões por pessoa, feito uma vez por banco (lista grande). */
export function indicePorPessoa(banco) {
  if (banco._porPessoa) return banco._porPessoa;
  const indice = new Map();
  for (const x of banco.plantoes) {
    let t = indice.get(x.chave);
    if (!t) indice.set(x.chave, (t = { plantoes: 0, ultimo: -Infinity, porUnidade: new Map() }));
    t.plantoes++;
    if (x.data > t.ultimo) t.ultimo = x.data;
    t.porUnidade.set(x.unidade, (t.porUnidade.get(x.unidade) || 0) + 1);
  }
  for (const t of indice.values()) t.onde = ondeResumido(t.porUnidade);
  banco._porPessoa = indice;
  return indice;
}

export function oQueOSistemaSabe(chave, banco) {
  const vazio = { plantoes: 0, ultimo: null, onde: "", telefone: "", crm: "", ativo: "", situacao: SITUACOES[2] };
  if (!banco) return vazio;
  const t = indicePorPessoa(banco).get(chave);
  const c = banco.cadastro.get(chave);
  return {
    plantoes: t ? t.plantoes : 0,
    ultimo: t ? t.ultimo : null,
    onde: t ? t.onde : "",
    telefone: c ? c.telefone : "",
    crm: c ? c.crm : "",
    ativo: c ? c.ativo : "",
    situacao: t ? SITUACOES[0] : c ? SITUACOES[1] : SITUACOES[2],
  };
}

function colunasDoSistema(banco) {
  return {
    plantoes: Boolean(banco && banco.plantoes.length),
    ativo: Boolean(banco && temAtivo(banco.cadastro)),
  };
}

/** Quem está numa unidade do CNES, com o que o nosso sistema sabe de cada pessoa.
 *  'cnes' = [{nome, cbo, ocupacao, vinculo, horas}]. */
export function cruzarComOSistema(cnes, banco, unidade, { soMedicos = true, comHoras = true } = {}) {
  let c = soMedicos ? cnes.filter((x) => medicoNoCnes(x.cbo)) : cnes.slice();
  c = c.map((x) => ({ ...x, chave: norm(x.nome) })).filter((x) => x.chave);
  if (!c.length) return { lista: [], colunas: [], resumo: { total: 0 } };
  let linhas = [];
  for (const [chave, grupo] of agrupar(c, (x) => x.chave)) {
    const s = oQueOSistemaSabe(chave, banco);
    linhas.push({
      chave, nome: grupo[0].nome,
      ocupacao: juntar(grupo.map((x) => x.ocupacao)),
      vinculo: juntar(grupo.map((x) => x.vinculo)),
      horas: grupo.reduce((t, x) => t + (Number(x.horas) || 0), 0),
      ...s,
    });
  }
  linhas = ordenarPor(linhas, [[(t) => SITUACOES.indexOf(t.situacao), true], [(t) => t.plantoes, false], [(t) => t.nome, true]]);
  const tem = colunasDoSistema(banco);
  const colunas = ["Nome", "No nosso sistema", "Ocupação no CNES"];
  if (comHoras) colunas.push("Vínculo no CNES", "Horas por semana");
  if (tem.plantoes) colunas.push("Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão");
  colunas.push("Telefone", "CRM");
  if (tem.ativo) colunas.push("Ativo no cadastro");
  const lista = linhas.map((t) => ({
    "Nome": nomeBonito(t.nome),
    "No nosso sistema": t.situacao,
    "Ocupação no CNES": t.ocupacao,
    "Vínculo no CNES": t.vinculo,
    "Horas por semana": Math.trunc(t.horas),
    "Plantões com a PRC": t.plantoes,
    "Onde fez plantão com a PRC": t.onde,
    "Último plantão": t.ultimo,
    "Telefone": formatarTelefone(t.telefone),
    "CRM": t.crm,
    "Ativo no cadastro": t.ativo,
    _unidade: unidade,
    _telefone: t.telefone,
  }));
  return { lista, colunas, resumo: resumoPorSituacao(lista) };
}

export function resumoPorSituacao(lista) {
  const porSituacao = {};
  for (const l of lista) porSituacao[l["No nosso sistema"]] = (porSituacao[l["No nosso sistema"]] || 0) + 1;
  return { total: lista.length, porSituacao, comTelefone: lista.filter((l) => l._telefone).length };
}

/** Uma tabela do CNES com uma linha por pessoa (coluna Nome; CRM se veio do
 *  CNES) mais o que o nosso sistema sabe de cada uma (banco.com_o_nosso_sistema). */
export function comONossoSistema(linhas, colunas, banco) {
  const tem = colunasDoSistema(banco);
  const saida = linhas.map((l) => {
    const s = oQueOSistemaSabe(norm(l["Nome"]), banco);
    return {
      ...l,
      "No nosso sistema": s.situacao,
      "Telefone": formatarTelefone(s.telefone),
      "CRM": l["CRM"] || s.crm,
      "Plantões com a PRC": s.plantoes,
      "Onde fez plantão com a PRC": s.onde,
      "Último plantão": s.ultimo,
      "Ativo no cadastro": s.ativo,
      _telefone: s.telefone,
    };
  });
  const novas = [colunas[0], "No nosso sistema", "Telefone", ...colunas.slice(1)];
  if (!novas.includes("CRM")) novas.push("CRM");
  if (tem.plantoes) novas.push("Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão");
  if (tem.ativo) novas.push("Ativo no cadastro");
  return { lista: saida, colunas: novas };
}

/** Os médicos de um município (o mapa), uma linha por pessoa.
 *  'linhas' = [{pessoa, nome, ocupacao, unidade, crm, cidade?, distancia?}]. */
export function medicosDoMunicipio(linhas, banco) {
  if (!linhas.length) return { lista: [], colunas: [], resumo: { total: 0 } };
  const doRaio = "cidade" in linhas[0];
  const grupos = agrupar(linhas, (l) => l.pessoa);
  let t = [];
  for (const [pessoa, g] of grupos) {
    const crmCnes = (g.find((l) => l.crm) || {}).crm || "";
    const s = oQueOSistemaSabe(norm(g[0].nome), banco);
    t.push({
      pessoa, nome: g[0].nome,
      nUnidades: new Set(g.map((l) => l.unidade)).size,
      principal: g[0].unidade,
      ocupacao: juntar(g.map((l) => l.ocupacao)),
      unidades: juntar(g.map((l) => l.unidade), 3),
      cidade: doRaio ? juntar(g.map((l) => l.cidade), 3) : "",
      distancia: doRaio ? Math.min(...g.map((l) => Number(l.distancia))) : null,
      crmCnes, ...s,
    });
  }
  t = ordenarPor(t, [[(x) => SITUACOES.indexOf(x.situacao), true], [(x) => x.plantoes, false], [(x) => x.nUnidades, false], [(x) => x.nome, true]]);
  const tem = colunasDoSistema(banco);
  const colUnidades = doRaio ? "Unidades no raio" : "Unidades no município";
  const colunas = ["Nome", "No nosso sistema"];
  if (doRaio) colunas.push("Cidade", "Distância (km)");
  colunas.push("Especialidade no CNES", colUnidades, "Nº de unidades");
  if (tem.plantoes) colunas.push("Plantões com a PRC", "Onde fez plantão com a PRC", "Último plantão");
  colunas.push("Telefone", "CRM");
  if (tem.ativo) colunas.push("Ativo no cadastro");
  const lista = t.map((x) => ({
    "Nome": nomeBonito(x.nome),
    "No nosso sistema": x.situacao,
    "Cidade": x.cidade,
    "Distância (km)": x.distancia == null ? null : Math.round(x.distancia),
    "Especialidade no CNES": x.ocupacao,
    [colUnidades]: x.unidades,
    "Nº de unidades": x.nUnidades,
    "Plantões com a PRC": x.plantoes,
    "Onde fez plantão com a PRC": x.onde,
    "Último plantão": x.ultimo,
    "Telefone": formatarTelefone(x.telefone),
    "CRM": x.crm || x.crmCnes,
    "Ativo no cadastro": x.ativo,
    _unidade: x.principal,
    _telefone: x.telefone,
  }));
  return { lista, colunas, resumo: resumoPorSituacao(lista) };
}

// -----------------------------------------------------------------------------
// 7) BUSCA POR PALAVRAS NO NOME DAS UNIDADES
// -----------------------------------------------------------------------------

const SIGLAS_POR_EXTENSO = {
  UPA: "UNIDADE PRONTO ATENDIMENTO", UBS: "UNIDADE BASICA SAUDE", UBSF: "UNIDADE BASICA SAUDE FAMILIA",
  ESF: "ESTRATEGIA SAUDE FAMILIA", PA: "PRONTO ATENDIMENTO", CAPS: "CENTRO ATENCAO PSICOSSOCIAL",
  CAPSAD: "CENTRO ATENCAO PSICOSSOCIAL ALCOOL DROGAS", CAPSI: "CENTRO ATENCAO PSICOSSOCIAL INFANTIL",
  CAPSIJ: "CENTRO ATENCAO PSICOSSOCIAL INFANTO JUVENIL", AME: "AMBULATORIO MEDICO ESPECIALIDADES",
  SAMU: "SERVICO ATENDIMENTO MOVEL URGENCIA",
};
const ABREVIACOES = {
  HOSP: "HOSPITAL", MUN: "MUNICIPAL", MUNIC: "MUNICIPAL", EST: "ESTADUAL", MAT: "MATERNIDADE",
  MATERN: "MATERNIDADE", AMB: "AMBULATORIO", AMBUL: "AMBULATORIO", UNID: "UNIDADE", ATEND: "ATENDIMENTO",
  CENT: "CENTRO", POLICLIN: "POLICLINICA", CLIN: "CLINICA", ESPEC: "ESPECIALIDADES", PED: "PEDIATRICA",
  INFANT: "INFANTIL", EMERG: "EMERGENCIA", URG: "URGENCIA", SOCOR: "SOCORRO", REF: "REFERENCIA",
};
const POR_EXTENSO = { ...ABREVIACOES, ...SIGLAS_POR_EXTENSO };
const cacheFormas = new Map();

function formas(texto) {
  const k = String(texto ?? "");
  let f = cacheFormas.get(k);
  if (!f) {
    const ps = palavras(k);
    f = [ps, ps.flatMap((p) => (POR_EXTENSO[p] || p).split(" "))];
    if (cacheFormas.size > 50000) cacheFormas.clear();
    cacheFormas.set(k, f);
  }
  return f;
}

function bate(procurada, palavra) {
  if (/^\d+$/.test(procurada) || procurada.length <= 2 || SIGLAS_POR_EXTENSO[procurada]) return procurada === palavra;
  return palavra.startsWith(procurada);
}

export function lerBusca(texto) {
  return String(texto ?? "").split(/[,;\n]/).filter((t) => palavras(t).length).map(formas);
}

export function bateComABusca(textos, busca) {
  if (!busca.length) return true;
  for (const texto of textos) {
    const [ps, extenso] = formas(texto);
    for (const [procuradas, procExtenso] of busca) {
      if (procuradas.every((p) => ps.some((q) => bate(p, q)))
        || procExtenso.every((p) => extenso.some((q) => bate(p, q)))) return true;
    }
  }
  return false;
}

// -----------------------------------------------------------------------------
// 8) LEITURA DAS PLANILHAS DO SISTEMA (área "Atualizar o banco")
// -----------------------------------------------------------------------------

function acharCabecalho(linhas, exigidas, limite = 25) {
  for (let i = 0; i < Math.min(limite, linhas.length); i++) {
    const cab = linhas[i].map(norm);
    if (exigidas.every((opcoes) => cab.some((c) => opcoes.has(c)))) return [i, cab];
  }
  return [null, null];
}

function coluna(cab, ...opcoes) {
  for (const o of opcoes) { const j = cab.indexOf(o); if (j >= 0) return j; }
  for (let j = 0; j < cab.length; j++) if (opcoes.some((o) => cab[j].startsWith(o))) return j;
  return null;
}

function lerData(texto) {
  const s = String(texto ?? "").trim();
  let m = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(s);
  if (m) {
    let ano = +m[3];
    if (ano < 100) ano += 2000;
    return diaDeData(ano, +m[2], +m[1]);
  }
  m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return diaDeData(+m[1], +m[2], +m[3]);
  if (/^\d{5}(\.\d+)?$/.test(s) && +s > 30000 && +s < 80000) {     // data do Excel
    return diaDeData(1899, 12, 30) + Math.trunc(+s);
  }
  return null;
}

function lerTurno(texto) {
  const t = norm(texto);
  if (/^(DIA|DIUR|MANHA|TARDE)/.test(t)) return 0;
  if (/^(NOI|NOT)/.test(t)) return 1;
  return null;
}

const DIA_POR_SIGLA = { SEG: 0, TER: 1, QUA: 2, QUI: 3, SEX: 4, SAB: 5, DOM: 6 };

export function interpretarPlantoes(linhas, incluirNaoMedicos = false) {
  const [i, cab] = acharCabecalho(linhas, [new Set(["UNIDADE"]), new Set(["PLANTONISTA", "PROFISSIONAL"])]);
  if (i == null) {
    throw new Error("Não achei o cabeçalho do relatório de plantões nas primeiras linhas. Ele precisa ter as colunas Unidade, Entrada, Plantonista, Especialidade e Turno.");
  }
  const col = {
    unidade: coluna(cab, "UNIDADE"), entrada: coluna(cab, "ENTRADA", "DATA", "INICIO"),
    plantonista: coluna(cab, "PLANTONISTA", "PROFISSIONAL"), substituto: coluna(cab, "SUBSTITUTO"),
    especialidade: coluna(cab, "ESPECIALIDADE", "FUNCAO"), setor: coluna(cab, "SETOR"),
    turno: coluna(cab, "TURNO"), dia: coluna(cab, "DIA", "DIA DA SEMANA"),
  };
  const faltam = ["unidade", "entrada", "plantonista", "especialidade", "turno"].filter((n) => col[n] == null);
  if (faltam.length) {
    throw new Error(`Faltam colunas no relatório de plantões: ${faltam.join(", ")}. Colunas encontradas: ${linhas[i].filter(Boolean).join(", ")}.`);
  }
  const resumo = { lidas: 0, incluidas: 0, semData: 0, turnoInvalido: 0, semNome: 0, naoMedicos: 0, substituicoes: 0 };
  const registros = [];
  for (const linha of linhas.slice(i + 1)) {
    const pegar = (n) => { const j = col[n]; return j != null && j < linha.length ? String(linha[j] ?? "").trim() : ""; };
    const unidade = pegar("unidade").replace(/\s+/g, " ").toUpperCase();
    if (!unidade || norm(unidade) === "UNIDADE") continue;
    resumo.lidas++;
    const data = lerData(pegar("entrada"));
    if (data == null) { resumo.semData++; continue; }
    const turno = lerTurno(pegar("turno"));
    if (turno == null) { resumo.turnoInvalido++; continue; }
    const especialidade = pegar("especialidade").replace(/\s+/g, " ").toUpperCase() || "—";
    if (!incluirNaoMedicos && NAO_MEDICO.test(norm(especialidade))) { resumo.naoMedicos++; continue; }
    const substituto = pegar("substituto").replace(/\s*-\s*\([^)]*\)\s*$/, "").trim();
    const quem = substituto || pegar("plantonista");
    if (!quem) { resumo.semNome++; continue; }
    const diaTxt = DIA_POR_SIGLA[norm(pegar("dia")).slice(0, 3)];
    registros.push({
      chave: norm(quem), profissional: nomeBonito(quem), unidade, especialidade,
      setor: norm(pegar("setor")) || "—", turno,
      dia: diaTxt == null ? diaDaSemana(data) : diaTxt,
      data, substituto: Boolean(substituto),
    });
    resumo.incluidas++;
    if (substituto) resumo.substituicoes++;
  }
  if (registros.length) {
    let de = Infinity, ate = -Infinity;
    for (const r of registros) { if (r.data < de) de = r.data; if (r.data > ate) ate = r.data; }
    Object.assign(resumo, {
      de, ate,
      unidades: new Set(registros.map((r) => r.unidade)).size,
      profissionais: new Set(registros.map((r) => r.chave)).size,
      especialidades: new Set(registros.map((r) => r.especialidade)).size,
    });
  }
  return { plantoes: registros, resumo };
}

const NOMES_DE_COLUNA = new Set(["NOME", "NOME COMPLETO", "PROFISSIONAL", "PLANTONISTA", "MEDICO"]);

export function interpretarCadastro(linhas) {
  const [i, cab] = acharCabecalho(linhas, [NOMES_DE_COLUNA]);
  if (i == null) throw new Error("Não achei o cabeçalho do cadastro (uma linha com a coluna Nome) nas primeiras linhas da planilha.");
  const achar = (padrao) => { const j = cab.findIndex((h) => padrao.test(h)); return j >= 0 ? j : null; };
  const cNome = coluna(cab, "NOME", "NOME COMPLETO", "PROFISSIONAL", "PLANTONISTA", "MEDICO");
  const cTel = cab.map((h, j) => [h, j]).filter(([h]) => /CELULAR|TELEFONE|FONE|CONTATO|WHATS|ZAP/.test(h) && !/CPF/.test(h)).map(([, j]) => j);
  const cMail = achar(/E-?MAIL/), cCrm = achar(/CRM|CONSELHO|REGISTRO/), cEsp = achar(/ESPECIALIDADE|FUNCAO/), cAtivo = achar(/^ATIVO|^SITUACAO|^STATUS/);
  const resumo = { lidas: 0, comTelefone: 0, semTelefone: 0, duplicados: 0, colunaTelefone: cTel.length > 0, colunas: linhas[i].filter(Boolean) };
  const porChave = new Map();
  for (const linha of linhas.slice(i + 1)) {
    const pegar = (j) => (j != null && j < linha.length ? String(linha[j] ?? "").trim() : "");
    const nome = pegar(cNome).replace(/\s+/g, " ");
    const preenchidas = linha.filter((c) => String(c ?? "").trim()).length;
    if (!nome || nome.includes(":") || NOMES_DE_COLUNA.has(norm(nome)) || preenchidas < 2) continue;
    resumo.lidas++;
    const telefone = cTel.map((j) => melhorTelefone(pegar(j))).find(Boolean) || "";
    const ativoTxt = norm(pegar(cAtivo));
    const ativo = ["S", "SIM", "ATIVO", "TRUE", "1", "X"].includes(ativoTxt) ? "Sim"
      : ["N", "NAO", "INATIVO", "FALSE", "0"].includes(ativoTxt) ? "Não" : "";
    const registro = {
      chave: norm(nome), nome: nomeBonito(nome), telefone, email: pegar(cMail).toLowerCase(),
      crm: pegar(cCrm), especialidade: pegar(cEsp).toUpperCase(), ativo,
    };
    const anterior = porChave.get(registro.chave);
    if (anterior) {
      resumo.duplicados++;
      if (anterior.telefone || !registro.telefone) continue;
    }
    porChave.set(registro.chave, registro);
  }
  const cadastro = new Map(porChave);
  resumo.comTelefone = [...cadastro.values()].filter((c) => c.telefone).length;
  resumo.semTelefone = cadastro.size - resumo.comTelefone;
  resumo.pessoas = cadastro.size;
  return { cadastro, resumo };
}
