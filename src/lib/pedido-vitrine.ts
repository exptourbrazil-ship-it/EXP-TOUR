// Nucleo PURO do pedido da vitrine (exp-tour.com): validacao dos dados do
// comprador e do participante, regra de menor de idade, valor da entrada, token
// de acompanhamento e conferencia do valor pago. Sem rede/DB, para ser testado
// com `node --test` (type-stripping), por isso os imports usam extensao .ts.
//
// Regras de dinheiro (CLAUDE.md): o valor cobrado e SEMPRE calculado no servidor
// a partir do catalogo; o cliente nunca informa preco. O pedido so vira "pago"
// por webhook confirmado do Mercado Pago (conferindo o valor), nunca por tela.
import crypto from "node:crypto";
import { normalizarCpf, validarCpf } from "./cpf.ts";
import { converterParaBRL } from "./cambio.ts";
import { intervalosSobrepoem, periodoOcupado } from "./vitrine-carrinho.ts";

export const VERSAO_TERMOS_VITRINE = "2026-12-v1";

type Obj = Record<string, unknown>;
const ehObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

// ---- Entrada (primeira cobranca do checkout) --------------------------------

export type EntradaDoPrograma = {
  valor: number;
  moeda: string;
  /** Parte da EXP Tour, cobrada UMA vez por reserva (opcional). */
  taxaServico?: number;
  /** Deposito da instituicao, cobrado POR CURSO reservado (opcional). */
  depositoPorCurso?: number;
};

// A primeira cobranca online e a ENTRADA do programa, lida de
// attributes.payment_terms: `entrada.valor` (FISK, Malta) ou a primeira etapa do
// cronograma marcada "no aceite" (UBC: 50% da taxa de servico). Sem entrada
// valida, devolve null e o programa NAO pode ser reservado online (falha
// fechada). O saldo segue pelo fluxo normal de contrato/parcelas.
export function entradaDoPagamento(attributes: unknown): EntradaDoPrograma | null {
  if (!ehObj(attributes) || !ehObj(attributes.payment_terms)) return null;
  const pt = attributes.payment_terms;
  const moeda = typeof pt.moeda === "string" ? pt.moeda.trim().toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(moeda)) return null;

  if (ehObj(pt.entrada)) {
    const v = num(pt.entrada.valor);
    if (v != null && v > 0) {
      const r: EntradaDoPrograma = { valor: round2(v), moeda };
      // Componentes (taxa da EXP Tour + deposito por curso): so valem se somarem a entrada.
      const taxa = num(pt.entrada.taxa_servico);
      const dep = num(pt.entrada.deposito_por_curso);
      if (taxa != null && taxa > 0 && dep != null && dep > 0 && round2(taxa + dep) === r.valor) {
        r.taxaServico = round2(taxa);
        r.depositoPorCurso = round2(dep);
      }
      return r;
    }
  }
  if (Array.isArray(pt.cronograma)) {
    for (const e of pt.cronograma) {
      if (!ehObj(e)) continue;
      const quando = typeof e.quando === "string" ? e.quando.trim().toLowerCase() : "";
      const v = num(e.valor);
      if (quando === "no aceite" && v != null && v > 0) {
        return { valor: Math.round(v * 100) / 100, moeda };
      }
    }
  }
  return null;
}

// BRL a cobrar no Pix: entrada na moeda do programa x VET do dia (que ja embute
// cambio comercial + spread + IOF). Mesma formula da cobranca de parcelas.
export function valorEntradaBRL(entradaMoeda: number, vet: number): number {
  if (!(entradaMoeda > 0) || !(vet > 0)) throw new Error("valor ou cotacao invalidos");
  return converterParaBRL(entradaMoeda, vet);
}

// O pagamento aprovado so conta se o valor pago bate com o que cobramos
// (tolerancia de 1 centavo para arredondamento). Protege contra pagamento
// parcial/diferente marcar o pedido como pago.
export function valorPagoConfere(pagoBRL: unknown, esperadoBRL: number): boolean {
  const pago = num(pagoBRL);
  if (pago == null) return false;
  // Compara em centavos inteiros: subtrair floats pode dar 0,0100000001.
  return Math.abs(Math.round(pago * 100) - Math.round(esperadoBRL * 100)) <= 1;
}

// ---- Opcoes do programa: sessao e acomodacao (cursos on-campus da UBC) ----------

