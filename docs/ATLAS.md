# Atlas Técnico — transformai-mcp-frete

- **Repositório:** `transformAI-app-br/mcp-frete` (blueprint `TAI-BP-003`)
- **Commit base (`origin/main`):** `1c63cab3553714bfd71d0ede1cb0216a52429b26` (`1c63cab`)
- **Card:** #2025 (consolidação de #1727 e #1961 · PRs #2, #3, #4, #5 e #6)
- **Padrão de redação:** pt-BR em PTS-transformAI (D-0030, D-0031)
- **Edição de dados ativa:** `2026-11-30-r1` (referência `2026-11-30`, Portaria SUROC nº 22, de 28 de setembro de 2026, vigência `2026-09-30`)

## 1. Visão Geral

Serviço Cloudflare Worker ESM sem dependências npm de runtime e sem banco D1/SQLite (D-0092) que expõe a API REST (/api/v1/frete/*) e o servidor MCP Streamable HTTP (/mcp/frete) para consulta da Tabela A da ANTT, busca de sedes municipais do IBGE e simulação de frete rodoviário no Brasil.

A aplicação atende Bot da AVB e núcleo de agentes da transformAI (ferramenta simular_frete) e Clientes HTTP/REST e clientes MCP públicos.

- **Pipeline externo de dados:** blueprints/pipelines/frete (gera offline os 5 JSONs em dados/, sendo 4 artefatos de dados com SHA-256 registrados em dados/manifesto.json)
- **Banco de dados em runtime:** Nenhum (sem D1/SQLite em runtime; D-0092)
- **Tipagem estática:** Fundação TypeScript 5.9.3 estrita em devDependencies (allowJs, checkJs, strict, noEmit) preservando ESM nativo em src/*.js

## 2. Arquitetura

```mermaid
flowchart LR
  Cliente["Cliente REST ou MCP"] --> Index["src/index.js (fetch)"]
  Index --> Limite["Binding LIMITE (60/min por IP)"]
  Index --> Contrato["src/contrato.js (validarEntrada)"]
  Index --> OpenAPI["src/openapi.js (OpenAPI 3.1)"]
  Index --> Dados["src/dados.js (dadosPublicados)"]
  Dados --> Assets["Binding DADOS (./dados/*.json)"]
  Index --> Frete["src/frete.js (executar)"]
```

- Entrada HTTP em src/index.js (criarApp/fetch) normaliza caminho, aplica rate limit LIMITE por CF-Connecting-IP e separa cabeçalhos CORS entre REST (*) e MCP (origem estrita + Vary: Origin).
- Requisições a /mcp/frete passam por mcp() (validação de Origin sem wildcard, JSON-RPC 2.0 com validação de id antes de method, limite de 16 KiB, rejeição de arguments: null, log em -32603 e despacho tipado para tools/call).
- Requisições a /api/v1/frete/* validam método HTTP (incluindo 405 em POST /api/v1/frete), servem OpenAPI 3.1 com cache privado ou leem query/JSON.
- validarEntrada() e lerPesquisa() em src/contrato.js aplicam o esquema único discriminado de cada operação com verificação de propriedade própria.
- dadosPublicados() em src/dados.js carrega manifesto.json e apenas os JSONs exigidos pela operação via env.DADOS, com cache e deduplicação emVoo isolados em WeakMap por binding, limpeza de falhas em finally e bloqueio de manifesto não-objeto/fixture/parcial.
- executar em src/frete.js calcula coeficientes, busca municipal indexada em WeakMap (Sento Sé e busca parcial sem truncar sufixos tipo UF), piso ANTT em BigInt e simulação de frete (rota_exata com filtro de tarifa_oficial_por_eixo_ausente ou estimativa_calibrada com pendências em snake_case).

## 3. Invariantes

| ID | Invariante | Regra | Evidências | Origem |
| --- | --- | --- | --- | --- |
| INV-01 | Tabela A da ANTT com aritmética inteira | O piso de ida calcula CCD × km + CC em BigInt arredondado ao centavo (arredondarDiv), cobrindo 12 tipos de carga e 78 coeficientes da Portaria SUROC nº 22/2026 (eixos 2, 3, 4, 5, 6, 7 e 9). Combinações inexistentes retornam HTTP 422. | `src/frete.js:30-40` (`arredondarDiv`); `src/frete.js:63-78` (`valoresPiso`); `test/unidade.test.js:9-22` (`referencias`) | README.md:16; src/frete.js:63-78; dados/antt.json:1 |
| INV-02 | Retorno vazio a 92% do CCD sem CC adicional | Quando retorno_vazio=true, acrescenta 0,92 × CCD × km_retorno sem somar CC na volta. Se km_retorno for omitido, usa km da ida. Enviar km_retorno sem retorno_vazio=true retorna HTTP 400. | `src/frete.js:67-77` (`retorno_vazio`); `test/unidade.test.js:85-91` (`retorno vazio`) | README.md:16; src/frete.js:67-77 |
| INV-03 | Separação explícita entre rota_exata e estimativa_calibrada | Pares presentes em dados/rotas.json (1.419 rotas entre 42 polos) usam metodo_rota="rota_exata" e distancia_eh_estimativa=false. Demais pares usam "estimativa_calibrada" (Haversine × fator_km por corredor regional ou geral) com distancia_eh_estimativa=true, informando n, n_teste, erro_relativo_p90, faixa_km_geodesicos, extrapolada e motivo_rota_indisponivel. | `src/frete.js:286-313` (`estimar`); `src/frete.js:336-375` (`simular`) | README.md:17; commit 178a2b7db8bcbc0adf7a9620f0ed08590a5ab22b; consolidação #2025 (PR #2) |
| INV-04 | Cobertura de pedágio, pendências unificadas e flags de estimativa | cobertura_pedagio distingue completo, parcial e estimado. Quando há lacunas (parcial ou tarifa nula), total_viagem_rs é null, total_viagem_eh_estimativa é null e subtotal_conhecido_rs soma piso_antt_rs com as tarifas confirmadas disponíveis; distancia_eh_estimativa permanece booleano. Pendências geradas pelo motor usam snake_case e tarifa_oficial_por_eixo_ausente é filtrada em rotas cujas praças possuem tarifa numérica confirmada no eixo consultado. | `src/frete.js:320-329` (`filtrarPendenciasRota`); `src/frete.js:355-371` (`subtotal_conhecido_rs`); `src/openapi.js:37-41` (`cobertura_pedagio`) | README.md:18; src/frete.js:320-371; consolidação #2025 (PRs #2, #4, #5) |
| INV-05 | Distribuição de peso do lote e limite de precisão | Informar toneladas exige carga_util_t (HTTP 400 caso contrário). O número de viagens usa divisão teto em BigInt e o custo total do lote é bloqueado com HTTP 422 se exceder Number.MAX_SAFE_INTEGER. | `src/frete.js:85-106` (`distribuirPeso`) | README.md:18; src/frete.js:85-106 |
| INV-06 | Isolamento de cache por binding, deduplicação em voo e recusa de manifesto inválido | src/dados.js isola publicados e emVoo em WeakMap por instância de env.DADOS, remove promessas rejeitadas em finally, exige binding válido e recusa qualquer manifesto não-objeto ou com esquema != 1, fixture != false ou parcial === true. Em falha, a REST responde HTTP 503 e o MCP retorna JSON-RPC -32603 com log em console.error. | `src/dados.js:18-34` (`obterCache`); `src/dados.js:51-83` (`obter`); `test/unidade.test.js:277-284` (`fixture`); `test/servidor-residual.test.js:86-145` (`C-01`) | README.md:25; src/dados.js:18-83; consolidação #2025 (PRs #2, #4, #5) |
| INV-07 | CORS aberto na REST e CORS restrito sem wildcard no MCP | Rotas REST respondem com Access-Control-Allow-Origin: * e X-Content-Type-Options: nosniff (POST /api/v1/frete retorna 405 com Allow: GET, OPTIONS). Em /mcp/frete, nunca é enviado Access-Control-Allow-Origin: *: envia Vary: Origin, reflete apenas https://transformai.app.br quando a origem coincide e rejeita outras origens com HTTP 403 sem ACAO (também em 429). | `src/index.js:27-47` (`corsMcp`); `src/index.js:123-132` (`mcp`); `test/servidor-residual.test.js:253-288` (`C-05`) | README.md:14; src/index.js:27-47,123-132; consolidação #2025 (PR #4) |
| INV-08 | Limite de 60 requisições por minuto por IP | Exceto em OPTIONS, o Worker aplica o binding LIMITE (namespace_id 30, limit 60, period 60) usando CF-Connecting-IP (ou "sem-ip"). Ao exceder, retorna HTTP 429 com Retry-After: 60 respeitando os cabeçalhos CORS da rota. | `wrangler.jsonc:12-14` (`LIMITE`); `src/index.js:248-254` (`CF-Connecting-IP`) | README.md:14; wrangler.jsonc:12-14; src/index.js:248-254 |
| INV-09 | workers_dev e preview_urls desativados e proteção de assets | wrangler.jsonc desativa workers_dev e preview_urls, publica apenas sob rotas de transformai.app.br e configura run_worker_first: true com html_handling: none para impedir acesso direto aos JSONs de dados/. | `wrangler.jsonc:5-11` (`workers_dev`); `test/unidade.test.js:265-275` (`proteção dos assets`) | wrangler.jsonc:5-11; test/unidade.test.js:265-275 |
| INV-10 | Limite de corpo de 16 KiB, query sem duplicatas e validação JSON-RPC estrita | lerJson() interrompe o stream acima de 16.384 bytes com HTTP 413; lerPesquisa() rejeita parâmetros repetidos com HTTP 400. No MCP, idRpcValido valida msg.id antes de method (impedindo eco de IDs inválidos), payloads/params não-objeto são estreitados e tools/call rejeita arguments: null (preservando arguments omitido como {}). | `src/index.js:21` (`MAX_CORPO`); `src/index.js:82-104` (`lerJson`); `src/index.js:144-184` (`idRpcValido`); `src/contrato.js:124-133` (`lerPesquisa`) | src/index.js:21,82-184; src/contrato.js:124-133; consolidação #2025 (PRs #4, #5) |
| INV-11 | Cache privado no OpenAPI | GET /api/v1/frete/openapi.json responde com Cache-Control: private, no-cache. | `src/index.js:269` (`private, no-cache`); `test/unidade.test.js:250-251` (`Cache-Control`) | commit 1c63cab3553714bfd71d0ede1cb0216a52429b26 (PR #1, card #1130) |
| INV-12 | Fonte única de contrato, busca municipal indexada, tipagem estrita e licença aberta | operacoes em src/contrato.js gera rotas REST, OpenAPI 3.1 (sem 413 em GETs, capital/apelidos em municipio e required completo em /piso) e as 4 ferramentas MCP. A busca municipal usa índice WeakMap sem renormalizar 5.570 nomes por requisição, priorizando nomes inteiros (Sento Sé/BA) e preservando prefixos terminados em siglas de UF. Todo src/ passa por tsc --strict (checkJs + noEmit). Código Apache-2.0 e dados OSM sob ODbL. | `src/contrato.js:30-67` (`ferramentas`); `src/frete.js:115-240` (`obterIndice`); `src/openapi.js:60-85` (`openapi`); `tsconfig.json:1-18` (`checkJs`); `README.md:21` (`ODbL`) | README.md:21; test/unidade.test.js:249-263; consolidação #2025 (PRs #2, #4, #5) |

## 4. Mapa de Rotas REST e Servidor MCP

### 4.1 Rotas REST (`/api/v1/frete`)

| Método | Caminho | Operação | Comportamento | Referência |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/frete` | — | Redireciona (HTTP 302) para https://transformai.app.br/api/#frete. Outros métodos (ex.: POST) retornam HTTP 405 com Allow: GET, OPTIONS. | `src/index.js:259-262` (`Response.redirect`) |
| `GET` | `/api/v1/frete/openapi.json` | — | Retorna especificação OpenAPI 3.1.0 com Cache-Control: private, no-cache. | `src/index.js:269` (`openapi`) |
| `OPTIONS` | `/api/v1/frete/*` | — | Responde preflight CORS REST com HTTP 204 sem consumir cota do rate limit. | `src/index.js:258` (`CORS_REST`) |
| `GET` | `/api/v1/frete/coeficientes` | `consultar_coeficientes_antt` | Lê a Tabela A da ANTT, com ato, vigência e fonte de cada coeficiente. | `src/contrato.js:30-60` (`consultar_coeficientes_antt`) |
| `GET` | `/api/v1/frete/municipios` | `buscar_municipio` | Busca sedes municipais por nome, UF ou código IBGE. A lista tem até 30 resultados. | `src/contrato.js:30-60` (`buscar_municipio`) |
| `POST` | `/api/v1/frete/piso` | `calcular_piso_antt` | Calcula o piso de lotação da Tabela A para uma distância informada, sem pedágio. Informe retorno_vazio somente quando a hipótese legal for aplicável. | `src/contrato.js:30-60` (`calcular_piso_antt`) |
| `POST` | `/api/v1/frete/simular` | `simular_frete` | Simula custo entre sedes municipais, com método da distância e cobertura do pedágio. O total é parcial quando houver tarifas faltantes. | `src/contrato.js:30-60` (`simular_frete`) |

### 4.2 Servidor MCP (`POST /mcp/frete`)

- **Transporte:** Streamable HTTP (JSON-RPC 2.0 sobre POST, sem sessão nem autenticação) em `src/index.js:123-196` (`mcp`).
- **Origin / CORS:** Sem Access-Control-Allow-Origin: *. Envia Vary: Origin, reflete apenas https://transformai.app.br quando presente e retorna HTTP 403 para origens diferentes.
- **Métodos HTTP:** `POST` processa JSON-RPC; `OPTIONS` retorna `204`; `GET` com `Accept: text/html` redireciona `302` para o repositório; demais retornam `405`.
- **Versões MCP suportadas:** `2025-11-25`, `2025-06-18`, `2025-03-26` (`src/index.js:20`, `VERSOES`).
- **Métodos JSON-RPC:** `initialize`, `ping`, `tools/list`, `tools/call`. Notificações sem `id` retornam `202`.

#### Ferramentas MCP (`src/contrato.js:63-67`, `ferramentas`)

- **`consultar_coeficientes_antt`**: Lê a Tabela A da ANTT, com ato, vigência e fonte de cada coeficiente.
  - Obrigatórios: nenhum.
  - Parâmetros (`additionalProperties: false`): `tipo_carga` (string); `eixos` (integer).
- **`buscar_municipio`**: Busca sedes municipais por nome, UF ou código IBGE. A lista tem até 30 resultados.
  - Obrigatórios: texto.
  - Parâmetros (`additionalProperties: false`): `texto` (string); `uf` (string).
- **`calcular_piso_antt`**: Calcula o piso de lotação da Tabela A para uma distância informada, sem pedágio. Informe retorno_vazio somente quando a hipótese legal for aplicável.
  - Obrigatórios: km, tipo_carga, eixos.
  - Parâmetros (`additionalProperties: false`): `km` (number); `tipo_carga` (string); `eixos` (integer); `retorno_vazio` (boolean); `km_retorno` (number); `carga_util_t` (number); `toneladas` (number).
- **`simular_frete`**: Simula custo entre sedes municipais, com método da distância e cobertura do pedágio. O total é parcial quando houver tarifas faltantes.
  - Obrigatórios: origem, destino.
  - Parâmetros (`additionalProperties: false`): `origem` (string); `destino` (string); `tipo_carga` (string, padrão `geral`); `eixos` (integer, padrão `6`); `carga_util_t` (number); `toneladas` (number).

## 5. Bindings, Ativos, Scripts e Workflows

- **Worker (`wrangler.jsonc:1-16`):** `transformai-mcp-frete`, entrada `src/index.js`, `compatibility_date: "2026-11-30"`, `workers_dev: false`, `preview_urls: false`, `observability.enabled: true`, sem D1/SQLite (`bancos_d1: []`).
- **Rotas de produção:** `transformai.app.br/api/v1/frete*` e `transformai.app.br/mcp/frete*`.
- **Assets (`DADOS`):** diretório `./dados`, `run_worker_first: true`, `html_handling: "none"`. Contém 4 artefatos verificados por SHA-256 em `dados/manifesto.json`, 19 entradas de topo em `manifesto.fontes` (incluindo `tarifas_oficiais` com 30 registros e `osm` com tiles), 5.570 municípios (1 excluído: Fernando de Noronha), 42 polos, 1.419 rotas exatas, 303 pares indisponíveis (174 `limite_de_tempo`, 129 `sem_trajeto_no_grafo`), 78 coeficientes ANTT e 25 corredores calibrados.
- **Rate limit (`LIMITE`):** `namespace_id: "30"`, limite de `60` requisições a cada `60` segundos por IP.
- **Scripts (`package.json:8-11`):** `npm run typecheck` (`tsc -p tsconfig.json`) e `npm test` (`node --test test/*.test.js`) em Node `>=22`, com zero dependências npm de runtime e `typescript@5.9.3`, `@types/node`, `@cloudflare/workers-types` apenas em `devDependencies`.
- **Workflow (`.github/workflows/ci.yml:1-17`):** job `validar` em `ubuntu-latest` com Node 22 executando `npm test` e `npx --yes wrangler@4.166.0 deploy --dry-run`.

## 6. Cobertura para Auditoria com Código Inteiro

Todas as contagens abaixo medem os arquivos consolidados normalizados em LF (excluindo os próprios `docs/ATLAS.json` e `docs/ATLAS.md`).

| Escopo | Arquivos | Linhas LF | Bytes LF | Caracteres LF |
| --- | ---: | ---: | ---: | ---: |
| Incluídos na auditoria de código | 17 | 2487 | 105443 | 105176 |
| Excluídos (artefatos de `dados/`) | 5 | 5 | 9021975 | 9011866 |
| **Total versionado (sem Atlas)** | **22** | **2492** | **9127418** | **9117042** |

- **Incluídos (17):** `.gitattributes`, `.github/workflows/ci.yml`, `.gitignore`, `LICENSE`, `README.md`, `package-lock.json`, `package.json`, `src/contrato.js`, `src/dados.js`, `src/frete.js`, `src/index.js`, `src/openapi.js`, `src/tipos.d.ts`, `test/servidor-residual.test.js`, `test/unidade.test.js`, `tsconfig.json`, `wrangler.jsonc`.
- **Excluídos (5):** `dados/antt.json` (8802 bytes), `dados/calibracao.json` (7580 bytes), `dados/manifesto.json` (32004 bytes), `dados/municipios.json` (1129024 bytes), `dados/rotas.json` (7844565 bytes) — artefatos públicos gerados pelo pipeline externo `blueprints/pipelines/frete` (4 artefatos de dados verificados por SHA-256 em `dados/manifesto.json` e conferidos em `test/unidade.test.js:343-348`).

## 7. Inventário Exaustivo dos Arquivos (22/22, sem Atlas)

| Arquivo | Categoria | Auditoria | Linhas LF | Bytes LF | Caracteres LF | Dependências |
| --- | --- | --- | ---: | ---: | ---: | --- |
| `.gitattributes` | configuracao | incluído | 1 | 19 | 19 | — |
| `.github/workflows/ci.yml` | workflow | incluído | 17 | 305 | 305 | — |
| `.gitignore` | configuracao | incluído | 5 | 50 | 50 | — |
| `LICENSE` | documentacao | incluído | 201 | 11341 | 11341 | — |
| `README.md` | documentacao | incluído | 30 | 2963 | 2905 | — |
| `dados/antt.json` | dados | excluído | 1 | 8802 | 8769 | — |
| `dados/calibracao.json` | dados | excluído | 1 | 7580 | 7580 | — |
| `dados/manifesto.json` | dados | excluído | 1 | 32004 | 31968 | — |
| `dados/municipios.json` | dados | excluído | 1 | 1129024 | 1126178 | — |
| `dados/rotas.json` | dados | excluído | 1 | 7844565 | 7837371 | — |
| `package-lock.json` | configuracao | incluído | 59 | 1951 | 1951 | — |
| `package.json` | configuracao | incluído | 17 | 394 | 394 | — |
| `src/contrato.js` | codigo | incluído | 133 | 6251 | 6218 | — |
| `src/dados.js` | codigo | incluído | 101 | 3395 | 3388 | — |
| `src/frete.js` | codigo | incluído | 401 | 16584 | 16567 | `./contrato.js` |
| `src/index.js` | codigo | incluído | 283 | 11044 | 11023 | `./contrato.js`, `./dados.js`, `./frete.js`, `./openapi.js` |
| `src/openapi.js` | codigo | incluído | 85 | 4368 | 4347 | `./contrato.js` |
| `src/tipos.d.ts` | codigo | incluído | 387 | 8712 | 8712 | — |
| `test/servidor-residual.test.js` | teste | incluído | 328 | 16007 | 15967 | `node:assert/strict`, `node:fs/promises`, `node:test`, `../src/index.js`, `../src/dados.js` |
| `test/unidade.test.js` | teste | incluído | 405 | 21096 | 21026 | `node:assert/strict`, `node:crypto`, `node:fs/promises`, `node:test`, `../src/index.js`, `../src/dados.js` |
| `tsconfig.json` | configuracao | incluído | 18 | 355 | 355 | — |
| `wrangler.jsonc` | configuracao | incluído | 16 | 608 | 608 | — |

### `.gitattributes`

- **O que faz:** Desativa normalização de fim de linha pelo Git nos JSONs de dados/.
- **Por quê:** Preservar bytes exatos dos 4 artefatos JSON para bater com o SHA-256 validado em test/unidade.test.js. (origem: commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; test/unidade.test.js:343-348)
- **Entradas:** Atributos de caminho do Git
- **Saídas:** Regra -text para dados/*.json
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 19 bytes, 19 caracteres.
- **Referências:** `.gitattributes:1` (`dados/*.json -text` — Marca artefatos JSON em dados/ como binários para o Git.)

### `.github/workflows/ci.yml`

- **O que faz:** Define o fluxo de validação automatizada no GitHub Actions com Node 22 (mantido inalterado conforme decisão #1962; a organização usa CI local).
- **Por quê:** Preservar o workflow original sem alterações fora do escopo autorizado. (origem: commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; README.md:27-30)
- **Entradas:** Eventos push na branch main e pull_request
- **Saídas:** Execução de npm test e wrangler deploy --dry-run em Node 22
- **Dependências:** nenhuma
- **Métricas LF:** 17 linhas, 305 bytes, 305 caracteres.
- **Referências:** `.github/workflows/ci.yml:9-17` (`validar` — Job que instala Node 22, roda npm test e wrangler@4.166.0 deploy --dry-run.)

### `.gitignore`

- **O que faz:** Impede o versionamento de dependências locais, estado do Wrangler, variáveis locais e cobertura.
- **Por quê:** Evitar rastreamento acidental de artefatos locais e segredos de desenvolvimento. (origem: commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; .gitignore:1-5)
- **Entradas:** Lista de caminhos locais ignorados pelo Git
- **Saídas:** Exclusão de node_modules/, .wrangler/, .dev.vars, .env e coverage/
- **Dependências:** nenhuma
- **Métricas LF:** 5 linhas, 50 bytes, 50 caracteres.
- **Referências:** `.gitignore:3` (`.dev.vars` — Ignora segredos locais de desenvolvimento do Wrangler.)

### `LICENSE`

- **O que faz:** Licencia o código-fonte do servidor sob Apache License 2.0.
- **Por quê:** Atender ao licenciamento aberto declarado em package.json e README.md. (origem: package.json:6; README.md:21)
- **Entradas:** Texto padrão da licença Apache 2.0
- **Saídas:** Licenciamento Apache-2.0 com copyright 2026 transformAI
- **Dependências:** nenhuma
- **Métricas LF:** 201 linhas, 11341 bytes, 11341 caracteres.
- **Referências:** `LICENSE:1-4` (`Apache License` — Cabeçalho da Apache License Version 2.0.); `LICENSE:189-201` (`Copyright 2026 transformAI` — Aviso de direitos autorais do projeto.)

### `README.md`

- **O que faz:** Documenta interfaces REST e MCP, interpretação dos resultados, procedência, licenças e reprodução.
- **Por quê:** Explicar o contrato público do TAI-BP-003 e a interpretação correta de piso, retorno vazio e pedágio. (origem: README.md:1-30; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Documentação pública do serviço
- **Saídas:** Guia de rotas REST, ferramentas MCP, regras da ANTT, licenças e comandos de validação
- **Dependências:** nenhuma
- **Métricas LF:** 30 linhas, 2963 bytes, 2905 caracteres.
- **Referências:** `README.md:5-14` (`Interfaces` — Mapeia rotas REST, ferramentas MCP, OpenAPI, CORS e limite de 60 req/min.); `README.md:16-21` (`Como interpretar um resultado` — Documenta Tabela A, retorno vazio, rota_exata, estimativa_calibrada e cobertura_pedagio.); `README.md:23-30` (`Reprodução` — Documenta origem dos dados em blueprints/pipelines/frete, rejeição de fixture e comandos.)

### `dados/antt.json`

- **O que faz:** Armazena os coeficientes oficiais da Tabela A da ANTT servidos em /coeficientes, /piso e /simular.
- **Por quê:** Servir coeficientes estáticos auditáveis sem consultar fontes externas durante o atendimento. (origem: README.md:3,25; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Edição 2026-11-30-r1 da Tabela A da ANTT (Portaria SUROC nº 22/2026)
- **Saídas:** 12 tipos de carga e 78 coeficientes CCD/CC para eixos 2, 3, 4, 5, 6, 7 e 9
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 8802 bytes, 8769 caracteres.
- **Referências:** `dados/antt.json:1` (`coeficientes` — Vetor JSON minificado com 78 combinações de tipo_carga e eixos.)

### `dados/calibracao.json`

- **O que faz:** Fornece fatores de conversão geodésica-rodoviária, faixa de treino e erro P90 para estimativa_calibrada.
- **Por quê:** Permitir estimativa calibrada transparente quando o par de municípios não está na matriz de rotas exatas. (origem: README.md:17; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Fatores de calibração calculados sobre a matriz de rotas da edição 2026-11-30-r1
- **Saídas:** Fator geral (1,2585; P90 0,09817; n=1122; n_teste=291) e 25 corredores regionais
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 7580 bytes, 7580 caracteres.
- **Referências:** `dados/calibracao.json:1` (`por_corredor` — Mapa JSON minificado com 25 corredores direcionais entre as 5 regiões.)

### `dados/manifesto.json`

- **O que faz:** Identifica versão, procedência das 19 entradas de topo em fontes, integridade dos 4 artefatos JSON e habilitação para produção.
- **Por quê:** Garantir procedência auditável e impedir publicação ou atendimento com dados fixture, parciais ou manifesto não-objeto. (origem: README.md:25; src/dados.js:51-55; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Metadados da publicação 2026-11-30-r1
- **Saídas:** Versão, hashes SHA-256 e bytes dos 4 artefatos (antt, calibracao, municipios, rotas), 19 entradas de topo em fontes (incluindo tarifas_oficiais com 30 registros e osm com tiles), contagens e flags fixture/parcial
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 32004 bytes, 31968 caracteres.
- **Referências:** `dados/manifesto.json:1` (`2026-11-30-r1` — Identificador da versão pública ativa no manifesto JSON.)

### `dados/municipios.json`

- **O que faz:** Base estática de sedes municipais usada por buscar_municipio e simular_frete.
- **Por quê:** Resolver nomes, apelidos, UFs e códigos IBGE de 7 dígitos sem chamadas externas em tempo de execução. (origem: README.md:3,10; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Cadastro de localidades do IBGE da edição 2026-11-30-r1
- **Saídas:** 5.570 sedes municipais em 27 UFs com apelidos e coordenadas, mais 1 registro excluído (Fernando de Noronha)
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 1129024 bytes, 1126178 caracteres.
- **Referências:** `dados/municipios.json:1` (`municipios` — Vetor JSON minificado com 5.570 sedes municipais.)

### `dados/rotas.json`

- **O que faz:** Armazena distâncias exatas, praças, cobertura e tarifas de pedágio por eixo entre os 42 polos.
- **Por quê:** Atender simulações de rota_exata no Worker sem depender de roteador em tempo de execução. (origem: README.md:3,17; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Matriz rodoviária BRouter/OSM e tarifas de pedágio da edição 2026-11-30-r1
- **Saídas:** 42 polos, 1.419 rotas direcionais calculadas e 303 pares indisponíveis (1.722 pares alvo)
- **Dependências:** nenhuma
- **Métricas LF:** 1 linhas, 7844565 bytes, 7837371 caracteres.
- **Referências:** `dados/rotas.json:1` (`indisponiveis` — Mapa JSON minificado com 303 pares sem rota calculada e respectivos motivos.)

### `package-lock.json`

- **O que faz:** Fixa versões e integridades das devDependencies usadas exclusivamente em npm run typecheck.
- **Por quê:** Garantir instalações reprodutíveis de tipagem sem introduzir dependências npm de runtime. (origem: package.json:12-16; consolidação #2025 (PR #5))
- **Entradas:** Resolução determinística das devDependencies de tipagem
- **Saídas:** Lockfile v3 para typescript@5.9.3, @types/node@26.6.12, @cloudflare/workers-types@5.20261223.1 e undici-types
- **Dependências:** nenhuma
- **Métricas LF:** 59 linhas, 1951 bytes, 1951 caracteres.
- **Referências:** `package-lock.json:14` (`typescript` — Fixa typescript 5.9.3 em devDependencies.)

### `package.json`

- **O que faz:** Define nome, versão 0.1.0, módulo ESM, licença Apache-2.0, Node >=22, scripts typecheck/test e devDependencies estritas de tipagem.
- **Por quê:** Viabilizar verificação estática TypeScript (checkJs + noEmit) e testes nativos node:test sem dependências de runtime. (origem: package.json:1-17; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; consolidação #2025 (PR #5))
- **Entradas:** Metadados do pacote ESM Node.js e devDependencies de tipagem
- **Saídas:** Scripts npm run typecheck e npm test, requisito engines.node >=22 e zero dependencies de runtime
- **Dependências:** nenhuma
- **Métricas LF:** 17 linhas, 394 bytes, 394 caracteres.
- **Referências:** `package.json:2` (`transformai-mcp-frete` — Nome do pacote.); `package.json:9` (`tsc -p tsconfig.json` — Script npm run typecheck.); `package.json:10` (`node --test test/*.test.js` — Script npm test.)

### `src/contrato.js`

- **O que faz:** Centraliza os esquemas das 4 operações com tipagem JSDoc estrita, converte para ferramentas MCP e valida entradas REST/MCP com estreitamento discriminado e checagem Object.hasOwn.
- **Por quê:** Garantir uma única definição de nomes, descrições e validações compartilhada por REST, OpenAPI e MCP com checagem estrita. (origem: test/unidade.test.js:249-263; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; consolidação #2025 (PR #5))
- **Entradas:** Parâmetros JSON ou URLSearchParams de cada operação
- **Saídas:** Catálogo operacoes, lista ferramentas MCP, classe ErroEntrada, validarEntrada e lerPesquisa
- **Dependências:** nenhuma
- **Métricas LF:** 133 linhas, 6251 bytes, 6218 caracteres.
- **Referências:** `src/contrato.js:27` (`esquema` — Cria esquema JSON object com additionalProperties: false.); `src/contrato.js:30-60` (`operacoes` — Declara as 4 operações (rota, método HTTP, descrição e schema de entrada).); `src/contrato.js:63-67` (`ferramentas` — Projeta operacoes no formato MCP (name, description, inputSchema).); `src/contrato.js:69-82` (`ErroEntrada` — Erro de domínio/validação com status HTTP e detalhes opcionais.); `src/contrato.js:89-117` (`validarEntrada` — Valida obrigatórios, campos desconhecidos, tipos discriminados, faixas, padrões e até 3 casas decimais.); `src/contrato.js:124-133` (`lerPesquisa` — Extrai query params rejeitando duplicatas, validando propriedade própria em properties e convertendo inteiros.)

### `src/dados.js`

- **O que faz:** Carrega JSONs estáticos sob demanda via binding DADOS com cache e deduplicação em voo isolados por instância de env.DADOS em WeakMap, limpeza de rejeições em finally e guarda de manifesto não-objeto/fixture/parcial.
- **Por quê:** Evitar carga duplicada concorrente, vazamento de cache entre bindings/testes, recusa de binding ausente ou manifesto inválido e manter checagem TypeScript estrita. (origem: README.md:25; test/unidade.test.js:192-227; test/servidor-residual.test.js:86-145; consolidação #2025 (PRs #2, #4, #5))
- **Entradas:** env.DADOS (Workers Static Assets) e nome da operação
- **Saídas:** Objeto tipado contendo manifesto e apenas os JSONs exigidos pela operação, mais limparCacheDados
- **Dependências:** nenhuma
- **Métricas LF:** 101 linhas, 3395 bytes, 3388 caracteres.
- **Referências:** `src/dados.js:10-15` (`porOperacao` — Mapeia quais artefatos JSON cada uma das 4 operações precisa ler.); `src/dados.js:18` (`cachesPorBinding` — WeakMap que isola { publicados, emVoo } por instância de env.DADOS.); `src/dados.js:24-34` (`obterCache` — Valida o binding env.DADOS e inicializa o cache isolado.); `src/dados.js:41-45` (`lerJson` — Busca /<nome>.json no binding env.DADOS e faz parse JSON.); `src/dados.js:51-55` (`manifestoValido` — Valida se o manifesto é objeto com esquema === 1, fixture === false e parcial !== true.); `src/dados.js:62-83` (`obter` — Compartilha promessa emVoo por artefato, limpa em finally e só grava em publicados após validação.); `src/dados.js:85-87` (`limparCacheDados` — Reinicia o WeakMap cachesPorBinding para testes determinísticos.); `src/dados.js:95-101` (`dadosPublicados` — Carrega manifesto e os artefatos da operação em paralelo.)

### `src/frete.js`

- **O que faz:** Implementa Tabela A em BigInt, retorno vazio, distribuição de peso, índice WeakMap de municípios (Sento Sé e busca parcial sem truncar sufixos de UF), filtro de tarifa_oficial_por_eixo_ausente, pendências em snake_case, distancia_eh_estimativa e total_viagem_eh_estimativa anulável.
- **Por quê:** Garantir exatidão matemática, busca rápida sem renormalizar 5.570 municípios por requisição, precisão nas pendências e tipagem estrita JSDoc. (origem: README.md:16-19; test/unidade.test.js:128-190; test/servidor-residual.test.js:147-237; consolidação #2025 (PRs #2, #4, #5))
- **Entradas:** Entrada validada e pacote de dados publicados
- **Saídas:** Mapa executar com as 4 funções de domínio (coeficientes, busca, piso e simulação)
- **Dependências:** `./contrato.js`
- **Métricas LF:** 401 linhas, 16584 bytes, 16567 caracteres.
- **Referências:** `src/frete.js:28-29` (`normalizar` — Remove acentos e pontuação para comparação textual insensível a caixa.); `src/frete.js:40` (`arredondarDiv` — Realiza divisão inteira em BigInt com arredondamento meio para cima.); `src/frete.js:47-56` (`coeficientes` — Filtra coeficientes da Tabela A por tipo_carga e eixos.); `src/frete.js:63-78` (`valoresPiso` — Calcula CCD*km+CC e retorno vazio 0,92*CCD*km_retorno em centavos.); `src/frete.js:85-106` (`distribuirPeso` — Calcula viagens, total do lote e custo por tonelada com trava de precisão.); `src/frete.js:115-145` (`obterIndice` — Constrói e cacheia em WeakMap índices por código, termo/apelido e nomesExatos sem renormalizar por requisição.); `src/frete.js:153-163` (`recorte` — Prioriza nomesExatos (ex.: Sento Sé/BA) antes de extrair eventual sufixo de UF.); `src/frete.js:171-240` (`pesquisa` — Executa busca exata e parcial preservando prefixos terminados em siglas de UF (ex.: Sao Pa, Porto Al, Porto Ac/AC, Sao Ma/MA) e validando divergência real.); `src/frete.js:247-249` (`atribuirOrigem` — Anexa metadados completos da fonte do manifesto ao município.); `src/frete.js:257-263` (`resolver` — Resolve município único ou falha com 422 (ambíguo) / 404 (inexistente).); `src/frete.js:269-277` (`distanciaGeodesica` — Calcula distância geodésica em km pela fórmula de Haversine.); `src/frete.js:286-313` (`estimar` — Aplica calibração por corredor ou geral com guarda de tarifa nula e códigos de pendência em snake_case.); `src/frete.js:320-329` (`filtrarPendenciasRota` — Remove tarifa_oficial_por_eixo_ausente quando todas as praças da rota possuem tarifa finita no eixo consultado.); `src/frete.js:336-375` (`simular` — Orquestra simulação expondo distancia_eh_estimativa, total_viagem_eh_estimativa anulável e pendências unificadas.); `src/frete.js:377-401` (`executar` — Exporta os 4 executores indexados pelo nome da operação.)

### `src/index.js`

- **O que faz:** Entrypoint do Worker com CORS separado (REST * vs MCP restrito a https://transformai.app.br + Vary: Origin), validação de idRpcValido antes de method, rejeição de arguments: null, log console.error em -32603, 405 em POST /api/v1/frete e despacho tipado.
- **Por quê:** Corrigir restrição CORS do MCP, impedir eco de IDs JSON-RPC inválidos, rejeitar payloads/params malformados e assegurar despacho estritamente tipado. (origem: README.md:14; test/servidor-residual.test.js:239-310; test/unidade.test.js:286-298; consolidação #2025 (PRs #4, #5))
- **Entradas:** Request HTTP e env (DADOS, LIMITE) do Cloudflare Worker
- **Saídas:** Response JSON REST, OpenAPI, redirecionamento, 405 ou resposta JSON-RPC 2.0 MCP
- **Dependências:** `./contrato.js`, `./dados.js`, `./frete.js`, `./openapi.js`
- **Métricas LF:** 283 linhas, 11044 bytes, 11023 caracteres.
- **Referências:** `src/index.js:20` (`VERSOES` — Lista versões suportadas do protocolo MCP (2025-11-25, 2025-06-18, 2025-03-26).); `src/index.js:21` (`MAX_CORPO` — Limita o corpo JSON recebido a 16.384 bytes (16 KiB).); `src/index.js:27-32` (`CORS_REST` — Define cabeçalhos CORS abertos para rotas REST e X-Content-Type-Options: nosniff.); `src/index.js:38-47` (`corsMcp` — Gera cabeçalhos CORS do MCP com Vary: Origin, refletindo apenas https://transformai.app.br sem wildcard.); `src/index.js:53-55` (`ehObjeto` — Estreita payloads e params JSON para objetos simples não-nulos e não-arrays.); `src/index.js:61-63` (`idRpcValido` — Valida IDs JSON-RPC como null, string ou number finito.); `src/index.js:72-76` (`json` — Serializa resposta JSON com headers base configuráveis (REST ou MCP).); `src/index.js:82-104` (`lerJson` — Lê stream do corpo aplicando limite de 16 KiB e faz JSON.parse.); `src/index.js:114-116` (`erroRpc` — Formata resposta de erro JSON-RPC 2.0 garantindo id válido ou null.); `src/index.js:123-196` (`mcp` — Processa /mcp/frete validando Origin, id antes de method, params, arguments: null e logando erros internos -32603.); `src/index.js:205-228` (`despacharOperacao` — Despacha a operação validada para executar com tipagem discriminada.); `src/index.js:234-281` (`criarApp` — Cria o handler fetch injetável com rate limit LIMITE, 405 em POST /api/v1/frete e cache privado no OpenAPI.); `src/index.js:283` (`default` — Exporta a instância padrão do Cloudflare Worker.)

### `src/openapi.js`

- **O que faz:** Gera a especificação OpenAPI 3.1.0 incluindo capital/apelidos em municipio, distancia_eh_estimativa e total_viagem_eh_estimativa anulável em simulacao, required completo em calcular_piso_antt e 413 restrito a rotas POST.
- **Por quê:** Manter a especificação OpenAPI rigorosamente alinhada aos contratos reais REST e MCP. (origem: README.md:14; test/servidor-residual.test.js:312-328; consolidação #2025 (PRs #2, #4, #5))
- **Entradas:** Catálogo operacoes importado de src/contrato.js
- **Saídas:** Objeto openapi conforme OpenAPI 3.1.0
- **Dependências:** `./contrato.js`
- **Métricas LF:** 85 linhas, 4368 bytes, 4347 caracteres.
- **Referências:** `src/openapi.js:14-19` (`municipio` — Define o schema de município incluindo capital e apelidos.); `src/openapi.js:34-44` (`simulacao` — Define o schema de resposta da operação simular_frete com distancia_eh_estimativa e total_viagem_eh_estimativa anulável.); `src/openapi.js:47-55` (`resultados` — Agrupa os schemas de saída 200 das 4 operações com required completo em calcular_piso_antt.); `src/openapi.js:60-85` (`openapi` — Exporta o documento OpenAPI 3.1.0 servido em /api/v1/frete/openapi.json, omitindo 413 em GETs.)

### `src/tipos.d.ts`

- **O que faz:** Define tipos estritos para operações, entradas, artefatos publicados, índices, caches por binding, resultados e bindings Cloudflare (DADOS, LIMITE).
- **Por quê:** Sustentar a fundação TypeScript estrita (checkJs + noEmit) preservando ESM nativo em src/*.js. (origem: tsconfig.json:1-18; consolidação #2025 (PR #5 + ajustes de consolidação de #2/#4))
- **Entradas:** Declarações de contratos internos, dados publicados, respostas e bindings do Worker
- **Saídas:** Interfaces e tipos TypeScript consumidos via JSDoc em src/*.js sem emissão em runtime
- **Dependências:** nenhuma
- **Métricas LF:** 387 linhas, 8712 bytes, 8712 caracteres.
- **Referências:** `src/tipos.d.ts:1-5` (`NomeOperacao` — União literal das 4 operações suportadas.); `src/tipos.d.ts:170-175` (`PracaPedagio` — Contrato de praça de pedágio incluindo tarifas_centavos_por_eixo.); `src/tipos.d.ts:316-332` (`ResultadoSimulacao` — Contrato da saída de simular_frete incluindo distancia_eh_estimativa e total_viagem_eh_estimativa.); `src/tipos.d.ts:349-352` (`EnvFrete` — Bindings Cloudflare aceitos pelo Worker (DADOS e LIMITE; sem D1).); `src/tipos.d.ts:369-372` (`CacheDados` — Estrutura do cache isolado por binding em src/dados.js.)

### `test/servidor-residual.test.js`

- **O que faz:** Valida isolamento de cache por env.DADOS, busca parcial com sufixos tipo UF, filtro de tarifa_oficial_por_eixo_ausente, idRpcValido, CORS restrito no MCP, rejeição de arguments: null, 405 em POST /api/v1/frete e alinhamento OpenAPI.
- **Por quê:** Impedir regressões nos sete ajustes residuais de servidor (Bloco C) sem conflitar com test/unidade.test.js. (origem: test/servidor-residual.test.js:86-328; consolidação #2025 (PR #4))
- **Entradas:** Worker, criarApp, dadosPublicados, fixtures e pacote oficial dados/*.json
- **Saídas:** 8 casos de teste de regressão cobrindo os ajustes C-01 a C-07
- **Dependências:** `node:assert/strict`, `node:fs/promises`, `node:test`, `../src/index.js`, `../src/dados.js`
- **Métricas LF:** 328 linhas, 16007 bytes, 15967 caracteres.
- **Referências:** `test/servidor-residual.test.js:39-82` (`dadosBase` — Fixture dedicada para testes de C-01 a C-07.); `test/servidor-residual.test.js:86-145` (`C-01` — Testa isolamento de cache/emVoo em WeakMap por binding env.DADOS.); `test/servidor-residual.test.js:147-192` (`C-02` — Testa busca parcial com sufixos coincidentes com UF (inclusive igualdade de UFs) e divergência real.); `test/servidor-residual.test.js:194-237` (`C-03` — Testa filtragem de tarifa_oficial_por_eixo_ausente em fixture e no pacote oficial.); `test/servidor-residual.test.js:253-288` (`C-05` — Testa restrição CORS em /mcp/frete e console.error em -32603.)

### `test/unidade.test.js`

- **O que faz:** Testa os 12 coeficientes ANTT, retorno vazio, pedágio, calibração, Sento Sé (BA), pendências snake_case, carga concorrente, homônimos, erros, OpenAPI, MCP (incluindo id/payload/params inválidos), CORS, recusa de fixture/parcial/null e integridade SHA-256 dinâmica.
- **Por quê:** Validar exatidão matemática, invariantes de domínio, contratos tipados e integridade dos dados versionados sem rede. (origem: README.md:25-30; commits 1857c623..1c63cab3; consolidação #2025 (PRs #2 e #5))
- **Entradas:** Worker, criarApp, dadosPublicados, limparCacheDados, fixtures locais e artefatos reais em dados/*.json
- **Saídas:** 29 casos de teste unitário e de integridade do pacote versionado
- **Dependências:** `node:assert/strict`, `node:crypto`, `node:fs/promises`, `node:test`, `../src/index.js`, `../src/dados.js`
- **Métricas LF:** 405 linhas, 21096 bytes, 21026 caracteres.
- **Referências:** `test/unidade.test.js:9-22` (`referencias` — Vetor com os 12 coeficientes oficiais de 6 eixos da Portaria SUROC 22/2026 a 812,345 km.); `test/unidade.test.js:42-62` (`dados` — Fixture local controlada para testes determinísticos de domínio e contrato.); `test/unidade.test.js:65-69` (`req` — Constrói objetos Request para chamadas REST e MCP nos testes.)

### `tsconfig.json`

- **O que faz:** Configura o compilador TypeScript 5.9.3 para checar src/*.js e src/*.d.ts em modo strict sem emissão.
- **Por quê:** Adotar checagem de tipos gradual mantendo ESM nativo sem etapa de build/transpilação. (origem: tsconfig.json:1-18; consolidação #2025 (PR #5))
- **Entradas:** src/**/*.js e src/**/*.d.ts
- **Saídas:** Diagnóstico estático estrito (allowJs, checkJs, strict, noEmit) sem gerar arquivos em disco
- **Dependências:** nenhuma
- **Métricas LF:** 18 linhas, 355 bytes, 355 caracteres.
- **Referências:** `tsconfig.json:9` (`checkJs` — Ativa checagem de tipos nos arquivos JavaScript de src/.); `tsconfig.json:11` (`noEmit` — Impede emissão de artefatos compilados em disco.)

### `wrangler.jsonc`

- **O que faz:** Configura o Worker transformai-mcp-frete, rotas em transformai.app.br, assets ./dados, rate limit 60/min e observabilidade.
- **Por quê:** Publicar o serviço sob domínio próprio com workers_dev e preview_urls desativados e assets protegidos pelo Worker. (origem: wrangler.jsonc:1-16; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Configuração de deploy do Cloudflare Workers
- **Saídas:** Rotas de produção, binding DADOS, ratelimit LIMITE e flags de segurança (sem D1/SQLite)
- **Dependências:** nenhuma
- **Métricas LF:** 16 linhas, 608 bytes, 608 caracteres.
- **Referências:** `wrangler.jsonc:5` (`workers_dev` — Desativa exposição pública em *.workers.dev.); `wrangler.jsonc:6` (`preview_urls` — Desativa URLs de preview públicas.); `wrangler.jsonc:11` (`DADOS` — Binding de assets estáticos ./dados com run_worker_first: true e html_handling: none.); `wrangler.jsonc:13` (`LIMITE` — Rate limit de 60 requisições por 60 segundos (namespace_id 30).)

## 8. Changelog (`git log origin/main`)

- **Commits em `origin/main`:** 4
- **Arquivos retirados no histórico:** nenhum (0)
- **Funções retiradas no histórico:** nenhuma (0)
- **Legenda:** `squash_merge` (PR com squash), `commit_direto` (commit direto na main), `commit_inicial` (criação do repo). Números >= 1000 referem-se a cards do Kanban; números < 1000 referem-se a PRs ou issues/blueprints.
- **Consolidação vigente:** O commit da branch feat/2025-consolidacao-entrega-unica (card #2025) consolida em entrega única as entregas #2 (#1961), #3 (#1727 Atlas), #4 (#1727 Bloco C), #5 (#1727 TypeScript base) e a pré-consolidação #6 (#1641) sobre 1c63cab.

| Data | SHA | Tipo | Card Kanban (>= 1000) | PR | Issue / Blueprint | Arquivos | Resumo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-07 | `1c63cab` | `squash_merge` | #1130 | #1 | — | `src/index.js`, `test/unidade.test.js` | Altera Cache-Control de /api/v1/frete/openapi.json de "public, max-age=3600" para "private, no-cache" e valida o cabeçalho no teste unitário. |
| 2026-11-30 | `1158575` | `commit_direto` | — | — | #17 | `dados/antt.json`, `dados/calibracao.json`, `dados/manifesto.json`, `dados/municipios.json`, `dados/rotas.json`, `test/unidade.test.js` | Adiciona os 5 artefatos da edição pública 2026-11-30-r1 e amplia test/unidade.test.js com verificação fim a fim de São Paulo-SP a Goiânia-GO (REST e MCP). |
| 2026-11-30 | `178a2b7` | `commit_direto` | — | — | #17 | `src/frete.js`, `src/openapi.js`, `test/unidade.test.js` | Adiciona faixa_km_geodesicos, extrapolada, n_pedagio_eixo e motivo_rota_indisponivel na simulação, atualiza o OpenAPI e inclui teste de extrapolação. |
| 2026-11-30 | `1857c62` | `commit_inicial` | — | — | #17 | `.gitattributes`, `.github/workflows/ci.yml`, `.gitignore`, `LICENSE`, `README.md`, `package.json`, `src/contrato.js`, `src/dados.js`, `src/frete.js`, `src/index.js`, `src/openapi.js`, `test/unidade.test.js`, `wrangler.jsonc` | Cria o Worker transformai-mcp-frete com API REST, OpenAPI 3.1, MCP Streamable HTTP, motor da Tabela A da ANTT, testes unitários e CI. |
