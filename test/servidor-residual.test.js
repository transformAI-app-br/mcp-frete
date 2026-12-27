import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import worker, { criarApp } from '../src/index.js';
import { dadosPublicados } from '../src/dados.js';

const contrato = 'https://transformai.app.br';
const rest = '/api/v1/frete';
const mcp = '/mcp/frete';

function req(caminho, corpo, headers = {}, method) {
  if (corpo === undefined) return new Request(contrato + caminho, { method: method ?? 'GET', headers });
  return new Request(contrato + caminho, {
    method: method ?? 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(corpo),
  });
}

const municipio = (codigo, nome, uf, regiao, latitude, longitude, apelidos = [], capital = false) => ({
  codigo, nome, uf, regiao, capital, latitude, longitude, apelidos, fonte: 'ibge',
});

const cidades = [
  municipio('3550308', 'São Paulo', 'SP', 'Sudeste', -23.5505, -46.6333, ['sao paulo', 'sao paulo sp'], true),
  municipio('4314902', 'Porto Alegre', 'RS', 'Sul', -30.0346, -51.2177, ['porto alegre', 'porto alegre rs'], true),
  municipio('4316907', 'Santa Maria', 'RS', 'Sul', -29.6842, -53.8069, ['santa maria', 'santa maria rs']),
  municipio('4306601', 'Dom Pedrito', 'RS', 'Sul', -30.9828, -54.6731, ['dom pedrito', 'dom pedrito rs']),
  municipio('2104552', 'Governador Edison Lobão', 'MA', 'Nordeste', -5.7478, -47.3639, ['edison lobao', 'governador edison lobao']),
  municipio('5205109', 'Catalão', 'GO', 'Centro-Oeste', -18.1667, -47.9444, ['catalao', 'catalao go']),
  municipio('2708808', 'São Sebastião', 'AL', 'Nordeste', -9.933, -36.554, ['sao sebastiao', 'sao sebastiao al']),
  municipio('3550704', 'São Sebastião', 'SP', 'Sudeste', -23.806, -45.399, ['sao sebastiao', 'sao sebastiao sp']),
  municipio('1200807', 'Porto Acre', 'AC', 'Norte', -9.5898, -67.532997, ['porto acre', 'porto acre ac']),
  municipio('1200393', 'Porto Walter', 'AC', 'Norte', -8.2667, -72.7425, ['porto walter', 'porto walter ac']),
  municipio('2111508', 'São Mateus do Maranhão', 'MA', 'Nordeste', -4.0394, -44.470001, ['sao mateus do maranhao', 'sao mateus do maranhao ma']),
  municipio('2110500', 'São Bento', 'MA', 'Nordeste', -2.7027, -44.823299, ['sao bento', 'sao bento ma']),
];

const dadosBase = {
  manifesto: {
    esquema: 1, versao: '2026-11-30-teste', fixture: false, parcial: false,
    fontes: { ibge: { url: 'https://servicodados.ibge.gov.br/' } },
  },
  antt: {
    tabela: 'A', ato: 'Portaria SUROC 22/2026', vigencia: '2026-09-30', url: 'https://www.gov.br/antt/',
    tipos: { geral: 'Carga Geral' },
    coeficientes: [
      { tipo_carga: 'geral', nome: 'Carga Geral', eixos: 6, ccd: 7.5347, cc: 671.93 },
      { tipo_carga: 'geral', nome: 'Carga Geral', eixos: 9, ccd: 9.0123, cc: 810.50 },
    ],
  },
  municipios: { municipios: cidades },
  rotas: {
    rotas: {
      '3550308:4314902': {
        distancia_km: 1120.5,
        pedagio_centavos_por_eixo: { 6: 12000, 9: null },
        cobertura_por_eixo: { 6: 'parcial', 9: 'parcial' },
        pracas: [
          { nome: 'P1', rodovia: 'BR-116', confianca: 'confirmada', tarifas_centavos_por_eixo: { 6: 6000, 9: 9000 } },
          { nome: 'P2', rodovia: 'BR-116', confianca: 'confirmada', tarifas_centavos_por_eixo: { 6: 6000, 9: null } },
        ],
        pendencias: ['sem_cobertura_tarifaria_integral', 'tarifa_oficial_por_eixo_ausente'],
      },
      '4314902:3550308': {
        distancia_km: 1120.5,
        pedagio_centavos_por_eixo: { 6: 6000 },
        cobertura_por_eixo: { 6: 'parcial' },
        pracas: [{ nome: 'P1 legado', rodovia: 'BR-116' }],
        pendencias: ['tarifa_oficial_por_eixo_ausente'],
      },
    },
    indisponiveis: {},
  },
  calibracao: {
    geral: {
      fator_km: 1.32, n: 40, n_teste: 8, erro_relativo_p90: 0.21,
      pedagio_rs_km_eixo: { 6: 0.23 }, faixa_km_geodesicos: [20, 2000], n_pedagio_por_eixo: { 6: 20 },
    },
    por_corredor: {},
  },
};