export type SessaoPrograma = {
  codigo: string; // ex.: "s1"
  rotulo: string; // ex.: "Sessão 1"
  inicio: string; // AAAA-MM-DD
  fim: string;
  residenciaInicio: string | null;
  residenciaFim: string | null;
};

export type AcomodacaoCodigo = "residencia" | "sem_residencia";

export type AcomodacaoPrograma = {
  codigo: AcomodacaoCodigo;
  rotulo: string;
  detalhe: string | null;
  /** Valor ADICIONAL na moeda do programa (0 quando nao ha custo extra). */
  valor: number;
};

export type OpcoesPrograma = { sessoes: SessaoPrograma[]; acomodacoes: AcomodacaoPrograma[] };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const txtCurto = (v: unknown, max = 160): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

// Programas com varias sessoes e/ou acomodacao opcional trazem as opcoes em
// attributes.sessoes e attributes.acomodacao. Devolve null quando o programa NAO
// usa opcoes (fluxo normal). Quando o campo `sessoes` existe mas nao tem nenhuma
// sessao valida, devolve `sessoes: []` e quem chama recusa a venda (falha fechada).
export function opcoesDoPrograma(attributes: unknown, moeda: string): OpcoesPrograma | null {
  if (!ehObj(attributes) || !Array.isArray(attributes.sessoes)) return null;

  const sessoes: SessaoPrograma[] = [];
  for (const s of attributes.sessoes) {
    if (!ehObj(s)) continue;
    const codigo = typeof s.codigo === "string" ? s.codigo.trim() : "";
    const inicio = typeof s.inicio === "string" ? s.inicio : "";
    const fim = typeof s.fim === "string" ? s.fim : "";
    if (!/^[a-z0-9-]{1,20}$/.test(codigo) || !ISO.test(inicio) || !ISO.test(fim) || fim < inicio) continue;
    if (sessoes.some((x) => x.codigo === codigo)) continue;
    const rInicio = typeof s.residencia_inicio === "string" && ISO.test(s.residencia_inicio) ? s.residencia_inicio : null;
    const rFim = typeof s.residencia_fim === "string" && ISO.test(s.residencia_fim) ? s.residencia_fim : null;
    sessoes.push({
      codigo,
      rotulo: txtCurto(s.rotulo, 40) ?? codigo,
      inicio,
      fim,
      residenciaInicio: rInicio,
      residenciaFim: rFim,
    });
  }

  const acomodacoes: AcomodacaoPrograma[] = [];
  const ac = ehObj(attributes.acomodacao) ? attributes.acomodacao : null;
  if (ac) {
    const sem = ehObj(ac.sem_residencia) ? ac.sem_residencia : null;
    if (sem) {
      acomodacoes.push({
        codigo: "sem_residencia",
        rotulo: txtCurto(sem.rotulo) ?? "Sem residência",
        detalhe: txtCurto(sem.detalhe, 300),
        valor: 0,
      });
    }
    const res = ehObj(ac.residencia) ? ac.residencia : null;
    if (res) {
      const valor = num(res.valor);
      const moedaRes = typeof res.moeda === "string" ? res.moeda.trim().toUpperCase() : "";
      // Moeda diferente da do programa ou valor invalido: a opcao nao existe
      // (nunca somar moedas diferentes nem vender residencia sem preco).
      if (valor != null && valor > 0 && moedaRes === moeda) {
        acomodacoes.push({
          codigo: "residencia",
          rotulo: txtCurto(res.rotulo) ?? "Residência",
          detalhe: txtCurto(res.detalhe, 300),
          valor: round2(valor),
        });
      }
    }
  }
  return { sessoes, acomodacoes };
}

export type EscolhaOpcoes = {
  sessao: SessaoPrograma;
  acomodacao: AcomodacaoPrograma;
  /** Preco do curso + acomodacao escolhida (na moeda do programa). */
  total: number;
};

// Confere a escolha do cliente contra o catalogo. O cliente so manda os CODIGOS;
// o valor sai do catalogo. Sem acomodacoes configuradas, a escolha e "nenhuma".
export function escolherOpcoes(
  opcoes: OpcoesPrograma,
  sessaoCodigo: unknown,
  acomodacaoCodigo: unknown,
  valorBase: number,
): { ok: true; escolha: EscolhaOpcoes } | { ok: false; erro: "sessao_invalida" | "acomodacao_invalida" } {
  const sessao = opcoes.sessoes.find((s) => s.codigo === sessaoCodigo);
  if (!sessao) return { ok: false, erro: "sessao_invalida" };
  const acomodacao = opcoes.acomodacoes.find((a) => a.codigo === acomodacaoCodigo);
  if (!acomodacao) return { ok: false, erro: "acomodacao_invalida" };
  // Residencia exige as datas de chegada e saida da sessao.
  if (acomodacao.codigo === "residencia" && (!sessao.residenciaInicio || !sessao.residenciaFim)) {
    return { ok: false, erro: "acomodacao_invalida" };
  }
  return { ok: true, escolha: { sessao, acomodacao, total: round2(valorBase + acomodacao.valor) } };
}

