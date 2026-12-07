// NB: modulo server-only (service role). So deve ser importado por rotas de API,
// paginas de servidor e pelo processamento do webhook.
//
// Mutacoes nomeadas do PEDIDO da vitrine (reserva por Pix da entrada). Padrao do
// handoff: valida -> executa -> grava evento em `events`. O pedido so vira
// "pago" por webhook confirmado (aplicarPagamentoPedidoVitrine), nunca por tela.
// Todo valor e calculado AQUI a partir do catalogo; o cliente so envia dados
// pessoais. Fail-closed: sem entrada, sem preco, sem VET ou produto nao
// `sellable` => nao vende.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { tenantIdAtual } from "@/lib/catalog-service";
import { carregarProgramaVitrine } from "@/lib/vitrine-service";
import { carregarConfigTenant } from "@/lib/tenant-config";
import { recomporVetTenant } from "@/lib/cambio";
import { criarCobrancaPix } from "@/lib/mercadopago";
import { fimDoDiaSaoPauloISO } from "@/lib/cobranca-validade";
import { slugDoTenant } from "@/lib/tenant-slug";
import { formatarPeriodo } from "@/lib/vitrine";
import { enviarAvisoInternoEmail, enviarConfirmacaoReservaVitrineEmail } from "@/lib/email";
import {
  VERSAO_TERMOS_VITRINE,
  descricaoPix,
  entradaDoPagamento,
  escolherOpcoes,
  gerarTokenPedido,
  hashTokenPedido,
  opcoesDoPrograma,
  reservaAberta,
  tokenPedidoPlausivel,
  validarPedido,
  valorEntradaBRL,
  valorPagoConfere,
  type EntradaPedido,
  type StatusPedido,
} from "@/lib/pedido-vitrine";

export class PedidoInvalido extends Error {
  codigo: string;
  constructor(codigo: string, mensagem?: string) {
    super(mensagem || codigo);
    this.name = "PedidoInvalido";
    this.codigo = codigo;
  }
}

function getSupabase(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  );
}

const hojeSP = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

// URL publica do acompanhamento (primeiro host da vitrine). null se nao houver.
export function urlAcompanharPedido(token: string): string | null {
  const host = (process.env.VITRINE_HOSTS ?? "").split(",").map((h) => h.trim()).find(Boolean);
  return host ? `https://${host}/pedido/${token}` : null;
}

// VET do dia para a moeda, recomposta com spread/IOF do tenant (mesma logica do
// gerar-cobranca das parcelas). BRL => 1. Sem cotacao => null (nao vende).
async function vetDoDia(supabase: SupabaseClient, tenantId: string, moeda: string): Promise<number | null> {
  if (moeda === "BRL") return 1;
  const { data: cot } = await supabase
    .from("cotacoes_cambio")
    .select("cotacao_vet, spread, iof, data")
    .eq("moeda", moeda)
    .lte("data", hojeSP())
    .order("data", { ascending: false })
    .limit(1)
    .maybeSingle();
  const fin = (v: unknown): number | null => {
    const n = Number(v);
    return v != null && v !== "" && Number.isFinite(n) ? n : null;
  };
  let vet = fin(cot?.cotacao_vet);
  if (vet == null || vet <= 0) return null;
  // Cotacao velha (cron parado) => nao vende: evitaria cobrar abaixo do mercado.
  const idadeDias = (Date.now() - new Date(`${String(cot?.data).slice(0, 10)}T12:00:00-03:00`).getTime()) / 86400000;
  if (!Number.isFinite(idadeDias) || idadeDias > 4) return null;
  const spreadArm = fin(cot?.spread);
  const iofArm = fin(cot?.iof);
  if (spreadArm != null && iofArm != null) {
    const cfg = await carregarConfigTenant(supabase, tenantId);
    vet = recomporVetTenant(vet, spreadArm, iofArm, cfg.spreadCambio, cfg.iofCambio);
  }
  return vet > 0 ? vet : null;
}

export type PixDoPedido = {
  copiaECola: string | null;
  qrCodeBase64: string | null;
  expiraEm: string | null;
};

export type ResultadoCriarPedido = {
  /** Token do link de acompanhamento (so existe em claro nesta resposta). */
  token: string;
  status: StatusPedido;
  pix: PixDoPedido;
  valorCobradoBRL: number;
  entradaMoeda: number;
  moeda: string;
  programaNome: string;
};

