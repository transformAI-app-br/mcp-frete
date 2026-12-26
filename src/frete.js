import { ErroEntrada } from './contrato.js';

/** @typedef {import('./tipos.d.ts').EntradaCoeficientes} EntradaCoeficientes */
/** @typedef {import('./tipos.d.ts').EntradaBuscarMunicipio} EntradaBuscarMunicipio */
/** @typedef {import('./tipos.d.ts').EntradaLote} EntradaLote */
/** @typedef {import('./tipos.d.ts').EntradaPiso} EntradaPiso */
/** @typedef {import('./tipos.d.ts').EntradaSimular} EntradaSimular */
/** @typedef {import('./tipos.d.ts').DadosParaCoeficientes} DadosParaCoeficientes */
/** @typedef {import('./tipos.d.ts').DadosParaMunicipio} DadosParaMunicipio */
/** @typedef {import('./tipos.d.ts').DadosParaPiso} DadosParaPiso */
/** @typedef {import('./tipos.d.ts').DadosParaSimular} DadosParaSimular */
/** @typedef {import('./tipos.d.ts').MunicipioRegistro} MunicipioRegistro */
/** @typedef {import('./tipos.d.ts').MunicipioComFonte} MunicipioComFonte */
/** @typedef {import('./tipos.d.ts').ResultadoCoeficientes} ResultadoCoeficientes */
/** @typedef {import('./tipos.d.ts').ResultadoBuscarMunicipio} ResultadoBuscarMunicipio */
/** @typedef {import('./tipos.d.ts').ResultadoLote} ResultadoLote */
/** @typedef {import('./tipos.d.ts').ValoresPiso} ValoresPiso */
/** @typedef {import('./tipos.d.ts').ResultadoPiso} ResultadoPiso */
/** @typedef {import('./tipos.d.ts').RotaResolvida} RotaResolvida */
/** @typedef {import('./tipos.d.ts').ResultadoSimulacao} ResultadoSimulacao */

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const NORMA = 'https://www.gov.br/antt/pt-br/assuntos/cargas/ciot-para-todos-1/perguntas-frequentes/perguntas-e-respostas';
/** @param {string} texto */
const normalizar = (texto) => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
/** @param {number} n */
const emMilesimos = (n) => BigInt(Math.round(n * 1000));
/** @param {number} n */
const emCentavos = (n) => BigInt(Math.round(n * 100));
/** @param {bigint} n */
const emReais = (n) => Number(n) / 100;
/**
 * @param {bigint} n
 * @param {bigint} d
 */
const arredondarDiv = (n, d) => (n + d / 2n) / d;

/**
 * @param {EntradaCoeficientes} entrada
 * @param {DadosParaCoeficientes} d
 * @returns {ResultadoCoeficientes}
 */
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

/**
 * @param {EntradaPiso} entrada
 * @param {DadosParaCoeficientes} d
 * @returns {ValoresPiso}
 */
function valoresPiso({ km, tipo_carga, eixos, retorno_vazio, km_retorno }, d) {
  const fonte = coeficientes({ tipo_carga, eixos }, d);
  const [item] = fonte.coeficientes;
  if (!item) throw new ErroEntrada('A Tabela A não possui coeficiente para este tipo de carga e número de eixos.', 422);
  if (km_retorno !== undefined && !retorno_vazio) throw new ErroEntrada('km_retorno exige retorno_vazio=true.');
  const ccd = BigInt(Math.round(item.ccd * 10000));
  const ida = arredondarDiv(ccd * emMilesimos(km), 100000n) + emCentavos(item.cc);
  const distanciaRetorno = retorno_vazio ? km_retorno ?? km : null;
  const volta = distanciaRetorno !== null ? arredondarDiv(ccd * emMilesimos(distanciaRetorno) * 92n, 10000000n) : 0n;
  return {
    distancia_km: km, tipo_carga, eixos, ccd: item.ccd, cc: item.cc,
    tabela: fonte.tabela, ato: fonte.ato, vigencia: fonte.vigencia, url: fonte.url,
    piso_ida_rs: emReais(ida), piso_antt_rs: emReais(ida + volta),
    retorno_vazio: distanciaRetorno !== null ? { km: distanciaRetorno, valor_rs: emReais(volta), fator_ccd: 0.92, norma: NORMA } : null,
  };
}

/**
 * @param {EntradaLote} entrada
 * @param {number | null} valor
 * @returns {ResultadoLote}
 */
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

/**
 * @param {string} texto
 * @param {string | undefined} uf
 */
function recorte(texto, uf) {
  const nome = normalizar(texto);
  const sufixo = nome.match(/ (\p{L}{2})$/u)?.[1].toUpperCase();
  const explicita = sufixo !== undefined && UFS.has(sufixo) ? sufixo : null;
  const normalUf = uf?.toUpperCase();
  if (normalUf && !UFS.has(normalUf)) throw new ErroEntrada('UF não reconhecida.');
  if (normalUf && explicita && normalUf !== explicita) throw new ErroEntrada('A UF informada diverge da UF no nome.');
  return { termo: explicita ? nome.slice(0, -3) : nome, uf: normalUf ?? explicita };
}

/**
 * @param {string} texto
 * @param {string | undefined} uf
 * @param {DadosParaMunicipio} d
 */
function pesquisa(texto, uf, d) {
  const { termo, uf: sigla } = recorte(texto, uf);
  if (!termo) throw new ErroEntrada('Informe um nome ou código IBGE.');
  const base = d.municipios.municipios.filter((m) => !sigla || m.uf === sigla);
  /** @param {MunicipioRegistro} m */
  const nomeIgual = (m) => normalizar(m.nome) === termo || m.apelidos.includes(termo);
  const exatos = base.filter((m) => m.codigo === termo || nomeIgual(m));
  if (exatos.length || /^[0-9]+$/.test(termo)) return { exatos, achados: exatos };
  return { exatos, achados: base.filter((m) => normalizar(m.nome).includes(termo)) };
}