// ---- Varios cursos na mesma reserva ------------------------------------------

export const MAX_CURSOS_POR_PEDIDO = 3;

export type ItemEscolhido = {
  slug: string;
  /** Mesma colecao (ex.: "UBC Future Global Leaders 2027") para poder combinar. */
  colecao: string | null;
  entrada: EntradaDoPrograma;
  escolha: EscolhaOpcoes;
};

// Regra de datas compartilhada com a tela (src/lib/vitrine-carrinho.ts).
// Combinacao de cursos numa reserva: 1 a MAX cursos, sem repetir o curso, todos da
// mesma colecao e sem sobreposicao de datas (incluindo a residencia).
export function validarCombinacao(
  itens: ItemEscolhido[],
): { ok: true } | { ok: false; erro: "cursos_invalidos" | "curso_repetido" | "cursos_sobrepostos" } {
  if (itens.length < 1 || itens.length > MAX_CURSOS_POR_PEDIDO) return { ok: false, erro: "cursos_invalidos" };
  if (itens.length === 1) return { ok: true };
  const colecao = itens[0].colecao;
  if (!colecao || itens.some((i) => i.colecao !== colecao)) return { ok: false, erro: "cursos_invalidos" };
  if (new Set(itens.map((i) => i.slug)).size !== itens.length) return { ok: false, erro: "curso_repetido" };
  for (let a = 0; a < itens.length; a++) {
    for (let b = a + 1; b < itens.length; b++) {
      if (intervalosSobrepoem(periodoOcupado(itens[a].escolha.sessao, itens[a].escolha.acomodacao.codigo === "residencia"), periodoOcupado(itens[b].escolha.sessao, itens[b].escolha.acomodacao.codigo === "residencia"))) {
        return { ok: false, erro: "cursos_sobrepostos" };
      }
    }
  }
  return { ok: true };
}

// Entrada da reserva: com 1 curso e a entrada do programa; com varios, a taxa da
// EXP Tour UMA vez + o deposito da instituicao POR CURSO. Mais de um curso exige
// os componentes em todos os itens, na mesma moeda e com os mesmos valores
// (falha fechada: sem isso nao ha como somar com seguranca).
export function calcularEntrada(entradas: EntradaDoPrograma[]): EntradaDoPrograma | null {
  if (entradas.length === 0) return null;
  const [primeira] = entradas;
  if (entradas.length === 1) return primeira;
  const { moeda, taxaServico, depositoPorCurso } = primeira;
  if (taxaServico == null || depositoPorCurso == null) return null;
  const igual = entradas.every(
    (e) => e.moeda === moeda && e.taxaServico === taxaServico && e.depositoPorCurso === depositoPorCurso,
  );
  if (!igual) return null;
  return {
    valor: round2(taxaServico + depositoPorCurso * entradas.length),
    moeda,
    taxaServico,
    depositoPorCurso,
  };
}

// Chave do conteudo do pedido (cursos + sessoes + acomodacoes, em ordem fixa):
// serve para reaproveitar o mesmo Pix num reenvio sem misturar combinacoes.
export function chaveItens(itens: { slug: string; sessao: string; acomodacao: string | null }[]): string {
  return itens
    .map((i) => `${i.slug}|${i.sessao}|${i.acomodacao ?? ""}`)
    .sort()
    .join(";");
}

// Janela de reservas online: attributes.reserva_ate (AAAA-MM-DD, inclusive).
// Sem o campo (ausente ou null), nao ha limite; campo invalido fecha. Depois da data, o programa deixa de aceitar reserva
// pelo site (a equipe revisa e reabre trocando a data no catalogo).
export function reservaAberta(attributes: unknown, hojeISO: string): { aberta: boolean; ate: string | null } {
  if (!ehObj(attributes) || attributes.reserva_ate == null) return { aberta: true, ate: null };
  // Campo presente mas malformado (ex.: "31/01/2027"): FECHA. Um erro de digitacao
  // no catalogo nao pode abrir a venda sem limite.
  if (typeof attributes.reserva_ate !== "string" || !ISO.test(attributes.reserva_ate)) {
    return { aberta: false, ate: null };
  }
  return { aberta: hojeISO <= attributes.reserva_ate, ate: attributes.reserva_ate };
}

