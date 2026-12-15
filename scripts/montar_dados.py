# -*- coding: utf-8 -*-
# =============================================================================
#  MONTAR OS DADOS DO SITE — da pasta da ferramenta (Python) para a pasta dados/
# =============================================================================
#  O site é estático (GitHub Pages): o navegador não consegue consultar o CNES
#  direto, então os dados públicos vão prontos em arquivos pequenos, um por
#  município, e o banco da PRC vai CRIPTOGRAFADO com senha.
#
#  Entrada (a pasta da ferramenta em Python, a do ABRIR_FERRAMENTA.bat):
#    cache_cnes/PF<UF><AAMM>_medicos_v1.csv.gz   médicos do estado (todas as naturezas)
#    cache_cnes/PF<UF><AAMM>_por_cnpj_v1.csv.gz  todos os profissionais das unidades
#                                                privadas e filantrópicas com CNPJ
#    cache_cnes/mapas/*.json                     contornos do IBGE
#    cache_cnes/ocupacoes_conhecidas.json        ocupações que já apareceram
#    banco_prc/                                  plantões, cadastro, localização
#
#  Saída (pasta dados/ do site):
#    municipios.json            código, nome, UF e coordenadas de todos os municípios
#    cbo.json, ocupacoes.json   nomes das ocupações
#    mapas/brasil.json, mapas/<código do estado>.json
#    cnes/index.json            estados e competência
#    cnes/<UF>/resumo.json.gz   médicos por município (o mapa)
#    cnes/<UF>/<município>.json.gz  vínculos do município (as listas)
#    cnes/<UF>/cnpj.json.gz     CNPJ -> municípios (a tela do PNCP)
#    prc.json                   banco da PRC, criptografado (AES-GCM, PBKDF2)
#
#  Uso:
#    python montar_dados.py --origem "C:\caminho\da\ferramenta" --destino dados
#                           [--senha "..."] [--sem-prc]
#  Sem --senha, a senha é pedida na tela (não fica no histórico do terminal).
# =============================================================================

import argparse
import ast
import base64
import collections
import csv
import datetime as dt
import getpass
import gzip
import hashlib
import io
import json
import math
import os
import re
import secrets
import sys
import unicodedata
from pathlib import Path

ESTADOS = {
    "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP",
    "17": "TO", "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB",
    "26": "PE", "27": "AL", "28": "SE", "29": "BA", "31": "MG", "32": "ES",
    "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS", "50": "MS",
    "51": "MT", "52": "GO", "53": "DF",
}
CODIGO_DA_SIGLA = {s: c for c, s in ESTADOS.items()}

ITERACOES_PBKDF2 = 600_000          # recomendação atual da OWASP para PBKDF2-SHA256

# CBOs de médico que faltam na tabela do pncp.py (vistos no arquivo do DATASUS)
CBO_EXTRA = {
    "2231F9": "MEDICO RESIDENTE",
    "225325": "MEDICO PATOLOGISTA",
    "225122": "MEDICO CANCEROLOGISTA PEDIATRICO",
    "225295": "MEDICO CIRURGIAO DA MAO",
    "225175": "MEDICO GENETICISTA",
    "225345": "MEDICO HIPERBARISTA",
    "225154": "MEDICO ANTROPOSOFICO",
}


