// Loaders de banco + servicos de catalogo/preco (Marco 4, fatia "a").
//
// NB: modulo SERVER-ONLY. Usa a service role do Supabase (as rotas criam o
// cliente com createClient(url, SUPABASE_SERVICE_ROLE_KEY) e o passam como
// argumento). NUNCA importe este arquivo em codigo client.
//
// REGRAS (ver CLAUDE.md e ADR-001):
// - A regra de negocio de PRECO pertence a src/lib/pricing.ts (motor puro) e a
//   resolucao de mercado/elegibilidade a src/lib/catalog.ts. Este arquivo apenas
//   CARREGA do banco e MONTA a entrada do motor; nao reimplementa calculo.
// - Identificadores/tipos/colunas em INGLES; comentarios/erros em portugues.
// - Nada de PII em console.log; segredo nunca no cliente.
// - As funcoes recebem o cliente supabase como argumento; nao criam cliente.
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  priceProduct,
  type PriceRequest,
  type PricedItem,
  type Template,
  type Fee,
  type Promotion,
  type PromotionTarget,
  type TransitionStrategy,
  type PromoContext,
  type SeasonalAdjustment,
  type SeasonalProration,
} from "@/lib/pricing";
import { separarTaxas, type TaxaNormalizada } from "@/lib/taxa-opcional";
import { avisoDeIntake, avisoDePeriodo, somarDias } from "@/lib/disponibilidade-aviso";
import {
  precificarPacoteSomaDeItens,
  ErroPacote,
  type ItemPacoteEntrada,
} from "@/lib/package-pricing";
import {
  resolveMarket,
  evaluateEligibility,
  type Market,
  type EligibilityRule,
  type StudentContext,
} from "@/lib/catalog";

// ---------------------------------------------------------------------------
// Tenant atual (single-tenant hoje)
// ---------------------------------------------------------------------------

/**
 * Resolve o id do tenant vigente pelo slug em CATALOGO_TENANT_SLUG (default
 * 'forio'). Single-tenant hoje: todas as rotas usam este id.
 *
 * ADR: quando o portal for multi-tenant, o tenant deixara de vir do ambiente e
 * passara a sair do CONTEXTO DO USUARIO autenticado (sessao/membership), sem
 * mudar a assinatura dos servicos (que ja recebem tenantId como argumento).
 */
export async function tenantIdAtual(supabase: SupabaseClient): Promise<string> {
  return resolverTenantPorSlug(supabase, process.env.CATALOGO_TENANT_SLUG ?? "forio");
}

/** Tenant da vitrine publica (VITRINE_TENANT_SLUG; sem ela, o tenant do deploy). */
export async function tenantIdDaVitrine(supabase: SupabaseClient): Promise<string> {
  return resolverTenantPorSlug(supabase, slugTenantVitrine());
}

async function resolverTenantPorSlug(supabase: SupabaseClient, slug: string): Promise<string> {
  const { data, error } = await supabase
    .from("tenant")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`Falha ao resolver tenant: ${error.message}`);
  if (!data) {
    throw new Error(
      `Tenant '${slug}' nao encontrado (configure CATALOGO_TENANT_SLUG e o cadastro em 'tenant').`,
    );
  }
  return data.id as string;
}

// ---------------------------------------------------------------------------
// Utilitarios internos
// ---------------------------------------------------------------------------

/** Converte valor numerico do PostgREST (numeric chega como string) em number. */
function toNum(v: unknown): number {
  return v == null ? 0 : Number(v);
}

/** Idem, preservando null/undefined (para colunas opcionais). */
function toNumOrUndef(v: unknown): number | undefined {
  return v == null ? undefined : Number(v);
}

/**
 * Valida que a string e uma data 'YYYY-MM-DD'. CRITICO: startDate/quoteDate sao
 * interpolados em filtros .or() do PostgREST (ex.: valid_until.gte.<startDate>);
 * sem esta checagem, um valor com virgula/operador injetaria condicoes no filtro
 * (nao cruza tenant — tenant_id e .eq separado — mas poderia alargar a vigencia).
 */
function assertDataISO(v: string, campo: string): void {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    throw new Error(`${campo} invalida (esperado YYYY-MM-DD).`);
  }
}

/** Soma dias a uma data ISO 'YYYY-MM-DD' em UTC (evita deslocamento de fuso). */
function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// loadPricingInputs — carrega tudo e monta o PriceRequest do motor de preco
// ---------------------------------------------------------------------------

