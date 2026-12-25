import { ErroEntrada, ferramentas, lerPesquisa, operacoes, validarEntrada } from './contrato.js';
import { dadosPublicados } from './dados.js';
import { executar } from './frete.js';
import { openapi } from './openapi.js';

const REST = '/api/v1/frete';
const MCP = '/mcp/frete';
const ORIGEM_MCP = 'https://transformai.app.br';
const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_CORPO = 16_384;
const HEADERS_BASE = {
  'X-Content-Type-Options': 'nosniff',
};
const CORS_REST = {
  ...HEADERS_BASE,
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept',
};

function corsMcp(origem) {
  const headers = {
    ...HEADERS_BASE,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version',
    Vary: 'Origin',
  };
  return origem === ORIGEM_MCP ? { ...headers, 'Access-Control-Allow-Origin': ORIGEM_MCP } : headers;
}

function json(corpo, status = 200, headers = {}, base = CORS_REST) {
  return new Response(JSON.stringify(corpo), {
    status, headers: { ...base, 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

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

const idRpcValido = (id) => id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
const erroRpc = (id, code, message, data, base = CORS_REST) => json({
  jsonrpc: '2.0', id: idRpcValido(id) ? id : null, error: { code, message, ...(data ? { data } : {}) },
}, 200, {}, base);

async function mcp(req, consultar) {
  const origem = req.headers.get('Origin');
  const headers = corsMcp(origem);
  if (origem && origem !== ORIGEM_MCP) return json({ erro: 'Origin não permitido para MCP.' }, 403, {}, headers);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method === 'GET' && req.headers.get('Accept')?.includes('text/html')) {
    return Response.redirect('https://github.com/transformAI-app-br/mcp-frete', 302);
  }
  if (req.method !== 'POST') return json({ erro: 'Use POST para enviar JSON-RPC.' }, 405, { Allow: 'POST, OPTIONS' }, headers);

  let msg;
  try {
    msg = await lerJson(req);
  } catch (erro) {
    if (erro.status === 413) return json({ erro: erro.message }, 413, {}, headers);
    return erroRpc(null, -32700, 'JSON inválido.', undefined, headers);
  }
  if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0') return erroRpc(null, -32600, 'Mensagem JSON-RPC inválida.', undefined, headers);
  if (msg.method === undefined && (msg.result !== undefined || msg.error !== undefined)) {
    return new Response(null, { status: 202, headers });
  }
  if (typeof msg.method !== 'string') {
    const id = Object.hasOwn(msg, 'id') && idRpcValido(msg.id) ? msg.id : null;
    return erroRpc(id, -32600, 'Método JSON-RPC inválido.', undefined, headers);
  }
  if (!Object.hasOwn(msg, 'id')) return new Response(null, { status: 202, headers });
  if (!idRpcValido(msg.id)) {
    return erroRpc(null, -32600, 'ID JSON-RPC inválido.', undefined, headers);
  }

  let result;
  switch (msg.method) {
    case 'initialize':
      result = {
        protocolVersion: VERSOES.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSOES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'transformai-frete', title: 'Frete Rodoviário | transformAI', version: '0.1.0' },
        instructions: 'Cite o método da rota, a cobertura de pedágios e a vigência do piso. Um subtotal conhecido não é o custo total da viagem.',
      };
      break;
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools: ferramentas };
      break;
    case 'tools/call': {
      const op = operacoes.find(({ nome }) => nome === msg.params?.name);
      if (!op) return erroRpc(msg.id, -32602, 'Ferramenta desconhecida.', undefined, headers);
      try {
        const argumentos = msg.params?.arguments === undefined ? {} : msg.params.arguments;
        const saida = await consultar(op, argumentos);
        result = { content: [{ type: 'text', text: JSON.stringify(saida) }], structuredContent: saida };
      } catch (erro) {
        if (!(erro instanceof ErroEntrada)) {
          console.error('Dados de frete indisponíveis no MCP', erro?.name ?? 'Error');
          return erroRpc(msg.id, -32603, 'Dados indisponíveis.', undefined, headers);
        }
        const texto = JSON.stringify({ erro: erro.message, detalhes: erro.detalhes });
        result = { content: [{ type: 'text', text: texto }], isError: true };
      }
      break;
    }
    default:
      return erroRpc(msg.id, -32601, 'Método não suportado.', undefined, headers);
  }
  return json({ jsonrpc: '2.0', id: msg.id, result }, 200, {}, headers);
}

export function criarApp({ carregar = dadosPublicados } = {}) {
  return {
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
      const consultar = async (op, v) => executar[op.nome](validarEntrada(v, op), await carregar(env, op.nome));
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
        console.error('Dados de frete indisponíveis', erro?.name ?? 'Error');
        return json({ erro: 'Dados indisponíveis. Tente novamente mais tarde.' }, 503);
      }
    },
  };
}

export default criarApp();