/**
 * @param {MunicipioRegistro} m
 * @param {Pick<DadosParaMunicipio, 'manifesto'>} d
 * @returns {MunicipioComFonte}
 */
function atribuirOrigem(m, d) {
  return { ...m, fonte: { id: m.fonte, ...(d.manifesto.fontes[m.fonte] ?? {}) } };
}

/**
 * @param {string} texto
 * @param {DadosParaMunicipio} d
 * @param {'origem' | 'destino'} campo
 * @returns {MunicipioRegistro}
 */
function resolver(texto, d, campo) {
  const { exatos, achados } = pesquisa(texto, undefined, d);
  if (exatos.length === 1) return exatos[0];
  const detalhes = achados.slice(0, 15).map(({ codigo, nome, uf }) => ({ codigo, nome, uf }));
  if (detalhes.length) throw new ErroEntrada(`Confirme ${campo} com nome e UF ou o código IBGE.`, 422, detalhes);
  throw new ErroEntrada(`Sede de ${campo} não encontrada.`, 404);
}

/**
 * @param {MunicipioRegistro} a
 * @param {MunicipioRegistro} b
 */
function distanciaGeodesica(a, b) {
  /** @param {number} graus */
  const rad = (graus) => graus * Math.PI / 180;
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const meiaCorda = Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 12742.0176 * Math.asin(Math.min(1, Math.sqrt(meiaCorda)));
}

/**
 * @param {MunicipioRegistro} a
 * @param {MunicipioRegistro} b
 * @param {number} eixos
 * @param {DadosParaSimular} d
 * @returns {RotaResolvida}
 */
function estimar(a, b, eixos, d) {
  const chave = `${a.regiao}:${b.regiao}`;
  const corredor = d.calibracao.por_corredor[chave];
  const grupo = corredor ?? d.calibracao.geral;
  if (typeof grupo?.fator_km !== 'number' || !Number.isFinite(grupo.fator_km) || grupo.fator_km < 1) {
    throw new ErroEntrada('Não há rota exata ou calibração publicada para este par.', 422);
  }
  const geodesica = distanciaGeodesica(a, b);
  const km = Number((geodesica * grupo.fator_km).toFixed(3));
  const tarifa = grupo.pedagio_rs_km_eixo?.[eixos];
  const temTarifa = typeof tarifa === 'number' && Number.isFinite(tarifa) && tarifa >= 0;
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

/**
 * @param {EntradaSimular} entrada
 * @param {DadosParaSimular} d
 * @returns {ResultadoSimulacao}
 */
function simular(entrada, d) {
  const { tipo_carga = 'geral', eixos = 6 } = entrada;
  const a = resolver(entrada.origem, d, 'origem');
  const b = resolver(entrada.destino, d, 'destino');
  if (a.codigo === b.codigo) throw new ErroEntrada('Para trajetos no mesmo município, informe a distância no cálculo de piso.', 422);
  const par = `${a.codigo}:${b.codigo}`;
  const exata = d.rotas.rotas[par];
  const motivo = d.rotas.indisponiveis?.[par] ?? null;
  /** @type {RotaResolvida} */
  const rota = exata ? {
    km: exata.distancia_km,
    pedagio_centavos: exata.pedagio_centavos_por_eixo?.[eixos] ?? null,
    cobertura: exata.cobertura_por_eixo?.[eixos] ?? 'parcial',
    pracas: exata.pracas,
    pendencias: exata.pendencias ?? [],
    calibracao: null,
  } : estimar(a, b, eixos, d);
  const piso = valoresPiso({ km: rota.km, tipo_carga, eixos }, d);
  const pedagioCentavos = rota.pedagio_centavos;
  const subtotal = emReais(emCentavos(piso.piso_antt_rs) + BigInt(pedagioCentavos ?? 0));
  const total = pedagioCentavos !== null && rota.cobertura !== 'parcial' ? subtotal : null;
  return {
    origem: atribuirOrigem(a, d), destino: atribuirOrigem(b, d),
    ...piso,
    metodo_rota: exata ? 'rota_exata' : 'estimativa_calibrada',
    pedagio_rs: pedagioCentavos !== null ? emReais(BigInt(pedagioCentavos)) : null,
    cobertura_pedagio: rota.cobertura,
    pracas: rota.pracas,
    pendencias: motivo ? [...rota.pendencias, 'O cálculo rodoviário deste par ficou indisponível no lote.'] : rota.pendencias,
    motivo_rota_indisponivel: motivo,
    calibracao: rota.calibracao,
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
  /**
   * @param {EntradaBuscarMunicipio} entrada
   * @param {DadosParaMunicipio} d
   * @returns {ResultadoBuscarMunicipio}
   */
  buscar_municipio: ({ texto, uf }, d) => {
    const { achados } = pesquisa(texto, uf, d);
    return { total: achados.length, resultados: achados.slice(0, 30).map((m) => atribuirOrigem(m, d)) };
  },
  /**
   * @param {EntradaPiso} entrada
   * @param {DadosParaPiso} d
   * @returns {ResultadoPiso}
   */
  calcular_piso_antt: (entrada, d) => {
    const piso = valoresPiso(entrada, d);
    return {
      ...piso, pedagio_incluido: false, ...distribuirPeso(entrada, piso.piso_antt_rs),
      versao_dados: d.manifesto.versao,
    };
  },
  simular_frete: simular,
};