export type EntradaCriarPedido = EntradaPedido & {
  slug: unknown;
  /** Codigos escolhidos pelo cliente (programas com sessoes/acomodacao). O valor vem do catalogo. */
  sessao?: unknown;
  acomodacao?: unknown;
  ip?: string | null;
};

// Cria o pedido e gera o Pix da ENTRADA. A autorizacao e a regra de negocio
// ficam aqui; a rota publica so aplica rate-limit e repassa.
export async function criarPedidoVitrine(entrada: EntradaCriarPedido): Promise<ResultadoCriarPedido> {
  const slug = typeof entrada.slug === "string" ? entrada.slug : "";
  const programa = await carregarProgramaVitrine(slug);
  if (!programa) throw new PedidoInvalido("programa_indisponivel", "Programa não encontrado.");
  if (programa.visibilidade !== "sellable") {
    throw new PedidoInvalido("nao_vendavel", "Este programa ainda não aceita reserva online.");
  }
  const entradaPrograma = entradaDoPagamento(programa.atributos);
  if (!entradaPrograma) throw new PedidoInvalido("sem_entrada", "Este programa não tem entrada definida.");
  if (!programa.preco) throw new PedidoInvalido("sem_preco", "Este programa está sem preço vigente.");
  if (programa.preco.moeda !== entradaPrograma.moeda) {
    throw new PedidoInvalido("moeda_divergente", "Moeda do preço e da entrada divergem.");
  }
  // Janela de reservas online (ex.: ate 31/01/2027): fora dela, nao vende.
  if (!reservaAberta(programa.atributos, hojeSP()).aberta) {
    throw new PedidoInvalido("reserva_encerrada");
  }
  // Sessao e acomodacao: escolhidas por CODIGO e conferidas contra o catalogo.
  const opcoes = opcoesDoPrograma(programa.atributos, programa.preco.moeda);
  let escolha: ReturnType<typeof escolherOpcoes> | null = null;
  if (opcoes) {
    if (opcoes.sessoes.length === 0 || opcoes.acomodacoes.length === 0) throw new PedidoInvalido("sem_opcoes");
    escolha = escolherOpcoes(opcoes, entrada.sessao, entrada.acomodacao, programa.preco.total);
    if (!escolha.ok) throw new PedidoInvalido(escolha.erro);
  }
  const opcaoEscolhida = escolha && escolha.ok ? escolha.escolha : null;

  const idadeMinima = Number((programa.atributos as { idade_min?: unknown }).idade_min);
  const validado = validarPedido(entrada, {
    hojeISO: hojeSP(),
    idadeMinima: Number.isFinite(idadeMinima) && idadeMinima > 0 ? idadeMinima : null,
    inicioProgramaISO: opcaoEscolhida ? opcaoEscolhida.sessao.inicio : programa.inicio ? programa.inicio.slice(0, 10) : null,
  });
  if (!validado.ok) throw new PedidoInvalido(validado.erro, validado.mensagem);
  const d = validado.dados;

  const supabase = getSupabase();
  const tenantId = await tenantIdAtual(supabase);

  const vet = await vetDoDia(supabase, tenantId, entradaPrograma.moeda);
  if (vet == null) throw new PedidoInvalido("sem_cambio", "Câmbio indisponível agora. Tente em instantes.");
  const valorBRL = valorEntradaBRL(entradaPrograma.valor, vet);
  const agora = new Date();
  const validadeISO = fimDoDiaSaoPauloISO(agora.toISOString());
  const { token, hash } = gerarTokenPedido();

  // Duplo clique / reenvio: se ja ha Pix pendente e valido do MESMO comprador
  // para o MESMO programa e participante, reaproveita (gira so o token do link).
  let consultaPendente = supabase
    .from("pedido_vitrine")
    .select("id, pix_copia_e_cola, pix_qr_base64, pix_expira_em, valor_cobrado_brl, valor_entrada_moeda, moeda")
    .eq("tenant_id", tenantId)
    .eq("produto_id", programa.id)
    .eq("comprador_cpf", d.cpf)
    .eq("comprador_email", d.email)
    .eq("participante_nome", d.participanteNome)
    .eq("participante_nascimento", d.participanteNascimento)
    .eq("status", "aguardando_pagamento")
    .gt("pix_expira_em", agora.toISOString());
  // Mesmo programa mas outra sessao/acomodacao e OUTRO pedido (valor diferente).
  consultaPendente = opcaoEscolhida
    ? consultaPendente.eq("sessao_codigo", opcaoEscolhida.sessao.codigo).eq("acomodacao", opcaoEscolhida.acomodacao.codigo)
    : consultaPendente.is("sessao_codigo", null);
  const { data: pendente } = await consultaPendente.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (pendente?.pix_copia_e_cola) {
    const { error: erroToken } = await supabase
      .from("pedido_vitrine")
      .update({ token_hash: hash, updated_at: agora.toISOString() })
      .eq("id", pendente.id)
      .eq("tenant_id", tenantId);
    if (erroToken) throw new PedidoInvalido("falha_gravar", "Não foi possível registrar a reserva.");
    return {
      token,
      status: "aguardando_pagamento",
      pix: {
        copiaECola: pendente.pix_copia_e_cola,
        qrCodeBase64: pendente.pix_qr_base64,
        expiraEm: pendente.pix_expira_em,
      },
      valorCobradoBRL: Number(pendente.valor_cobrado_brl),
      entradaMoeda: Number(pendente.valor_entrada_moeda),
      moeda: String(pendente.moeda),
      programaNome: programa.nome,
    };
  }

  const { data: criado, error: erroInsert } = await supabase
    .from("pedido_vitrine")
    .insert({
      tenant_id: tenantId,
      token_hash: hash,
      status: "aguardando_pagamento",
      produto_id: programa.id,
      produto_nome: programa.nome,
      moeda: entradaPrograma.moeda,
      valor_total_moeda: opcaoEscolhida ? opcaoEscolhida.total : programa.preco.total,
      sessao_codigo: opcaoEscolhida?.sessao.codigo ?? null,
      sessao_rotulo: opcaoEscolhida?.sessao.rotulo ?? null,
      sessao_inicio: opcaoEscolhida?.sessao.inicio ?? null,
      sessao_fim: opcaoEscolhida?.sessao.fim ?? null,
      acomodacao: opcaoEscolhida?.acomodacao.codigo ?? null,
      valor_acomodacao_moeda: opcaoEscolhida ? opcaoEscolhida.acomodacao.valor : null,
      valor_entrada_moeda: entradaPrograma.valor,
      cotacao_vet: vet,
      valor_cobrado_brl: valorBRL,
      comprador_nome: d.nome,
      comprador_cpf: d.cpf,
      comprador_email: d.email,
      comprador_telefone: d.telefone,
      participante_nome: d.participanteNome,
      participante_nascimento: d.participanteNascimento,
      participante_mesma_pessoa: d.participanteMesmaPessoa,
      participante_menor: d.menor,
      responsavel_legal_declarado: d.responsavelLegal,
      aceite_termos_em: agora.toISOString(),
      aceite_termos_versao: VERSAO_TERMOS_VITRINE,
      aceite_ip: entrada.ip ?? null,
      pix_expira_em: validadeISO,
    })
    .select("id")
    .single();
  if (erroInsert || !criado) throw new PedidoInvalido("falha_gravar", "Não foi possível registrar a reserva.");

  let cobranca;
  try {
    cobranca = await criarCobrancaPix({
      valor: valorBRL,
      descricao: descricaoPix(programa.nome),
      externalReference: `vitrine:${criado.id}`,
      payerEmail: d.email,
      dateOfExpiration: validadeISO,
    });
  } catch {
    // Sem Pix nao ha o que pagar: encerra o pedido para nao ficar orfao. Sem PII no log.
    await supabase
      .from("pedido_vitrine")
      .update({ status: "cancelado", updated_at: new Date().toISOString() })
      .eq("id", criado.id);
    console.error("[pedido-vitrine] falha ao criar cobranca Pix");
    throw new PedidoInvalido("falha_pix", "Não foi possível gerar o Pix agora. Tente novamente.");
  }

  const { error: erroUpdate } = await supabase
    .from("pedido_vitrine")
    .update({
      external_payment_id: cobranca.paymentId,
      pix_copia_e_cola: cobranca.qrCode ?? null,
      pix_qr_base64: cobranca.qrCodeBase64 ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", criado.id);
  if (erroUpdate) {
    // O Pix existe no MP mas nao esta vinculado: o webhook nao acharia o pedido.
    console.error("[pedido-vitrine] falha ao vincular o Pix ao pedido");
    throw new PedidoInvalido("falha_gravar", "Não foi possível registrar a reserva.");
  }

  try {
    await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Criado",
      idempotency_key: `pedido-vitrine:criado:${criado.id}`,
      external_id: cobranca.paymentId,
      payload: { pedido_id: criado.id, produto_id: programa.id, moeda: entradaPrograma.moeda, valor_brl: valorBRL },
      status: "processado",
      processed_at: new Date().toISOString(),
    });
  } catch {
    console.error("[pedido-vitrine] falha ao gravar evento de criacao");
  }

  return {
    token,
    status: "aguardando_pagamento",
    pix: { copiaECola: cobranca.qrCode ?? null, qrCodeBase64: cobranca.qrCodeBase64 ?? null, expiraEm: validadeISO },
    valorCobradoBRL: valorBRL,
    entradaMoeda: entradaPrograma.valor,
    moeda: entradaPrograma.moeda,
    programaNome: programa.nome,
  };
}

