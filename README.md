# Prospecção CNES — versão para o navegador

A ferramenta de prospecção da PRC (a do `ABRIR_FERRAMENTA.bat`, em Python/Streamlit)
reescrita como um site estático, hospedado no GitHub Pages. Abre em qualquer
computador ou celular, sem instalar nada e sem depender de um computador ligado.

**Endereço:** https://victorcostv.github.io/prospeccao-cnes/

## As telas

| Tela | O que faz | De onde vêm os dados |
|---|---|---|
| Banco de dados (PRC) | Quem chamar para a vaga (mesma ordem do `banco.ranking`) e quem trabalha na unidade | Banco da PRC (criptografado) + CNES |
| Mapa | Médicos por estado e município, com o raio que pulsa como radar | Foto mensal do CNES (DATASUS) + contornos do IBGE |
| Profissionais por cidade | Quem está nas unidades das cidades escolhidas, por profissional ou por vínculo | Foto do CNES (ou CNES ao vivo, com o proxy) |
| Unidades por cidade | As unidades de cada cidade, com busca por palavras | Foto do CNES (ou ao vivo) |
| Profissionais por unidade | Quem está cadastrado numa unidade | Foto do CNES (ou ao vivo) |
| Credenciados (PNCP) | Empresas e médicos credenciados por prefeituras | PNCP e Receita (BrasilAPI), ao vivo, + foto do CNES |

A lógica é a mesma do Python, linha por linha (`js/banco.js` é a tradução do
`banco.py`, `js/pncp.js` do `pncp.py`, `js/mapa.js` do `mapa.py`). O ranking de
"Quem chamar para a vaga" foi conferido contra o Python original: as listas saem
idênticas, na mesma ordem.

## O banco da PRC (plantões e cadastro com telefones)

O site é público, então o banco **vai criptografado** em `dados/prc.json`
(AES-256-GCM, chave tirada da senha com PBKDF2-SHA256, 600 mil rodadas). Sem a
senha, o arquivo é ruído. Com a senha, ele abre no navegador de quem digitou —
nada é enviado a servidor nenhum.

- **Lembrar neste computador** guarda a chave (não a senha) no navegador, como
  chave não exportável.
- **Atualizar o banco** (no fim da tela do banco): importe as planilhas
  "plantões no sistema" e "cadastro profissionais" exportadas do sistema, corrija
  a cidade das unidades e clique em *Salvar no banco*. As planilhas são lidas no
  próprio navegador.
  - Com um **token do GitHub** nas configurações (engrenagem), o site publica o
    `prc.json` novo sozinho. O token precisa ser *fine-grained*, só deste
    repositório, com **Contents: Read and write**.
  - Sem token, o site oferece o `prc.json` para baixar; envie para a pasta
    `dados/` do repositório pelo GitHub (Add file → Upload files).
- Para trocar a senha, use o campo *Trocar a senha* na mesma área.

## A foto do CNES e o "CNES ao vivo"

O navegador não pode consultar o portal do CNES direto: o `cnes.datasus.gov.br`
não libera o acesso de outros sites (CORS). Por isso há dois modos:

1. **Foto (padrão).** O arquivo mensal de profissionais do DATASUS (o mesmo que a
   ferramenta em Python baixa) vai junto com o site, um arquivo por município
   (`dados/cnes/<UF>/<município>.json.gz`). Traz quem está em cada unidade, a
   ocupação e o CRM. Não traz horas, vínculo nem o nome das unidades — elas
   aparecem pelo código CNES, com link para a ficha. As unidades da PRC aparecem
   com o nome da PRC (a correspondência sai da equipe em comum: quantos dos nossos
   plantonistas estão cadastrados em cada unidade do CNES).
   Estados na foto hoje: BA, MG, PR, RJ, RO e SP (competência 09/2026).
2. **Ao vivo (opcional).** Com um proxy, as telas fazem as mesmas consultas da
   ferramenta em Python: nome, tipo, endereço e telefone das unidades, horas,
   vínculo, natureza jurídica e todos os estados. O proxy é o arquivo
   [`proxy/cloudflare-worker.js`](proxy/cloudflare-worker.js) (instruções no
   topo dele, uns 3 minutos e grátis). Depois cole o endereço dele na engrenagem
   do site → *Testar e salvar*.

   O mesmo proxy busca no FTP do DATASUS o arquivo mensal de profissionais
   (`/pf/PFUFAAMM.dbc`). Assim, os estados que não vêm na foto abrem no Mapa na
   hora: o navegador baixa o arquivo do estado (de 1 a 80 MB), lê num Web Worker
   (`js/dbc.js` e `js/pf-montar.js`, a mesma leitura do `pncp.py`) e guarda o
   resultado neste navegador (IndexedDB). Só baixa de novo quando sai um mês
   mais novo (confere uma vez por semana). Depois de aberto no Mapa, o estado
   vale também para as outras telas e para o cruzamento com o PNCP.

## Atualizar a foto do CNES (todo mês)

Na pasta da ferramenta em Python (a que tem `cache_cnes` e `banco_prc`), com o
repositório clonado ao lado:

```
py ..\prospeccao-cnes\scripts\montar_dados.py --origem . --destino ..\prospeccao-cnes\dados --sem-prc --nomes-cnes
```

- Usa os arquivos que a ferramenta já baixa para `cache_cnes` (abra o Mapa da
  ferramenta em Python num estado para ela baixar o mês novo).
- `--nomes-cnes` consulta o nome das unidades no CNES (uma consulta por
  município) e o site passa a mostrar os nomes no lugar dos códigos.
- `--sem-prc` deixa o banco da PRC como está (ele se atualiza pelo site). Com
  ele, o script só usa o Python padrão; sem ele, precisa do pacote
  `cryptography` para cifrar o banco.
- Depois, na pasta do repositório: `git add dados && git commit -m "CNES do mês" && git push`.

## PNCP

A tela de credenciados consulta o PNCP direto do navegador, com as mesmas
consultas do `pncp.py`. Escolher cidades deixa a busca rápida. O estado inteiro
pode levar vários minutos: os órgãos grandes têm centenas de contratos e o PNCP
demora a responder a cada página — é a mesma espera da ferramenta em Python.

## Arquivos

```
index.html, estilo.css      a página e o visual (HIG + Liquid Glass, como no app.py)
js/                         a ferramenta (módulos, sem dependências)
js/telas/                   uma tela por arquivo
dados/                      CNES (foto), municípios, mapas do IBGE, banco da PRC cifrado
scripts/montar_dados.py     gera a pasta dados/ a partir da pasta da ferramenta em Python
proxy/cloudflare-worker.js  o proxy opcional: CNES ao vivo e o arquivo mensal do DATASUS (FTP)
js/dbc.js, js/pf-*.js       leitura do arquivo do DATASUS no navegador (estados fora da foto)
```

Bibliotecas de fora: só a [SheetJS](https://sheetjs.com) (para ler e gerar
Excel), carregada na hora em que alguém baixa ou importa uma planilha, e a fonte
Inter.
