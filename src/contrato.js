/** @typedef {import('./tipos.d.ts').PropriedadeString} PropriedadeString */
/** @typedef {import('./tipos.d.ts').PropriedadeInteiro} PropriedadeInteiro */
/** @typedef {import('./tipos.d.ts').PropriedadeNumero} PropriedadeNumero */
/** @typedef {import('./tipos.d.ts').PropriedadeEntrada} PropriedadeEntrada */
/** @typedef {import('./tipos.d.ts').EsquemaEntrada} EsquemaEntrada */
/** @typedef {import('./tipos.d.ts').OperacaoFrete} OperacaoFrete */
/** @typedef {import('./tipos.d.ts').FerramentaMcp} FerramentaMcp */

/** @type {PropriedadeString} */
const tipo = { type: 'string', minLength: 1, maxLength: 64, description: 'Chave da categoria na Tabela A, por exemplo geral.' };
/** @type {PropriedadeInteiro} */
const eixos = { type: 'integer', minimum: 2, maximum: 9, description: 'Quantidade de eixos. A combinação precisa existir na tabela.' };
/** @type {PropriedadeNumero} */
const peso = { type: 'number', exclusiveMinimum: 0, maximum: 1000000000, multipleOf: 0.001 };
/** @type {PropriedadeNumero} */
const km = { type: 'number', exclusiveMinimum: 0, maximum: 30000, multipleOf: 0.001, description: 'Quilômetros, com até três casas decimais.' };
/** @type {PropriedadeString} */
const uf = { type: 'string', pattern: '^[A-Za-z]{2}$' };
/** @type {PropriedadeString} */
const municipio = { type: 'string', minLength: 1, maxLength: 120, description: 'Código IBGE com sete dígitos ou nome do município com UF.' };

/**
 * @param {Record<string, PropriedadeEntrada>} properties
 * @param {readonly string[]} [required]
 * @returns {EsquemaEntrada}
 */
const esquema = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

/** @type {readonly OperacaoFrete[]} */
export const operacoes = [
  {
    nome: 'consultar_coeficientes_antt', rota: '/coeficientes', metodo: 'GET',
    descricao: 'Lê a Tabela A da ANTT, com ato, vigência e fonte de cada coeficiente.',
    entrada: esquema({ tipo_carga: tipo, eixos }),
  },
  {
    nome: 'buscar_municipio', rota: '/municipios', metodo: 'GET',
    descricao: 'Busca sedes municipais por nome, UF ou código IBGE. A lista tem até 30 resultados.',
    entrada: esquema({ texto: municipio, uf }, ['texto']),
  },
  {
    nome: 'calcular_piso_antt', rota: '/piso', metodo: 'POST',
    descricao: 'Calcula o piso de lotação da Tabela A para uma distância informada, sem pedágio. Informe retorno_vazio somente quando a hipótese legal for aplicável.',
    entrada: esquema({
      km, tipo_carga: tipo, eixos,
      retorno_vazio: { type: 'boolean' },
      km_retorno: { ...km, description: 'Distância da volta. Se omitida com retorno_vazio=true, usa a distância da ida.' },
      carga_util_t: { ...peso, description: 'Capacidade útil informada pelo usuário, em toneladas.' },
      toneladas: { ...peso, description: 'Peso total do lote. Exige carga_util_t para calcular viagens.' },
    }, ['km', 'tipo_carga', 'eixos']),
  },
  {
    nome: 'simular_frete', rota: '/simular', metodo: 'POST',
    descricao: 'Simula custo entre sedes municipais, com método da distância e cobertura do pedágio. O total é parcial quando houver tarifas faltantes.',
    entrada: esquema({
      origem: municipio, destino: municipio, tipo_carga: { ...tipo, default: 'geral' },
      eixos: { ...eixos, default: 6 }, carga_util_t: peso, toneladas: peso,
    }, ['origem', 'destino']),
  },
];

/** @type {FerramentaMcp[]} */
export const ferramentas = operacoes.map(({ nome, descricao, entrada }) => ({
  name: nome,
  description: descricao,
  inputSchema: entrada,
}));

export class ErroEntrada extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   * @param {unknown} [detalhes]
   */
  constructor(message, status = 400, detalhes = undefined) {
    super(message);
    /** @type {number} */
    this.status = status;
    /** @type {unknown} */
    this.detalhes = detalhes;
  }
}

/**
 * @param {unknown} valor
 * @param {Pick<OperacaoFrete, 'entrada'>} operacao
 * @returns {Record<string, unknown>}
 */
export function validarEntrada(valor, { entrada }) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new ErroEntrada('Envie um objeto de parâmetros.');
  const registro = /** @type {Record<string, unknown>} */ (valor);
  for (const campo of entrada.required) {
    if (!Object.hasOwn(registro, campo)) throw new ErroEntrada(`Informe ${campo}.`);
  }
  for (const [campo, v] of Object.entries(registro)) {
    if (!Object.hasOwn(entrada.properties, campo)) throw new ErroEntrada(`Campo desconhecido: ${campo}.`);
    const p = entrada.properties[campo];
    if (p.type === 'string') {
      if (typeof v !== 'string' || !v.trim() || v.length > (p.maxLength ?? 120)) {
        throw new ErroEntrada(`Texto inválido em ${campo}.`);
      }
      if (p.pattern && !new RegExp(p.pattern).test(v)) throw new ErroEntrada(`Formato inválido em ${campo}.`);
    } else if (p.type === 'boolean') {
      if (typeof v !== 'boolean') throw new ErroEntrada(`Use true ou false em ${campo}.`);
    } else if (p.type === 'integer') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < p.minimum || v > p.maximum) {
        throw new ErroEntrada(`Inteiro fora da faixa em ${campo}.`);
      }
    } else if (p.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.001 || v > p.maximum ||
          Math.abs(v - Number(v.toFixed(3))) > Number.EPSILON * Math.max(1, v)) {
        throw new ErroEntrada(`Use um valor positivo de até ${p.maximum} com até três decimais em ${campo}.`);
      }
    }
  }
  return registro;
}

/**
 * @param {URL} url
 * @param {OperacaoFrete} operacao
 * @returns {Record<string, string | number>}
 */
export function lerPesquisa(url, operacao) {
  /** @type {Record<string, string | number>} */
  const resultado = Object.create(null);
  for (const [campo, valor] of url.searchParams) {
    if (Object.hasOwn(resultado, campo)) throw new ErroEntrada(`Parâmetro repetido: ${campo}.`);
    const prop = Object.hasOwn(operacao.entrada.properties, campo) ? operacao.entrada.properties[campo] : undefined;
    resultado[campo] = prop?.type === 'integer' && /^\d+$/.test(valor) ? Number(valor) : valor;
  }
  return resultado;
}