export type LoadPricingArgs = {
  tenantId: string;
  productId: string;
  startDate: string; // 'YYYY-MM-DD'
  quantity: number;
  unit: string;
  quoteDate: string; // 'YYYY-MM-DD' (data de emissao/reserva, para promocoes)
  nationalityCode?: string;
  /** Sobrepoe o charge_in_tiers derivado do template quando informado. */
  chargeInTiers?: boolean;
  /**
   * Taxas NAO obrigatorias que o consultor escolheu incluir (fee.id). So estas
   * entram no preco; as demais opcionais voltam em `optionalFees` para a tela
   * oferecer. Sem isto, uma taxa marcada como opcional no hub era cobrada de
   * todo estudante do mesmo jeito — a marca existia na tela e nao no calculo.
   */
  optionalFeeIds?: string[];
  /**
   * Ignora o ajuste sazonal do CAMPUS INTEIRO (product_id nulo), mantendo so os
   * do proprio produto. Usado pelos itens 2..N de um pacote: o ajuste do campus
   * e cobrado UMA vez no pacote (no primeiro item), nao por item.
   */
  ignorarSazonalDoCampus?: boolean;
};

/** Taxa opcional disponivel para o produto, ainda NAO cobrada. */
export type TaxaOpcional = TaxaNormalizada;

/**
 * Carrega do banco (produto, campus, templates de preco vigentes, taxas,
 * promocoes, regra de transicao) e monta o PriceRequest puro para o motor.
 *
 * Selecao de template (spec 3.6): status='active', vigencia candidata ao periodo
 * [startDate, endDate], e market_id = mercado resolvido OU nulo — preferindo os
 * com market_id preenchido. A moeda de origem vem do template escolhido; na
 * ausencia, de campus.base_currency.
 */
