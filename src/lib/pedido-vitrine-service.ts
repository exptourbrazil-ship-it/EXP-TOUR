// NB: modulo server-only (service role). So deve ser importado por rotas de API,
// paginas de servidor e pelo processamento do webhook.
//
// Mutacoes nomeadas do PEDIDO da vitrine (reserva por Pix da entrada). Padrao do
// handoff: valida -> executa -> grava evento em `events`. O pedido so vira
// "pago" por webhook confirmado (aplicarPagamentoPedidoVitrine), nunca por tela.
// Todo valor e calculado AQUI a partir do catalogo; o cliente so envia dados
// pessoais. Fail-closed: sem entrada, sem preco, sem VET ou produto nao
// `sellable` => nao vende.
import { montarPlanoCompra, totalDoContrato } from "@/lib/plano-vitrine";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { tenantIdDaVitrine } from "@/lib/catalog-service";
import { carregarProgramaVitrine } from "@/lib/vitrine-service";
import { carregarConfigTenant } from "@/lib/tenant-config";
import { recomporVetTenant } from "@/lib/cambio";
import { criarCobrancaPix } from "@/lib/mercadopago";
import { fimDoDiaSaoPauloISO } from "@/lib/cobranca-validade";
import { slugDoTenant } from "@/lib/tenant-slug";
import { colecaoDoPrograma, formatarPeriodo } from "@/lib/vitrine";
import { enviarAvisoInternoEmail, enviarConfirmacaoReservaVitrineEmail } from "@/lib/email";
import {
  VERSAO_TERMOS_VITRINE,
  MAX_CURSOS_POR_PEDIDO,
  calcularEntrada,
  chaveItens,
  descricaoPix,
  entradaDoPagamento,
  escolherOpcoes,
  gerarTokenPedido,
  hashTokenPedido,
  opcoesDoPrograma,
  reservaAberta,
  tokenPedidoPlausivel,
  validarCombinacao,
  validarPedido,
  valorEntradaBRL,
  valorPagoConfere,
  type EntradaDoPrograma,
  type EntradaPedido,
  type EscolhaOpcoes,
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

/** Um curso da reserva: o cliente so manda CODIGOS; o valor sai do catalogo. */
export type ItemCriarPedido = { slug: unknown; sessao?: unknown; acomodacao?: unknown };

export type EntradaCriarPedido = EntradaPedido & {
  /** 1 a MAX_CURSOS_POR_PEDIDO itens (varios cursos so se nao se sobrepoem). */
  itens: ItemCriarPedido[];
  ip?: string | null;
};

type ItemResolvido = {
  programa: NonNullable<Awaited<ReturnType<typeof carregarProgramaVitrine>>>;
  entrada: EntradaDoPrograma;
  escolha: EscolhaOpcoes | null;
};

// Carrega um item e aplica as regras de venda do catalogo (vendavel, entrada,
// preco, janela de reservas, sessao e acomodacao). Falha fechada em tudo.
async function resolverItem(item: ItemCriarPedido): Promise<ItemResolvido> {
  const slug = typeof item.slug === "string" ? item.slug : "";
  const programa = await carregarProgramaVitrine(slug);
  if (!programa) throw new PedidoInvalido("programa_indisponivel", "Programa não encontrado.");
  if (programa.visibilidade !== "sellable") {
    throw new PedidoInvalido("nao_vendavel", "Este programa ainda não aceita reserva online.");
  }
  const entrada = entradaDoPagamento(programa.atributos);
  if (!entrada) throw new PedidoInvalido("sem_entrada", "Este programa não tem entrada definida.");
  if (!programa.preco) throw new PedidoInvalido("sem_preco", "Este programa está sem preço vigente.");
  if (programa.preco.moeda !== entrada.moeda) {
    throw new PedidoInvalido("moeda_divergente", "Moeda do preço e da entrada divergem.");
  }
  // Janela de reservas online (ex.: ate 31/01/2027): fora dela, nao vende.
  if (!reservaAberta(programa.atributos, hojeSP()).aberta) throw new PedidoInvalido("reserva_encerrada");

  const opcoes = opcoesDoPrograma(programa.atributos, programa.preco.moeda);
  if (!opcoes) return { programa, entrada, escolha: null };
  if (opcoes.sessoes.length === 0 || opcoes.acomodacoes.length === 0) throw new PedidoInvalido("sem_opcoes");
  const r = escolherOpcoes(opcoes, item.sessao, item.acomodacao, programa.preco.total);
  if (!r.ok) throw new PedidoInvalido(r.erro);
  return { programa, entrada, escolha: r.escolha };
}

// Cria o pedido e gera o Pix da ENTRADA (taxa da EXP Tour uma vez + deposito por
// curso, quando ha varios). A autorizacao e a regra de negocio ficam aqui; a rota
// publica so aplica rate-limit e repassa.
export async function criarPedidoVitrine(entrada: EntradaCriarPedido): Promise<ResultadoCriarPedido> {
  const bruto = Array.isArray(entrada.itens) ? entrada.itens : [];
  if (bruto.length < 1 || bruto.length > MAX_CURSOS_POR_PEDIDO) throw new PedidoInvalido("cursos_invalidos");
  const itens: ItemResolvido[] = [];
  for (const b of bruto) itens.push(await resolverItem(b && typeof b === "object" ? b : { slug: null }));

  // Varios cursos: todos com sessao/acomodacao, da mesma colecao e sem sobreposicao.
  if (itens.length > 1) {
    if (itens.some((i) => i.escolha == null)) throw new PedidoInvalido("cursos_invalidos");
    const comb = validarCombinacao(
      itens.map((i) => ({
        slug: i.programa.slug,
        colecao: colecaoDoPrograma(i.programa.atributos)?.titulo ?? null,
        entrada: i.entrada,
        escolha: i.escolha!,
      })),
    );
    if (!comb.ok) throw new PedidoInvalido(comb.erro);
  }

  const entradaTotal = calcularEntrada(itens.map((i) => i.entrada));
  if (!entradaTotal) throw new PedidoInvalido("sem_entrada", "Este programa não tem entrada definida.");

  // Idade: a minima mais exigente, conferida no INICIO da primeira sessao escolhida.
  const minimas = itens.map((i) => Number((i.programa.atributos as { idade_min?: unknown }).idade_min)).filter((n) => Number.isFinite(n) && n > 0);
  const inicios = itens
    .map((i) => i.escolha?.sessao.inicio ?? (i.programa.inicio ? i.programa.inicio.slice(0, 10) : null))
    .filter((x): x is string => x != null)
    .sort();
  const validado = validarPedido(entrada, {
    hojeISO: hojeSP(),
    idadeMinima: minimas.length > 0 ? Math.max(...minimas) : null,
    inicioProgramaISO: inicios[0] ?? null,
  });
  if (!validado.ok) throw new PedidoInvalido(validado.erro, validado.mensagem);
  const d = validado.dados;

  const supabase = getSupabase();
  const tenantId = await tenantIdDaVitrine(supabase);

  const vet = await vetDoDia(supabase, tenantId, entradaTotal.moeda);
  if (vet == null) throw new PedidoInvalido("sem_cambio", "Câmbio indisponível agora. Tente em instantes.");
  const valorBRL = valorEntradaBRL(entradaTotal.valor, vet);
  const agora = new Date();
  const validadeISO = fimDoDiaSaoPauloISO(agora.toISOString());
  const { token, hash } = gerarTokenPedido();

  const nomePedido = itens.length === 1 ? itens[0].programa.nome : `${itens[0].programa.nome} + ${itens.length - 1} curso${itens.length > 2 ? "s" : ""}`;
  const chave = chaveItens(
    itens.map((i) => ({ slug: i.programa.slug, sessao: i.escolha?.sessao.codigo ?? "", acomodacao: i.escolha?.acomodacao.codigo ?? null })),
  );
  const totalMoeda = itens.reduce((s, i) => s + (i.escolha ? i.escolha.total : i.programa.preco!.total), 0);

  // Duplo clique / reenvio: se ja ha Pix pendente e valido do MESMO comprador
  // para os MESMOS cursos/sessoes/acomodacoes e participante, reaproveita (gira so o token).
  const { data: pendente } = await supabase
    .from("pedido_vitrine")
    .select("id, pix_copia_e_cola, pix_qr_base64, pix_expira_em, valor_cobrado_brl, valor_entrada_moeda, moeda")
    .eq("tenant_id", tenantId)
    .eq("chave_itens", chave)
    .eq("comprador_cpf", d.cpf)
    .eq("comprador_email", d.email)
    .eq("comprador_nome", d.nome)
    .eq("comprador_telefone", d.telefone)
    .eq("participante_nome", d.participanteNome)
    .eq("participante_nascimento", d.participanteNascimento)
    .eq("status", "aguardando_pagamento")
    .gt("pix_expira_em", agora.toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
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
      programaNome: nomePedido,
    };
  }

  const { data: criado, error: erroInsert } = await supabase
    .from("pedido_vitrine")
    .insert({
      tenant_id: tenantId,
      token_hash: hash,
      status: "aguardando_pagamento",
      produto_id: itens[0].programa.id,
      produto_nome: nomePedido,
      chave_itens: chave,
      moeda: entradaTotal.moeda,
      valor_total_moeda: Math.round(totalMoeda * 100) / 100,
      valor_entrada_moeda: entradaTotal.valor,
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

  // Itens do pedido (um por curso). Sem eles o pedido nao tem o que reservar: encerra.
  const { error: erroItens } = await supabase.from("pedido_vitrine_item").insert(
    itens.map((i, ordem) => ({
      pedido_id: criado.id,
      tenant_id: tenantId,
      ordem,
      produto_id: i.programa.id,
      produto_nome: i.programa.nome,
      sessao_codigo: i.escolha?.sessao.codigo ?? null,
      sessao_rotulo: i.escolha?.sessao.rotulo ?? null,
      sessao_inicio: i.escolha?.sessao.inicio ?? null,
      sessao_fim: i.escolha?.sessao.fim ?? null,
      acomodacao: i.escolha?.acomodacao.codigo ?? null,
      valor_curso_moeda: i.programa.preco!.total,
      valor_acomodacao_moeda: i.escolha ? i.escolha.acomodacao.valor : null,
    })),
  );
  if (erroItens) {
    const { error: erroCancelar } = await supabase
      .from("pedido_vitrine")
      .update({ status: "cancelado", updated_at: new Date().toISOString() })
      .eq("id", criado.id);
    console.error("[pedido-vitrine] falha ao gravar os itens do pedido", erroCancelar ? "(e ao cancelar o pedido)" : "");
    throw new PedidoInvalido("falha_gravar", "Não foi possível registrar a reserva.");
  }

  // Termos congelados na compra, usados para gerar as parcelas apos o Pix. Em
  // update separado: se as colunas ainda nao existirem, a venda nao para.
  const contrato = totalDoContrato(
    itens.map((i) => ({ valor: i.escolha ? i.escolha.total : i.programa.preco!.total, attributes: i.programa.atributos })),
  );
  if (contrato && inicios[0]) {
    const cfg = entradaTotal.moeda === "BRL" ? null : await carregarConfigTenant(supabase, tenantId);
    const { error } = await supabase
      .from("pedido_vitrine")
      .update({ total_contrato_moeda: contrato.total, data_inicio: inicios[0], quitacao_ate: contrato.quitacaoAte, spread_aplicado: cfg?.spreadCambio ?? null, iof_aplicado: cfg?.iofCambio ?? null })
      .eq("id", criado.id);
    if (error) console.error("[pedido-vitrine] falha ao gravar os termos do contrato");
  }

  let cobranca;
  try {
    cobranca = await criarCobrancaPix({
      valor: valorBRL,
      descricao: descricaoPix(nomePedido),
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

  const { error: evErr } = await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Criado",
      idempotency_key: `pedido-vitrine:criado:${criado.id}`,
      external_id: cobranca.paymentId,
      payload: { pedido_id: criado.id, produtos: itens.map((i) => i.programa.id), moeda: entradaTotal.moeda, valor_brl: valorBRL },
      status: "processado",
      processed_at: new Date().toISOString(),
    });
  if (evErr) console.error("[pedido-vitrine] falha ao gravar evento");

  return {
    token,
    status: "aguardando_pagamento",
    pix: { copiaECola: cobranca.qrCode ?? null, qrCodeBase64: cobranca.qrCodeBase64 ?? null, expiraEm: validadeISO },
    valorCobradoBRL: valorBRL,
    entradaMoeda: entradaTotal.valor,
    moeda: entradaTotal.moeda,
    programaNome: nomePedido,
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

export type CursoDoPedido = { nome: string; sessaoTexto: string | null; acomodacaoTexto: string | null };

// Cursos do pedido, em ordem, ja em texto de leitura. Pedidos antigos (sem itens)
// devolvem lista vazia.
async function cursosDoPedido(supabase: SupabaseClient, pedidoId: string, tenantId: string): Promise<CursoDoPedido[]> {
  const { data } = await supabase
    .from("pedido_vitrine_item")
    .select("ordem, produto_nome, sessao_rotulo, sessao_inicio, sessao_fim, acomodacao")
    .eq("pedido_id", pedidoId)
    .eq("tenant_id", tenantId)
    .order("ordem", { ascending: true });
  return (data ?? []).map((i) => ({
    nome: String(i.produto_nome),
    sessaoTexto: textoSessao(i.sessao_rotulo, i.sessao_inicio, i.sessao_fim),
    acomodacaoTexto: textoAcomodacao(i.acomodacao),
  }));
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
  /** Cursos da reserva com sessao e acomodacao (vazio em programas sem sessoes). */
  cursos: CursoDoPedido[];
  /** Endereco da Area do Cliente, quando a conta do comprador ja foi criada. */
  areaClienteUrl: string | null;
};

async function urlAreaCliente(supabase: SupabaseClient, pedidoId: string): Promise<string | null> {
  const url = (process.env.PORTAL_CLIENTE_URL ?? "").trim();
  if (!url) return null;
  // Consulta separada: antes da migration a coluna nao existe e o botao so nao aparece.
  const { data } = await supabase.from("pedido_vitrine").select("contrato_id").eq("id", pedidoId).maybeSingle();
  return data?.contrato_id ? url : null;
}

// Visao PUBLICA do pedido, por token (nunca por id). Sem CPF, e-mail ou telefone.
// Quem acerta o token (256 bits) ve o proprio pedido; qualquer outra coisa => null.
export async function consultarPedidoPorToken(token: unknown): Promise<PedidoPublico | null> {
  if (!tokenPedidoPlausivel(token)) return null;
  const supabase = getSupabase();
  const tenantId = await tenantIdDaVitrine(supabase);
  const { data: p } = await supabase
    .from("pedido_vitrine")
    .select(
      "id, status, produto_id, produto_nome, participante_nome, moeda, valor_entrada_moeda, valor_cobrado_brl, pix_copia_e_cola, pix_qr_base64, pix_expira_em, paid_at",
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
    cursos: await cursosDoPedido(supabase, p.id, tenantId),
    areaClienteUrl: status === "pago" ? await urlAreaCliente(supabase, p.id) : null,
  };
}

export type ResultadoPagamentoPedido =
  | { achou: false }
  | { achou: true; resultado: "pago" | "ja_pago" | "valor_divergente" | "cancelado"; pedidoId: string };

// Cria a conta na Area do Cliente (titular, contrato, parcelas) de um pedido
// pago. Best-effort e idempotente: o dinheiro ja esta registrado, entao falha
// aqui so avisa a equipe (uma vez), que completa na mao.
async function provisionarPedidoPago(
  supabase: SupabaseClient,
  pedidoId: string,
  paymentId: string,
): Promise<{ criada: boolean; repetir: boolean }> {
  let motivo: string;
  try {
    const { data: p, error } = await supabase
      .from("pedido_vitrine")
      .select("contrato_id, total_contrato_moeda, data_inicio, quitacao_ate, valor_entrada_moeda, paid_at")
      .eq("id", pedidoId)
      .maybeSingle();
    if (error || !p) throw new Error("leitura");
    if (p.contrato_id) return { criada: true, repetir: false };
    const plano =
      p.total_contrato_moeda != null && p.paid_at
        ? montarPlanoCompra({
            total: Number(p.total_contrato_moeda),
            entrada: Number(p.valor_entrada_moeda),
            hojeISO: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(p.paid_at)),
            inicioISO: p.data_inicio,
            quitacaoAteISO: p.quitacao_ate,
          })
        : null;
    if (!plano) {
      motivo = "sem_plano";
    } else {
      const { data, error: erroRpc } = await supabase.rpc("provisionar_pedido_vitrine", {
        p_pedido_id: pedidoId,
        p_parcelas: plano.parcelas,
      });
      if (erroRpc) throw new Error("gravacao");
      const r = data as { ok?: boolean; motivo?: string } | null;
      if (r?.ok) return { criada: true, repetir: false };
      motivo = r?.motivo ?? "desconhecido";
    }
  } catch {
    motivo = "falha_tecnica";
  }
  const { error: evErr } = await supabase.from("events").insert({
    source: "vitrine",
    event_type: "Pedido_Vitrine_Sem_Conta",
    idempotency_key: `pedido-vitrine:sem-conta:${pedidoId}`,
    // id do PAGAMENTO: o botao de reprocessar do admin usa este campo.
    external_id: paymentId,
    payload: { pedido_id: pedidoId, motivo },
    status: "erro",
    erro: "Conta da Area do Cliente nao criada automaticamente",
  });
  if (!evErr) {
    try {
      await enviarAvisoInternoEmail(
        "Reserva paga sem conta automática",
        `O pedido ${pedidoId} foi pago, mas a conta na Área do Cliente não foi criada (motivo: ${motivo}). Crie o contrato e as parcelas manualmente.`,
      );
    } catch {
      /* best-effort */
    }
  }
  return { criada: false, repetir: motivo === "falha_tecnica" };
}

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
      "id, tenant_id, status, produto_nome, moeda, valor_entrada_moeda, valor_cobrado_brl, comprador_nome, comprador_email, comprador_telefone, participante_nome, valor_total_moeda",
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

  if (pedido.status === "pago") {
    // Reentrega: completa a conta caso a primeira tentativa tenha falhado.
    const r = await provisionarPedidoPago(supabase, pedido.id, paymentId);
    // Falha passageira: erro faz o Mercado Pago reentregar o webhook.
    if (r.repetir) throw new Error("conta da area do cliente pendente");
    return { achou: true, resultado: "ja_pago", pedidoId: pedido.id };
  }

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

  const { error: evErr } = await supabase.from("events").insert({
      source: "vitrine",
      event_type: "Pedido_Vitrine_Pago",
      idempotency_key: `pedido-vitrine:pago:${pedido.id}`,
      external_id: paymentId,
      payload: { pedido_id: pedido.id, valor_brl: pedido.valor_cobrado_brl },
      status: "processado",
      processed_at: agora,
    });
  if (evErr) console.error("[pedido-vitrine] falha ao gravar evento");

  const conta = await provisionarPedidoPago(supabase, pedido.id, paymentId);

  // E-mails best-effort: o dinheiro ja esta registrado acima.
  let cursos: CursoDoPedido[] = [];
  try {
    cursos = await cursosDoPedido(supabase, pedido.id, pedido.tenant_id);
  } catch {
    /* sem a lista de cursos o e-mail sai so com o resumo */
  }
  try {
    await enviarAvisoInternoEmail(
      `Nova reserva paga: ${pedido.produto_nome}`,
      [
        `Programa: ${pedido.produto_nome}`,
        ...cursos.flatMap((c, i) => [
          `Curso ${i + 1}: ${c.nome}`,
          ...(c.sessaoTexto ? [`  ${c.sessaoTexto}`] : []),
          ...(c.acomodacaoTexto ? [`  ${c.acomodacaoTexto}`] : []),
        ]),
        ...(cursos.length > 0 ? [`Total dos cursos (valores da UBC${cursos.some((c) => c.acomodacaoTexto?.startsWith("Com")) ? ", com residência" : ""}): ${pedido.moeda} ${pedido.valor_total_moeda}`] : []),
        `Participante: ${pedido.participante_nome}`,
        `Comprador: ${pedido.comprador_nome}`,
        `E-mail: ${pedido.comprador_email}`,
        `Telefone: ${pedido.comprador_telefone}`,
        `Entrada: ${pedido.moeda} ${pedido.valor_entrada_moeda} (Pix de R$ ${pedido.valor_cobrado_brl})`,
        `Pedido: ${pedido.id}`,
        "",
        conta.criada
          ? "A conta na Área do Cliente e as parcelas já foram criadas. Próximo passo: entrar em contato (NÃO criar o contrato de novo)."
          : "Próximo passo: entrar em contato, gerar o contrato e provisionar o titular.",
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
        cursos: cursos.map((c) => [c.nome, c.sessaoTexto, c.acomodacaoTexto].filter(Boolean).join(" · ")),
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

  // Depois dos e-mails: a reentrega cai no caminho "ja_pago" e so completa a conta.
  if (conta.repetir) throw new Error("conta da area do cliente pendente");
  return { achou: true, resultado: "pago", pedidoId: pedido.id };
}
