/** @typedef {import('./tipos.d.ts').NomeOperacao} NomeOperacao */
/** @typedef {import('./tipos.d.ts').NomeArtefato} NomeArtefato */
/** @typedef {import('./tipos.d.ts').NomeArquivoDados} NomeArquivoDados */
/** @typedef {import('./tipos.d.ts').BindingDados} BindingDados */
/** @typedef {import('./tipos.d.ts').EnvFrete} EnvFrete */
/** @typedef {import('./tipos.d.ts').ManifestoDados} ManifestoDados */
/** @typedef {import('./tipos.d.ts').CacheDados} CacheDados */

/** @type {Record<NomeOperacao, readonly NomeArtefato[]>} */
const porOperacao = {
  consultar_coeficientes_antt: ['antt'],
  buscar_municipio: ['municipios'],
  calcular_piso_antt: ['antt'],
  simular_frete: ['antt', 'municipios', 'rotas', 'calibracao'],
};

/** @type {WeakMap<BindingDados, CacheDados>} */
let cachesPorBinding = new WeakMap();

/**
 * @param {BindingDados | undefined} binding
 * @returns {CacheDados}
 */
function obterCache(binding) {
  if (!binding || (typeof binding !== 'object' && typeof binding !== 'function')) {
    throw new Error('Binding de dados indisponível.');
  }
  let cache = cachesPorBinding.get(binding);
  if (!cache) {
    cache = { publicados: new Map(), emVoo: new Map() };
    cachesPorBinding.set(binding, cache);
  }
  return cache;
}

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
function obter(env, nome) {
  const binding = env?.DADOS;
  const { publicados, emVoo } = obterCache(binding);
  if (publicados.has(nome)) return Promise.resolve(publicados.get(nome));
  const pendente = emVoo.get(nome);
  if (pendente) return pendente;
  const dadosBinding = /** @type {BindingDados} */ (binding);
  const promessa = (async () => {
    try {
      const dados = await lerJson(dadosBinding, nome);
      if (nome === 'manifesto' && !manifestoValido(dados)) {
        throw new Error('Dados de produção exigem manifesto de publicação válido.');
      }
      publicados.set(nome, dados);
      return dados;
    } finally {
      emVoo.delete(nome);
    }
  })();
  emVoo.set(nome, promessa);
  return promessa;
}

export function limparCacheDados() {
  cachesPorBinding = new WeakMap();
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