def sem_acento_maiusculo(texto):
    texto = "".join(c for c in unicodedata.normalize("NFKD", str(texto or "").upper())
                    if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", texto).strip()


def eh_medico(cbo):
    cbo = str(cbo or "").strip().upper()
    return cbo.startswith("225") or cbo.startswith("2231")


def registro_profissional(conselho, registro):
    """Igual ao pncp.registro_profissional: 'CRM 123456'."""
    registro = str(registro or "").strip()
    if not any(c.isdigit() for c in registro) or not registro.strip("0"):
        return ""
    if str(conselho).strip() == "71":
        return f"CRM {registro}"
    return f"Conselho {conselho} nº {registro}" if conselho else registro


def escrever_json(caminho, dados, comprimir=False):
    caminho.parent.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(dados, ensure_ascii=False, separators=(",", ":"))
    if comprimir:
        with gzip.open(caminho, "wb", compresslevel=9) as f:
            f.write(texto.encode("utf-8"))
    else:
        caminho.write_text(texto, encoding="utf-8")


def ler_csv_gz(caminho):
    with gzip.open(caminho, "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f)


# -----------------------------------------------------------------------------
# 1) TABELAS FIXAS
# -----------------------------------------------------------------------------

def tabela_cbo(origem):
    """A tabela de ocupações do pncp.py, mais as que faltavam."""
    fonte = (origem / "pncp.py").read_text(encoding="utf-8")
    inicio = fonte.index("CBO = {")
    fim = fonte.index("}\n", inicio)
    cbo = ast.literal_eval(fonte[inicio + 6:fim + 1])          # só um dicionário literal
    cbo.update(CBO_EXTRA)
    return cbo


def municipios(arquivo_csv):
    """[[código de 6 dígitos, IBGE de 7, nome, UF, lat, lon], ...]"""
    saida = []
    with open(arquivo_csv, encoding="utf-8") as f:
        for linha in csv.DictReader(f):
            ibge7 = str(linha["codigo_ibge"])
            saida.append([ibge7[:6], ibge7, linha["nome"],
                          ESTADOS.get(str(linha["codigo_uf"]), ""),
                          round(float(linha["latitude"]), 4),
                          round(float(linha["longitude"]), 4)])
    return sorted(saida, key=lambda m: m[0])


# -----------------------------------------------------------------------------
# 2) MAPAS DO IBGE (só arredonda as coordenadas: o arquivo fica menor)
# -----------------------------------------------------------------------------

def _arredondar(coords, casas):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], casas), round(coords[1], casas)]
    saida = [_arredondar(c, casas) for c in coords]
    if saida and isinstance(saida[0][0], (int, float)):        # anel: tira pontos repetidos
        limpo = [saida[0]]
        for p in saida[1:]:
            if p != limpo[-1]:
                limpo.append(p)
        saida = limpo
    return saida


def mapa_compacto(geojson, casas=3):
    feicoes = []
    for f in geojson["features"]:
        g = f["geometry"]
        feicoes.append({"c": f["properties"]["codarea"], "t": g["type"][0],   # P ou M
                        "g": _arredondar(g["coordinates"], casas)})
    return feicoes


# -----------------------------------------------------------------------------
# 3) CNES — de um estado (os dois índices que a ferramenta guarda)
# -----------------------------------------------------------------------------

def competencias_no_cache(pasta):
    """{UF: (ano, mês)} do mês mais novo que tem os DOIS índices."""
    achados = collections.defaultdict(set)
    for arq in pasta.glob("PF*_v1.csv.gz"):
        m = re.fullmatch(r"PF([A-Z]{2})(\d\d)(\d\d)_(medicos|por_cnpj)_v1\.csv\.gz", arq.name)
        if m:
            achados[(m.group(1), int(m.group(2)), int(m.group(3)))].add(m.group(4))
    melhores = {}
    for (uf, aa, mm), tipos in achados.items():
        if tipos == {"medicos", "por_cnpj"}:
            if uf not in melhores or (2000 + aa, mm) > melhores[uf]:
                melhores[uf] = (2000 + aa, mm)
    return melhores


