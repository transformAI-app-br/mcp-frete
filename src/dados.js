/** @typedef {import('./tipos.d.ts').NomeOperacao} NomeOperacao */
/** @typedef {import('./tipos.d.ts').NomeArtefato} NomeArtefato */
/** @typedef {import('./tipos.d.ts').NomeArquivoDados} NomeArquivoDados */
/** @typedef {import('./tipos.d.ts').BindingDados} BindingDados */
/** @typedef {import('./tipos.d.ts').EnvFrete} EnvFrete */
/** @typedef {import('./tipos.d.ts').ManifestoDados} ManifestoDados */

/** @type {Record<NomeOperacao, readonly NomeArtefato[]>} */
const porOperacao = {
  consultar_coeficientes_antt: ['antt'],
  buscar_municipio: ['municipios'],
  calcular_piso_antt: ['antt'],
  simular_frete: ['antt', 'municipios', 'rotas', 'calibracao'],
};

/** @type {Map<NomeArquivoDados, unknown>} */
const publicados = new Map();

/**
 * @param {BindingDados} binding
 * @param {NomeArquivoDados} nome
 * @returns {Promise<unknown>}
 */
async function lerJson(binding, nome) {
  const resposta = await binding.fetch(new Request(`https://dados.transformai.app.br/${nome}.json`));
  if (!resposta.ok) throw new Error(`Arquivo de dados indisponível: ${nome}.`);
  return resposta.json();
}

/**
 * @param {unknown} valor
 * @returns {valor is ManifestoDados}
 */
function manifestoValido(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const dados = /** @type {Record<string, unknown>} */ (valor);
  return dados.esquema === 1 && dados.fixture === false && dados.parcial !== true;
}

/**
 * @param {EnvFrete} env
 * @param {NomeArquivoDados} nome
 * @returns {Promise<unknown>}
 */
async function obter(env, nome) {
  if (publicados.has(nome)) return publicados.get(nome);
  if (!env.DADOS) throw new Error('Binding DADOS indisponível.');
  const dados = await lerJson(env.DADOS, nome);
  if (nome === 'manifesto' && !manifestoValido(dados)) {
    throw new Error('Dados de produção exigem manifesto de publicação válido.');
  }
  publicados.set(nome, dados);
  return dados;
}

/**
 * @template {NomeOperacao} K
 * @param {EnvFrete} env
 * @param {K} operacao
 * @returns {Promise<import('./tipos.d.ts').MapaDadosOperacao[K]>}
 */
export async function dadosPublicados(env, operacao) {
  const manifesto = await obter(env, 'manifesto');
  const dados = await Promise.all(
    porOperacao[operacao].map(async (nome) => /** @type {[NomeArtefato, unknown]} */ ([nome, await obter(env, nome)])),
  );
  return /** @type {import('./tipos.d.ts').MapaDadosOperacao[K]} */ ({ manifesto, ...Object.fromEntries(dados) });
}
