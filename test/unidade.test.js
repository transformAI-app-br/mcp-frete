import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import worker, { criarApp } from '../src/index.js';
import { dadosPublicados, limparCacheDados } from '../src/dados.js';

// Coluna de 6 eixos da Tabela A da Portaria SUROC 22/2026, a 812,345 km.
const referencias = [
  ["granel_solido",7.5641,680.01,6824.67],
  ["granel_liquido",7.7372,709.72,6995],
  ["frigorificada_ou_aquecida",8.8911,772.35,7994.99],
  ["conteinerizada",7.4986,662.01,6753.46],
  ["geral",7.5347,671.93,6792.71],
  ["neogranel",7.5347,671.93,6792.71],
  ["perigosa_granel_solido",8.3808,836.04,7644.14],
  ["perigosa_granel_liquido",8.5339,878.16,7810.63],
  ["perigosa_frigorificada_ou_aquecida",9.5284,893.35,8633.7],
  ["perigosa_conteinerizada",7.9198,767.81,7201.42],
  ["perigosa_carga_geral",7.9558,777.73,7240.58],
  ["granel_pressurizada",7.9452,784.82,7239.06],
];
const ato = 'Portaria SUROC nº 22, de 28 de setembro de 2026';
const norma = 'https://www.gov.br/antt/pt-br/assuntos/ultimas-noticias-antt/antt-atualiza-coeficientes-do-piso-minimo-do-frete-e-divulga-novo-preco-de-referencia-do-diesel/';
const municipio = (codigo, nome, uf, regiao, latitude, longitude) => ({
  codigo, nome, uf, regiao, latitude, longitude, apelidos: [], fonte: 'ibge',
});
const cidades = [
  municipio('3170206', 'Uberlândia', 'MG', 'Sudeste', -18.9186, -48.2772),
  municipio('5205109', 'Catalão', 'GO', 'Centro-Oeste', -18.1667, -47.9444),
  municipio('1506807', 'Santarém', 'PA', 'Norte', -2.4385, -54.6996),
  municipio('2929503', 'São Sebastião do Passé', 'BA', 'Nordeste', -12.513, -38.495),
  municipio('3550704', 'São Sebastião', 'SP', 'Sudeste', -23.806, -45.399),
  municipio('2708808', 'São Sebastião', 'AL', 'Nordeste', -9.933, -36.554),
  municipio('2930204', 'Sento Sé', 'BA', 'Nordeste', -9.7395, -41.883),
];

const calibracao = {
  fator_km: 1.32, n: 40, n_teste: 8, erro_relativo_p90: 0.21, pedagio_rs_km_eixo: { 6: 0.23 },
  faixa_km_geodesicos: [20, 2000], n_pedagio_por_eixo: { 6: 20 },
};
const dados = {
  manifesto: { esquema: 1, versao: 'fixture-local', fixture: true, fontes: { ibge: { url: 'https://servicodados.ibge.gov.br/' } } },
  antt: {
    tabela: 'A', ato, vigencia: '2026-09-30', url: norma,
    tipos: Object.fromEntries(referencias.map(([tipo]) => [tipo, tipo])),
    coeficientes: referencias.map(([tipo, ccd, cc]) => ({ tipo_carga: tipo, nome: tipo, eixos: 6, ccd, cc })),
  },
  municipios: { municipios: cidades },
  rotas: { rotas: {
    '3170206:5205109': {
      distancia_km: 110.005, pedagio_centavos_por_eixo: { 6: 8700 }, cobertura_por_eixo: { 6: 'parcial' },
      pracas: [{ nome: 'P4', rodovia: 'BR-050' }, { nome: 'P3', rodovia: 'BR-050' }],
      pendencias: ['Cobertura federal parcial do corredor.'],
    },
    '5205109:3170206': {
      distancia_km: 110.125, pedagio_centavos_por_eixo: { 6: 0 }, cobertura_por_eixo: { 6: 'completo' },
      pracas: [], pendencias: [],
    },
  }, indisponiveis: { '3550704:1506807': 'balsa_ou_fronteira_sinalizada' } },
  calibracao: { geral: calibracao, por_corredor: { 'Centro-Oeste:Sudeste': { ...calibracao, fator_km: 1.27 } } },
};
const app = criarApp({ carregar: async () => dados });
const contrato = 'https://transformai.app.br';
function req(caminho, entrada, headers = {}) {
  return new Request(contrato + caminho, entrada === undefined ? { headers } : {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(entrada),
  });
}
const rest = '/api/v1/frete';
const resultado = async (res, status = 200) => {
  assert.equal(res.status, status);
  return res.json();
};
const post = (rota, entrada) => app.fetch(req(rest + rota, entrada));
const rpc = (method, params) => app.fetch(req('/mcp/frete', { jsonrpc: '2.0', id: 1, method, params }));

