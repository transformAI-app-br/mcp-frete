import { ErroEntrada, ferramentas, lerPesquisa, operacoes, validarEntrada } from './contrato.js';
import { dadosPublicados } from './dados.js';
import { executar } from './frete.js';
import { openapi } from './openapi.js';

/** @typedef {import('./tipos.d.ts').OperacaoFrete} OperacaoFrete */
/** @typedef {import('./tipos.d.ts').EnvFrete} EnvFrete */
/** @typedef {import('./tipos.d.ts').OpcoesApp} OpcoesApp */
/** @typedef {import('./tipos.d.ts').AppFrete} AppFrete */
/** @typedef {import('./tipos.d.ts').IdRpc} IdRpc */
/** @typedef {import('./tipos.d.ts').FuncaoConsultar} FuncaoConsultar */
/** @typedef {import('./tipos.d.ts').EntradaCoeficientes} EntradaCoeficientes */
/** @typedef {import('./tipos.d.ts').EntradaBuscarMunicipio} EntradaBuscarMunicipio */
/** @typedef {import('./tipos.d.ts').EntradaPiso} EntradaPiso */
/** @typedef {import('./tipos.d.ts').EntradaSimular} EntradaSimular */

const REST = '/api/v1/frete';
const MCP = '/mcp/frete';
const ORIGEM_MCP = 'https://transformai.app.br';
const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_CORPO = 16_384;
/** @type {Record<string, string>} */
const HEADERS_BASE = {
  'X-Content-Type-Options': 'nosniff',
};
/** @type {Record<string, string>} */
const CORS_REST = {
  ...HEADERS_BASE,
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

/**
 * @param {string | null} origem
 * @returns {Record<string, string>}
 */
function corsMcp(origem) {
  /** @type {Record<string, string>} */
  const headers = {
    ...HEADERS_BASE,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version',
    Vary: 'Origin',
  };
  return origem === ORIGEM_MCP ? { ...headers, 'Access-Control-Allow-Origin': ORIGEM_MCP } : headers;
}

/**
 * @param {unknown} valor
 * @returns {valor is Record<string, unknown>}
 */
function ehObjeto(valor) {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/**
 * @param {unknown} valor
 * @returns {valor is IdRpc}
 */
function idRpcValido(valor) {
  return valor === null || typeof valor === 'string' || (typeof valor === 'number' && Number.isFinite(valor));
}

/**
 * @param {unknown} corpo
 * @param {number} [status]
 * @param {Record<string, string>} [headers]
 * @param {Record<string, string>} [base]
 * @returns {Response}
 */
function json(corpo, status = 200, headers = {}, base = CORS_REST) {
  return new Response(JSON.stringify(corpo), {
    status, headers: { ...base, 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

/**
 * @param {Request} req
 * @returns {Promise<unknown>}
 */
async function lerJson(req) {
  const leitor = req.body?.getReader();
  if (!leitor) throw new ErroEntrada('Envie um objeto JSON.');
  const decoder = new TextDecoder();
  let texto = '';
  let bytes = 0;
  try {
    for (let trecho = await leitor.read(); !trecho.done; trecho = await leitor.read()) {
      bytes += trecho.value.byteLength;
      if (bytes > MAX_CORPO) {
        await leitor.cancel();
        throw new ErroEntrada('Corpo excede 16 KiB.', 413);
      }
      texto += decoder.decode(trecho.value, { stream: true });
    }
    return JSON.parse(texto + decoder.decode());
  } catch (erro) {
    if (erro instanceof ErroEntrada) throw erro;
    throw new ErroEntrada('JSON inválido.');
  } finally {
    leitor.releaseLock();
  }
}

/**
 * @param {unknown} id
 * @param {number} code
 * @param {string} message
 * @param {unknown} [data]
 * @param {Record<string, string>} [base]
 * @returns {Response}
 */
const erroRpc = (id, code, message, data = undefined, base = CORS_REST) => json({
  jsonrpc: '2.0', id: idRpcValido(id) ? id : null, error: { code, message, ...(data ? { data } : {}) },
}, 200, {}, base);

/**
 * @param {Request} req
 * @param {FuncaoConsultar} consultar
 * @returns {Promise<Response>}
 */
async function mcp(req, consultar) {
  const origem = req.headers.get('Origin');
  const headers = corsMcp(origem);
  if (origem && origem !== ORIGEM_MCP) return json({ erro: 'Origin não permitido para MCP.' }, 403, {}, headers);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method === 'GET' && req.headers.get('Accept')?.includes('text/html')) {
    return Response.redirect('https://github.com/transformAI-app-br/mcp-frete', 302);
  }
  if (req.method !== 'POST') return json({ erro: 'Use POST para enviar JSON-RPC.' }, 405, { Allow: 'POST, OPTIONS' }, headers);

  /** @type {unknown} */
  let msg;
  try {
    msg = await lerJson(req);
  } catch (erro) {
    if (erro instanceof ErroEntrada && erro.status === 413) return json({ erro: erro.message }, 413, {}, headers);
    return erroRpc(null, -32700, 'JSON inválido.', undefined, headers);
  }
  if (!ehObjeto(msg) || msg.jsonrpc !== '2.0') return erroRpc(null, -32600, 'Mensagem JSON-RPC inválida.', undefined, headers);
  if (msg.method === undefined && (msg.result !== undefined || msg.error !== undefined)) {
    return new Response(null, { status: 202, headers });
  }
  const temId = Object.hasOwn(msg, 'id');
  if (temId && !idRpcValido(msg.id)) {
    return erroRpc(null, -32600, 'ID JSON-RPC inválido.', undefined, headers);
  }
  /** @type {IdRpc | undefined} */
  const id = temId ? /** @type {IdRpc} */ (msg.id) : undefined;
  if (typeof msg.method !== 'string') return erroRpc(id, -32600, 'Método JSON-RPC inválido.', undefined, headers);
  if (!temId) return new Response(null, { status: 202, headers });

  const params = ehObjeto(msg.params) ? msg.params : undefined;
  /** @type {unknown} */
  let result;
  switch (msg.method) {
    case 'initialize': {
      const versao = typeof params?.protocolVersion === 'string' && VERSOES.includes(params.protocolVersion)
        ? params.protocolVersion : VERSOES[0];
      result = {
        protocolVersion: versao,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'transformai-frete', title: 'Frete Rodoviário | transformAI', version: '0.1.0' },
        instructions: 'Cite o método da rota, a cobertura de pedágios e a vigência do piso. Um subtotal conhecido não é o custo total da viagem.',
      };
      break;
    }
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools: ferramentas };
      break;
    case 'tools/call': {
      const op = operacoes.find(({ nome }) => nome === params?.name);
      if (!op) return erroRpc(id, -32602, 'Ferramenta desconhecida.', undefined, headers);
      try {
        const argumentos = params?.arguments === undefined ? {} : params.arguments;
        const saida = await consultar(op, argumentos);
        result = { content: [{ type: 'text', text: JSON.stringify(saida) }], structuredContent: saida };
      } catch (erro) {
        if (!(erro instanceof ErroEntrada)) {
          console.error('Dados de frete indisponíveis no MCP', erro instanceof Error ? erro.name : 'Error');
          return erroRpc(id, -32603, 'Dados indisponíveis.', undefined, headers);
        }
        const texto = JSON.stringify({ erro: erro.message, detalhes: erro.detalhes });
        result = { content: [{ type: 'text', text: texto }], isError: true };
      }
      break;
    }
    default:
      return erroRpc(id, -32601, 'Método não suportado.', undefined, headers);
  }
  return json({ jsonrpc: '2.0', id, result }, 200, {}, headers);
}

/**
 * @param {OperacaoFrete} op
 * @param {Record<string, unknown>} entrada
 * @param {EnvFrete} env
 * @param {import('./tipos.d.ts').CarregadorDados} carregar
 * @returns {Promise<unknown>}
 */
async function despacharOperacao(op, entrada, env, carregar) {
  switch (op.nome) {
    case 'consultar_coeficientes_antt':
      return executar.consultar_coeficientes_antt(
        /** @type {EntradaCoeficientes} */ (entrada),
        await carregar(env, 'consultar_coeficientes_antt'),
      );
    case 'buscar_municipio':
      return executar.buscar_municipio(
        /** @type {EntradaBuscarMunicipio} */ (/** @type {unknown} */ (entrada)),
        await carregar(env, 'buscar_municipio'),
      );
    case 'calcular_piso_antt':
      return executar.calcular_piso_antt(
        /** @type {EntradaPiso} */ (/** @type {unknown} */ (entrada)),
        await carregar(env, 'calcular_piso_antt'),
      );
    case 'simular_frete':
      return executar.simular_frete(
        /** @type {EntradaSimular} */ (/** @type {unknown} */ (entrada)),
        await carregar(env, 'simular_frete'),
      );
  }
}

/**
 * @param {OpcoesApp} [opcoes]
 * @returns {AppFrete}
 */
export function criarApp({ carregar = dadosPublicados } = {}) {
  return {
    /**
     * @param {Request} req
     * @param {EnvFrete} [env]
     * @returns {Promise<Response>}
     */
    async fetch(req, env = {}) {
      const url = new URL(req.url);
      const caminho = url.pathname.replace(/\/$/, '');
      if (caminho !== MCP && caminho !== REST && !caminho.startsWith(`${REST}/`)) {
        return json({ erro: 'Caminho inexistente.' }, 404);
      }

      if (req.method !== 'OPTIONS' && env.LIMITE) {
        const chave = req.headers.get('CF-Connecting-IP') ?? 'sem-ip';
        if (!(await env.LIMITE.limit({ key: chave })).success) {
          const base = caminho === MCP ? corsMcp(req.headers.get('Origin')) : CORS_REST;
          return json({ erro: 'Limite de requisições. Tente novamente em um minuto.' }, 429, { 'Retry-After': '60' }, base);
        }
      }
      /** @type {FuncaoConsultar} */
      const consultar = async (op, v) => despacharOperacao(op, validarEntrada(v, op), env, carregar);
      if (caminho === MCP) return mcp(req, consultar);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_REST });
      if (caminho === REST) {
        if (req.method === 'GET') return Response.redirect('https://transformai.app.br/api/#frete', 302);
        return json({ erro: 'Use GET.' }, 405, { Allow: 'GET, OPTIONS' });
      }

      const rota = caminho.slice(REST.length);
      const op = operacoes.find((item) => item.rota === rota);
      const metodo = rota === '/openapi.json' ? 'GET' : op?.metodo;
      if (!metodo) return json({ erro: 'Caminho inexistente.' }, 404);
      if (req.method !== metodo) return json({ erro: `Use ${metodo}.` }, 405, { Allow: `${metodo}, OPTIONS` });
      if (!op) return json(openapi, 200, { 'Cache-Control': 'private, no-cache' });

      try {
        const entrada = metodo === 'GET' ? lerPesquisa(url, op) : await lerJson(req);
        return json(await consultar(op, entrada));
      } catch (erro) {
        if (erro instanceof ErroEntrada) return json({ erro: erro.message, detalhes: erro.detalhes }, erro.status);
        console.error('Dados de frete indisponíveis', erro instanceof Error ? erro.name : 'Error');
        return json({ erro: 'Dados indisponíveis. Tente novamente mais tarde.' }, 503);
      }
    },
  };
}

export default criarApp();
