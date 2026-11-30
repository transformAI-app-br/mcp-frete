import { ErroEntrada, ferramentas, lerPesquisa, operacoes, validarEntrada } from './contrato.js';
import { dadosPublicados } from './dados.js';
import { executar } from './frete.js';
import { openapi } from './openapi.js';

const REST = '/api/v1/frete';
const MCP = '/mcp/frete';
const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_CORPO = 16_384;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, MCP-Protocol-Version',
  'X-Content-Type-Options': 'nosniff',
};

function json(corpo, status = 200, headers = {}) {
  return new Response(JSON.stringify(corpo), {
    status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', ...headers },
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

const erroRpc = (id, code, message, data) => json({
  jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) },
});

async function mcp(req, consultar) {
  const origem = req.headers.get('Origin');
  if (origem && origem !== 'https://transformai.app.br') return json({ erro: 'Origin não permitido para MCP.' }, 403);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method === 'GET' && req.headers.get('Accept')?.includes('text/html')) {
    return Response.redirect('https://github.com/transformAI-app-br/mcp-frete', 302);
  }
  if (req.method !== 'POST') return json({ erro: 'Use POST para enviar JSON-RPC.' }, 405, { Allow: 'POST, OPTIONS' });

  let msg;
  try {
    msg = await lerJson(req);
  } catch (erro) {
    if (erro.status === 413) return json({ erro: erro.message }, 413);
    return erroRpc(null, -32700, 'JSON inválido.');
  }
  if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0') return erroRpc(null, -32600, 'Mensagem JSON-RPC inválida.');
  if (msg.method === undefined && (msg.result !== undefined || msg.error !== undefined)) {
    return new Response(null, { status: 202, headers: CORS });
  }
  if (typeof msg.method !== 'string') return erroRpc(msg.id, -32600, 'Método JSON-RPC inválido.');
  if (!Object.hasOwn(msg, 'id')) return new Response(null, { status: 202, headers: CORS });
  if (msg.id !== null && !['number', 'string'].includes(typeof msg.id)) {
    return erroRpc(null, -32600, 'ID JSON-RPC inválido.');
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
      if (!op) return erroRpc(msg.id, -32602, 'Ferramenta desconhecida.');
      try {
        const saida = await consultar(op, msg.params?.arguments ?? {});
        result = { content: [{ type: 'text', text: JSON.stringify(saida) }], structuredContent: saida };
      } catch (erro) {
        if (!(erro instanceof ErroEntrada)) return erroRpc(msg.id, -32603, 'Dados indisponíveis.');
        const texto = JSON.stringify({ erro: erro.message, detalhes: erro.detalhes });
        result = { content: [{ type: 'text', text: texto }], isError: true };
      }
      break;
    }
    default:
      return erroRpc(msg.id, -32601, 'Método não suportado.');
  }
  return json({ jsonrpc: '2.0', id: msg.id, result });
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
          return json({ erro: 'Limite de requisições. Tente novamente em um minuto.' }, 429, { 'Retry-After': '60' });
        }
      }
      const consultar = async (op, v) => executar[op.nome](validarEntrada(v, op), await carregar(env, op.nome));
      if (caminho === MCP) return mcp(req, consultar);
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
      if (caminho === REST && req.method === 'GET') return Response.redirect('https://transformai.app.br/api/#frete', 302);

      const rota = caminho.slice(REST.length);
      const op = operacoes.find((item) => item.rota === rota);
      const metodo = rota === '/openapi.json' ? 'GET' : op?.metodo;
      if (!metodo) return json({ erro: 'Caminho inexistente.' }, 404);
      if (req.method !== metodo) return json({ erro: `Use ${metodo}.` }, 405, { Allow: `${metodo}, OPTIONS` });
      if (!op) return json(openapi, 200, { 'Cache-Control': 'public, max-age=3600' });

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
