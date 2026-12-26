import { operacoes } from './contrato.js';

/** @typedef {import('./tipos.d.ts').NomeOperacao} NomeOperacao */
/** @typedef {import('./tipos.d.ts').EsquemaJson} EsquemaJson */

const dinheiro = { type: 'number', minimum: 0 };
const dinheiroOuNulo = { type: ['number', 'null'], minimum: 0 };
/**
 * @param {Record<string, EsquemaJson>} properties
 * @param {string[]} [required]
 * @returns {EsquemaJson}
 */
const objeto = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const municipio = objeto({
  codigo: { type: 'string', pattern: '^\\d{7}$' }, nome: { type: 'string' }, uf: { type: 'string' },
  regiao: { type: 'string' }, capital: { type: 'boolean' },
  latitude: { type: 'number' }, longitude: { type: 'number' },
  apelidos: { type: 'array', items: { type: 'string' } }, fonte: { type: 'object' },
});
const ato = { tabela: { const: 'A' }, ato: { type: 'string' }, vigencia: { type: 'string', format: 'date' }, url: { type: 'string', format: 'uri' } };
const coef = {
  tipo_carga: { type: 'string' }, eixos: { type: 'integer' },
  ccd: dinheiro, cc: dinheiro,
};
const piso = {
  ...ato, ...coef, distancia_km: { type: 'number' }, piso_ida_rs: dinheiro, piso_antt_rs: dinheiro,
  retorno_vazio: { type: ['object', 'null'] },
};
const lote = {
  carga_util_t: { type: 'number' }, toneladas: { type: 'number' }, viagens: { type: 'integer' },
  total_lote_rs: dinheiroOuNulo, custo_por_tonelada_rs: dinheiroOuNulo,
};

const simulacao = {
  ...piso, origem: municipio, destino: municipio,
  metodo_rota: { enum: ['rota_exata', 'estimativa_calibrada'] },
  cobertura_pedagio: { enum: ['completo', 'parcial', 'estimado'] },
  pedagio_rs: dinheiroOuNulo, total_viagem_rs: dinheiroOuNulo, subtotal_conhecido_rs: dinheiro,
  distancia_eh_estimativa: { type: 'boolean' },
  total_viagem_eh_estimativa: { type: ['boolean', 'null'] },
  pracas: { type: 'array', items: { type: 'object' } }, pendencias: { type: 'array', items: { type: 'string' } },
  motivo_rota_indisponivel: { type: ['string', 'null'] },
  calibracao: { type: ['object', 'null'] }, versao_dados: { type: 'string' }, fontes: { type: 'object' },
};

/** @type {Record<NomeOperacao, EsquemaJson>} */
const resultados = {
  consultar_coeficientes_antt: objeto({ ...ato, tipos: { type: 'object' }, coeficientes: { type: 'array', items: objeto({ ...coef, nome: { type: 'string' } }) } }),
  buscar_municipio: objeto({ total: { type: 'integer' }, resultados: { type: 'array', items: municipio } }),
  calcular_piso_antt: objeto(
    { ...piso, pedagio_incluido: { const: false }, versao_dados: { type: 'string' }, ...lote },
    [...Object.keys(piso), 'pedagio_incluido', 'versao_dados'],
  ),
  simular_frete: objeto({ ...simulacao, ...lote }, Object.keys(simulacao)),
};

/** @param {EsquemaJson | import('./tipos.d.ts').EsquemaEntrada} schema */
const comoJson = (schema) => ({ 'application/json': { schema } });

export const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Frete Rodoviário no Brasil | transformAI',
    version: '0.1.0',
    description: 'Dados públicos e estimativas com procedência. O cálculo de lotação usa a Tabela A. Distâncias entre sedes e pedágios parciais não representam um orçamento fechado.',
  },
  servers: [{ url: 'https://transformai.app.br/api/v1/frete' }],
  paths: Object.fromEntries(operacoes.map(({ nome, rota, metodo, descricao, entrada }) => {
    const entradaHttp = metodo === 'GET'
      ? { parameters: Object.entries(entrada.properties).map(([name, schema]) => ({ name, in: 'query', required: entrada.required.includes(name), schema })) }
      : { requestBody: { required: true, content: comoJson(entrada) } };
    return [rota, { [metodo.toLowerCase()]: {
      operationId: nome, summary: descricao, ...entradaHttp,
      responses: {
        200: { description: 'Resultado', content: comoJson(resultados[nome]) },
        400: { description: 'Parâmetros ou JSON inválidos.' },
        404: { description: 'Município ou caminho inexistente.' },
        ...(metodo === 'POST' ? { 413: { description: 'Limite do corpo da requisição excedido.' } } : {}),
        422: { description: 'Consulta ambígua ou combinação sem cobertura.' },
        429: { description: 'Limite de requisições atingido.' },
        503: { description: 'Dados indisponíveis.' },
      },
    } }];
  })),
};
