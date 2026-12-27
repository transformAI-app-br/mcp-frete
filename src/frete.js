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
/** @typedef {import('./tipos.d.ts').IndiceMunicipioItem} IndiceMunicipioItem */
/** @typedef {import('./tipos.d.ts').IndiceMunicipios} IndiceMunicipios */
/** @typedef {import('./tipos.d.ts').RotaPublicada} RotaPublicada */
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

/** @type {WeakMap<MunicipioRegistro[], IndiceMunicipios>} */
const indicesMunicipios = new WeakMap();

/**
 * @param {MunicipioRegistro[]} lista
 * @returns {IndiceMunicipios}
 */
function obterIndice(lista) {
  let indice = indicesMunicipios.get(lista);
  if (indice) return indice;
  /** @type {IndiceMunicipioItem[]} */
  const itens = lista.map((m) => {
    const nomeNorm = normalizar(m.nome);
    const apelidosBrutos = Array.isArray(m.apelidos) ? m.apelidos : [];
    const apelidos = Array.from(new Set([nomeNorm, ...apelidosBrutos]));
    const sufixoUf = ` ${m.uf.toLowerCase()}`;
    const nomes = Array.from(new Set([nomeNorm, ...apelidosBrutos.filter((a) => !a.endsWith(sufixoUf))]));
    return { m, apelidos, nomes };
  });
  /** @type {Map<string, MunicipioRegistro[]>} */
  const porTermo = new Map();
  /** @type {Set<string>} */
  const nomesExatos = new Set();
  for (const item of itens) {
    for (const chave of item.apelidos) {
      let grupo = porTermo.get(chave);
      if (!grupo) {
        grupo = [];
        porTermo.set(chave, grupo);
      }
      grupo.push(item.m);
    }
    for (const nome of item.nomes) nomesExatos.add(nome);
  }
  const porCodigo = new Map(lista.map((m) => [m.codigo, m]));
  indice = { itens, porTermo, porCodigo, nomesExatos };
  indicesMunicipios.set(lista, indice);
  return indice;
}

/**
 * @param {string} texto
 * @param {string | undefined} uf
 * @param {Set<string>} [nomesExatos]
 */
function recorte(texto, uf, nomesExatos) {
  const nome = normalizar(texto);
  const normalUf = uf?.toUpperCase() ?? null;
  if (normalUf && !UFS.has(normalUf)) throw new ErroEntrada('UF não reconhecida.');
  if (!nome) return { nome: '', termoSemUf: '', explicita: null, normalUf };
  if (nomesExatos?.has(nome)) {
    return { nome, termoSemUf: nome, explicita: null, normalUf };
  }
  const sufixo = nome.match(/ (\p{L}{2})$/u)?.[1].toUpperCase();
  const explicita = sufixo !== undefined && UFS.has(sufixo) ? sufixo : null;
  return { nome, termoSemUf: explicita ? nome.slice(0, -3) : nome, explicita, normalUf };
}

/**
 * @param {string} texto
 * @param {string | undefined} uf
 * @param {DadosParaMunicipio} d
 */