def montar_estado(uf, ano, mes, pasta_cache, destino, cbo):
    """Lê os dois índices do estado e grava o resumo, os municípios e o CNPJ."""
    sufixo = f"PF{uf}{ano % 100:02d}{mes:02d}"
    por_municipio = collections.defaultdict(lambda: {
        "pessoas": {}, "unidades": {}, "cbos": {}, "vinculos": set()})
    unidade_attr = {}                     # CNES -> (CPF_CNPJ, CNPJ_MAN, município)
    cnpj_municipios = collections.defaultdict(set)
    medicos_por_mun = collections.defaultdict(lambda: collections.defaultdict(set))
    medicos_estado = collections.defaultdict(set)
    todos_medicos = set()

    def pessoa_de(linha):
        return linha["CNS_PROF"] or "NOME:" + linha["NOMEPROF"]

    def guardar(linha, de_cnpj):
        mun = linha["CODUFMUN"]
        if not mun:
            return
        b = por_municipio[mun]
        chave = pessoa_de(linha)
        registro = registro_profissional(linha.get("CONSELHO"), linha.get("REGISTRO"))
        if chave not in b["pessoas"]:
            b["pessoas"][chave] = [len(b["pessoas"]), linha["NOMEPROF"], linha["CNS_PROF"], registro]
        elif registro and not b["pessoas"][chave][3]:
            b["pessoas"][chave][3] = registro
        cnes = linha["CNES"]
        if cnes not in b["unidades"]:
            b["unidades"][cnes] = len(b["unidades"])
        c = linha["CBO"]
        if c not in b["cbos"]:
            b["cbos"][c] = len(b["cbos"])
        b["vinculos"].add((b["pessoas"][chave][0], b["unidades"][cnes], b["cbos"][c]))
        if de_cnpj:
            attr = (linha["CPF_CNPJ"], linha["CNPJ_MAN"].strip("0") and linha["CNPJ_MAN"] or "")
            unidade_attr[cnes] = attr
            for n in attr:
                if len(n) == 14 and n.strip("0"):
                    cnpj_municipios[n].add(mun)

    n_linhas = 0
    for linha in ler_csv_gz(pasta_cache / f"{sufixo}_medicos_v1.csv.gz"):
        guardar(linha, False)
        p = pessoa_de(linha)
        medicos_por_mun[linha["CODUFMUN"]][linha["CBO"]].add(p)
        medicos_estado[linha["CBO"]].add(p)
        todos_medicos.add(p)
        n_linhas += 1
    for linha in ler_csv_gz(pasta_cache / f"{sufixo}_por_cnpj_v1.csv.gz"):
        guardar(linha, True)
        n_linhas += 1

    pasta_uf = destino / "cnes" / uf
    tamanho = 0
    n_vinculos = 0
    for mun, b in por_municipio.items():
        pessoas = sorted(b["pessoas"].values(), key=lambda p: p[0])
        unidades = sorted(b["unidades"].items(), key=lambda par: par[1])
        cbos = sorted(b["cbos"].items(), key=lambda par: par[1])
        vinculos = sorted(b["vinculos"])
        dados = {
            "m": mun,
            "p": [[nome, cns, reg] for _i, nome, cns, reg in pessoas],
            "u": [[cnes, *unidade_attr.get(cnes, ("", ""))] for cnes, _i in unidades],
            "c": [c for c, _i in cbos],
            "v": [x for trio in vinculos for x in trio],
        }
        n_vinculos += len(vinculos)
        arq = pasta_uf / f"{mun}.json.gz"
        escrever_json(arq, dados, comprimir=True)
        tamanho += arq.stat().st_size

    # o mapa: médicos distintos por município, no total e por CBO
    resumo = {
        "uf": uf,
        "competencia": f"{mes:02d}/{ano}",
        "total": len(todos_medicos),
        "cbos": {c: [cbo.get(c) or f"MÉDICO (CBO {c})", len(p)]
                 for c, p in sorted(medicos_estado.items())},
        "mun": {mun: [len(set().union(*por_cbo.values())),
                      {c: len(p) for c, p in por_cbo.items()}]
                for mun, por_cbo in medicos_por_mun.items()},
    }
    escrever_json(pasta_uf / "resumo.json.gz", resumo, comprimir=True)
    escrever_json(pasta_uf / "cnpj.json.gz",
                  {n: sorted(ms) for n, ms in cnpj_municipios.items()}, comprimir=True)
    return {
        "codigo": CODIGO_DA_SIGLA[uf],
        "competencia": f"{mes:02d}/{ano}",
        "nomes": (pasta_uf / "unidades.json.gz").exists(),
        "municipios": len(por_municipio),
        "medicos": len(todos_medicos),
        "vinculos": n_vinculos,
        "linhas_lidas": n_linhas,
        "bytes": tamanho,
    }


# -----------------------------------------------------------------------------
# 4) BANCO DA PRC — compacto e criptografado
# -----------------------------------------------------------------------------

def localizacao_prc_match(origem):
    """A tabela LOCALIZACAO_PRC_MATCH do banco.py (vai junto, criptografada:
    diz em que unidades a PRC trabalha)."""
    fonte = (origem / "banco.py").read_text(encoding="utf-8")
    inicio = fonte.index("LOCALIZACAO_PRC_MATCH = {")
    fim = fonte.index("\n}\n", inicio)
    tabela = ast.literal_eval(fonte[inicio + len("LOCALIZACAO_PRC_MATCH = "):fim + 2])
    return {k: [lat, lng, cidade] for k, (lat, lng, cidade) in tabela.items()}


def _tabela(valores):
    indice, lista = {}, []
    saida = []
    for v in valores:
        if v not in indice:
            indice[v] = len(lista)
            lista.append(v)
        saida.append(indice[v])
    return lista, saida