export async function loadPricingInputs(
  supabase: SupabaseClient,
  args: LoadPricingArgs,
): Promise<PriceRequest> {
  const { tenantId, productId, startDate, quantity, unit, quoteDate } = args;

  // Blindagem contra injecao de filtro PostgREST (datas entram em .or()).
  assertDataISO(startDate, "startDate");
  assertDataISO(quoteDate, "quoteDate");

  // 1) Produto -------------------------------------------------------------
  const { data: product, error: prodErr } = await supabase
    .from("product")
    .select(
      "id, kind, campus_id, name, min_duration, max_duration, available_from, available_until, default_unit, status, visibility",
    )
    .eq("tenant_id", tenantId)
    .eq("id", productId)
    .maybeSingle();
  if (prodErr) throw new Error(`Falha ao carregar produto: ${prodErr.message}`);
  if (!product) throw new Error("Produto nao encontrado para este tenant.");

  // 2) Campus + configuracoes ---------------------------------------------
  const { data: campus, error: campusErr } = await supabase
    .from("campus")
    .select("id, supplier_id, base_currency")
    .eq("tenant_id", tenantId)
    .eq("id", product.campus_id)
    .maybeSingle();
  if (campusErr) throw new Error(`Falha ao carregar campus: ${campusErr.message}`);
  if (!campus) throw new Error("Campus do produto nao encontrado.");

  const { data: campusSettings } = await supabase
    .from("campus_settings")
    .select("multi_course_fee_rule")
    .eq("campus_id", campus.id)
    .maybeSingle();
  const multiCourseRule =
    (campusSettings?.multi_course_fee_rule as
      | "charge_highest"
      | "charge_lowest"
      | "charge_all"
      | undefined) ?? "charge_highest";

  // 3) Mercado resolvido pela nacionalidade (spec 3.3) --------------------
  const { data: marketRows } = await supabase
    .from("market")
    .select("id, name, country_codes, is_default")
    .eq("tenant_id", tenantId)
    .is("archived_at", null);
  const markets: Market[] = (marketRows ?? []).map((m: any) => ({
    id: m.id,
    name: m.name,
    countryCodes: m.country_codes ?? [],
    isDefault: m.is_default ?? false,
  }));
  const market = resolveMarket(args.nationalityCode, markets);
  const marketId = market?.id;

  // 4) Templates de preco vigentes ----------------------------------------
  // endDate candidato: startDate + quantity semanas (unit 'week'); senao startDate.
  const endDate = unit === "week" ? addDays(startDate, quantity * 7) : startDate;

  const { data: ptp } = await supabase
    .from("price_template_product")
    .select("price_template_id")
    .eq("product_id", productId);
  const templateIds = (ptp ?? []).map((r: any) => r.price_template_id);

  let templates: Template[] = [];
  let sourceCurrency = campus.base_currency as string;
  let derivedChargeInTiers = false;

  if (templateIds.length > 0) {
    let q = supabase
      .from("price_template")
      .select(
        "id, name, currency, charge_in_tiers, market_id, valid_from, valid_until, status, price_basis, price_tier(min_quantity, unit_price, sort)",
      )
      .eq("tenant_id", tenantId)
      .in("id", templateIds)
      .eq("status", "active")
      .is("archived_at", null)
      // Vigencia candidata: comeca ate o fim do periodo e nao terminou antes do inicio.
      .lte("valid_from", endDate)
      .or(`valid_until.is.null,valid_until.gte.${startDate}`);
    // market_id = mercado resolvido OU nulo.
    q = marketId
      ? q.or(`market_id.is.null,market_id.eq.${marketId}`)
      : q.is("market_id", null);

    const { data: tplRows, error: tplErr } = await q;
    if (tplErr) throw new Error(`Falha ao carregar tabelas de preco: ${tplErr.message}`);

    const rows = tplRows ?? [];
    // Prefere os templates com market_id preenchido (mais especificos).
    const withMarket = rows.filter((r: any) => r.market_id != null);
    const chosen = withMarket.length > 0 ? withMarket : rows;

    templates = chosen.map((r: any) => ({
      name: r.name,
      tiers: (r.price_tier ?? [])
        .map((t: any) => ({
          minQuantity: toNum(t.min_quantity),
          unitPrice: toNum(t.unit_price),
        }))
        .sort((a: any, b: any) => a.minQuantity - b.minQuantity),
      validFrom: r.valid_from ?? null,
      validUntil: r.valid_until ?? null,
      // 'fixed' = preco de pacote fechado (nao multiplica pela quantidade no
      // motor); demais valores (ou ausente) preservam o calculo historico.
      ...(r.price_basis === "fixed" ? { priceBasis: "fixed" as const } : {}),
    }));

    if (chosen.length > 0) {
      sourceCurrency = (chosen[0].currency as string) ?? sourceCurrency;
      derivedChargeInTiers = Boolean(chosen[0].charge_in_tiers);
    }
  }

  const chargeInTiers = args.chargeInTiers ?? derivedChargeInTiers;

  // 5) Taxas do campus aplicaveis ao kind (ou vinculadas ao produto) ------
  // Escopo v1: apenas taxas com `amount` fixo. Taxas com price_template_id
  // (valor derivado de tabela) ficam FORA deste escopo — comentado a proposito.
  const { data: feesByKind } = await supabase
    .from("fee")
    .select(
      "id, name, fee_type, charge_basis, amount, currency, is_refundable, is_mandatory, price_template_id, applies_to_kinds, valid_from, valid_until, archived_at",
    )
    .eq("tenant_id", tenantId)
    .eq("campus_id", campus.id)
    .is("archived_at", null)
    .contains("applies_to_kinds", [product.kind]);

  const { data: feeProductLinks } = await supabase
    .from("fee_product")
    .select("fee_id")
    .eq("product_id", productId);
  const linkedFeeIds = (feeProductLinks ?? []).map((r: any) => r.fee_id);
  let feesByProduct: any[] = [];
  if (linkedFeeIds.length > 0) {
    const { data } = await supabase
      .from("fee")
      .select(
        "id, name, fee_type, charge_basis, amount, currency, is_refundable, is_mandatory, price_template_id, applies_to_kinds, valid_from, valid_until, archived_at",
      )
      .eq("tenant_id", tenantId)
      .in("id", linkedFeeIds)
      .is("archived_at", null);
    feesByProduct = data ?? [];
  }

  // Une por id (dedupe), mantem so as com amount fixo e vigentes na data.
  const feeById = new Map<string, any>();
  for (const f of [...(feesByKind ?? []), ...feesByProduct]) feeById.set(f.id, f);
  const separadas = separarTaxas([...feeById.values()], {
    startDate,
    moedaPadrao: sourceCurrency,
    escolhidas: args.optionalFeeIds ?? [],
  });
  const fees: Fee[] = separadas.cobradas;
  const taxasOpcionais = separadas.opcionais;

  // 6) Promocoes ativas do fornecedor do campus ---------------------------
  const { data: promoRows } = await supabase
    .from("promotion")
    .select(
      "id, name, promo_type, value, free_units_semantics, free_units_tier_quantity, applies_to, applies_to_ref_id, min_quantity, max_quantity, max_discount_amount, is_stackable, priority, booking_from, booking_until, travel_from, travel_until, status, campus_id",
    )
    .eq("tenant_id", tenantId)
    .eq("supplier_id", campus.supplier_id)
    .eq("status", "active")
    .is("archived_at", null)
    .or(`campus_id.is.null,campus_id.eq.${campus.id}`)
    // Ordem DETERMINISTA: sem isto, duas promocoes de mesma prioridade eram
    // desempatadas pela ordem que o Postgres devolvesse, e duas cotacoes
    // identicas podiam sair com precos diferentes.
    .order("priority", { ascending: true })
    .order("id", { ascending: true });

  const promoIds = (promoRows ?? []).map((p: any) => p.id);
  const targetsByPromo = new Map<string, PromotionTarget[]>();
  if (promoIds.length > 0) {
    const { data: targetRows } = await supabase
      .from("promotion_target")
      .select("promotion_id, dimension, value")
      .in("promotion_id", promoIds);
    for (const t of targetRows ?? []) {
      const list = targetsByPromo.get(t.promotion_id) ?? [];
      list.push({ dimension: t.dimension, value: t.value });
      targetsByPromo.set(t.promotion_id, list);
    }
  }
  const promotions: Promotion[] = (promoRows ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    promoType: p.promo_type,
    value: toNumOrUndef(p.value),
    appliesTo: p.applies_to,
    appliesToRefId: p.applies_to_ref_id ?? undefined,
    freeUnitsSemantics: p.free_units_semantics ?? undefined,
    freeUnitsTierQuantity: p.free_units_tier_quantity ?? undefined,
    minQuantity: p.min_quantity ?? undefined,
    maxQuantity: p.max_quantity ?? undefined,
    maxDiscountAmount: toNumOrUndef(p.max_discount_amount),
    isStackable: Boolean(p.is_stackable),
    priority: p.priority ?? 100,
    status: p.status,
    bookingFrom: p.booking_from ?? undefined,
    bookingUntil: p.booking_until ?? undefined,
    travelFrom: p.travel_from ?? undefined,
    travelUntil: p.travel_until ?? undefined,
    targets: targetsByPromo.get(p.id) ?? [],
  }));

  // 7) Regra de transicao (campus -> tenant -> split_by_period) -----------
  const { data: transitionRows } = await supabase
    .from("price_transition_rule")
    .select("strategy, campus_id, applies_to_kind")
    .eq("tenant_id", tenantId)
    .or(`campus_id.is.null,campus_id.eq.${campus.id}`);
  const rules = transitionRows ?? [];
  const pickRule =
    rules.find(
      (r: any) =>
        r.campus_id === campus.id &&
        (r.applies_to_kind == null || r.applies_to_kind === product.kind),
    ) ??
    rules.find(
      (r: any) =>
        r.campus_id == null &&
        (r.applies_to_kind == null || r.applies_to_kind === product.kind),
    );
  const transitionRule: TransitionStrategy =
    (pickRule?.strategy as TransitionStrategy) ?? "split_by_period";

  // 8) educationType do contexto (so programas) ---------------------------
  let educationType: string | undefined;
  if (product.kind === "program") {
    const { data: pd } = await supabase
      .from("program_detail")
      .select("education_type")
      .eq("product_id", productId)
      .maybeSingle();
    educationType = pd?.education_type ?? undefined;
  }

  // 8b) Ajuste sazonal da acomodacao (alta/baixa temporada) -----------------
  // So faz sentido em estadia contada por semana. Filtra pela DURACAO aqui (e nao
  // no motor): algumas escolas publicam valores diferentes por faixa — a GSE cobra
  // 45/sem ate 7 semanas, 26 de 8 a 23 e 11 acima disso.
  let seasonalAdjustments: SeasonalAdjustment[] = [];
  const avisosSazonais: string[] = [];
  if (unit === "week") {
    // product_id NULO = ajuste do campus inteiro (vale para todas as acomodacoes);
    // preenchido = so daquele produto. Sem o campus-wide, um ajuste cadastrado uma
    // vez para a escola nunca seria cobrado e a cotacao sairia barata em silencio.
    const { data: sazonais, error: sazErr } = await supabase
      .from("seasonal_adjustment")
      .select("name, kind, amount_per_week, currency, from_month, from_day, from_year, to_month, to_day, to_year, min_weeks, max_weeks, product_id")
      .eq("tenant_id", tenantId)
      .eq("campus_id", campus.id)
      .eq("status", "active")
      .or(args.ignorarSazonalDoCampus ? `product_id.eq.${productId}` : `product_id.is.null,product_id.eq.${productId}`);
    // Falha FECHADA: engolir o erro aqui emitiria (e congelaria) uma cotacao sem o
    // suplemento de temporada — dinheiro a menos, sem ninguem perceber.
    if (sazErr) throw new Error(`Falha ao carregar ajuste sazonal: ${sazErr.message}`);

    const naFaixa = (sazonais ?? []).filter(
      (a: any) => (a.min_weeks == null || quantity >= a.min_weeks) && (a.max_weeks == null || quantity <= a.max_weeks),
    );

    // Moeda diferente da do item nao pode ser somada (40 EUR virariam 40 GBP).
    const moedaOk = naFaixa.filter((a: any) => {
      if (!a.currency || a.currency === sourceCurrency) return true;
      avisosSazonais.push(
        `Ajuste de temporada "${a.name}" esta em ${a.currency} e o item e em ${sourceCurrency}: nao aplicado.`,
      );
      return false;
    });

    // Faixas de duracao sobrepostas cobrariam duas vezes o mesmo periodo. Mantem
    // UMA por tipo+periodo, com precedencia DETERMINISTICA: ajuste do proprio
    // produto ganha do ajuste do campus inteiro; empatando, vale a faixa de
    // duracao mais especifica. Sem isso a ordem do banco decidia o preco.
    const porChave = new Map<string, any>();
    for (const a of moedaOk) {
      const chave = `${a.kind}|${a.from_month}-${a.from_day}|${a.to_month}-${a.to_day}|${a.from_year ?? ""}|${a.to_year ?? ""}`;
      const atual = porChave.get(chave);
      if (!atual) {
        porChave.set(chave, a);
        continue;
      }
      const largura = (x: any) => (x.max_weeks ?? 9999) - (x.min_weeks ?? 0);
      const doProduto = (x: any) => (x.product_id != null ? 1 : 0);
      avisosSazonais.push(
        `Mais de um ajuste de temporada no mesmo periodo ("${a.name}"): aplicado o mais especifico.`,
      );
      const vence =
        doProduto(a) !== doProduto(atual) ? doProduto(a) > doProduto(atual) : largura(a) < largura(atual);
      if (vence) porChave.set(chave, a);
    }

    seasonalAdjustments = [...porChave.values()].map((a: any) => ({
      name: a.name as string,
      amountPerWeek: Number(a.amount_per_week),
      from: { month: a.from_month, day: a.from_day, ...(a.from_year != null ? { year: a.from_year } : {}) },
      to: { month: a.to_month, day: a.to_day, ...(a.to_year != null ? { year: a.to_year } : {}) },
    }));
  }
  const seasonalProration: SeasonalProration =
    process.env.AJUSTE_SAZONAL_RATEIO === "full_week" ? "full_week" : "nightly";

  // 9) Monta o PriceRequest ------------------------------------------------
  const context: PromoContext = {
    quoteDate,
    startDate,
    billableQuantity: quantity,
    marketId,
    nationalityCode: args.nationalityCode,
    campusId: campus.id,
    productId,
    educationType,
  };

  const request: PriceRequest = {
    product: {
      currency: sourceCurrency,
      kind: product.kind,
      minDuration: product.min_duration ?? undefined,
      maxDuration: product.max_duration ?? undefined,
      availableFrom: product.available_from ?? undefined,
      availableUntil: product.available_until ?? undefined,
    },
    startDate,
    quantity,
    unit,
    templates,
    transitionRule,
    chargeInTiers,
    fees,
    feeContext: { multiCourseRule },
    promotions,
    context,
    ...(seasonalAdjustments.length > 0 ? { seasonalAdjustments, seasonalProration } : {}),
  };

  // Avisos do carregamento (moeda divergente, faixas sobrepostas) viajam junto
  // para o item precificado — o admin precisa ver, nao so os logs.
  if (avisosSazonais.length > 0) {
    (request as PriceRequest & { __avisosSazonais?: string[] }).__avisosSazonais = avisosSazonais;
  }
  if (taxasOpcionais.length > 0) {
    (request as PriceRequest & { __taxasOpcionais?: TaxaOpcional[] }).__taxasOpcionais = taxasOpcionais;
  }

  return request;
}