for (const [tipo, ccd, cc, centavos] of referencias) {
  test(`Tabela A: ${tipo} em seis eixos, arredondado ao centavo`, async () => {
    const r = await resultado(await post('/piso', { tipo_carga: tipo, eixos: 6, km: 812.345 }));
    assert.deepEqual([r.ccd, r.cc, r.piso_antt_rs, r.ato, r.vigencia], [ccd, cc, centavos, ato, '2026-09-30']);
  });
}

test('piso carregado e retorno vazio a 92% sem adicionar CC na volta', async () => {
  const r = await resultado(await post('/piso', {
    tipo_carga: 'geral', eixos: 6, km: 300, retorno_vazio: true, km_retorno: 280, carga_util_t: 27, toneladas: 61.25,
  }));
  assert.deepEqual([r.piso_ida_rs, r.retorno_vazio.valor_rs, r.piso_antt_rs], [2932.34, 1940.94, 4873.28]);
  assert.deepEqual([r.viagens, r.total_lote_rs, r.custo_por_tonelada_rs, r.pedagio_incluido], [3, 14619.84, 238.69, false]);
});

test('o total parcial mantém pedágio conhecido, sem apresentar total fechado', async () => {
  const r = await resultado(await post('/simular', { origem: 'Uberlândia-MG', destino: '5205109' }));
  assert.equal(r.metodo_rota, 'rota_exata');
  assert.equal(r.distancia_km, 110.005);
  assert.equal(r.pedagio_rs, 87);
  assert.equal(r.cobertura_pedagio, 'parcial');
  assert.equal(r.total_viagem_rs, null);
  assert.equal(r.subtotal_conhecido_rs, 1587.78);
  assert.deepEqual(r.pracas.map(({ nome }) => nome), ['P4', 'P3']);
  assert.equal(r.destino.fonte.url, 'https://servicodados.ibge.gov.br/');
});

test('rotas direcionais e zero de pedágio documentado', async () => {
  const r = await resultado(await post('/simular', { origem: 'Catalão GO', destino: 'Uberlandia' }));
  assert.equal(r.distancia_km, 110.125);
  assert.equal(r.pedagio_rs, 0);
  assert.equal(r.total_viagem_rs, r.piso_antt_rs);
  assert.equal(r.cobertura_pedagio, 'completo');
  assert.equal(r.total_viagem_eh_estimativa, false);
});

test('geodésica e calibração mantêm direção, erro P90 e quantidade de pares', async () => {
  const regional = await resultado(await post('/simular', { origem: 'Catalão', destino: '3550704' }));
  assert.equal(regional.metodo_rota, 'estimativa_calibrada');
  assert.equal(regional.calibracao.grupo, 'Centro-Oeste:Sudeste');
  assert.equal(regional.calibracao.fator_km, 1.27);
  assert.equal(regional.calibracao.erro_relativo_p90, 0.21);
  assert.equal(regional.calibracao.n_teste, 8);
  assert.equal(regional.calibracao.n_pedagio_eixo, 20);
  assert.ok(regional.total_viagem_eh_estimativa && regional.distancia_km > regional.calibracao.distancia_geodesica_km);
  const geral = await resultado(await post('/simular', { origem: 'Santarem-PA', destino: 'Catalão-GO' }));
  assert.equal(geral.calibracao.grupo, 'geral');
  assert.equal(geral.cobertura_pedagio, 'estimado');
});