const app = criarApp({ carregar: async () => dadosBase });

test('C-01: cache e emVoo são isolados por binding env.DADOS e limpam falhas', async () => {
  const criarBinding = (pacote, opcoes = {}) => {
    const chamadas = [];
    return {
      chamadas,
      env: {
        DADOS: {
          async fetch(r) {
            const nome = new URL(r.url).pathname.slice(1, -5);
            chamadas.push(nome);
            if (opcoes.atrasoMs) await new Promise((resolve) => setTimeout(resolve, opcoes.atrasoMs));
            if (opcoes.falhar?.()) return new Response('indisponivel', { status: 503 });
            return new Response(JSON.stringify(pacote[nome]));
          },
        },
      },
    };
  };

  // Aquece um binding válido primeiro
  const validoA = criarBinding(dadosBase);
  assert.equal((await worker.fetch(req(rest + '/coeficientes'), validoA.env)).status, 200);
  assert.deepEqual(validoA.chamadas, ['manifesto', 'antt']);

  // Novo binding com fixture=true ou parcial=true deve falhar com 503 mesmo após aquecimento anterior
  for (const manifesto of [
    { ...dadosBase.manifesto, fixture: true },
    { ...dadosBase.manifesto, fixture: false, parcial: true },
  ]) {
    const invalido = criarBinding({ ...dadosBase, manifesto });
    assert.equal((await worker.fetch(req(rest + '/coeficientes'), invalido.env)).status, 503);
  }

  // Novo binding válido com versão diferente não herda cache do binding A
  const validoB = criarBinding({
    ...dadosBase,
    manifesto: { ...dadosBase.manifesto, versao: '2026-12-01-b' },
  });
  const resB = await dadosPublicados(validoB.env, 'consultar_coeficientes_antt');
  assert.equal(resB.manifesto.versao, '2026-12-01-b');

  // Deduplicação em voo + limpeza de erro em falha concorrente
  let falhar = true;
  const concorrente = criarBinding(dadosBase, { atrasoMs: 10, falhar: () => falhar });
  const falhas = await Promise.allSettled([
    dadosPublicados(concorrente.env, 'consultar_coeficientes_antt'),
    dadosPublicados(concorrente.env, 'consultar_coeficientes_antt'),
  ]);
  assert.equal(falhas.every((x) => x.status === 'rejected'), true);
  assert.deepEqual(concorrente.chamadas, ['manifesto']);

  falhar = false;
  concorrente.chamadas.length = 0;
  const sucessos = await Promise.all([
    dadosPublicados(concorrente.env, 'consultar_coeficientes_antt'),
    dadosPublicados(concorrente.env, 'consultar_coeficientes_antt'),
  ]);
  assert.equal(sucessos.length, 2);
  assert.deepEqual(concorrente.chamadas, ['manifesto', 'antt']);
});

test('C-02: busca parcial preserva sufixos coincidentes com UF e mantém validação de divergência', async () => {
  for (const [texto, codigoEsperado] of [
    ['Sao Pa', '3550308'],
    ['Porto Al', '4314902'],
    ['Santa Ma', '4316907'],
    ['Dom Pe', '4306601'],
    ['Edison Lobão', '2104552'],
  ]) {
    const res = await app.fetch(req(`${rest}/municipios?texto=${encodeURIComponent(texto)}`));
    assert.equal(res.status, 200, texto);
    const corpo = await res.json();
    assert.ok(corpo.resultados.some((m) => m.codigo === codigoEsperado), `${texto} deveria encontrar ${codigoEsperado}`);
  }

  // Prefixo terminado em sigla de outra UF com uf explícita compatível não dispara divergência
  const sp = await app.fetch(req(`${rest}/municipios?texto=Sao+Pa&uf=SP`));
  assert.equal(sp.status, 200);
  assert.equal((await sp.json()).resultados[0].codigo, '3550308');

  // Prefixo terminado em sigla igual à UF passada separadamente preserva busca parcial do texto inteiro
  const ac = await app.fetch(req(`${rest}/municipios?texto=Porto+Ac&uf=AC`));
  assert.equal(ac.status, 200);
  assert.deepEqual((await ac.json()).resultados.map((m) => m.codigo), ['1200807']);

  const ma = await app.fetch(req(`${rest}/municipios?texto=Sao+Ma&uf=MA`));
  assert.equal(ma.status, 200);
  assert.deepEqual((await ma.json()).resultados.map((m) => m.codigo), ['2111508']);

  // Prioridade de exato sem apelido "<nome> <uf>" e fallback parcial recortado com UFs iguais
  const exatoMa = await app.fetch(req(`${rest}/municipios?texto=Edison+Lobao+MA&uf=MA`));
  assert.equal(exatoMa.status, 200);
  assert.deepEqual((await exatoMa.json()).resultados.map((m) => m.codigo), ['2104552']);

  const fallbackMesmaUf = await app.fetch(req(`${rest}/municipios?texto=sao+sebast+AL&uf=AL`));
  assert.equal(fallbackMesmaUf.status, 200);
  assert.deepEqual((await fallbackMesmaUf.json()).resultados.map((m) => m.codigo), ['2708808']);

  // Fallback parcial com UF explícita no fim do texto
  const fallbackUf = await app.fetch(req(`${rest}/municipios?texto=sao+sebast+AL`));
  assert.equal(fallbackUf.status, 200);
  assert.deepEqual((await fallbackUf.json()).resultados.map((m) => m.codigo), ['2708808']);

  // Divergência real de UF continua retornando 400
  const divergente = await app.fetch(req(`${rest}/municipios?texto=Catalao+GO&uf=MG`));
  assert.equal(divergente.status, 400);
});