// Texto de leitura da sessao e da acomodacao escolhidas (so apresentacao).
function textoSessao(rotulo: unknown, inicio: unknown, fim: unknown): string | null {
  if (typeof rotulo !== "string" || !rotulo) return null;
  const periodo = typeof inicio === "string" ? formatarPeriodo(inicio, typeof fim === "string" ? fim : null) : null;
  return periodo ? `${rotulo}: ${periodo}` : rotulo;
}
function textoAcomodacao(codigo: unknown): string | null {
  if (codigo === "residencia") return "Com residência no campus";
  if (codigo === "sem_residencia") return "Sem residência";
  return null;
}

export type PedidoPublico = {
  status: StatusPedido;
  programaNome: string;
  programaSlug: string | null;
  participanteNome: string;
  moeda: string;
  entradaMoeda: number;
  valorCobradoBRL: number;
  pix: PixDoPedido | null; // so enquanto aguarda e nao expirou
  pagoEm: string | null;
  /** Ex.: "Sessão 1: 5 a 16 de julho de 2027". Null em programas sem sessoes. */
  sessaoTexto: string | null;
  acomodacaoTexto: string | null;
};

// Visao PUBLICA do pedido, por token (nunca por id). Sem CPF, e-mail ou telefone.
// Quem acerta o token (256 bits) ve o proprio pedido; qualquer outra coisa => null.
export async function consultarPedidoPorToken(token: unknown): Promise<PedidoPublico | null> {
  if (!tokenPedidoPlausivel(token)) return null;
  const supabase = getSupabase();
  const tenantId = await tenantIdAtual(supabase);
  const { data: p } = await supabase
    .from("pedido_vitrine")
    .select(
      "status, produto_id, produto_nome, participante_nome, moeda, valor_entrada_moeda, valor_cobrado_brl, pix_copia_e_cola, pix_qr_base64, pix_expira_em, paid_at, sessao_rotulo, sessao_inicio, sessao_fim, acomodacao",
    )
    .eq("tenant_id", tenantId)
    .eq("token_hash", hashTokenPedido(token))
    .maybeSingle();
  if (!p) return null;

  // Slug do programa (para o "gerar novo Pix"); ausente se o produto sumiu.
  const { data: prod } = await supabase
    .from("product")
    .select("internal_code")
    .eq("id", p.produto_id)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  let status = p.status as StatusPedido;
  const vencido = p.pix_expira_em ? new Date(p.pix_expira_em).getTime() < Date.now() : false;
  // Pix vencido sem pagamento confirmado: mostra como expirado. A mudanca no
  // banco nao e feita aqui (leitura); um pagamento tardio ainda e aceito pelo webhook.
  if (status === "aguardando_pagamento" && vencido) status = "expirado";

  return {
    status,
    programaNome: p.produto_nome,
    programaSlug: prod?.internal_code ?? null,
    participanteNome: p.participante_nome,
    moeda: p.moeda,
    entradaMoeda: Number(p.valor_entrada_moeda),
    valorCobradoBRL: Number(p.valor_cobrado_brl),
    pix:
      status === "aguardando_pagamento"
        ? { copiaECola: p.pix_copia_e_cola, qrCodeBase64: p.pix_qr_base64, expiraEm: p.pix_expira_em }
        : null,
    pagoEm: p.paid_at,
    sessaoTexto: textoSessao(p.sessao_rotulo, p.sessao_inicio, p.sessao_fim),
    acomodacaoTexto: textoAcomodacao(p.acomodacao),
  };
}