// ---------------------------------------------------------------------------
// priceProductFromDb — carrega + precifica + anexa avisos de elegibilidade
// ---------------------------------------------------------------------------

export type PriceProductArgs = LoadPricingArgs & {
  /** Contexto do estudante para avaliar elegibilidade (spec 3.5). */
  studentContext?: StudentContext;
};

/**
 * Item precificado + as taxas opcionais que NAO entraram na conta. O motor puro
 * nao conhece obrigatoriedade (e dado de catalogo, nao de calculo); quem separa
 * e esta camada, e devolve a lista para a tela poder oferecer.
 */
export type PricedItemComOpcionais = PricedItem & { optionalFees?: TaxaOpcional[] };

/**
 * Carrega os insumos, chama o motor de preco puro e concatena aos warnings do
 * item os avisos de elegibilidade (evaluateEligibility sobre eligibility_rule).
 */
export async function priceProductFromDb(
  supabase: SupabaseClient,
  args: PriceProductArgs,
): Promise<PricedItemComOpcionais> {
  const request = await loadPricingInputs(supabase, args);

  // PACOTE sum_of_items: preco = soma dos itens, cada um pelo motor normal.
  // `fixed_price` segue o caminho de sempre (tabela propria do pacote).
  if (request.product.kind === "package" && (await modoPrecoDoPacote(supabase, args.productId)) === "sum_of_items") {
    return precificarPacoteDoBanco(supabase, args, request);
  }

  const priced: PricedItemComOpcionais = priceProduct(request);

  const taxasOpcionais = (request as PriceRequest & { __taxasOpcionais?: TaxaOpcional[] }).__taxasOpcionais;
  if (taxasOpcionais) priced.optionalFees = taxasOpcionais;

  const avisosSazonais = (request as PriceRequest & { __avisosSazonais?: string[] }).__avisosSazonais;
  if (avisosSazonais) priced.warnings.push(...avisosSazonais);

  priced.warnings.push(...(await avisosDeElegibilidade(supabase, args, args.productId)));
  priced.warnings.push(...(await avisosDeDisponibilidade(supabase, args, args.productId)));

  return priced;
}