test('C-03: filtra tarifa_oficial_por_eixo_ausente apenas quando todas as praças têm tarifa no eixo', async () => {
  const res6 = await app.fetch(req(`${rest}/simular`, { origem: '3550308', destino: '4314902', eixos: 6 }));
  assert.equal(res6.status, 200);
  const sim6 = await res6.json();
  assert.equal(sim6.pendencias.includes('tarifa_oficial_por_eixo_ausente'), false);
  assert.equal(sim6.pendencias.includes('sem_cobertura_tarifaria_integral'), true);

  const res9 = await app.fetch(req(`${rest}/simular`, { origem: '3550308', destino: '4314902', eixos: 9 }));
  assert.equal(res9.status, 200);
  const sim9 = await res9.json();
  assert.equal(sim9.pendencias.includes('tarifa_oficial_por_eixo_ausente'), true);

  // Fixture legada sem tarifas_centavos_por_eixo mantém a pendência
  const resLegado = await app.fetch(req(`${rest}/simular`, { origem: '4314902', destino: '3550308', eixos: 6 }));
  assert.equal(resLegado.status, 200);
  assert.equal((await resLegado.json()).pendencias.includes('tarifa_oficial_por_eixo_ausente'), true);
});

test('C-03 (pacote oficial): remove tarifa_oficial_por_eixo_ausente em rota com eixo 6 confirmado e mantém no eixo 9', async (t) => {
  const pasta = new URL('../dados/', import.meta.url);
  let manifesto;
  try {
    manifesto = JSON.parse(await readFile(new URL('manifesto.json', pasta), 'utf8'));
  } catch (erro) {
    if (erro.code === 'ENOENT' && !process.env.CI) return t.skip('Artefato oficial ausente.');
    throw erro;
  }
  const [antt, municipios, rotas, calibracao] = await Promise.all(
    ['antt', 'municipios', 'rotas', 'calibracao'].map(async (n) => JSON.parse(await readFile(new URL(`${n}.json`, pasta), 'utf8'))),
  );
  const real = criarApp({ carregar: async () => ({ manifesto, antt, municipios, rotas, calibracao }) });
  const parAlvo = Object.entries(rotas.rotas).find(([, r]) =>
    (r.pendencias ?? []).includes('tarifa_oficial_por_eixo_ausente')
    && r.pracas.length > 0
    && r.pracas.every((p) => Number.isFinite(p.tarifas_centavos_por_eixo?.[6]))
    && r.pracas.some((p) => !Number.isFinite(p.tarifas_centavos_por_eixo?.[9])),
  );
  assert.ok(parAlvo, 'Deveria existir rota oficial com eixo 6 completo nas praças e eixo 9 ausente');
  const [origem, destino] = parAlvo[0].split(':');
  const sim6 = await (await real.fetch(req(`${rest}/simular`, { origem, destino, eixos: 6 }))).json();
  const sim9 = await (await real.fetch(req(`${rest}/simular`, { origem, destino, eixos: 9 }))).json();
  assert.equal(sim6.pendencias.includes('tarifa_oficial_por_eixo_ausente'), false);
  assert.equal(sim9.pendencias.includes('tarifa_oficial_por_eixo_ausente'), true);
});