// ---- Token de acompanhamento ------------------------------------------------

// Token aleatorio (256 bits) que o comprador recebe no link da confirmacao. So o
// HASH vai para o banco (como os codigos de acesso: nunca credencial em claro).
export function gerarTokenPedido(): { token: string; hash: string } {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, hash: hashTokenPedido(token) };
}

export function hashTokenPedido(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function tokenPedidoPlausivel(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

// ---- Dados do comprador / participante --------------------------------------

export type EntradaPedido = {
  nome?: unknown;
  cpf?: unknown;
  email?: unknown;
  telefone?: unknown;
  /** true quando quem viaja e o proprio comprador. */
  participanteMesmaPessoa?: unknown;
  participanteNome?: unknown;
  participanteNascimento?: unknown; // AAAA-MM-DD
  /** Comprador declara ser o responsavel legal quando o participante e menor. */
  responsavelLegal?: unknown;
  aceite?: unknown;
};

export type DadosPedidoValidos = {
  nome: string;
  cpf: string; // so digitos
  email: string;
  telefone: string; // so digitos
  participanteNome: string;
  participanteNascimento: string; // AAAA-MM-DD
  participanteMesmaPessoa: boolean;
  menor: boolean;
  responsavelLegal: boolean;
};

export type ErroPedido =
  | "nome_invalido"
  | "cpf_invalido"
  | "email_invalido"
  | "telefone_invalido"
  | "participante_invalido"
  | "nascimento_invalido"
  | "idade_minima"
  | "comprador_menor"
  | "responsavel_obrigatorio"
  | "aceite_obrigatorio"
  | "cursos_invalidos"
  | "curso_repetido"
  | "cursos_sobrepostos"
  | "sessao_invalida"
  | "acomodacao_invalida"
  | "reserva_encerrada"
  | "sem_opcoes";

export const MENSAGEM_ERRO_PEDIDO: Record<ErroPedido, string> = {
  nome_invalido: "Informe o nome completo.",
  cpf_invalido: "Informe um CPF válido.",
  email_invalido: "Informe um e-mail válido, como nome@email.com.",
  telefone_invalido: "Informe o telefone com DDD, como (11) 91234-5678.",
  participante_invalido: "Informe o nome completo de quem vai viajar.",
  nascimento_invalido: "Informe a data de nascimento de quem vai viajar, como 15/03/2010.",
  idade_minima: "Quem vai viajar não atinge a idade mínima deste programa.",
  comprador_menor: "A reserva precisa ser feita por um responsável maior de 18 anos.",
  responsavel_obrigatorio: "Confirme que você é o responsável legal pelo menor de idade.",
  aceite_obrigatorio: "É preciso aceitar os termos para reservar.",
  cursos_invalidos: "Não foi possível combinar esses cursos na mesma reserva. Escolha até 3 cursos do mesmo programa.",
  curso_repetido: "Cada curso só pode aparecer uma vez na reserva.",
  cursos_sobrepostos: "Esses cursos têm datas que se sobrepõem. Escolha sessões diferentes para cada curso.",
  sessao_invalida: "Escolha uma das sessões disponíveis do curso.",
  acomodacao_invalida: "Escolha se vai ficar na residência ou não.",
  reserva_encerrada: "As reservas online deste programa foram encerradas. Fale com a nossa equipe.",
  sem_opcoes: "Este programa não está disponível para reserva online agora. Fale com a nossa equipe.",
};

export type ResultadoValidacao =
  | { ok: true; dados: DadosPedidoValidos }
  | { ok: false; erro: ErroPedido; mensagem: string };

const falha = (erro: ErroPedido): ResultadoValidacao => ({ ok: false, erro, mensagem: MENSAGEM_ERRO_PEDIDO[erro] });

const txt = (v: unknown): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

// Nome pessoal: 5 a 120 caracteres, com sobrenome, so letras, espaco, apostrofo,
// ponto e hifen (barra HTML e lixo vindos do formulario publico).
function nomeValido(n: string): boolean {
  return n.length >= 5 && n.length <= 120 && n.includes(" ") && /^[\p{L}][\p{L} '.\-]*$/u.test(n);
}

// Idade completa em anos na data de referencia (AAAA-MM-DD). null se invalida.
export function idadeEm(nascimentoISO: string, refISO: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nascimentoISO);
  const r = /^(\d{4})-(\d{2})-(\d{2})$/.exec(refISO);
  if (!m || !r) return null;
  const [ny, nm, nd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [ry, rm, rd] = [Number(r[1]), Number(r[2]), Number(r[3])];
  const d = new Date(Date.UTC(ny, nm - 1, nd));
  if (d.getUTCFullYear() !== ny || d.getUTCMonth() !== nm - 1 || d.getUTCDate() !== nd) return null;
  let idade = ry - ny;
  if (rm < nm || (rm === nm && rd < nd)) idade -= 1;
  return idade;
}

// Valida e normaliza o pedido. `hojeISO` e a data de hoje em Sao Paulo;
// `idadeMinima` vem do catalogo (attributes.idade_min), quando existir.
// A idade do participante e checada contra o INICIO do programa quando informado.
export function validarPedido(
  entrada: EntradaPedido,
  ctx: { hojeISO: string; idadeMinima?: number | null; inicioProgramaISO?: string | null },
): ResultadoValidacao {
  const nome = txt(entrada.nome);
  if (!nomeValido(nome)) return falha("nome_invalido");

  if (!validarCpf(entrada.cpf)) return falha("cpf_invalido");
  const cpf = normalizarCpf(entrada.cpf);

  const email = txt(entrada.email).toLowerCase();
  if (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return falha("email_invalido");

  let telefone = String(entrada.telefone ?? "").replace(/\D/g, "");
  if (telefone.startsWith("55") && telefone.length > 11) telefone = telefone.slice(2);
  if (telefone.length < 10 || telefone.length > 11) return falha("telefone_invalido");

  const mesma = entrada.participanteMesmaPessoa === true;
  const participanteNome = mesma ? nome : txt(entrada.participanteNome);
  if (!nomeValido(participanteNome)) return falha("participante_invalido");

  const nasc = txt(entrada.participanteNascimento);
  const idadeHoje = idadeEm(nasc, ctx.hojeISO);
  if (idadeHoje == null || idadeHoje < 0 || idadeHoje > 100) return falha("nascimento_invalido");

  const refIdade = ctx.inicioProgramaISO && /^\d{4}-\d{2}-\d{2}$/.test(ctx.inicioProgramaISO) ? ctx.inicioProgramaISO : ctx.hojeISO;
  const idadeNoInicio = idadeEm(nasc, refIdade) ?? idadeHoje;
  if (ctx.idadeMinima != null && idadeNoInicio < ctx.idadeMinima) return falha("idade_minima");

  const menor = idadeHoje < 18;
  if (menor && mesma) return falha("comprador_menor");
  const responsavelLegal = entrada.responsavelLegal === true;
  if (menor && !responsavelLegal) return falha("responsavel_obrigatorio");

  if (entrada.aceite !== true) return falha("aceite_obrigatorio");

  return {
    ok: true,
    dados: {
      nome,
      cpf,
      email,
      telefone,
      participanteNome,
      participanteNascimento: nasc,
      participanteMesmaPessoa: mesma,
      menor,
      responsavelLegal,
    },
  };
}

// ---- Apresentacao -----------------------------------------------------------

export type StatusPedido = "aguardando_pagamento" | "pago" | "expirado" | "cancelado";

export function rotuloStatusPedido(s: StatusPedido): { rotulo: string; proximaAcao: string } {
  switch (s) {
    case "pago":
      return { rotulo: "Pagamento confirmado", proximaAcao: "Nossa equipe entra em contato para os próximos passos da sua reserva." };
    case "expirado":
      return { rotulo: "Pix expirado", proximaAcao: "Gere um novo Pix para garantir a reserva." };
    case "cancelado":
      return { rotulo: "Reserva cancelada", proximaAcao: "Fale com a nossa equipe se precisar de ajuda." };
    default:
      return { rotulo: "Aguardando o pagamento do Pix", proximaAcao: "Pague o Pix até o fim do dia para garantir a reserva." };
  }
}

// Descricao curta que aparece no app do banco do pagador.
export function descricaoPix(nomePrograma: string): string {
  const base = `Reserva ${nomePrograma}`.replace(/\s+/g, " ").trim();
  return base.length > 100 ? `${base.slice(0, 97)}...` : base;
}
