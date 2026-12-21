// Camada de DADOS da vitrine publica (exp-tour.com). Somente LEITURA, no servidor,
// com service role. Autorizacao em codigo (CLAUDE.md): tudo e escopado pelo
// tenant da vitrine (VITRINE_TENANT_SLUG, ou o do deploy) e so sai produto ATIVO, nao arquivado e
// com visibilidade `quotable` ou `sellable`. Nada de dado interno vaza: nem
// comissao, nem notas internas, nem fornecedor nao conectado.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { tenantIdDaVitrine } from "@/lib/catalog-service";
import {
  precoDoPacote,
  type ItemDoPacote,
  type ModoPrecoPacote,
  type PrecoDoPacote,
  type TaxaDoPacote,
} from "@/lib/vitrine";

function getSupabase(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  );
}

export type ProgramaVitrine = {
  id: string;
  slug: string;
  nome: string;
  /** 'quotable' hoje; 'sellable' habilita o checkout (proxima fatia). */
  visibilidade: "quotable" | "sellable";
  cidade: string;
  pais: string; // codigo ISO-2
  moedaBase: string;
  inicio: string | null;
  fim: string | null;
  atributos: Record<string, unknown>;
  preco: PrecoDoPacote | null;
  /** BRL por 1 unidade da moeda do preco (VET do dia) e a data dessa cotacao. */
  vet: number | null;
  dataCambio: string | null;
};

export type ConteudoVitrine = {
  descricaoHtml: string | null;
  destaques: string[];
  inclusos: string[];
  naoInclusos: string[];
};

export type ProgramaVitrineDetalhe = ProgramaVitrine & { conteudo: ConteudoVitrine };

const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const um = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