test('C-04: erroRpc nunca ecoa msg.id inválido quando method não é string', async () => {
  for (const idInvalido of [{ ruim: true }, [1, 2], true]) {
    const res = await app.fetch(req(mcp, { jsonrpc: '2.0', id: idInvalido, method: 123 }));
    assert.equal(res.status, 200);
    const corpo = await res.json();
    assert.equal(corpo.id, null);
    assert.equal(corpo.error.code, -32600);
  }
  const resValido = await app.fetch(req(mcp, { jsonrpc: '2.0', id: 'req-42', method: 123 }));
  const corpoValido = await resValido.json();
  assert.equal(corpoValido.id, 'req-42');
  assert.equal(corpoValido.error.code, -32600);
});

test('C-05: /mcp/frete não envia Access-Control-Allow-Origin: * e registra console.error em -32603', async () => {
  const proibido = await app.fetch(req(mcp, undefined, { Origin: 'https://exemplo.net' }, 'POST'));
  assert.equal(proibido.status, 403);
  assert.equal(proibido.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(proibido.headers.get('Vary'), 'Origin');

  const preflightOk = await app.fetch(req(mcp, undefined, { Origin: contrato }, 'OPTIONS'));
  assert.equal(preflightOk.status, 204);
  assert.equal(preflightOk.headers.get('Access-Control-Allow-Origin'), contrato);
  assert.equal(preflightOk.headers.get('Vary'), 'Origin');

  const semOrigem = await app.fetch(req(mcp, { jsonrpc: '2.0', id: 1, method: 'ping' }));
  assert.equal(semOrigem.status, 200);
  assert.equal(semOrigem.headers.get('Access-Control-Allow-Origin'), null);

  const limitado = await app.fetch(req(mcp, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'CF-Connecting-IP': '192.0.2.11' }), {
    LIMITE: { limit: () => ({ success: false }) },
  });
  assert.equal(limitado.status, 429);
  assert.equal(limitado.headers.get('Access-Control-Allow-Origin'), null);

  const quebrado = criarApp({ carregar: async () => { throw new Error('falha-simulada'); } });
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(args);
  try {
    const res = await quebrado.fetch(req(mcp, {
      jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'consultar_coeficientes_antt', arguments: {} },
    }));
    const corpo = await res.json();
    assert.equal(corpo.error.code, -32603);
  } finally {
    console.error = original;
  }
  assert.equal(logs.length, 1);
});

test('C-06: tools/call rejeita arguments: null e POST /api/v1/frete retorna 405', async () => {
  const nulo = await app.fetch(req(mcp, {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'consultar_coeficientes_antt', arguments: null },
  }));
  const corpoNulo = await nulo.json();
  assert.equal(corpoNulo.result.isError, true);

  const omitido = await app.fetch(req(mcp, {
    jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'consultar_coeficientes_antt' },
  }));
  const corpoOmitido = await omitido.json();
  assert.equal(corpoOmitido.result.isError, undefined);
  assert.equal(corpoOmitido.result.structuredContent.coeficientes.length, 2);

  const postRaiz = await app.fetch(req(rest, {}));
  assert.equal(postRaiz.status, 405);
  assert.equal(postRaiz.headers.get('Allow'), 'GET, OPTIONS');

  const getRaiz = await app.fetch(req(rest));
  assert.equal(getRaiz.status, 302);
});

test('C-07: OpenAPI inclui capital/apelidos em municipio, required completo em /piso e omite 413 em GETs', async () => {
  const spec = await (await app.fetch(req(`${rest}/openapi.json`))).json();
  const schemaMunicipio = spec.paths['/municipios'].get.responses['200'].content['application/json'].schema.properties.resultados.items;
  assert.deepEqual(schemaMunicipio.properties.capital, { type: 'boolean' });
  assert.deepEqual(schemaMunicipio.properties.apelidos, { type: 'array', items: { type: 'string' } });
  assert.ok(schemaMunicipio.required.includes('capital'));
  assert.ok(schemaMunicipio.required.includes('apelidos'));

  const schemaPiso = spec.paths['/piso'].post.responses['200'].content['application/json'].schema;
  assert.ok(schemaPiso.required.includes('pedagio_incluido'));
  assert.ok(schemaPiso.required.includes('versao_dados'));

  assert.equal(Object.hasOwn(spec.paths['/coeficientes'].get.responses, '413'), false);
  assert.equal(Object.hasOwn(spec.paths['/municipios'].get.responses, '413'), false);
  assert.equal(Object.hasOwn(spec.paths['/piso'].post.responses, '413'), true);
  assert.equal(Object.hasOwn(spec.paths['/simular'].post.responses, '413'), true);
});
