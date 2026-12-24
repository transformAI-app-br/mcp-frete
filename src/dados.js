const porOperacao = {
  consultar_coeficientes_antt: ['antt'],
  buscar_municipio: ['municipios'],
  calcular_piso_antt: ['antt'],
  simular_frete: ['antt', 'municipios', 'rotas', 'calibracao'],
};
const publicados = new Map();
const emVoo = new Map();

async function lerJson(binding, nome) {
  const resposta = await binding.fetch(new Request(`https://dados.transformai.app.br/${nome}.json`));
  if (!resposta.ok) throw new Error(`Arquivo de dados indisponível: ${nome}.`);
  return resposta.json();
}

function obter(env, nome) {
  if (publicados.has(nome)) return Promise.resolve(publicados.get(nome));
  const pendente = emVoo.get(nome);
  if (pendente) return pendente;
  const promessa = (async () => {
    try {
      const dados = await lerJson(env.DADOS, nome);
      if (nome === 'manifesto' && (dados.esquema !== 1 || dados.fixture !== false || dados.parcial === true)) {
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
  publicados.clear();
  emVoo.clear();
}

export async function dadosPublicados(env, operacao) {
  const manifesto = await obter(env, 'manifesto');
  const dados = await Promise.all(porOperacao[operacao].map(async (nome) => [nome, await obter(env, nome)]));
  return { manifesto, ...Object.fromEntries(dados) };
}
