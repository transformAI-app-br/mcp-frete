export type NomeOperacao =
  | 'consultar_coeficientes_antt'
  | 'buscar_municipio'
  | 'calcular_piso_antt'
  | 'simular_frete';

export type MetodoHttp = 'GET' | 'POST';

export type NomeArtefato = 'antt' | 'municipios' | 'rotas' | 'calibracao';

export type NomeArquivoDados = 'manifesto' | NomeArtefato;

export interface PropriedadeString {
  type: 'string';
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  description?: string;
  default?: string;
}

export interface PropriedadeInteiro {
  type: 'integer';
  minimum: number;
  maximum: number;
  description?: string;
  default?: number;
}

export interface PropriedadeNumero {
  type: 'number';
  exclusiveMinimum?: number;
  minimum?: number;
  maximum: number;
  multipleOf?: number;
  description?: string;
  default?: number;
}

export interface PropriedadeBooleano {
  type: 'boolean';
  description?: string;
  default?: boolean;
}

export type PropriedadeEntrada =
  | PropriedadeString
  | PropriedadeInteiro
  | PropriedadeNumero
  | PropriedadeBooleano;

export interface EsquemaEntrada {
  type: 'object';
  additionalProperties: false;
  properties: Record<string, PropriedadeEntrada>;
  required: readonly string[];
}

export interface OperacaoFrete {
  nome: NomeOperacao;
  rota: string;
  metodo: MetodoHttp;
  descricao: string;
  entrada: EsquemaEntrada;
}

export interface FerramentaMcp {
  name: NomeOperacao;
  description: string;
  inputSchema: EsquemaEntrada;
}

export type EsquemaJson = Record<string, unknown>;

export interface EntradaCoeficientes {
  tipo_carga?: string;
  eixos?: number;
}

export interface EntradaBuscarMunicipio {
  texto: string;
  uf?: string;
}

export interface EntradaLote {
  carga_util_t?: number;
  toneladas?: number;
}

export interface EntradaPiso extends EntradaLote {
  km: number;
  tipo_carga: string;
  eixos: number;
  retorno_vazio?: boolean;
  km_retorno?: number;
}

export interface EntradaSimular extends EntradaLote {
  origem: string;
  destino: string;
  tipo_carga?: string;
  eixos?: number;
}

export interface MapaEntradas {
  consultar_coeficientes_antt: EntradaCoeficientes;
  buscar_municipio: EntradaBuscarMunicipio;
  calcular_piso_antt: EntradaPiso;
  simular_frete: EntradaSimular;
}

export interface FonteManifesto {
  url?: string;
  ato?: string;
  confirmacao?: string;
  data?: string;
  publicacao?: string;
  sha256?: string;
  [chave: string]: unknown;
}

export interface ManifestoDados {
  esquema: number;
  versao: string;
  fixture: boolean;
  parcial?: boolean;
  data_referencia?: string;
  fontes: Record<string, FonteManifesto>;
  arquivos?: Record<string, { bytes: number; sha256: string }>;
  contagens?: Record<string, unknown>;
  metodologia?: Record<string, unknown>;
}

export interface CoeficienteAntt {
  tipo_carga: string;
  nome: string;
  eixos: number;
  ccd: number;
  cc: number;
}

export interface DadosAntt {
  tabela: string;
  ato: string;
  vigencia: string;
  url: string;
  tipos: Record<string, string>;
  coeficientes: CoeficienteAntt[];
}

export interface MunicipioRegistro {
  codigo: string;
  nome: string;
  uf: string;
  regiao: string;
  latitude: number;
  longitude: number;
  apelidos: string[];
  fonte: string;
  capital?: boolean;
}

export interface DadosMunicipios {
  municipios: MunicipioRegistro[];
  excluidos?: unknown[];
}

export type CoberturaPedagio = 'completo' | 'parcial' | 'estimado';

export interface PracaPedagio {
  nome: string;
  rodovia?: string;
  tarifas_centavos_por_eixo?: Record<string, number | null | undefined>;
  [chave: string]: unknown;
}

export interface RotaPublicada {
  distancia_km: number;
  pedagio_centavos_por_eixo?: Record<string, number | null | undefined>;
  cobertura_por_eixo?: Record<string, CoberturaPedagio | undefined>;
  pracas: PracaPedagio[];
  pendencias?: string[];
}

export interface DadosRotas {
  rotas: Record<string, RotaPublicada | undefined>;
  indisponiveis?: Record<string, string | undefined>;
  polos?: Array<{ codigo: string; criterio: string }>;
}

export interface GrupoCalibracao {
  fator_km: number;
  n: number;
  n_teste: number;
  erro_relativo_p90: number;
  pedagio_rs_km_eixo?: Record<string, number | null | undefined>;
  faixa_km_geodesicos?: [number, number] | null;
  n_pedagio_por_eixo?: Record<string, number | null | undefined>;
}

export interface DadosCalibracao {
  geral: GrupoCalibracao;
  por_corredor: Record<string, GrupoCalibracao | undefined>;
}