def banco_compacto(origem):
    pasta = origem / "banco_prc"
    plantoes = list(ler_csv_gz(pasta / "plantoes.csv.gz")) if (pasta / "plantoes.csv.gz").exists() else []
    cadastro = list(ler_csv_gz(pasta / "cadastro.csv.gz")) if (pasta / "cadastro.csv.gz").exists() else []
    datas = [dt.date.fromisoformat(p["data"][:10]) for p in plantoes]
    base = min(datas) if datas else dt.date.today()
    nomes, i_nome = _tabela(p["profissional"] for p in plantoes)
    unidades, i_unid = _tabela(p["unidade"] for p in plantoes)
    especialidades, i_esp = _tabela(p["especialidade"] for p in plantoes)
    setores, i_setor = _tabela(p["setor"] for p in plantoes)
    # turno (1 bit) + dia (3 bits) + substituto (1 bit) num número só
    marcas = [int(p["turno"]) | (int(p["dia"]) << 1) | ((p["substituto"] == "True") << 4)
              for p in plantoes]
    chaves_diferentes = sum(1 for p in plantoes if p["chave"] != sem_acento_maiusculo(p["profissional"]))

    def ler_json(nome):
        try:
            return json.loads((pasta / nome).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    return {
        "versao": 1,
        "plantoes": {
            "base": base.isoformat(),
            "nomes": nomes, "unidades": unidades,
            "especialidades": especialidades, "setores": setores,
            "nome": i_nome, "unidade": i_unid, "especialidade": i_esp, "setor": i_setor,
            "dia": [(d - base).days for d in datas],
            "marca": marcas,
            # a chave é o nome sem acento; só vai quando difere da conta do site
            "chaves": {str(i): p["chave"] for i, p in enumerate(plantoes)
                       if p["chave"] != sem_acento_maiusculo(p["profissional"])},
        },
        "cadastro": [[c["chave"], c["nome"], c["telefone"], c["email"], c["crm"],
                      c["especialidade"], c["ativo"]] for c in cadastro],
        "locais": ler_json("unidades.json"),
        "ligacoes_cnes": ler_json("unidades_cnes.json"),
        "prc_match": localizacao_prc_match(origem),
        "info": ler_json("info.json"),
        "publicado_em": dt.datetime.now().strftime("%d/%m/%Y %H:%M"),
    }, chaves_diferentes


def criptografar(dados, senha):
    """JSON -> gzip -> AES-256-GCM, chave pela senha (PBKDF2-SHA256).
    O navegador desfaz com a Web Crypto (crypto.subtle) e o DecompressionStream."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    bruto = gzip.compress(json.dumps(dados, ensure_ascii=False,
                                     separators=(",", ":")).encode("utf-8"), 9)
    sal = secrets.token_bytes(16)
    iv = secrets.token_bytes(12)
    chave = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), sal, ITERACOES_PBKDF2, 32)
    cifrado = AESGCM(chave).encrypt(iv, bruto, None)
    return {
        "formato": "prc-cripto-1",
        "kdf": "PBKDF2-SHA256", "iteracoes": ITERACOES_PBKDF2,
        "sal": base64.b64encode(sal).decode(), "iv": base64.b64encode(iv).decode(),
        "dados": base64.b64encode(cifrado).decode(),
    }


def descriptografar(pacote, senha):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    chave = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"),
                                base64.b64decode(pacote["sal"]), pacote["iteracoes"], 32)
    bruto = AESGCM(chave).decrypt(base64.b64decode(pacote["iv"]),
                                  base64.b64decode(pacote["dados"]), None)
    return json.loads(gzip.decompress(bruto))


# -----------------------------------------------------------------------------
# 5) NOME DAS UNIDADES (opcional) — direto do portal do CNES
# -----------------------------------------------------------------------------
#  O arquivo mensal do DATASUS não traz o nome das unidades. Rodando este
#  script com --nomes-cnes num computador que acessa o CNES (o mesmo da
#  ferramenta em Python), ele faz uma consulta por município, a mesma do
#  app._todas_as_unidades, e grava cnes/<UF>/unidades.json.gz. O site passa a
#  mostrar o nome no lugar do código.

def nomes_das_unidades(uf, destino, municipios_do_estado, simultaneas=6):
    import concurrent.futures
    import urllib.request

    def baixar(codigo):
        pedido = urllib.request.Request(
            f"https://cnes.datasus.gov.br/services/estabelecimentos?municipio={codigo}",
            headers={"Accept": "application/json", "Referer": "https://cnes.datasus.gov.br/",
                     "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0"})
        for tentativa in range(3):
            try:
                with urllib.request.urlopen(pedido, timeout=60) as r:
                    dados = json.loads(r.read().decode("utf-8"))
                lista = dados if isinstance(dados, list) else next(
                    (v for v in dados.values() if isinstance(v, list)), [])
                return codigo, [[str(e.get("cnes") or ""),
                                 re.sub(r"\s+", " ", str(e.get("noFantasia") or "")).strip(),
                                 str(e.get("natJuridica") or ""), str(e.get("atendeSus") or ""),
                                 re.sub(r"\s+", " ", str(e.get("noEmpresarial") or "")).strip()]
                                for e in lista if isinstance(e, dict) and e.get("cnes")]
            except Exception:
                if tentativa == 2:
                    return codigo, None
    saida, falhas = {}, []
    with concurrent.futures.ThreadPoolExecutor(max_workers=simultaneas) as ex:
        for codigo, unidades in ex.map(baixar, municipios_do_estado):
            if unidades is None:
                falhas.append(codigo)
            elif unidades:
                saida[codigo] = unidades
    if saida:
        escrever_json(destino / "cnes" / uf / "unidades.json.gz", saida, comprimir=True)
    print(f"   nomes de {uf}: {sum(len(v) for v in saida.values())} unidades em {len(saida)} "
          f"municípios" + (f"; o CNES não respondeu para {len(falhas)} município(s)" if falhas else ""))
    return bool(saida)


# -----------------------------------------------------------------------------
# 6) TUDO JUNTO
# -----------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--origem", required=True, help="pasta da ferramenta em Python")
    ap.add_argument("--destino", required=True, help="pasta dados/ do site")
    ap.add_argument("--municipios", help="municipios.csv (kelvins/municipios-brasileiros)")
    ap.add_argument("--senha", help="senha do banco da PRC (sem ela, é pedida na tela)")
    ap.add_argument("--sem-prc", action="store_true", help="não mexe no banco da PRC")
    ap.add_argument("--sem-cnes", action="store_true", help="não mexe nos dados do CNES")
    ap.add_argument("--nomes-cnes", action="store_true",
                    help="baixa também o nome das unidades no portal do CNES (uma consulta por município)")
    args = ap.parse_args()

    origem, destino = Path(args.origem), Path(args.destino)
    destino.mkdir(parents=True, exist_ok=True)
    cache = origem / "cache_cnes"
    cbo = tabela_cbo(origem)

    if args.municipios:
        escrever_json(destino / "municipios.json", municipios(args.municipios))
    elif not (destino / "municipios.json").exists():
        import urllib.request
        url = "https://raw.githubusercontent.com/kelvins/municipios-brasileiros/main/csv/municipios.csv"
        temporario = destino / "_municipios.csv"
        urllib.request.urlretrieve(url, temporario)
        escrever_json(destino / "municipios.json", municipios(temporario))
        temporario.unlink()
    escrever_json(destino / "cbo.json", cbo)
    try:
        conhecidas = json.loads((cache / "ocupacoes_conhecidas.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        conhecidas = []
    escrever_json(destino / "ocupacoes.json", sorted(set(conhecidas) | set(cbo.values())))

    for arq in sorted((cache / "mapas").glob("*.json")):
        geo = json.loads(arq.read_text(encoding="utf-8"))
        if arq.name.startswith("brasil"):
            nome = "brasil.json"
        else:
            nome = arq.name.split("_")[1] + ".json"            # municipios_33_... -> 33.json
        escrever_json(destino / "mapas" / nome, mapa_compacto(geo))

    if not args.sem_cnes:
        estados = {}
        lista_mun = json.loads((destino / "municipios.json").read_text(encoding="utf-8"))
        for uf, (ano, mes) in sorted(competencias_no_cache(cache).items()):
            print(f"CNES {uf} {mes:02d}/{ano}...", flush=True)
            if args.nomes_cnes:
                nomes_das_unidades(uf, destino, [m[0] for m in lista_mun if m[3] == uf])
            estados[uf] = montar_estado(uf, ano, mes, cache, destino, cbo)
            print(f"   {estados[uf]}", flush=True)
        indice = {"gerado_em": dt.datetime.now().strftime("%d/%m/%Y %H:%M"),
                  "estados": estados}
        escrever_json(destino / "cnes" / "index.json", indice)

    if not args.sem_prc:
        senha = args.senha or getpass.getpass("Senha do banco da PRC: ")
        if len(senha) < 10:
            sys.exit("Use uma senha de pelo menos 10 caracteres.")
        dados, diferentes = banco_compacto(origem)
        pacote = criptografar(dados, senha)
        escrever_json(destino / "prc.json", pacote)
        volta = descriptografar(pacote, senha)
        assert volta["plantoes"]["nome"] == dados["plantoes"]["nome"]
        print(f"Banco da PRC: {len(dados['plantoes']['nome'])} plantões, "
              f"{len(dados['cadastro'])} pessoas no cadastro "
              f"({diferentes} chaves fora do padrão), "
              f"{(destino / 'prc.json').stat().st_size / 1e6:.2f} MB criptografado.")


if __name__ == "__main__":
    main()
