import { ErroEntrada } from './contrato.js';

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const NORMA = 'https://www.gov.br/antt/pt-br/assuntos/cargas/ciot-para-todos-1/perguntas-frequentes/perguntas-e-respostas';
const normalizar = (texto) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const emMilesimos = (n) => BigInt(Math.round(n * 1000));
const emCentavos = (n) => BigInt(Math.round(n * 100));
const emReais = (n) => Number(n) / 100;
const arredondarDiv = (n, d) => (n + d / 2n) / d;

function coeficientes({ tipo_carga, eixos }, d) {
  const { tabela, ato, vigencia, url, tipos, coeficientes: coefs } = d.antt;
  if (tipo_carga && !Object.hasOwn(tipos, tipo_carga)) {
    throw new ErroEntrada('Tipo de carga desconhecido. Consulte a lista de tipos da Tabela A.', 422);
  }
  return {
    tabela, ato, vigencia, url, tipos,
    coeficientes: coefs.filter((item) => (!tipo_carga || item.tipo_carga === tipo_carga) && (eixos == null || item.eixos === eixos)),
  };
}

function valoresPiso({ km, tipo_carga, eixos, retorno_vazio, km_retorno }, d) {
  const fonte = coeficientes({ tipo_carga, eixos }, d);
  const [item] = fonte.coeficientes;
  if (!item) throw new ErroEntrada('A Tabela A não possui coeficiente para este tipo de carga e número de eixos.', 422);
  if (km_retorno !== undefined && !retorno_vazio) throw new ErroEntrada('km_retorno exige retorno_vazio=true.');
  const ccd = BigInt(Math.round(item.ccd * 10000));
  const ida = arredondarDiv(ccd * emMilesimos(km), 100000n) + emCentavos(item.cc);
  const distanciaRetorno = retorno_vazio ? km_retorno ?? km : null;
  const volta = retorno_vazio ? arredondarDiv(ccd * emMilesimos(distanciaRetorno) * 92n, 10000000n) : 0n;
  return {
    distancia_km: km, tipo_carga, eixos, ccd: item.ccd, cc: item.cc,
    tabela: fonte.tabela, ato: fonte.ato, vigencia: fonte.vigencia, url: fonte.url,
    piso_ida_rs: emReais(ida), piso_antt_rs: emReais(ida + volta),
    retorno_vazio: retorno_vazio ? { km: distanciaRetorno, valor_rs: emReais(volta), fator_ccd: 0.92, norma: NORMA } : null,
  };
}

function distribuirPeso({ carga_util_t, toneladas }, valor) {
  if (toneladas !== undefined && carga_util_t === undefined) {
    throw new ErroEntrada('Informe carga_util_t para calcular o número de viagens do lote.');
  }
  if (carga_util_t === undefined) return {};
  if (toneladas === undefined) return {
    carga_util_t,
    custo_por_tonelada_rs: valor === null ? null : emReais(arredondarDiv(emCentavos(valor) * 1000n, emMilesimos(carga_util_t))),
  };
  const capacidade = emMilesimos(carga_util_t);
  const pesoLote = emMilesimos(toneladas);
  const viagens = (pesoLote + capacidade - 1n) / capacidade;
  const custo = valor === null ? null : emCentavos(valor) * viagens;
  if (custo !== null && custo > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ErroEntrada('O valor do lote excede a precisão suportada pela API.', 422);
  }
  return {
    carga_util_t, toneladas, viagens: Number(viagens),
    total_lote_rs: custo === null ? null : emReais(custo),
    custo_por_tonelada_rs: custo === null ? null : emReais(arredondarDiv(custo * 1000n, pesoLote)),
  };
}

function recorte(texto, uf) {
  const nome = normalizar(texto);
  const sufixo = nome.match(/ (\p{L}{2})$/u)?.[1].toUpperCase();
  const explicita = UFS.has(sufixo) ? sufixo : null;
  const normalUf = uf?.toUpperCase() ?? null;
  if (normalUf && !UFS.has(normalUf)) throw new ErroEntrada('UF não reconhecida.');
  return { nome, termoSemUf: explicita ? nome.slice(0, -3) : nome, explicita, normalUf };
}