/**
 * Avalia as regras de elegibilidade (spec 3.5) de UM produto e devolve os
 * avisos em portugues (bloqueante ou nao). Vazio quando elegivel ou sem regras.
 */
async function avisosDeElegibilidade(
  supabase: SupabaseClient,
  args: PriceProductArgs,
  productId: string,
): Promise<string[]> {
  const { data: ruleRows } = await supabase
    .from("eligibility_rule")
    .select("group_index, attribute, operator, value, is_blocking")
    .eq("tenant_id", args.tenantId)
    .eq("product_id", productId);

  const rules: EligibilityRule[] = (ruleRows ?? []).map((r: any) => ({
    groupIndex: r.group_index ?? 0,
    attribute: r.attribute,
    operator: r.operator,
    value: r.value,
    isBlocking: r.is_blocking ?? false,
  }));
  if (rules.length === 0) return [];

  const context: StudentContext = {
    nationalityCode: args.nationalityCode,
    ...(args.studentContext ?? {}),
  };
  const elig = evaluateEligibility(rules, context, args.startDate);
  if (elig.eligible) return [];
  const grupos = elig.failedGroups.join(", ");
  return [
    elig.blocking
      ? `Warning bloqueante: estudante nao elegivel para este produto (grupos: ${grupos}).`
      : `Estudante pode nao ser elegivel para este produto (grupos: ${grupos}).`,
  ];
}