export interface DadosParaCoeficientes {
  manifesto?: ManifestoDados;
  antt: DadosAntt;
}

export interface DadosParaMunicipio {
  manifesto: ManifestoDados;
  municipios: DadosMunicipios;
}

export interface DadosParaPiso {
  manifesto: ManifestoDados;
  antt: DadosAntt;
}

export interface DadosParaSimular {
  manifesto: ManifestoDados;
  antt: DadosAntt;
  municipios: DadosMunicipios;
  rotas: DadosRotas;
  calibracao: DadosCalibracao;
}

export interface MapaDadosOperacao {
  consultar_coeficientes_antt: DadosParaCoeficientes;
  buscar_municipio: DadosParaMunicipio;
  calcular_piso_antt: DadosParaPiso;
  simular_frete: DadosParaSimular;
}

export type MunicipioComFonte = Omit<MunicipioRegistro, 'fonte'> & {
  fonte: { id: string } & FonteManifesto;
};

export interface DetalheMunicipio {
  codigo: string;
  nome: string;
  uf: string;
}

export interface RetornoVazio {
  km: number;
  valor_rs: number;
  fator_ccd: number;
  norma: string;
}

export interface ResultadoLote {
  carga_util_t?: number;
  toneladas?: number;
  viagens?: number;
  total_lote_rs?: number | null;
  custo_por_tonelada_rs?: number | null;
}

export interface ResultadoCoeficientes {
  tabela: string;
  ato: string;
  vigencia: string;
  url: string;
  tipos: Record<string, string>;
  coeficientes: CoeficienteAntt[];
}

export interface ResultadoBuscarMunicipio {
  total: number;
  resultados: MunicipioComFonte[];
}

export interface ValoresPiso {
  distancia_km: number;
  tipo_carga: string;
  eixos: number;
  ccd: number;
  cc: number;
  tabela: string;
  ato: string;
  vigencia: string;
  url: string;
  piso_ida_rs: number;
  piso_antt_rs: number;
  retorno_vazio: RetornoVazio | null;
}

export interface ResultadoPiso extends ValoresPiso, ResultadoLote {
  pedagio_incluido: false;
  versao_dados: string;
}

export interface CalibracaoResumo {
  grupo: string;
  distancia_geodesica_km: number;
  fator_km: number;
  n: number;
  n_teste: number;
  erro_relativo_p90: number;
  faixa_km_geodesicos: [number, number] | null;
  extrapolada: boolean;
  n_pedagio_eixo: number | null;
}

export interface RotaResolvida {
  km: number;
  pedagio_centavos: number | null;
  cobertura: CoberturaPedagio;
  pracas: PracaPedagio[];
  pendencias: string[];
  calibracao: CalibracaoResumo | null;
}

export interface ResultadoSimulacao extends ValoresPiso, ResultadoLote {
  origem: MunicipioComFonte;
  destino: MunicipioComFonte;
  metodo_rota: 'rota_exata' | 'estimativa_calibrada';
  pedagio_rs: number | null;
  cobertura_pedagio: CoberturaPedagio;
  pracas: PracaPedagio[];
  pendencias: string[];
  motivo_rota_indisponivel: string | null;
  calibracao: CalibracaoResumo | null;
  distancia_eh_estimativa: boolean;
  total_viagem_rs: number | null;
  subtotal_conhecido_rs: number;
  total_viagem_eh_estimativa: boolean | null;
  versao_dados: string;
  fontes: Record<string, FonteManifesto>;
}

export interface MapaResultados {
  consultar_coeficientes_antt: ResultadoCoeficientes;
  buscar_municipio: ResultadoBuscarMunicipio;
  calcular_piso_antt: ResultadoPiso;
  simular_frete: ResultadoSimulacao;
}

export interface BindingDados {
  fetch(input: Request): Promise<Response> | Response;
}

export interface BindingLimite {
  limit(options: { key: string }): Promise<{ success: boolean }> | { success: boolean };
}

export interface EnvFrete {
  DADOS?: BindingDados;
  LIMITE?: BindingLimite;
}

export type CarregadorDados = <K extends NomeOperacao>(
  env: EnvFrete,
  operacao: K,
) => Promise<MapaDadosOperacao[K]>;

export interface OpcoesApp {
  carregar?: CarregadorDados;
}

export interface AppFrete {
  fetch(req: Request, env?: EnvFrete): Promise<Response>;
}

export type IdRpc = string | number | null;

export interface CacheDados {
  publicados: Map<NomeArquivoDados, unknown>;
  emVoo: Map<NomeArquivoDados, Promise<unknown>>;
}

export interface IndiceMunicipioItem {
  m: MunicipioRegistro;
  apelidos: string[];
  nomes: string[];
}

export interface IndiceMunicipios {
  itens: IndiceMunicipioItem[];
  porTermo: Map<string, MunicipioRegistro[]>;
  porCodigo: Map<string, MunicipioRegistro>;
  nomesExatos: Set<string>;
}

export type FuncaoConsultar = (op: OperacaoFrete, valor: unknown) => Promise<unknown>;