function pesquisa(texto, uf, d) {
  const { nome, termoSemUf, explicita, normalUf } = recorte(texto, uf);
  if (!nome) throw new ErroEntrada('Informe um nome ou código IBGE.');
  const lista = d.municipios.municipios;
  const nomeIgual = (m, alvo) => m.codigo === alvo || normalizar(m.nome) === alvo || m.apelidos.includes(alvo);
  const contemTermo = (m, alvo) => normalizar(m.nome).includes(alvo) || m.apelidos.some((a) => a.includes(alvo));

  if (normalUf) {
    const baseUf = lista.filter((m) => m.uf === normalUf);
    const exatosCompletos = baseUf.filter((m) => nomeIgual(m, nome));
    if (exatosCompletos.length) return { exatos: exatosCompletos, achados: exatosCompletos };
    if (/^[0-9]+$/.test(nome)) return { exatos: [], achados: [] };
    if (explicita && normalUf !== explicita) {
      const parciaisCompletos = baseUf.filter((m) => contemTermo(m, nome));
      if (parciaisCompletos.length) return { exatos: [], achados: parciaisCompletos };
      throw new ErroEntrada('A UF informada diverge da UF no nome.');
    }
    const termo = explicita ? termoSemUf : nome;
    if (!termo) throw new ErroEntrada('Informe um nome ou código IBGE.');
    const exatos = baseUf.filter((m) => nomeIgual(m, termo));
    if (exatos.length) return { exatos, achados: exatos };
    return { exatos, achados: baseUf.filter((m) => contemTermo(m, termo)) };
  }

  const exatosCompletos = lista.filter((m) => nomeIgual(m, nome));
  if (exatosCompletos.length || /^[0-9]+$/.test(nome)) return { exatos: exatosCompletos, achados: exatosCompletos };

  if (explicita) {
    const baseExplicita = lista.filter((m) => m.uf === explicita);
    if (termoSemUf) {
      const exatosComUf = baseExplicita.filter((m) => nomeIgual(m, termoSemUf));
      if (exatosComUf.length) return { exatos: exatosComUf, achados: exatosComUf };
    }
    const parciaisCompletos = lista.filter((m) => contemTermo(m, nome));
    if (parciaisCompletos.length) return { exatos: [], achados: parciaisCompletos };
    if (!termoSemUf) throw new ErroEntrada('Informe um nome ou código IBGE.');
    return { exatos: [], achados: baseExplicita.filter((m) => contemTermo(m, termoSemUf)) };
  }

  return { exatos: [], achados: lista.filter((m) => contemTermo(m, nome)) };
}

function atribuirOrigem(m, d) {
  return { ...m, fonte: { id: m.fonte, ...d.manifesto.fontes[m.fonte] } };
}

function resolver(texto, d, campo) {
  const { exatos, achados } = pesquisa(texto, undefined, d);
  if (exatos.length === 1) return exatos[0];
  const detalhes = achados.slice(0, 15).map(({ codigo, nome, uf }) => ({ codigo, nome, uf }));
  if (detalhes.length) throw new ErroEntrada(`Confirme ${campo} com nome e UF ou o código IBGE.`, 422, detalhes);
  throw new ErroEntrada(`Sede de ${campo} não encontrada.`, 404);
}

function distanciaGeodesica(a, b) {
  const rad = (graus) => graus * Math.PI / 180;
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const meiaCorda = Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 12742.0176 * Math.asin(Math.min(1, Math.sqrt(meiaCorda)));
}

function estimar(a, b, eixos, d) {
  const chave = `${a.regiao}:${b.regiao}`;
  const corredor = d.calibracao.por_corredor[chave];
  const grupo = corredor ?? d.calibracao.geral;
  if (!Number.isFinite(grupo?.fator_km) || grupo.fator_km < 1) {
    throw new ErroEntrada('Não há rota exata ou calibração publicada para este par.', 422);
  }
  const geodesica = distanciaGeodesica(a, b);
  const km = Number((geodesica * grupo.fator_km).toFixed(3));
  const tarifa = grupo.pedagio_rs_km_eixo?.[eixos];
  const temTarifa = Number.isFinite(tarifa) && tarifa >= 0;
  const faixa = grupo.faixa_km_geodesicos ?? null;
  const extrapolada = faixa !== null && (geodesica < faixa[0] || geodesica > faixa[1]);
  return {
    km,
    pedagio_centavos: temTarifa ? Math.round(tarifa * km * 100) : null,
    cobertura: temTarifa ? 'estimado' : 'parcial',
    pracas: [],
    pendencias: ['Distância estimada entre sedes. Confirme a conexão rodoviária, o itinerário e os pedágios da viagem real.',
      ...(extrapolada ? ['Distância fora da faixa geodésica dos pares de treino.'] : []),
      ...(!temTarifa ? ['Sem calibração de pedágio para este número de eixos.'] : [])],
    calibracao: {
      grupo: corredor ? chave : 'geral', distancia_geodesica_km: Number(geodesica.toFixed(3)),
      fator_km: grupo.fator_km, n: grupo.n, n_teste: grupo.n_teste, erro_relativo_p90: grupo.erro_relativo_p90,
      faixa_km_geodesicos: faixa, extrapolada, n_pedagio_eixo: grupo.n_pedagio_por_eixo?.[eixos] ?? null,
    },
  };
}