test('fallback informa extrapolação e preserva a limitação da matriz', async () => {
  const r = await resultado(await post('/simular', { origem: '3550704', destino: '1506807' }));
  assert.equal(r.metodo_rota, 'estimativa_calibrada');
  assert.equal(r.motivo_rota_indisponivel, 'balsa_ou_fronteira_sinalizada');
  assert.equal(r.calibracao.extrapolada, true);
  assert.equal(r.distancia_eh_estimativa, true);
  assert.deepEqual(r.pendencias, [
    'distancia_estimada_entre_sedes',
    'distancia_fora_da_faixa_de_treino',
    'rota_indisponivel_no_lote',
  ]);
});

test('nome inteiro prevalece sobre sufixo de UF: Sento Sé (BA)', async () => {
  const buscaLivre = await resultado(await app.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9')));
  assert.equal(buscaLivre.total, 1);
  assert.equal(buscaLivre.resultados[0].codigo, '2930204');
  assert.equal(buscaLivre.resultados[0].uf, 'BA');

  const buscaComUf = await resultado(await app.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9&uf=BA')));
  assert.equal(buscaComUf.total, 1);
  assert.equal(buscaComUf.resultados[0].codigo, '2930204');

  const buscaComSufixo = await resultado(await app.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9-BA')));
  assert.equal(buscaComSufixo.total, 1);
  assert.equal(buscaComSufixo.resultados[0].codigo, '2930204');

  const buscaOutraUf = await resultado(await app.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9&uf=SP')));
  assert.equal(buscaOutraUf.total, 0);

  const divergente = await app.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9-BA&uf=SP'));
  assert.equal(divergente.status, 400);

  const sim = await resultado(await post('/simular', { origem: 'Sento Sé', destino: 'Catalão-GO' }));
  assert.equal(sim.origem.codigo, '2930204');
  assert.equal(sim.origem.uf, 'BA');
});

test('pendências usam vocabulário unificado e sinalizam piso sobre distância estimada sem total fechado', async () => {
  const semPedagio = {
    ...dados,
    calibracao: {
      geral: { ...calibracao, faixa_km_geodesicos: [500, 2000], pedagio_rs_km_eixo: {}, n_pedagio_por_eixo: {} },
      por_corredor: {},
    },
    rotas: { rotas: {}, indisponiveis: {} },
  };
  const appLocal = criarApp({ carregar: async () => semPedagio });
  const r = await resultado(await appLocal.fetch(req(rest + '/simular', { origem: 'Uberlândia-MG', destino: 'Catalão-GO' })));
  assert.equal(r.metodo_rota, 'estimativa_calibrada');
  assert.equal(r.calibracao.extrapolada, true);
  assert.equal(r.total_viagem_rs, null);
  assert.equal(r.distancia_eh_estimativa, true);
  assert.equal(r.total_viagem_eh_estimativa, null);
  assert.deepEqual(r.pendencias, [
    'distancia_estimada_entre_sedes',
    'distancia_fora_da_faixa_de_treino',
    'sem_calibracao_de_pedagio_para_eixos',
  ]);
  for (const codigo of r.pendencias) {
    assert.match(codigo, /^[a-z0-9_]+$/);
  }
});

test('carga concorrente compartilha promessa em voo e limpa falha para permitir retentativa', async () => {
  limparCacheDados();
  const pacote = { ...dados, manifesto: { ...dados.manifesto, fixture: false } };
  const chamadas = [];
  let falhar = true;
  const env = {
    DADOS: {
      fetch: async (r) => {
        const nome = new URL(r.url).pathname.slice(1, -5);
        chamadas.push(nome);
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (falhar) return new Response('erro', { status: 503 });
        return new Response(JSON.stringify(pacote[nome]));
      },
    },
  };

  const falhas = await Promise.allSettled([
    dadosPublicados(env, 'consultar_coeficientes_antt'),
    dadosPublicados(env, 'consultar_coeficientes_antt'),
    dadosPublicados(env, 'consultar_coeficientes_antt'),
  ]);
  assert.equal(falhas.every((x) => x.status === 'rejected'), true);
  assert.deepEqual(chamadas, ['manifesto']);

  falhar = false;
  chamadas.length = 0;
  const sucessos = await Promise.all([
    dadosPublicados(env, 'consultar_coeficientes_antt'),
    dadosPublicados(env, 'consultar_coeficientes_antt'),
    dadosPublicados(env, 'consultar_coeficientes_antt'),
  ]);
  assert.equal(sucessos.length, 3);
  assert.deepEqual(chamadas, ['manifesto', 'antt']);
  limparCacheDados();
});

test('homônimos exigem confirmação e filtro de UF resolve a busca sem acento', async () => {
  const ambiguo = await resultado(await post('/simular', { origem: 'São Sebastião', destino: 'Santarem-PA' }), 422);
  assert.deepEqual(ambiguo.detalhes.map(({ uf }) => uf).sort(), ['AL', 'SP']);
  const busca = await resultado(await app.fetch(req(rest + '/municipios?texto=Sao+Sebastiao&uf=al')));
  assert.equal(busca.resultados[0].codigo, '2708808');
  assert.equal(busca.total, 1);
});

test('erros de domínio e de validação preservam causa sem chutar valores', async () => {
  const piso = { tipo_carga: 'geral', eixos: 6, km: 100 };
  for (const [payload, status] of [
    [{ ...piso, eixos: 8 }, 422], [{ ...piso, km: 1e-17 }, 400], [{ ...piso, km: -1 }, 400],
    [{ ...piso, toneladas: 10 }, 400], [{ ...piso, km_retorno: 20 }, 400],
    [{ ...piso, campo_extra: true }, 400], [{ ...piso, tipo_carga: 'inexistente' }, 422],
  ]) assert.equal((await post('/piso', payload)).status, status);
  assert.equal((await app.fetch(req(rest + '/municipios?texto=rio&texto=outra'))).status, 400);
  assert.equal((await post('/simular', { origem: 'Catalão', destino: 'Catalão GO' })).status, 422);
  assert.equal((await post('/simular', { origem: '0000000', destino: 'Catalão GO' })).status, 404);
});

test('OpenAPI 3.1 e MCP compartilham quatro ferramentas, nomes e esquemas', async () => {
  const resposta = await app.fetch(req(rest + '/openapi.json'));
  assert.equal(resposta.headers.get('Cache-Control'), 'private, no-cache');
  const spec = await resultado(resposta);
  const lista = (await resultado(await rpc('tools/list'))).result.tools;
  assert.equal(spec.openapi, '3.1.0');
  assert.equal(lista.length, 4);
  assert.deepEqual(Object.values(spec.paths).map((p) => Object.values(p)[0].operationId), lista.map((f) => f.name));
  assert.deepEqual(spec.paths['/piso'].post.requestBody.content['application/json'].schema, lista[2].inputSchema);
  const ini = (await resultado(await rpc('initialize', { protocolVersion: '2025-06-18' }))).result;
  assert.equal(ini.protocolVersion, '2025-06-18');
  const chamada = await resultado(await rpc('tools/call', { name: 'calcular_piso_antt', arguments: { tipo_carga: 'geral', km: 300, eixos: 6 } }));
  assert.equal(chamada.result.structuredContent.piso_antt_rs, 2932.34);
  assert.equal((await resultado(await rpc('tools/call', { name: 'calcular_piso_antt', arguments: {} }))).result.isError, true);
});

test('CORS da REST, limite por IP e proteção dos assets', async () => {
  assert.equal((await app.fetch(req(rest + '/openapi.json'))).headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await app.fetch(req('/mcp/frete', undefined, { Origin: 'https://exemplo.net' }))).status, 403);
  assert.equal((await app.fetch(req(rest + '/antt.json'))).status, 404);
  const e = await app.fetch(req(rest + '/openapi.json', undefined, { 'CF-Connecting-IP': '192.0.2.10' }), {
    LIMITE: { limit: ({ key }) => ({ success: key !== '192.0.2.10' }) },
  });
  assert.equal(e.status, 429);
  assert.equal(e.headers.get('Retry-After'), '60');
  assert.equal((await post('/piso', { longo: 'x'.repeat(16384) })).status, 413);
});

test('Worker recusa fixture e pacote parcial na configuração normal', async () => {
  for (const manifesto of [dados.manifesto, { ...dados.manifesto, fixture: false, parcial: true }, null]) {
    const pacote = { ...dados, manifesto };
    const fonte = { DADOS: { fetch: (r) => new Response(JSON.stringify(pacote[new URL(r.url).pathname.slice(1, -5)])) } };
    assert.equal((await worker.fetch(req(rest + '/coeficientes'), fonte)).status, 503);
  }
  assert.equal((await worker.fetch(req(rest + '/coeficientes'), {})).status, 503);
});

test('MCP rejeita id inválido antes de method e trata payload ou params não-objeto', async () => {
  const idInvalido = await resultado(await app.fetch(req('/mcp/frete', { jsonrpc: '2.0', id: { bad: 1 }, method: 123 })));
  assert.equal(idInvalido.id, null);
  assert.equal(idInvalido.error.code, -32600);
  const primitivo = await resultado(await app.fetch(req('/mcp/frete', 'texto')));
  assert.equal(primitivo.id, null);
  assert.equal(primitivo.error.code, -32600);
  const ini = await resultado(await app.fetch(req('/mcp/frete', { jsonrpc: '2.0', id: 1, method: 'initialize', params: 'invalido' })));
  assert.equal(ini.result.protocolVersion, '2025-11-25');
  const chamada = await resultado(await app.fetch(req('/mcp/frete', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: ['invalido'] })));
  assert.equal(chamada.id, 2);
  assert.equal(chamada.error.code, -32602);
});

test('estimativa com tarifa nula na calibração mantém cobertura parcial sem fechar total', async () => {
  const semTarifa = criarApp({
    carregar: async () => ({
      ...dados,
      calibracao: { geral: { ...calibracao, pedagio_rs_km_eixo: { 6: null } }, por_corredor: {} },
    }),
  });
  const r = await resultado(await semTarifa.fetch(req(rest + '/simular', { origem: 'Santarem-PA', destino: 'Catalão-GO' })));
  assert.equal(r.metodo_rota, 'estimativa_calibrada');
  assert.equal(r.cobertura_pedagio, 'parcial');
  assert.equal(r.pedagio_rs, null);
  assert.equal(r.total_viagem_rs, null);
  assert.equal(r.distancia_eh_estimativa, true);
  assert.equal(r.total_viagem_eh_estimativa, null);
  assert.ok(r.pendencias.includes('sem_calibracao_de_pedagio_para_eixos'));
});

test('consultas da Tabela A carregam só manifesto e coeficientes', async () => {
  const atendidos = [];
  const pacote = { ...dados, manifesto: { ...dados.manifesto, fixture: false } };
  const fonte = { DADOS: { fetch: (r) => {
    const nome = new URL(r.url).pathname.slice(1, -5);
    atendidos.push(nome);
    return new Response(JSON.stringify(pacote[nome]));
  } } };
  const r = await resultado(await worker.fetch(req(rest + '/coeficientes'), fonte));
  assert.equal(r.coeficientes.length, 12);
  assert.deepEqual(atendidos, ['manifesto', 'antt']);
});

test('pacote versionado confere as fontes, a malha, a matriz e os 12 coeficientes de referência', async (t) => {
  const pacote = new URL('../dados/', import.meta.url);
  let manifesto;
  try {
    manifesto = JSON.parse(await readFile(new URL('manifesto.json', pacote), 'utf8'));
  } catch (erro) {
    if (erro.code === 'ENOENT' && !process.env.CI) return t.skip('Artefato oficial ainda não integrado neste checkout local.');
    throw erro;
  }
  assert.equal(manifesto.esquema, 1);
  assert.equal(manifesto.fixture, false);
  assert.notEqual(manifesto.parcial, true);
  const artefatos = {};
  for (const nome of ['antt', 'municipios', 'rotas', 'calibracao']) {
    const arquivo = `${nome}.json`;
    const bytes = await readFile(new URL(arquivo, pacote));
    assert.equal(bytes.length, manifesto.arquivos[arquivo].bytes, arquivo);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifesto.arquivos[arquivo].sha256, arquivo);
    artefatos[nome] = JSON.parse(bytes);
  }
  assert.ok(artefatos.antt.coeficientes.length >= referencias.length);
  for (const [tipo, ccd, cc] of referencias) {
    const linha = artefatos.antt.coeficientes.find((x) => x.tipo_carga === tipo && x.eixos === 6);
    assert.deepEqual([linha.ccd, linha.cc], [ccd, cc]);
  }
  const codigos = new Set(artefatos.municipios.municipios.map(({ codigo }) => codigo));
  assert.equal(codigos.size, manifesto.contagens.municipios);
  assert.equal(artefatos.rotas.polos.length, manifesto.contagens.polos);
  const rotasCount = Object.keys(artefatos.rotas.rotas).length;
  const indisponiveisCount = Object.keys(artefatos.rotas.indisponiveis).length;
  const somaIndisponiveis = Object.values(manifesto.contagens.indisponiveis).reduce((s, n) => s + n, 0);
  assert.equal(rotasCount, manifesto.contagens.rotas);
  assert.equal(indisponiveisCount, somaIndisponiveis);
  assert.equal(rotasCount + indisponiveisCount, manifesto.contagens.pares_alvo);
  for (const [par, rota] of Object.entries(artefatos.rotas.rotas)) {
    const [a, b] = par.split(':');
    assert.ok(a !== b && codigos.has(a) && codigos.has(b), par);
    assert.ok(Number.isFinite(rota.distancia_km) && rota.distancia_km > 0, par);
  }
  assert.ok(artefatos.calibracao.geral.fator_km >= 1);

  const real = criarApp({ carregar: async () => ({ manifesto, ...artefatos }) });
  const argumentos = { origem: 'São Paulo-SP', destino: 'Goiânia-GO', eixos: 6 };
  const restReal = await resultado(await real.fetch(req(rest + '/simular', argumentos)));
  const rotaSpGyn = artefatos.rotas.rotas['3550308:5208707'];
  assert.ok(rotaSpGyn && rotaSpGyn.distancia_km > 0);
  assert.deepEqual(
    [restReal.origem.codigo, restReal.destino.codigo, restReal.distancia_km],
    ['3550308', '5208707', rotaSpGyn.distancia_km],
  );
  assert.ok(restReal.pedagio_rs >= 262.20, 'Subtotal deve incluir as três praças Way-153 da Deliberação 67/2026');
  assert.equal(restReal.metodo_rota, 'rota_exata');
  assert.equal(restReal.distancia_eh_estimativa, false);
  assert.equal(restReal.cobertura_pedagio, 'parcial');
  assert.equal(restReal.total_viagem_rs, null);
  assert.equal(restReal.total_viagem_eh_estimativa, null);
  const rpcReal = await resultado(await real.fetch(req('/mcp/frete', {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'simular_frete', arguments: argumentos },
  })));
  assert.deepEqual(rpcReal.result.structuredContent, restReal);

  // Valida Sento Sé (BA) e estimativa fora da faixa de treino sobre o pacote oficial
  const sentoReal = await resultado(await real.fetch(req(rest + '/municipios?texto=Sento+S%C3%A9')));
  assert.equal(sentoReal.total, 1);
  assert.equal(sentoReal.resultados[0].codigo, '2930204');
  assert.equal(sentoReal.resultados[0].uf, 'BA');

  const udiCat = await resultado(await real.fetch(req(rest + '/simular', { origem: 'Uberlândia-MG', destino: 'Catalão-GO', eixos: 6 })));
  assert.equal(udiCat.metodo_rota, 'estimativa_calibrada');
  assert.equal(udiCat.distancia_eh_estimativa, true);
  assert.equal(udiCat.calibracao.extrapolada, true);
  assert.equal(udiCat.total_viagem_rs, null);
  assert.equal(udiCat.total_viagem_eh_estimativa, null);
  assert.ok(udiCat.pendencias.includes('distancia_fora_da_faixa_de_treino'));
  for (const p of udiCat.pendencias) assert.match(p, /^[a-z0-9_]+$/);
});
