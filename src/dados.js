const porOperacao = {
  consultar_coeficientes_antt: ['antt'],
  buscar_municipio: ['municipios'],
  calcular_piso_antt: ['antt'],
  simular_frete: ['antt', 'municipios', 'rotas', 'calibracao'],
};
const publicados = new Map();

async function lerJson(binding, nome) {
  const resposta = await binding.fetch(new Request(`https://dados.transformai.app.br/${nome}.json`));
  if (!resposta.ok) throw new Error(`Arquivo de dados indisponível: ${nome}.`);
  return resposta.json();
}

async function obter(env, nome) {
  if (publicados.has(nome)) return publicados.get(nome);
  const dados = await lerJson(env.DADOS, nome);
  if (nome === 'manifesto' && (dados.esquema !== 1 || dados.fixture !== false || dados.parcial === true)) {
    throw new Error('Dados de produção exigem manifesto de publicação válido.');
  }
  publicados.set(nome, dados);
  return dados;
}

export async function dadosPublicados(env, operacao) {
  const manifesto = await obter(env, 'manifesto');
  const dados = await Promise.all(porOperacao[operacao].map(async (nome) => [nome, await obter(env, nome)]));
  return { manifesto, ...Object.fromEntries(dados) };
}