function filtrarPendenciasRota(exata, eixos) {
  const pendencias = exata.pendencias ?? [];
  if (!pendencias.includes('tarifa_oficial_por_eixo_ausente')) return pendencias;
  const pracas = exata.pracas ?? [];
  const todasComTarifa = pracas.length > 0 && pracas.every((p) => Number.isFinite(p.tarifas_centavos_por_eixo?.[eixos]));
  return todasComTarifa ? pendencias.filter((p) => p !== 'tarifa_oficial_por_eixo_ausente') : pendencias;
}

function simular(entrada, d) {
  const { tipo_carga = 'geral', eixos = 6 } = entrada;
  const a = resolver(entrada.origem, d, 'origem');
  const b = resolver(entrada.destino, d, 'destino');
  if (a.codigo === b.codigo) throw new ErroEntrada('Para trajetos no mesmo município, informe a distância no cálculo de piso.', 422);
  const par = `${a.codigo}:${b.codigo}`;
  const exata = d.rotas.rotas[par];
  const motivo = d.rotas.indisponiveis?.[par] ?? null;
  const rota = exata ? {
    km: exata.distancia_km,
    pedagio_centavos: exata.pedagio_centavos_por_eixo?.[eixos] ?? null,
    cobertura: exata.cobertura_por_eixo?.[eixos] ?? 'parcial',
    pracas: exata.pracas,
    pendencias: filtrarPendenciasRota(exata, eixos),
  } : estimar(a, b, eixos, d);
  const piso = valoresPiso({ km: rota.km, tipo_carga, eixos }, d);
  const conhecido = rota.pedagio_centavos !== null;
  const subtotal = emReais(emCentavos(piso.piso_antt_rs) + BigInt(rota.pedagio_centavos ?? 0));
  const total = conhecido && rota.cobertura !== 'parcial' ? subtotal : null;
  return {
    origem: atribuirOrigem(a, d), destino: atribuirOrigem(b, d),
    ...piso,
    metodo_rota: exata ? 'rota_exata' : 'estimativa_calibrada',
    pedagio_rs: conhecido ? emReais(BigInt(rota.pedagio_centavos)) : null,
    cobertura_pedagio: rota.cobertura,
    pracas: rota.pracas,
    pendencias: motivo ? [...rota.pendencias, 'O cálculo rodoviário deste par ficou indisponível no lote.'] : rota.pendencias,
    motivo_rota_indisponivel: motivo,
    calibracao: rota.calibracao ?? null,
    total_viagem_rs: total,
    subtotal_conhecido_rs: subtotal,
    total_viagem_eh_estimativa: total !== null && (!exata || rota.cobertura === 'estimado'),
    ...distribuirPeso(entrada, total),
    versao_dados: d.manifesto.versao,
    fontes: d.manifesto.fontes,
  };
}

export const executar = {
  consultar_coeficientes_antt: coeficientes,
  buscar_municipio: ({ texto, uf }, d) => {
    const { achados } = pesquisa(texto, uf, d);
    return { total: achados.length, resultados: achados.slice(0, 30).map((m) => atribuirOrigem(m, d)) };
  },
  calcular_piso_antt: (entrada, d) => {
    const piso = valoresPiso(entrada, d);
    return {
      ...piso, pedagio_incluido: false, ...distribuirPeso(entrada, piso.piso_antt_rs),
      versao_dados: d.manifesto.versao,
    };
  },
  simular_frete: simular,
};