/**
 * Avisos (NUNCA bloqueantes) de Disponibilidade: data de início fora das turmas
 * cadastradas do programa, ou estadia fora das janelas cadastradas da acomodação.
 * A equipe pode cotar fora da lista se a escola aceitar; o aviso só chama a atenção.
 * Falha ABERTA de propósito: erro de leitura não pode derrubar a cotação.
 */
async function avisosDeDisponibilidade(
  supabase: SupabaseClient,
  args: PriceProductArgs,
  productId: string,
  quantity: number = args.quantity,
): Promise<string[]> {
  const { data: prod } = await supabase
    .from("product")
    .select("kind")
    .eq("tenant_id", args.tenantId)
    .eq("id", productId)
    .maybeSingle();
  const kind = prod?.kind as string | undefined;

  if (kind === "program") {
    const { data, error } = await supabase
      .from("product_availability")
      .select("start_date, status")
      .eq("tenant_id", args.tenantId)
      .eq("product_id", productId);
    if (error) return [];
    return avisoDeIntake(
      args.startDate,
      (data ?? []).map((r: any) => ({ startDate: r.start_date as string, status: r.status as string })),
    );
  }

  if (kind === "accommodation") {
    const { data, error } = await supabase
      .from("accommodation_availability")
      .select("period_start, period_end, status")
      .eq("tenant_id", args.tenantId)
      .eq("product_id", productId);
    if (error) return [];
    const fim = args.unit === "week" ? somarDias(args.startDate, Math.round(quantity * 7)) : null;
    return avisoDePeriodo(
      args.startDate,
      fim,
      (data ?? []).map((r: any) => ({
        periodStart: r.period_start as string,
        periodEnd: (r.period_end as string | null) ?? null,
        status: r.status as string,
      })),
    );
  }

  return [];
}

// ---------------------------------------------------------------------------
// Pacote (product.kind = 'package')
// ---------------------------------------------------------------------------