function hojeBrasil(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

const vigente = (de: string | null, ate: string | null, hoje: string) =>
  (!de || de <= hoje) && (!ate || ate >= hoje);

type LinhaProduto = {
  id: string;
  name: string;
  internal_code: string | null;
  visibility: "quotable" | "sellable";
  available_from: string | null;
  available_until: string | null;
  attributes: Record<string, unknown> | null;
  campus: { city: string; country_code: string; base_currency: string } | { city: string; country_code: string; base_currency: string }[] | null;
  package: { pricing_mode: ModoPrecoPacote } | { pricing_mode: ModoPrecoPacote }[] | null;
};

async function carregarPacotes(supabase: SupabaseClient, tenantId: string, slug?: string): Promise<LinhaProduto[]> {
  let q = supabase
    .from("product")
    .select(
      "id, name, internal_code, visibility, available_from, available_until, attributes, campus:campus_id(city, country_code, base_currency), package(pricing_mode)",
    )
    .eq("tenant_id", tenantId)
    .eq("kind", "package")
    .eq("status", "active")
    .in("visibility", ["quotable", "sellable"])
    .is("archived_at", null);
  if (slug) q = q.eq("internal_code", slug);
  const { data, error } = await q;
  if (error) throw new Error(`Falha ao ler programas da vitrine: ${error.message}`);
  return (data ?? []) as unknown as LinhaProduto[];
}

/** Monta preco + cambio para um conjunto de pacotes (queries em lote). */
async function montarPrecos(
  supabase: SupabaseClient,
  tenantId: string,
  pacotes: LinhaProduto[],
): Promise<Map<string, { preco: PrecoDoPacote | null; vet: number | null; dataCambio: string | null }>> {
  const hoje = hojeBrasil();
  const ids = pacotes.map((p) => p.id);
  const resultado = new Map<string, { preco: PrecoDoPacote | null; vet: number | null; dataCambio: string | null }>();
  if (ids.length === 0) return resultado;

  const { data: itensRaw } = await supabase
    .from("package_item")
    .select("package_product_id, item_product_id, quantity, is_optional, item:item_product_id(kind, tenant_id)")
    .in("package_product_id", ids);
  const itens = ((itensRaw ?? []) as any[]).filter((i) => !i.is_optional && um(i.item)?.tenant_id === tenantId);

  const idsPreco = Array.from(new Set([...ids, ...itens.map((i) => i.item_product_id as string)]));
  const { data: tplRaw } = await supabase
    .from("price_template_product")
    .select("product_id, price_template!inner(tenant_id, status, currency, valid_from, valid_until, archived_at, price_tier(min_quantity, unit_price))")
    .in("product_id", idsPreco)
    .eq("price_template.tenant_id", tenantId)
    .eq("price_template.status", "active");
  const precoPorProduto = new Map<string, { valor: number; moeda: string }>();
  for (const row of (tplRaw ?? []) as any[]) {
    const t = um(row.price_template) as any;
    if (!t || t.archived_at || !vigente(t.valid_from, t.valid_until, hoje)) continue;
    const tiers = (t.price_tier ?? []) as { min_quantity: number; unit_price: number }[];
    const t1 = tiers.find((x) => Number(x.min_quantity) === 1) ?? tiers[0];
    if (t1) precoPorProduto.set(row.product_id as string, { valor: num(t1.unit_price), moeda: String(t.currency) });
  }

  const { data: taxasRaw } = await supabase
    .from("fee_product")
    .select("product_id, fee!inner(tenant_id, name, amount, currency, is_mandatory, valid_from, valid_until, archived_at)")
    .in("product_id", ids)
    .eq("fee.tenant_id", tenantId);
  const taxasPorPacote = new Map<string, TaxaDoPacote[]>();
  for (const row of (taxasRaw ?? []) as any[]) {
    const f = um(row.fee) as any;
    if (!f || f.archived_at || f.amount == null) continue;
    // Taxa obrigatoria so entra no total se estiver vigente hoje. Taxa opcional
    // com janela (ex.: alta temporada) e so informativa, entao nao filtra por data.
    if (f.is_mandatory !== false && !vigente(f.valid_from, f.valid_until, hoje)) continue;
    const lista = taxasPorPacote.get(row.product_id as string) ?? [];
    lista.push({ nome: String(f.name), valor: num(f.amount), moeda: String(f.currency), obrigatoria: f.is_mandatory !== false });
    taxasPorPacote.set(row.product_id as string, lista);
  }

  const moedas = new Set<string>();
  for (const p of pacotes) {
    const modo = (um(p.package)?.pricing_mode ?? "fixed_price") as ModoPrecoPacote;
    const itensDoPacote: ItemDoPacote[] = [];
    for (const i of itens.filter((x) => x.package_product_id === p.id)) {
      const pr = precoPorProduto.get(i.item_product_id as string);
      if (!pr) {
        // Item obrigatorio sem preco vigente: nao ha preco confiavel para o pacote.
        itensDoPacote.length = 0;
        itensDoPacote.push({ grupo: "other", quantidade: 1, precoUnitario: 0, moeda: "" });
        break;
      }
      itensDoPacote.push({ grupo: String(um(i.item)?.kind ?? "other"), quantidade: num(i.quantity) || 1, precoUnitario: pr.valor, moeda: pr.moeda });
    }
    const preco = precoDoPacote(modo, precoPorProduto.get(p.id) ?? null, itensDoPacote, taxasPorPacote.get(p.id) ?? []);
    if (preco) moedas.add(preco.moeda);
    resultado.set(p.id, { preco, vet: null, dataCambio: null });
  }

  for (const moeda of moedas) {
    const { data: cot } = await supabase
      .from("cotacoes_cambio")
      .select("cotacao_vet, data")
      .eq("moeda", moeda)
      .lte("data", hoje)
      .order("data", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!cot) continue;
    for (const v of resultado.values()) {
      if (v.preco?.moeda === moeda) {
        v.vet = Number(cot.cotacao_vet);
        v.dataCambio = (cot.data as string) ?? null;
      }
    }
  }
  return resultado;
}

function paraPrograma(p: LinhaProduto, extra: { preco: PrecoDoPacote | null; vet: number | null; dataCambio: string | null }): ProgramaVitrine | null {
  if (!p.internal_code) return null; // sem slug nao ha URL estavel
  const c = um(p.campus);
  return {
    id: p.id,
    slug: p.internal_code,
    nome: p.name,
    visibilidade: p.visibility,
    cidade: c?.city ?? "",
    pais: c?.country_code ?? "",
    moedaBase: c?.base_currency ?? "",
    inicio: p.available_from,
    fim: p.available_until,
    atributos: (p.attributes ?? {}) as Record<string, unknown>,
    ...extra,
  };
}

/** Programas da vitrine, do mais proximo ao mais distante. */
export async function listarProgramasVitrine(): Promise<ProgramaVitrine[]> {
  const supabase = getSupabase();
  const tenantId = await tenantIdDaVitrine(supabase);
  const pacotes = await carregarPacotes(supabase, tenantId);
  const precos = await montarPrecos(supabase, tenantId, pacotes);
  return pacotes
    .map((p) => paraPrograma(p, precos.get(p.id)!))
    .filter((p): p is ProgramaVitrine => p !== null)
    .sort((a, b) => (a.inicio ?? "9999").localeCompare(b.inicio ?? "9999"));
}

/** Um programa pelo slug (internal_code), com o conteudo em pt-BR. */
export async function carregarProgramaVitrine(slug: string): Promise<ProgramaVitrineDetalhe | null> {
  if (!/^[a-z0-9][a-z0-9-]{1,80}$/.test(slug)) return null;
  const supabase = getSupabase();
  const tenantId = await tenantIdDaVitrine(supabase);
  const [pacote] = await carregarPacotes(supabase, tenantId, slug);
  if (!pacote) return null;
  const precos = await montarPrecos(supabase, tenantId, [pacote]);
  const base = paraPrograma(pacote, precos.get(pacote.id)!);
  if (!base) return null;

  const { data: cont } = await supabase
    .from("product_content")
    .select("description_html, highlights, inclusions, exclusions")
    .eq("product_id", pacote.id)
    .eq("locale", "pt-BR")
    .maybeSingle();
  return {
    ...base,
    conteudo: {
      descricaoHtml: (cont?.description_html as string | null) ?? null,
      destaques: strs(cont?.highlights),
      inclusos: strs(cont?.inclusions),
      naoInclusos: strs(cont?.exclusions),
    },
  };
}