export type ResultadoPagamentoPedido =
  | { achou: false }
  | { achou: true; resultado: "pago" | "ja_pago" | "valor_divergente" | "cancelado"; pedidoId: string };

// Efeito do webhook sobre o pedido. Chamado por processarPagamentoMercadoPago
// quando o pagamento aprovado NAO pertence a uma parcela. Idempotente: marca
// pago uma unica vez (update condicionado ao status) e so dispara e-mails nessa
// transicao. Confere o valor pago contra o cobrado: divergente NAO vira pago
// (alerta interno, uma vez).
export async function aplicarPagamentoPedidoVitrine(
  supabase: SupabaseClient,
  paymentId: string,
  pagamentoMP: { transaction_amount?: number | string | null; external_reference?: string | null },
): Promise<ResultadoPagamentoPedido> {
  const { data: pedido, error } = await supabase
    .from("pedido_vitrine")
    .select(
      "id, tenant_id, status, produto_nome, moeda, valor_entrada_moeda, valor_cobrado_brl, comprador_nome, comprador_email, comprador_telefone, participante_nome, sessao_rotulo, sessao_inicio, sessao_fim, acomodacao, valor_total_moeda, valor_acomodacao_moeda",
    )
    .eq("external_payment_id", paymentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!pedido) {
    // Pix criado por nos (external_reference "vitrine:<id>") aprovado sem pedido
    // vinculado: dinheiro sem rastro. Registra uma vez e avisa a equipe.
    if (String(pagamentoMP.external_reference ?? "").startsWith("vitrine:")) {
      const { error: evErr } = await supabase.from("events").insert({
        source: "vitrine",
        event_type: "Pedido_Vitrine_Pagamento_Orfao",
        idempotency_key: `pedido-vitrine:orfao:${paymentId}`,
        external_id: paymentId,
        payload: { external_reference: pagamentoMP.external_reference },
        status: "erro",
        erro: "Pagamento aprovado sem pedido vinculado",
      });
      if (!evErr) {
        try {
          await enviarAvisoInternoEmail(
            "Pagamento da vitrine sem pedido vinculado",
            `O pagamento ${paymentId} (${pagamentoMP.external_reference}) foi aprovado, mas nenhum pedido está ligado a ele. Verifique no Mercado Pago e na tabela pedido_vitrine.`,
          );
        } catch {
          /* best-effort */
        }
      }
    }
    return { achou: false };
  }

  if (pedido.status === "cancelado") {
    // Pedido cancelado que recebeu Pix: nao reativa sozinho; a equipe decide
    // entre reembolsar ou reativar.
    const { error: evErr } = await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Pago_Cancelado",
      idempotency_key: `pedido-vitrine:pago-cancelado:${pedido.id}`,
      external_id: paymentId,
      payload: { pedido_id: pedido.id },
      status: "erro",
      erro: "Pagamento recebido em pedido cancelado",
    });
    if (!evErr) {
      try {
        await enviarAvisoInternoEmail(
          "Pagamento recebido em reserva cancelada",
          `O Pix do pedido ${pedido.id} (${pedido.produto_nome}) foi pago, mas o pedido está cancelado. Reembolse no Mercado Pago ou reative o pedido.`,
        );
      } catch {
        /* best-effort */
      }
    }
    return { achou: true, resultado: "cancelado", pedidoId: pedido.id };
  }

  if (pedido.status === "pago") return { achou: true, resultado: "ja_pago", pedidoId: pedido.id };

  if (!valorPagoConfere(pagamentoMP.transaction_amount, Number(pedido.valor_cobrado_brl))) {
    // Evento unico por pedido: o insert falha na reentrega (chave unica) e o
    // alerta nao se repete.
    const { error: evErr } = await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Valor_Divergente",
      idempotency_key: `pedido-vitrine:valor-divergente:${pedido.id}`,
      external_id: paymentId,
      payload: { pedido_id: pedido.id, esperado: pedido.valor_cobrado_brl, pago: pagamentoMP.transaction_amount ?? null },
      status: "erro",
      erro: "Valor pago diverge do valor cobrado do pedido",
    });
    if (!evErr) {
      try {
        await enviarAvisoInternoEmail(
          "Reserva da vitrine com valor divergente",
          `O Pix do pedido ${pedido.id} (${pedido.produto_nome}) foi aprovado com valor diferente do cobrado.\nEsperado: R$ ${pedido.valor_cobrado_brl}. Pago: R$ ${pagamentoMP.transaction_amount ?? "?"}.\nO pedido NÃO foi marcado como pago. Verifique no Mercado Pago.`,
        );
      } catch {
        /* best-effort */
      }
    }
    return { achou: true, resultado: "valor_divergente", pedidoId: pedido.id };
  }

  const agora = new Date().toISOString();
  const { data: atualizados, error: updErr } = await supabase
    .from("pedido_vitrine")
    .update({ status: "pago", paid_at: agora, updated_at: agora })
    .eq("id", pedido.id)
    .neq("status", "pago")
    .select("id");
  if (updErr) throw new Error(updErr.message);
  if (!atualizados || atualizados.length === 0) return { achou: true, resultado: "ja_pago", pedidoId: pedido.id };

  try {
    await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Pago",
      idempotency_key: `pedido-vitrine:pago:${pedido.id}`,
      external_id: paymentId,
      payload: { pedido_id: pedido.id, valor_brl: pedido.valor_cobrado_brl },
      status: "processado",
      processed_at: agora,
    });
  } catch {
    console.error("[pedido-vitrine] falha ao gravar evento de pagamento");
  }

  // E-mails best-effort: o dinheiro ja esta registrado acima.
  try {
    await enviarAvisoInternoEmail(
      `Nova reserva paga: ${pedido.produto_nome}`,
      [
        `Programa: ${pedido.produto_nome}`,
        ...(pedido.sessao_rotulo
          ? [
              `Sessão: ${textoSessao(pedido.sessao_rotulo, pedido.sessao_inicio, pedido.sessao_fim)}`,
              `Acomodação: ${textoAcomodacao(pedido.acomodacao)}`,
              `Total do curso${pedido.acomodacao === "residencia" ? " + residência" : ""}: ${pedido.moeda} ${pedido.valor_total_moeda}`,
            ]
          : []),
        `Participante: ${pedido.participante_nome}`,
        `Comprador: ${pedido.comprador_nome}`,
        `E-mail: ${pedido.comprador_email}`,
        `Telefone: ${pedido.comprador_telefone}`,
        `Entrada: ${pedido.moeda} ${pedido.valor_entrada_moeda} (Pix de R$ ${pedido.valor_cobrado_brl})`,
        `Pedido: ${pedido.id}`,
        "",
        "Próximo passo: entrar em contato, gerar o contrato e provisionar o titular.",
      ].join("\n"),
    );
  } catch {
    console.error("[pedido-vitrine] falha ao enviar aviso interno");
  }
  try {
    const slug = await slugDoTenant(supabase, pedido.tenant_id);
    await enviarConfirmacaoReservaVitrineEmail(
      pedido.comprador_email,
      pedido.comprador_nome,
      {
        programa: pedido.produto_nome,
        sessao: pedido.sessao_rotulo ? textoSessao(pedido.sessao_rotulo, pedido.sessao_inicio, pedido.sessao_fim) : null,
        acomodacao: pedido.sessao_rotulo ? textoAcomodacao(pedido.acomodacao) : null,
        participante: pedido.participante_nome,
        entradaMoeda: Number(pedido.valor_entrada_moeda),
        moeda: pedido.moeda,
        totalBRL: Number(pedido.valor_cobrado_brl),
        dataFormatada: new Intl.DateTimeFormat("pt-BR", {
          timeZone: "America/Sao_Paulo",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(agora)),
      },
      slug,
    );
  } catch {
    console.error("[pedido-vitrine] falha ao enviar confirmacao ao comprador");
  }

  return { achou: true, resultado: "pago", pedidoId: pedido.id };
}