/** `package.pricing_mode` do produto. Ausente = recusa (falha fechada). */
async function modoPrecoDoPacote(
  supabase: SupabaseClient,
  productId: string,
): Promise<"sum_of_items" | "fixed_price"> {
  const { data, error } = await supabase
    .from("package")
    .select("pricing_mode")
    .eq("product_id", productId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao carregar o modo de preco do pacote: ${error.message}`);
  const modo = data?.pricing_mode as string | undefined;
  if (modo === "sum_of_items" || modo === "fixed_price") return modo;
  throw new ErroPacote("Pacote sem modo de preco cadastrado (package.pricing_mode): nao e possivel precificar.");
}

/**
 * Precifica um pacote `sum_of_items`: carrega os `package_item` OBRIGATORIOS,
 * valida cada item (mesmo tenant e campus, ativo, nao arquivado, nao-pacote) e
 * monta, para cada um, a entrada do motor normal com quantidade = quantidade do
 * pacote x `package_item.quantity` e a MESMA data de inicio. A soma e as taxas
 * (sem cobrar em dobro) sao do modulo puro `package-pricing`.
 *
 * Itens `is_optional=true` ficam de fora nesta versao (ver docs/decisions.md).
 * `pkgRequest` e a entrada do proprio produto pacote: dela saem so as taxas
 * vinculadas ao pacote, a regra multi-curso do campus e os limites do pacote.
 */
async function precificarPacoteDoBanco(
  supabase: SupabaseClient,
  args: PriceProductArgs,
  pkgRequest: PriceRequest,
): Promise<PricedItemComOpcionais> {
  const { tenantId, productId } = args;

  const { data: pkgProd, error: pkgErr } = await supabase
    .from("product")
    .select("id, name, campus_id, status, archived_at")
    .eq("tenant_id", tenantId)
    .eq("id", productId)
    .maybeSingle();
  if (pkgErr) throw new Error(`Falha ao carregar pacote: ${pkgErr.message}`);
  if (!pkgProd) throw new Error("Pacote nao encontrado para este tenant.");
  const nomePacote = (pkgProd.name as string) ?? "Pacote";

  const { data: linhas, error: linErr } = await supabase
    .from("package_item")
    .select("item_product_id, quantity, unit, is_optional, sort")
    .eq("package_product_id", productId)
    .order("sort", { ascending: true })
    .order("item_product_id", { ascending: true });
  if (linErr) throw new Error(`Falha ao carregar itens do pacote: ${linErr.message}`);
  // Itens opcionais ficam fora do preco nesta versao.
  const obrigatorias = (linhas ?? []).filter((l: any) => !l.is_optional);
  if (obrigatorias.length === 0) {
    throw new ErroPacote(`O pacote "${nomePacote}" nao tem itens obrigatorios cadastrados.`);
  }

  const ids = [...new Set(obrigatorias.map((l: any) => l.item_product_id as string))];
  const { data: prods, error: prodErr } = await supabase
    .from("product")
    .select("id, name, kind, campus_id, status, archived_at, default_unit")
    .eq("tenant_id", tenantId)
    .in("id", ids);
  if (prodErr) throw new Error(`Falha ao carregar produtos do pacote: ${prodErr.message}`);
  const porId = new Map<string, any>((prods ?? []).map((p: any) => [p.id as string, p]));

  const itens: ItemPacoteEntrada[] = [];
  const opcionais = new Map<string, TaxaOpcional>();
  const avisosElegibilidade: string[] = [];

  for (const l of obrigatorias as any[]) {
    const item = porId.get(l.item_product_id as string);
    if (!item) {
      // Ausente no tenant: inexistente ou de OUTRO tenant. Nao distingue.
      throw new ErroPacote(`Pacote "${nomePacote}": um dos itens nao esta disponivel para cotacao.`);
    }
    const nome = (item.name as string) ?? "Item";
    if (item.kind === "package") {
      throw new ErroPacote(`Pacote "${nomePacote}": o item "${nome}" e outro pacote (pacote dentro de pacote nao e permitido).`);
    }
    if (item.status !== "active" || item.archived_at != null) {
      throw new ErroPacote(`Pacote "${nomePacote}": o item "${nome}" esta inativo ou arquivado.`);
    }
    if (item.campus_id !== pkgProd.campus_id) {
      throw new ErroPacote(`Pacote "${nomePacote}": o item "${nome}" e de outro campus.`);
    }
    const fator = l.quantity == null ? NaN : Number(l.quantity);
    if (!Number.isFinite(fator) || fator <= 0) {
      throw new ErroPacote(`Pacote "${nomePacote}": o item "${nome}" nao tem quantidade valida.`);
    }
    // Unidade do item = unidade do pacote. Sem unidade no package_item, vale a
    // unidade padrao do proprio item (nao se presume que seja a cotada).
    const unidadeDoItem = (l.unit as string | null) ?? (item.default_unit as string | null);
    if (unidadeDoItem !== args.unit) {
      throw new ErroPacote(`Pacote "${nomePacote}": o item "${nome}" usa a unidade "${unidadeDoItem ?? "indefinida"}", diferente da cotada (${args.unit}).`);
    }

    const req = await loadPricingInputs(supabase, {
      ...args,
      productId: item.id as string,
      quantity: round2Quantidade(args.quantity * fator),
      // Ajuste sazonal do campus inteiro: so no primeiro item (cobrado 1x).
      ignorarSazonalDoCampus: itens.length > 0,
    });
    const extras = [...((req as PriceRequest & { __avisosSazonais?: string[] }).__avisosSazonais ?? [])];
    extras.push(...(await avisosDeElegibilidade(supabase, args, item.id as string)));
    extras.push(...(await avisosDeDisponibilidade(supabase, args, item.id as string, round2Quantidade(args.quantity * fator))));
    for (const o of (req as PriceRequest & { __taxasOpcionais?: TaxaOpcional[] }).__taxasOpcionais ?? []) {
      opcionais.set(o.id, o);
    }
    itens.push({ itemProductId: item.id as string, name: nome, quantityFactor: fator, request: req, extraWarnings: extras, chosenFeeIds: args.optionalFeeIds });
  }

  const priced = precificarPacoteSomaDeItens({
    packageName: nomePacote,
    quantity: args.quantity,
    startDate: args.startDate,
    unit: args.unit,
    multiCourseRule: pkgRequest.feeContext?.multiCourseRule ?? "charge_highest",
    items: itens,
    packageFees: pkgRequest.fees,
    packageProduct: {
      minDuration: pkgRequest.product.minDuration,
      maxDuration: pkgRequest.product.maxDuration,
      availableFrom: pkgRequest.product.availableFrom,
      availableUntil: pkgRequest.product.availableUntil,
    },
  });

  // Taxas opcionais do proprio pacote tambem sao oferecidas.
  for (const o of (pkgRequest as PriceRequest & { __taxasOpcionais?: TaxaOpcional[] }).__taxasOpcionais ?? []) {
    opcionais.set(o.id, o);
  }
  const resultado: PricedItemComOpcionais = { ...priced };
  if (opcionais.size > 0) resultado.optionalFees = [...opcionais.values()];
  resultado.warnings.push(...(await avisosDeElegibilidade(supabase, args, productId)));
  return resultado;
}

/** Evita lixo de ponto flutuante em quantidade fracionada (ex.: 0.1 x 3). */
function round2Quantidade(n: number): number {
  return Math.round(n * 100) / 100;
}

// ---------------------------------------------------------------------------
// searchProducts — busca contextual no catalogo interno
// ---------------------------------------------------------------------------

export type SearchProductsFilters = {
  tenantId: string;
  campusIds?: string[];
  kinds?: string[];
  keyword?: string;
  limit?: number;
  offset?: number;
};

export type ProductSummary = {
  id: string;
  name: string;
  kind: string;
  campusId: string;
  visibility: string;
};

/**
 * Lista produtos cotaveis/vendaveis e ativos do tenant, com filtros opcionais
 * por campus, kind e palavra-chave (ilike no nome) e paginacao simples.
 *
 * TODO: preco calculado por item na listagem (exige contexto do estudante e
 * chamada ao motor por linha) fica para uma fatia seguinte deste marco.
 */
export async function searchProducts(
  supabase: SupabaseClient,
  filters: SearchProductsFilters,
): Promise<ProductSummary[]> {
  const limit = filters.limit ?? 50;
  const offset = filters.offset ?? 0;

  let q = supabase
    .from("product")
    .select("id, name, kind, campus_id, visibility")
    .eq("tenant_id", filters.tenantId)
    .eq("status", "active")
    .in("visibility", ["quotable", "sellable"])
    .is("archived_at", null);

  if (filters.campusIds && filters.campusIds.length > 0) {
    q = q.in("campus_id", filters.campusIds);
  }
  if (filters.kinds && filters.kinds.length > 0) {
    q = q.in("kind", filters.kinds);
  }
  if (filters.keyword && filters.keyword.trim() !== "") {
    q = q.ilike("name", `%${filters.keyword.trim()}%`);
  }

  q = q.order("name", { ascending: true }).range(offset, offset + limit - 1);

  const { data, error } = await q;
  if (error) throw new Error(`Falha ao buscar produtos: ${error.message}`);

  return (data ?? []).map((p: any) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    campusId: p.campus_id,
    visibility: p.visibility,
  }));
}