function pesquisa(texto, uf, d) {
  const indice = obterIndice(d.municipios.municipios);
  const { nome, termoSemUf, explicita, normalUf } = recorte(texto, uf, indice.nomesExatos);
  if (!nome) throw new ErroEntrada('Informe um nome ou código IBGE.');

  /**
   * @param {string} alvo
   * @param {string | null} sigla
   * @returns {MunicipioRegistro[]}
   */
  const exatosPor = (alvo, sigla) => {
    if (/^[0-9]+$/.test(alvo)) {
      const porCod = indice.porCodigo.get(alvo);
      return porCod && (!sigla || porCod.uf === sigla) ? [porCod] : [];
    }
    return (indice.porTermo.get(alvo) ?? []).filter((m) => !sigla || m.uf === sigla);
  };

  /**
   * @param {string} alvo
   * @param {string | null} sigla
   * @returns {MunicipioRegistro[]}
   */
  const parciaisPor = (alvo, sigla) => {
    /** @type {MunicipioRegistro[]} */
    const achados = [];
    for (const item of indice.itens) {
      if ((!sigla || item.m.uf === sigla) && item.apelidos.some((a) => a.includes(alvo))) {
        achados.push(item.m);
      }
    }
    return achados;
  };

  if (normalUf) {
    const exatosCompletos = exatosPor(nome, normalUf);
    if (exatosCompletos.length) return { exatos: exatosCompletos, achados: exatosCompletos };
    if (/^[0-9]+$/.test(nome)) return { exatos: [], achados: [] };
    if (explicita) {
      if (normalUf !== explicita) {
        const parciaisCompletos = parciaisPor(nome, normalUf);
        if (parciaisCompletos.length) return { exatos: [], achados: parciaisCompletos };
        throw new ErroEntrada('A UF informada diverge da UF no nome.');
      }
      if (!termoSemUf) throw new ErroEntrada('Informe um nome ou código IBGE.');
      const exatos = exatosPor(termoSemUf, normalUf);
      if (exatos.length) return { exatos, achados: exatos };
      const parciaisCompletos = parciaisPor(nome, normalUf);
      if (parciaisCompletos.length) return { exatos: [], achados: parciaisCompletos };
      return { exatos: [], achados: parciaisPor(termoSemUf, normalUf) };
    }
    return { exatos: [], achados: parciaisPor(nome, normalUf) };
  }

  const exatosCompletos = exatosPor(nome, null);
  if (exatosCompletos.length || /^[0-9]+$/.test(nome)) return { exatos: exatosCompletos, achados: exatosCompletos };

  if (explicita) {
    if (termoSemUf) {
      const exatosComUf = exatosPor(termoSemUf, explicita);
      if (exatosComUf.length) return { exatos: exatosComUf, achados: exatosComUf };
    }
    const parciaisCompletos = parciaisPor(nome, null);
    if (parciaisCompletos.length) return { exatos: [], achados: parciaisCompletos };
    if (!termoSemUf) throw new ErroEntrada('Informe um nome ou código IBGE.');
    return { exatos: [], achados: parciaisPor(termoSemUf, explicita) };
  }

  return { exatos: [], achados: parciaisPor(nome, null) };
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
    pendencias: ['distancia_estimada_entre_sedes',
      ...(extrapolada ? ['distancia_fora_da_faixa_de_treino'] : []),
      ...(!temTarifa ? ['sem_calibracao_de_pedagio_para_eixos'] : [])],
    calibracao: {
      grupo: corredor ? chave : 'geral', distancia_geodesica_km: Number(geodesica.toFixed(3)),
      fator_km: grupo.fator_km, n: grupo.n, n_teste: grupo.n_teste, erro_relativo_p90: grupo.erro_relativo_p90,
      faixa_km_geodesicos: faixa, extrapolada, n_pedagio_eixo: grupo.n_pedagio_por_eixo?.[eixos] ?? null,
    },
  };
}

/**
 * @param {RotaPublicada} exata
 * @param {number} eixos
 * @returns {string[]}
 */
function filtrarPendenciasRota(exata, eixos) {
  const pendencias = exata.pendencias ?? [];
  if (!pendencias.includes('tarifa_oficial_por_eixo_ausente')) return pendencias;
  const pracas = exata.pracas ?? [];
  const todasComTarifa = pracas.length > 0 && pracas.every((p) => {
    const valor = p.tarifas_centavos_por_eixo?.[eixos];
    return typeof valor === 'number' && Number.isFinite(valor);
  });
  return todasComTarifa ? pendencias.filter((p) => p !== 'tarifa_oficial_por_eixo_ausente') : pendencias;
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
    pendencias: filtrarPendenciasRota(exata, eixos),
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
    pendencias: motivo ? [...rota.pendencias, 'rota_indisponivel_no_lote'] : rota.pendencias,
    motivo_rota_indisponivel: motivo,
    calibracao: rota.calibracao,
    distancia_eh_estimativa: !exata,
    total_viagem_rs: total,
    subtotal_conhecido_rs: subtotal,
    total_viagem_eh_estimativa: total === null ? null : (!exata || rota.cobertura === 'estimado'),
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
