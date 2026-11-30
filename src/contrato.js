const tipo = { type: 'string', minLength: 1, maxLength: 64, description: 'Chave da categoria na Tabela A, por exemplo geral.' };
const eixos = { type: 'integer', minimum: 2, maximum: 9, description: 'Quantidade de eixos. A combinação precisa existir na tabela.' };
const peso = { type: 'number', exclusiveMinimum: 0, maximum: 1000000000, multipleOf: 0.001 };
const km = { type: 'number', exclusiveMinimum: 0, maximum: 30000, multipleOf: 0.001, description: 'Quilômetros, com até três casas decimais.' };
const uf = { type: 'string', pattern: '^[A-Za-z]{2}$' };
const municipio = { type: 'string', minLength: 1, maxLength: 120, description: 'Código IBGE com sete dígitos ou nome do município com UF.' };
const esquema = (properties, required = []) => ({ type: 'object', additionalProperties: false, properties, required });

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

export const ferramentas = operacoes.map(({ nome, descricao, entrada }) => ({
  name: nome,
  description: descricao,
  inputSchema: entrada,
}));

export class ErroEntrada extends Error {
  constructor(message, status = 400, detalhes) {
    super(message);
    this.status = status;
    this.detalhes = detalhes;
  }
}

export function validarEntrada(valor, { entrada }) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new ErroEntrada('Envie um objeto de parâmetros.');
  for (const campo of entrada.required) {
    if (!Object.hasOwn(valor, campo)) throw new ErroEntrada(`Informe ${campo}.`);
  }
  for (const [campo, v] of Object.entries(valor)) {
    if (!Object.hasOwn(entrada.properties, campo)) throw new ErroEntrada(`Campo desconhecido: ${campo}.`);
    const p = entrada.properties[campo];
    if (p.type === 'string' && (typeof v !== 'string' || !v.trim() || v.length > (p.maxLength ?? 120))) {
      throw new ErroEntrada(`Texto inválido em ${campo}.`);
    }
    if (p.pattern && !new RegExp(p.pattern).test(v)) throw new ErroEntrada(`Formato inválido em ${campo}.`);
    if (p.type === 'boolean' && typeof v !== 'boolean') throw new ErroEntrada(`Use true ou false em ${campo}.`);
    if (p.type === 'integer' && (!Number.isInteger(v) || v < p.minimum || v > p.maximum)) {
      throw new ErroEntrada(`Inteiro fora da faixa em ${campo}.`);
    }
    if (p.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v) || v < 0.001 || v > p.maximum ||
                              Math.abs(v - Number(v.toFixed(3))) > Number.EPSILON * Math.max(1, v))) {
      throw new ErroEntrada(`Use um valor positivo de até ${p.maximum} com até três decimais em ${campo}.`);
    }
  }
  return valor;
}

export function lerPesquisa(url, operacao) {
  const resultado = Object.create(null);
  for (const [campo, valor] of url.searchParams) {
    if (Object.hasOwn(resultado, campo)) throw new ErroEntrada(`Parâmetro repetido: ${campo}.`);
    resultado[campo] = operacao.entrada.properties[campo]?.type === 'integer' && /^\d+$/.test(valor)
      ? Number(valor) : valor;
  }
  return resultado;
}
