# Atlas Técnico — transformai-mcp-frete

- **Repositório:** `transformAI-app-br/mcp-frete` (blueprint `TAI-BP-003`)
- **Commit base (`origin/main`):** `1c63cab3553714bfd71d0ede1cb0216a52429b26` (`1c63cab`)
- **Card:** #1727
- **Padrão de redação:** pt-BR em PTS-transformAI (D-0030, D-0031)
- **Edição de dados ativa:** `2026-11-30-r1` (referência `2026-11-30`, Portaria SUROC nº 22, de 28 de setembro de 2026, vigência `2026-09-30`)

## 1. Visão Geral

O `transformai-mcp-frete` é um Cloudflare Worker ESM sem dependências npm de runtime. O serviço expõe uma API REST (`/api/v1/frete/*`) e um servidor MCP Streamable HTTP (`/mcp/frete`) sobre dados estáticos publicados em `dados/`. O Worker não consulta roteadores nem APIs externas durante o atendimento.

A aplicação atende clientes públicos e alimenta a ferramenta `simular_frete` no bot da AVB e no núcleo de agentes da transformAI.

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

- Entrada HTTP em src/index.js (criarApp/fetch) normaliza caminho e aplica rate limit LIMITE por CF-Connecting-IP.
- Requisições a /mcp/frete passam por mcp() (validação de Origin, JSON-RPC 2.0, limite de 16 KiB e despacho para tools/call).
- Requisições a /api/v1/frete/* validam método HTTP, servem OpenAPI 3.1 com cache privado ou leem query/JSON.
- validarEntrada() em src/contrato.js aplica o esquema único de cada operação.
- dadosPublicados() em src/dados.js carrega manifesto.json e apenas os JSONs exigidos pela operação via env.DADOS, com cache em memória e bloqueio de fixture/parcial.
- executar em src/frete.js calcula coeficientes, busca municipal, piso ANTT em BigInt ou simulação de frete (rota_exata ou estimativa_calibrada).

## 3. Invariantes

| ID | Invariante | Regra | Evidências | Origem |
| --- | --- | --- | --- | --- |
| INV-01 | Tabela A da ANTT com aritmética inteira | O piso de ida calcula CCD × km + CC em BigInt arredondado ao centavo (arredondarDiv), cobrindo 12 tipos de carga e 78 coeficientes da Portaria SUROC nº 22/2026 (eixos 2, 3, 4, 5, 6, 7 e 9). Combinações inexistentes retornam HTTP 422. | `src/frete.js:7-10` (`arredondarDiv`); `src/frete.js:23-38` (`valoresPiso`); `test/unidade.test.js:8-21` (`referencias`) | README.md:16; src/frete.js:23-38; dados/antt.json:1 |
| INV-02 | Retorno vazio a 92% do CCD sem CC adicional | Quando retorno_vazio=true, acrescenta 0,92 × CCD × km_retorno sem somar CC na volta. Se km_retorno for omitido, usa km da ida. Enviar km_retorno sem retorno_vazio=true retorna HTTP 400. | `src/frete.js:27-37` (`retorno_vazio`); `test/unidade.test.js:83-89` (`retorno vazio`) | README.md:16; src/frete.js:27-37 |
| INV-03 | Separação explícita entre rota_exata e estimativa_calibrada | Pares presentes em dados/rotas.json (1.419 rotas entre 42 polos) usam metodo_rota="rota_exata". Demais pares usam "estimativa_calibrada" (Haversine × fator_km por corredor regional ou geral), informando n, n_teste, erro_relativo_p90, faixa_km_geodesicos, extrapolada e motivo_rota_indisponivel. | `src/frete.js:95-131` (`estimar`); `src/frete.js:133-169` (`simular`) | README.md:17; commit 178a2b7db8bcbc0adf7a9620f0ed08590a5ab22b |
| INV-04 | Cobertura de pedágio completo, parcial e estimado | cobertura_pedagio distingue completo, parcial e estimado. Quando há lacunas (parcial ou tarifa nula), total_viagem_rs é null e subtotal_conhecido_rs soma piso_antt_rs com as tarifas confirmadas disponíveis. total_viagem_eh_estimativa sinaliza quando o total fechado depende de estimativa. | `src/frete.js:149-165` (`subtotal_conhecido_rs`); `src/openapi.js:26-30` (`cobertura_pedagio`) | README.md:18; src/frete.js:149-165 |
| INV-05 | Distribuição de peso do lote e limite de precisão | Informar toneladas exige carga_util_t (HTTP 400 caso contrário). O número de viagens usa divisão teto em BigInt e o custo total do lote é bloqueado com HTTP 422 se exceder Number.MAX_SAFE_INTEGER. | `src/frete.js:40-61` (`distribuirPeso`) | README.md:18; src/frete.js:40-61 |
| INV-06 | Rejeição de manifesto fixture ou parcial | obter() recusa qualquer manifesto cujo esquema seja diferente de 1, fixture diferente de false ou parcial igual a true. Em falha, a REST responde HTTP 503 e o MCP retorna JSON-RPC -32603. | `src/dados.js:15-23` (`obter`); `test/unidade.test.js:182-188` (`fixture`) | README.md:25; src/dados.js:18-20 |
| INV-07 | CORS aberto na REST e restrição de Origin no MCP | Todas as respostas JSON incluem Access-Control-Allow-Origin: * e X-Content-Type-Options: nosniff. No endpoint /mcp/frete, um cabeçalho Origin presente e diferente de https://transformai.app.br é rejeitado com HTTP 403. | `src/index.js:10-15` (`CORS`); `src/index.js:51-53` (`mcp`) | README.md:14; src/index.js:10-15,51-53 |
| INV-08 | Limite de 60 requisições por minuto por IP | Exceto em OPTIONS, o Worker aplica o binding LIMITE (namespace_id 30, limit 60, period 60) usando CF-Connecting-IP (ou "sem-ip"). Ao exceder, retorna HTTP 429 com Retry-After: 60. | `wrangler.jsonc:12-14` (`LIMITE`); `src/index.js:121-126` (`CF-Connecting-IP`) | README.md:14; wrangler.jsonc:12-14; src/index.js:121-126 |
| INV-09 | workers_dev e preview_urls desativados e proteção de assets | wrangler.jsonc desativa workers_dev e preview_urls, publica apenas sob rotas de transformai.app.br e configura run_worker_first: true com html_handling: none para impedir acesso direto aos JSONs de dados/. | `wrangler.jsonc:5-11` (`workers_dev`); `test/unidade.test.js:170-180` (`proteção dos assets`) | wrangler.jsonc:5-11; test/unidade.test.js:173 |
| INV-10 | Limite de corpo de 16 KiB e rejeição de query duplicada | lerJson() interrompe a leitura do stream acima de 16.384 bytes retornando HTTP 413. lerPesquisa() rejeita parâmetros repetidos na URL com HTTP 400. | `src/index.js:9` (`MAX_CORPO`); `src/index.js:23-45` (`lerJson`); `src/contrato.js:79-87` (`lerPesquisa`) | src/index.js:9,32-35; src/contrato.js:79-87 |
| INV-11 | Cache privado no OpenAPI | GET /api/v1/frete/openapi.json responde com Cache-Control: private, no-cache. | `src/index.js:137` (`private, no-cache`); `test/unidade.test.js:155-156` (`Cache-Control`) | commit 1c63cab3553714bfd71d0ede1cb0216a52429b26 (PR #1, card #1130) |
| INV-12 | Fonte única de contrato e licenciamento aberto | operacoes em src/contrato.js gera as rotas REST, o OpenAPI 3.1 e as 4 ferramentas MCP com os mesmos nomes e schemas. Código sob Apache-2.0 e dados derivados da OpenStreetMap sob ODbL. | `src/contrato.js:9-45` (`ferramentas`); `src/openapi.js:44-69` (`openapi`); `README.md:21` (`ODbL`) | README.md:21; test/unidade.test.js:154-168 |

## 4. Mapa de Rotas REST e Servidor MCP

### 4.1 Rotas REST (`/api/v1/frete`)

| Método | Caminho | Operação | Comportamento | Referência |
| --- | --- | --- | --- | --- |
| `GET` | `/api/v1/frete` | — | Redireciona (HTTP 302) para https://transformai.app.br/api/#frete. | `src/index.js:130` (`Response.redirect`) |
| `GET` | `/api/v1/frete/openapi.json` | — | Retorna especificação OpenAPI 3.1.0 com Cache-Control: private, no-cache. | `src/index.js:137` (`openapi`) |
| `OPTIONS` | `/api/v1/frete/*` | — | Responde preflight CORS com HTTP 204 sem consumir cota do rate limit. | `src/index.js:129` (`CORS`) |
| `GET` | `/api/v1/frete/coeficientes` | `consultar_coeficientes_antt` | Lê a Tabela A da ANTT, com ato, vigência e fonte de cada coeficiente. | `src/contrato.js:9-39` (`consultar_coeficientes_antt`) |
| `GET` | `/api/v1/frete/municipios` | `buscar_municipio` | Busca sedes municipais por nome, UF ou código IBGE. A lista tem até 30 resultados. | `src/contrato.js:9-39` (`buscar_municipio`) |
| `POST` | `/api/v1/frete/piso` | `calcular_piso_antt` | Calcula o piso de lotação da Tabela A para uma distância informada, sem pedágio. Informe retorno_vazio somente quando a hipótese legal for aplicável. | `src/contrato.js:9-39` (`calcular_piso_antt`) |
| `POST` | `/api/v1/frete/simular` | `simular_frete` | Simula custo entre sedes municipais, com método da distância e cobertura do pedágio. O total é parcial quando houver tarifas faltantes. | `src/contrato.js:9-39` (`simular_frete`) |

### 4.2 Servidor MCP (`POST /mcp/frete`)

- **Transporte:** Streamable HTTP (JSON-RPC 2.0 sobre `POST`, sem sessão nem autenticação) em `src/index.js:51-110` (`mcp`).
- **Origin:** se o cabeçalho `Origin` estiver presente e for diferente de `https://transformai.app.br`, retorna HTTP `403`.
- **Métodos HTTP:** `POST` processa JSON-RPC; `OPTIONS` retorna `204`; `GET` com `Accept: text/html` redireciona `302` para o repositório; demais retornam `405`.
- **Versões MCP suportadas:** `2025-11-25`, `2025-06-18`, `2025-03-26` (`src/index.js:8`, `VERSOES`).
- **Métodos JSON-RPC:** `initialize`, `ping`, `tools/list`, `tools/call`. Notificações sem `id` retornam `202`.

#### Ferramentas MCP (`src/contrato.js:41-45`, `ferramentas`)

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

- **Worker (`wrangler.jsonc:1-16`):** `transformai-mcp-frete`, entrada `src/index.js`, `compatibility_date: "2026-11-30"`, `workers_dev: false`, `preview_urls: false`, `observability.enabled: true`.
- **Rotas de produção:** `transformai.app.br/api/v1/frete*` e `transformai.app.br/mcp/frete*`.
- **Assets (`DADOS`):** diretório `./dados`, `run_worker_first: true`, `html_handling: "none"`. Contém 19 fontes oficiais, 5.570 municípios (1 excluído: Fernando de Noronha), 42 polos, 1.419 rotas exatas, 303 pares indisponíveis (174 `limite_de_tempo`, 129 `sem_trajeto_no_grafo`), 78 coeficientes ANTT e 25 corredores calibrados.
- **Rate limit (`LIMITE`):** `namespace_id: "30"`, limite de `60` requisições a cada `60` segundos por IP.
- **Scripts (`package.json:8`):** `npm test` executa `node --test test/*.test.js` em Node `>=22` com zero dependências npm de runtime.
- **Workflow (`.github/workflows/ci.yml:1-17`):** job `validar` em `ubuntu-latest` com Node 22 executando `npm test` e `npx --yes wrangler@4.166.0 deploy --dry-run`.

## 6. Cobertura para Auditoria com Código Inteiro

Todas as contagens abaixo medem os blobs exatos em `git show HEAD:<arquivo>` normalizados em LF.

| Escopo | Arquivos | Linhas LF | Bytes LF | Caracteres LF |
| --- | ---: | ---: | ---: | ---: |
| Incluídos na auditoria de código | 13 | 1055 | 54655 | 54436 |
| Excluídos (artefatos de `dados/`) | 5 | 5 | 9021975 | 9011866 |
| **Total versionado em `HEAD`** | **18** | **1060** | **9076630** | **9066302** |

- **Incluídos (13):** `.gitattributes`, `.github/workflows/ci.yml`, `.gitignore`, `LICENSE`, `README.md`, `package.json`, `src/contrato.js`, `src/dados.js`, `src/frete.js`, `src/index.js`, `src/openapi.js`, `test/unidade.test.js`, `wrangler.jsonc`.
- **Excluídos (5):** `dados/antt.json` (8802 bytes), `dados/calibracao.json` (7580 bytes), `dados/manifesto.json` (32004 bytes), `dados/municipios.json` (1129024 bytes), `dados/rotas.json` (7844565 bytes) — artefatos públicos gerados pelo pipeline externo `blueprints/pipelines/frete` e verificados por SHA-256 em `test/unidade.test.js:214-219`.

## 7. Inventário Exaustivo dos Arquivos Versionados (18/18)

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
| `package.json` | configuracao | incluído | 9 | 214 | 214 | — |
| `src/contrato.js` | codigo | incluído | 87 | 4634 | 4601 | — |
| `src/dados.js` | codigo | incluído | 29 | 1140 | 1134 | — |
| `src/frete.js` | codigo | incluído | 185 | 9106 | 9077 | `./contrato.js` |
| `src/index.js` | codigo | incluído | 151 | 6584 | 6564 | `./contrato.js`, `./dados.js`, `./frete.js`, `./openapi.js` |
| `src/openapi.js` | codigo | incluído | 69 | 3758 | 3737 | `./contrato.js` |
| `test/unidade.test.js` | teste | incluído | 255 | 13933 | 13881 | `node:assert/strict`, `node:crypto`, `node:fs/promises`, `node:test`, `../src/index.js` |
| `wrangler.jsonc` | configuracao | incluído | 16 | 608 | 608 | — |

### `.gitattributes`

- **O que faz:** Desativa normalização de fim de linha pelo Git nos JSONs de dados/.
- **Por quê:** Preservar bytes exatos dos JSONs para bater com o SHA-256 validado em test/unidade.test.js. (origem: commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; test/unidade.test.js:214-219)
- **Entradas:** Atributos de caminho do Git
- **Saídas:** Regra -text para dados/*.json
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:.gitattributes`):** 1 linhas, 19 bytes, 19 caracteres.
- **Referências:** `.gitattributes:1` (`dados/*.json -text` — Marca artefatos JSON em dados/ como binários para o Git.)

### `.github/workflows/ci.yml`

- **O que faz:** Define o fluxo de validação automatizada no GitHub Actions com Node 22.
- **Por quê:** Executar a suíte de testes unitários e o dry-run do Cloudflare Worker a cada alteração. (origem: commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; README.md:27-30)
- **Entradas:** Eventos push na branch main e pull_request
- **Saídas:** Execução de npm test e wrangler deploy --dry-run em Node 22
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:.github/workflows/ci.yml`):** 17 linhas, 305 bytes, 305 caracteres.
- **Referências:** `.github/workflows/ci.yml:9-17` (`validar` — Job que instala Node 22, roda npm test e wrangler@4.166.0 deploy --dry-run.)

### `.gitignore`

- **O que faz:** Impede o versionamento de dependências locais, estado do Wrangler, variáveis locais e cobertura.
- **Por quê:** motivo não registrado (origem: motivo não registrado)
- **Entradas:** Lista de caminhos locais ignorados pelo Git
- **Saídas:** Exclusão de node_modules/, .wrangler/, .dev.vars, .env e coverage/
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:.gitignore`):** 5 linhas, 50 bytes, 50 caracteres.
- **Referências:** `.gitignore:3` (`.dev.vars` — Ignora segredos locais de desenvolvimento do Wrangler.)

### `LICENSE`

- **O que faz:** Licencia o código-fonte do servidor sob Apache License 2.0.
- **Por quê:** Atender ao licenciamento aberto declarado em package.json e README.md. (origem: package.json:6; README.md:21)
- **Entradas:** Texto padrão da licença Apache 2.0
- **Saídas:** Licenciamento Apache-2.0 com copyright 2026 transformAI
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:LICENSE`):** 201 linhas, 11341 bytes, 11341 caracteres.
- **Referências:** `LICENSE:1-4` (`Apache License` — Cabeçalho da Apache License Version 2.0.); `LICENSE:189-201` (`Copyright 2026 transformAI` — Aviso de direitos autorais do projeto.)

### `README.md`

- **O que faz:** Documenta interfaces REST e MCP, interpretação dos resultados, procedência, licenças e reprodução.
- **Por quê:** Explicar o contrato público do TAI-BP-003 e a interpretação correta de piso, retorno vazio e pedágio. (origem: README.md:1-30; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Documentação pública do serviço
- **Saídas:** Guia de rotas REST, ferramentas MCP, regras da ANTT, licenças e comandos de validação
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:README.md`):** 30 linhas, 2963 bytes, 2905 caracteres.
- **Referências:** `README.md:5-14` (`Interfaces` — Mapeia rotas REST, ferramentas MCP, OpenAPI, CORS e limite de 60 req/min.); `README.md:16-21` (`Como interpretar um resultado` — Documenta Tabela A, retorno vazio, rota_exata, estimativa_calibrada e cobertura_pedagio.); `README.md:23-30` (`Reprodução` — Documenta origem dos dados em blueprints/pipelines/frete, rejeição de fixture e comandos.)

### `dados/antt.json`

- **O que faz:** Armazena os coeficientes oficiais da Tabela A da ANTT servidos em /coeficientes, /piso e /simular.
- **Por quê:** Servir coeficientes estáticos auditáveis sem consultar fontes externas durante o atendimento. (origem: README.md:3,25; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Edição 2026-11-30-r1 da Tabela A da ANTT (Portaria SUROC nº 22/2026)
- **Saídas:** 12 tipos de carga e 78 coeficientes CCD/CC para eixos 2, 3, 4, 5, 6, 7 e 9
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:dados/antt.json`):** 1 linhas, 8802 bytes, 8769 caracteres.
- **Referências:** `dados/antt.json:1` (`coeficientes` — Vetor JSON minificado com 78 combinações de tipo_carga e eixos.)

### `dados/calibracao.json`

- **O que faz:** Fornece fatores de conversão geodésica-rodoviária, faixa de treino e erro P90 para estimativa_calibrada.
- **Por quê:** Permitir estimativa calibrada transparente quando o par de municípios não está na matriz de rotas exatas. (origem: README.md:17; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Fatores de calibração calculados sobre a matriz de rotas da edição 2026-11-30-r1
- **Saídas:** Fator geral (1,2585; P90 0,09817; n=1122; n_teste=291) e 25 corredores regionais
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:dados/calibracao.json`):** 1 linhas, 7580 bytes, 7580 caracteres.
- **Referências:** `dados/calibracao.json:1` (`por_corredor` — Mapa JSON minificado com 25 corredores direcionais entre as 5 regiões.)

### `dados/manifesto.json`

- **O que faz:** Identifica versão, procedência das 19 fontes, integridade dos 4 JSONs e habilitação para produção.
- **Por quê:** Garantir procedência auditável e impedir publicação ou atendimento com dados fixture ou parciais. (origem: README.md:25; src/dados.js:18-20; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Metadados da publicação 2026-11-30-r1
- **Saídas:** Versão, hashes SHA-256 e bytes dos 4 artefatos, 19 fontes, contagens e flags fixture/parcial
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:dados/manifesto.json`):** 1 linhas, 32004 bytes, 31968 caracteres.
- **Referências:** `dados/manifesto.json:1` (`2026-11-30-r1` — Identificador da versão pública ativa no manifesto JSON.)

### `dados/municipios.json`

- **O que faz:** Base estática de sedes municipais usada por buscar_municipio e simular_frete.
- **Por quê:** Resolver nomes, apelidos, UFs e códigos IBGE de 7 dígitos sem chamadas externas em tempo de execução. (origem: README.md:3,10; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Cadastro de localidades do IBGE da edição 2026-11-30-r1
- **Saídas:** 5.570 sedes municipais em 27 UFs com apelidos e coordenadas, mais 1 registro excluído (Fernando de Noronha)
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:dados/municipios.json`):** 1 linhas, 1129024 bytes, 1126178 caracteres.
- **Referências:** `dados/municipios.json:1` (`municipios` — Vetor JSON minificado com 5.570 sedes municipais.)

### `dados/rotas.json`

- **O que faz:** Armazena distâncias exatas, praças, cobertura e tarifas de pedágio por eixo entre os 42 polos.
- **Por quê:** Atender simulações de rota_exata no Worker sem depender de roteador em tempo de execução. (origem: README.md:3,17; commit 1158575bb32d32465b963745c1abd32046f49709)
- **Entradas:** Matriz rodoviária BRouter/OSM e tarifas de pedágio da edição 2026-11-30-r1
- **Saídas:** 42 polos, 1.419 rotas direcionais calculadas e 303 pares indisponíveis (1.722 pares alvo)
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:dados/rotas.json`):** 1 linhas, 7844565 bytes, 7837371 caracteres.
- **Referências:** `dados/rotas.json:1` (`indisponiveis` — Mapa JSON minificado com 303 pares sem rota calculada e respectivos motivos.)

### `package.json`

- **O que faz:** Define nome, versão 0.1.0, módulo ESM, licença Apache-2.0, Node >=22 e comando de teste nativo.
- **Por quê:** Rodar testes com node:test sem dependências npm de runtime. (origem: package.json:1-9; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Metadados do pacote ESM Node.js
- **Saídas:** Script npm test e requisito engines.node >=22
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:package.json`):** 9 linhas, 214 bytes, 214 caracteres.
- **Referências:** `package.json:2` (`transformai-mcp-frete` — Nome do pacote.); `package.json:8` (`node --test test/*.test.js` — Script npm test.)

### `src/contrato.js`

- **O que faz:** Centraliza os esquemas das 4 operações, converte para ferramentas MCP e valida entradas REST/MCP.
- **Por quê:** Garantir uma única definição de nomes, descrições e validações compartilhada por REST, OpenAPI e MCP. (origem: test/unidade.test.js:154-168; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Parâmetros JSON ou URLSearchParams de cada operação
- **Saídas:** Catálogo operacoes, lista ferramentas MCP, classe ErroEntrada, validarEntrada e lerPesquisa
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:src/contrato.js`):** 87 linhas, 4634 bytes, 4601 caracteres.
- **Referências:** `src/contrato.js:7` (`esquema` — Cria esquema JSON object com additionalProperties: false.); `src/contrato.js:9-39` (`operacoes` — Declara as 4 operações (rota, método HTTP, descrição e schema de entrada).); `src/contrato.js:41-45` (`ferramentas` — Projeta operacoes no formato MCP (name, description, inputSchema).); `src/contrato.js:47-53` (`ErroEntrada` — Erro de domínio/validação com status HTTP e detalhes opcionais.); `src/contrato.js:55-77` (`validarEntrada` — Valida obrigatórios, campos desconhecidos, tipos, faixas, padrões e até 3 casas decimais.); `src/contrato.js:79-87` (`lerPesquisa` — Extrai query params rejeitando duplicatas e convertendo inteiros numéricos.)

### `src/dados.js`

- **O que faz:** Carrega JSONs estáticos sob demanda via binding DADOS, valida o manifesto e mantém cache em memória.
- **Por quê:** Evitar carga desnecessária de dados grandes em consultas simples e recusar fixture ou pacote parcial. (origem: README.md:25; test/unidade.test.js:182-201; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** env.DADOS (Workers Static Assets) e nome da operação
- **Saídas:** Objeto contendo manifesto e apenas os JSONs exigidos pela operação
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:src/dados.js`):** 29 linhas, 1140 bytes, 1134 caracteres.
- **Referências:** `src/dados.js:1-6` (`porOperacao` — Mapeia quais artefatos JSON cada uma das 4 operações precisa ler.); `src/dados.js:7` (`publicados` — Cache Map em memória por instância do Worker.); `src/dados.js:9-13` (`lerJson` — Busca /<nome>.json no binding env.DADOS e faz parse JSON.); `src/dados.js:15-23` (`obter` — Lê do cache ou do binding e rejeita manifesto com esquema != 1, fixture != false ou parcial === true.); `src/dados.js:25-29` (`dadosPublicados` — Carrega manifesto e os artefatos da operação em paralelo.)

### `src/frete.js`

- **O que faz:** Implementa cálculo da Tabela A com BigInt, retorno vazio, distribuição de peso, busca de municípios e simulação de frete.
- **Por quê:** Calcular pisos sem erro de ponto flutuante, resolver homônimos sem adivinhação e separar rota exata de estimativa calibrada. (origem: README.md:16-19; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; commit 178a2b7db8bcbc0adf7a9620f0ed08590a5ab22b)
- **Entradas:** Entrada validada e pacote de dados publicados
- **Saídas:** Mapa executar com as 4 funções de domínio (coeficientes, busca, piso e simulação)
- **Dependências:** `./contrato.js`
- **Métricas LF (`git show HEAD:src/frete.js`):** 185 linhas, 9106 bytes, 9077 caracteres.
- **Referências:** `src/frete.js:5-6` (`normalizar` — Remove acentos e pontuação para comparação textual insensível a caixa.); `src/frete.js:10` (`arredondarDiv` — Realiza divisão inteira em BigInt com arredondamento meio para cima.); `src/frete.js:12-21` (`coeficientes` — Filtra coeficientes da Tabela A por tipo_carga e eixos.); `src/frete.js:23-38` (`valoresPiso` — Calcula CCD*km+CC e retorno vazio 0,92*CCD*km_retorno em centavos.); `src/frete.js:40-61` (`distribuirPeso` — Calcula viagens, total do lote e custo por tonelada com trava de precisão.); `src/frete.js:63-71` (`recorte` — Separa termo de busca e sigla de UF validando divergências.); `src/frete.js:73-81` (`pesquisa` — Busca municípios por código IBGE, nome exato, apelido ou substring.); `src/frete.js:83-85` (`atribuirOrigem` — Anexa metadados completos da fonte do manifesto ao município.); `src/frete.js:87-93` (`resolver` — Resolve município único ou falha com 422 (ambíguo) / 404 (inexistente).); `src/frete.js:95-102` (`distanciaGeodesica` — Calcula distância geodésica em km pela fórmula de Haversine.); `src/frete.js:104-131` (`estimar` — Aplica calibração por corredor ou geral, sinalizando extrapolação e pendências.); `src/frete.js:133-169` (`simular` — Orquestra origem, destino, rota exata ou estimada, piso, pedágio, subtotal e lote.); `src/frete.js:171-185` (`executar` — Exporta os 4 executores indexados pelo nome da operação.)

### `src/index.js`

- **O que faz:** Implementa o entrypoint do Worker com roteamento REST e MCP, CORS, rate limit, limite de 16 KiB e tratamento de erros.
- **Por quê:** Expor API REST aberta e MCP Streamable HTTP com proteção de origem, limite por IP e cache privado no OpenAPI. (origem: README.md:14; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830; commit 1c63cab3553714bfd71d0ede1cb0216a52429b26)
- **Entradas:** Request HTTP e env (DADOS, LIMITE) do Cloudflare Worker
- **Saídas:** Response JSON REST, OpenAPI, redirecionamento ou resposta JSON-RPC 2.0 MCP
- **Dependências:** `./contrato.js`, `./dados.js`, `./frete.js`, `./openapi.js`
- **Métricas LF (`git show HEAD:src/index.js`):** 151 linhas, 6584 bytes, 6564 caracteres.
- **Referências:** `src/index.js:8` (`VERSOES` — Lista versões suportadas do protocolo MCP (2025-11-25, 2025-06-18, 2025-03-26).); `src/index.js:9` (`MAX_CORPO` — Limita o corpo JSON recebido a 16.384 bytes (16 KiB).); `src/index.js:10-15` (`CORS` — Define cabeçalhos CORS abertos e X-Content-Type-Options: nosniff.); `src/index.js:17-21` (`json` — Serializa resposta JSON com headers padrão.); `src/index.js:23-45` (`lerJson` — Lê stream do corpo aplicando limite de 16 KiB e faz JSON.parse.); `src/index.js:47-49` (`erroRpc` — Formata resposta de erro JSON-RPC 2.0.); `src/index.js:51-110` (`mcp` — Processa /mcp/frete (Origin, OPTIONS, GET redirect, initialize, ping, tools/list, tools/call).); `src/index.js:112-149` (`criarApp` — Cria o handler fetch injetável para produção e testes.); `src/index.js:151` (`default` — Exporta a instância padrão do Cloudflare Worker.)

### `src/openapi.js`

- **O que faz:** Gera a especificação OpenAPI 3.1.0 das 4 rotas REST e seus esquemas de entrada e saída.
- **Por quê:** Manter documentação OpenAPI sincronizada com os mesmos esquemas usados na validação e no MCP. (origem: README.md:14; test/unidade.test.js:154-168; commit 178a2b7db8bcbc0adf7a9620f0ed08590a5ab22b)
- **Entradas:** Catálogo operacoes importado de src/contrato.js
- **Saídas:** Objeto openapi conforme OpenAPI 3.1.0
- **Dependências:** `./contrato.js`
- **Métricas LF (`git show HEAD:src/openapi.js`):** 69 linhas, 3758 bytes, 3737 caracteres.
- **Referências:** `src/openapi.js:24-33` (`simulacao` — Define o schema de resposta da operação simular_frete.); `src/openapi.js:35-40` (`resultados` — Agrupa os schemas de saída 200 das 4 operações.); `src/openapi.js:44-69` (`openapi` — Exporta o documento OpenAPI 3.1.0 servido em /api/v1/frete/openapi.json.)

### `test/unidade.test.js`

- **O que faz:** Testa os 12 coeficientes de referência, retorno vazio, pedágio parcial/completo, calibração, homônimos, erros, OpenAPI, MCP, rate limit, rejeição de fixture e integridade SHA-256 do pacote real.
- **Por quê:** Validar exatidão matemática, invariantes de domínio e integridade dos dados versionados sem rede. (origem: README.md:25-30; commits 1857c623, 178a2b7d, 1158575b e 1c63cab3)
- **Entradas:** Worker, criarApp, fixtures locais e artefatos reais em dados/*.json
- **Saídas:** 24 casos de teste unitário e de integridade do pacote versionado
- **Dependências:** `node:assert/strict`, `node:crypto`, `node:fs/promises`, `node:test`, `../src/index.js`
- **Métricas LF (`git show HEAD:test/unidade.test.js`):** 255 linhas, 13933 bytes, 13881 caracteres.
- **Referências:** `test/unidade.test.js:8-21` (`referencias` — Vetor com os 12 coeficientes oficiais de 6 eixos da Portaria SUROC 22/2026 a 812,345 km.); `test/unidade.test.js:40-60` (`dados` — Fixture local controlada para testes determinísticos de domínio e contrato.); `test/unidade.test.js:63-67` (`req` — Constrói objetos Request para chamadas REST e MCP nos testes.)

### `wrangler.jsonc`

- **O que faz:** Configura o Worker transformai-mcp-frete, rotas em transformai.app.br, assets ./dados, rate limit 60/min e observabilidade.
- **Por quê:** Publicar o serviço sob domínio próprio com workers_dev e preview_urls desativados e assets protegidos pelo Worker. (origem: wrangler.jsonc:1-16; commit 1857c623a7b8929d4f6ed47ea38d5410ee59b830)
- **Entradas:** Configuração de deploy do Cloudflare Workers
- **Saídas:** Rotas de produção, binding DADOS, ratelimit LIMITE e flags de segurança
- **Dependências:** nenhuma
- **Métricas LF (`git show HEAD:wrangler.jsonc`):** 16 linhas, 608 bytes, 608 caracteres.
- **Referências:** `wrangler.jsonc:5` (`workers_dev` — Desativa exposição pública em *.workers.dev.); `wrangler.jsonc:6` (`preview_urls` — Desativa URLs de preview públicas.); `wrangler.jsonc:11` (`DADOS` — Binding de assets estáticos ./dados com run_worker_first: true e html_handling: none.); `wrangler.jsonc:13` (`LIMITE` — Rate limit de 60 requisições por 60 segundos (namespace_id 30).)

## 8. Changelog (`git log HEAD`)

- **Commits em `origin/main`:** 4
- **Arquivos retirados no histórico:** nenhum (0)
- **Funções retiradas no histórico:** nenhuma (0)

| Data | SHA | Tipo | Card Kanban (>= 1000) | PR | Issue / Blueprint | Arquivos | Resumo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-07 | `1c63cab` | `squash_merge` | #1130 | #1 | — | `src/index.js`, `test/unidade.test.js` | Altera Cache-Control de /api/v1/frete/openapi.json de "public, max-age=3600" para "private, no-cache" e valida o cabeçalho no teste unitário. |
| 2026-11-30 | `1158575` | `commit_direto` | — | — | #17 | `dados/antt.json`, `dados/calibracao.json`, `dados/manifesto.json`, `dados/municipios.json`, `dados/rotas.json`, `test/unidade.test.js` | Adiciona os 5 artefatos da edição pública 2026-11-30-r1 e amplia test/unidade.test.js com verificação fim a fim de São Paulo-SP a Goiânia-GO (REST e MCP). |
| 2026-11-30 | `178a2b7` | `commit_direto` | — | — | #17 | `src/frete.js`, `src/openapi.js`, `test/unidade.test.js` | Adiciona faixa_km_geodesicos, extrapolada, n_pedagio_eixo e motivo_rota_indisponivel na simulação, atualiza o OpenAPI e inclui teste de extrapolação. |
| 2026-11-30 | `1857c62` | `commit_inicial` | — | — | #17 | `.gitattributes`, `.github/workflows/ci.yml`, `.gitignore`, `LICENSE`, `README.md`, `package.json`, `src/contrato.js`, `src/dados.js`, `src/frete.js`, `src/index.js`, `src/openapi.js`, `test/unidade.test.js`, `wrangler.jsonc` | Cria o Worker transformai-mcp-frete com API REST, OpenAPI 3.1, MCP Streamable HTTP, motor da Tabela A da ANTT, testes unitários e CI. |
