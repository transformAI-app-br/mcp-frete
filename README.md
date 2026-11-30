# Frete Rodoviário no Brasil

API REST e servidor MCP abertos do `TAI-BP-003`. Servem a Tabela A da ANTT, localidades do IBGE e uma matriz de rotas calculada em lote. O Worker usa arquivos estáticos e não consulta um roteador durante o atendimento.

## Interfaces

| REST | Ferramenta MCP | Resultado |
| --- | --- | --- |
| `GET /api/v1/frete/coeficientes` | `consultar_coeficientes_antt` | Coeficientes, tipo de carga, eixos, ato e vigência |
| `GET /api/v1/frete/municipios` | `buscar_municipio` | Nome, UF, código do IBGE, coordenadas e fonte da sede |
| `POST /api/v1/frete/piso` | `calcular_piso_antt` | Piso em R$/viagem para distância informada |
| `POST /api/v1/frete/simular` | `simular_frete` | Distância, piso, cobertura de pedágio e custo por tonelada quando calculável |

O OpenAPI 3.1 é servido em `/api/v1/frete/openapi.json`. O MCP usa Streamable HTTP em `/mcp/frete`, com JSON por `POST`, sem sessão nem autenticação. A REST oferece CORS aberto. O limite é de 60 requisições por minuto por IP no Worker. A busca de cidades apresenta resultados para confirmar homônimos.

## Como interpretar um resultado

- A Tabela A cobre transporte de carga lotação com contratação da composição veicular ou caminhão simples. O piso de ida é `CCD × km + CC`. Nas hipóteses legais de volta vazia obrigatória, informe `retorno_vazio: true` e `km_retorno` para acrescentar `0,92 × CCD × km_retorno`. A API usa a distância de ida se a da volta for omitida. Pedágio é um campo separado. [ANTT, cálculo e retorno vazio](https://www.gov.br/antt/pt-br/assuntos/cargas/ciot-para-todos-1/perguntas-frequentes/perguntas-e-respostas)
- `rota_exata` significa que uma rota entre as duas sedes foi calculada no grafo BRouter e está na matriz publicada. É um itinerário de referência. `estimativa_calibrada` usa distância geodésica multiplicada por fatores públicos de corredor ou pelo fator geral. A resposta indica tamanho da amostra e erro P90.
- `cobertura_pedagio` distingue `completo`, `parcial` e `estimado`. Quando há lacunas, `total_viagem_rs` é nulo e `subtotal_conhecido_rs` soma o piso e as tarifas confirmadas disponíveis. O peso total do lote só produz viagens quando houver capacidade útil informada.
- `versao_dados`, `fontes`, `ato`, `vigencia` e `url` identificam a procedência do cálculo. Os dados de rota derivados da OpenStreetMap seguem ODbL e a atribuição a [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright). A licença Apache-2.0 cobre o código do servidor.

## Reprodução

`dados/` recebe os cinco JSONs do [pipeline público](https://github.com/transformAI-app-br/blueprints/tree/main/pipelines/frete). `manifesto.json` identifica fontes, hashes, data e versão. O Worker rejeita manifestos marcados como fixture. A suíte compara as 12 categorias com os coeficientes oficiais verificados independentemente.

```sh
npm test
npx --yes wrangler@4.166.0 deploy --dry-run
```
