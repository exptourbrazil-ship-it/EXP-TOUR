// Nucleo PURO da vitrine publica (exp-tour.com). Sem rede/DB/Next: recebe
// objetos simples e devolve objetos simples, para ser coberto por teste sem mock.
//
// Regra do portal: valor monetario e calculado no servidor; a tela so exibe.
// Aqui ficam: preco do pacote, formatacao de moeda/data, resumo das formas de
// pagamento (lidas de product.attributes.payment_terms) e um sanitizador minimo
// do HTML de descricao.

export type ModoPrecoPacote = "sum_of_items" | "fixed_price";

export type ItemDoPacote = {
  /** 'program' | 'accommodation' | 'insurance' | 'other' — vira rotulo da parte. */
  grupo: string;
  quantidade: number;
  precoUnitario: number;
  moeda: string;
};

export type TaxaDoPacote = {
  nome: string;
  valor: number;
  moeda: string;
  obrigatoria: boolean;
};

export type ParteDoPreco = { rotulo: string; valor: number };

export type PrecoDoPacote = {
  moeda: string;
  total: number;
  partes: ParteDoPreco[];
  /** Taxas opcionais: nao entram no total, mas a vitrine as informa. */
  opcionais: { nome: string; valor: number; moeda: string }[];
};

const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const ROTULO_GRUPO: Record<string, string> = {
  program: "Curso",
  accommodation: "Acomodação",
  insurance: "Seguro",
  other: "Outros itens",
};

/**
 * Preco de um pacote. `fixed_price`: o valor fechado e o total. `sum_of_items`:
 * soma dos itens (quantidade x preco) mais as taxas obrigatorias. Devolve null
 * quando nao ha preco confiavel (sem valor, ou moedas misturadas): a vitrine
 * mostra "sob consulta" em vez de chutar.
 */
export function precoDoPacote(
  modo: ModoPrecoPacote,
  precoFechado: { valor: number; moeda: string } | null,
  itens: ItemDoPacote[],
  taxas: TaxaDoPacote[],
): PrecoDoPacote | null {
  const opcionais = taxas
    .filter((t) => !t.obrigatoria)
    .map((t) => ({ nome: t.nome, valor: round2(t.valor), moeda: t.moeda }));

  if (modo === "fixed_price") {
    if (!precoFechado || !(precoFechado.valor > 0)) return null;
    const obrigatorias = taxas.filter((t) => t.obrigatoria);
    if (obrigatorias.some((t) => t.moeda !== precoFechado.moeda)) return null;
    const partes: ParteDoPreco[] = [{ rotulo: "Programa completo", valor: round2(precoFechado.valor) }];
    for (const t of obrigatorias) partes.push({ rotulo: t.nome, valor: round2(t.valor) });
    return {
      moeda: precoFechado.moeda,
      total: round2(partes.reduce((s, p) => s + p.valor, 0)),
      partes: partes.length === 1 ? [] : partes,
      opcionais,
    };
  }

  if (itens.length === 0) return null;
  const moeda = itens[0].moeda;
  if (itens.some((i) => i.moeda !== moeda || !(i.precoUnitario > 0))) return null;
  const obrigatorias = taxas.filter((t) => t.obrigatoria);
  if (obrigatorias.some((t) => t.moeda !== moeda)) return null;

  const porGrupo = new Map<string, number>();
  for (const i of itens) {
    // Arredonda cada linha, depois soma (spec 2.3: nunca arredondar a soma).
    porGrupo.set(i.grupo, round2((porGrupo.get(i.grupo) ?? 0) + round2(i.quantidade * i.precoUnitario)));
  }
  const partes: ParteDoPreco[] = [];
  for (const [grupo, valor] of porGrupo) {
    partes.push({ rotulo: ROTULO_GRUPO[grupo] ?? "Outros itens", valor });
  }
  for (const t of obrigatorias) partes.push({ rotulo: t.nome, valor: round2(t.valor) });
  return { moeda, total: round2(partes.reduce((s, p) => s + p.valor, 0)), partes, opcionais };
}

// ---------------------------------------------------------------------------
// Formatacao
// ---------------------------------------------------------------------------

const numeroPtBr = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const numeroPtBr2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "CAD 17.470" (sem centavos quando inteiro) — codigo da moeda, nunca so simbolo. */
export function formatarMoeda(valor: number, moeda: string): string {
  const v = round2(valor);
  const texto = Number.isInteger(v) ? numeroPtBr.format(v) : numeroPtBr2.format(v);
  return `${moeda} ${texto}`;
}

/** "R$ 6.872" — estimativa em reais. */
export function formatarBRL(valor: number): string {
  const v = Math.round(valor);
  return `R$ ${numeroPtBr.format(v)}`;
}

/** Estimativa em reais: valor x VET do dia. Null se nao ha cotacao. */
export function estimarBRL(valor: number, vet: number | null | undefined): number | null {
  if (!vet || !(vet > 0)) return null;
  return round2(valor * vet);
}

/** 'YYYY-MM-DD' -> 'dd/mm/aaaa'; 'YYYY-MM' -> 'mm/aaaa'; outro texto passa direto. */
export function formatarData(texto: string): string {
  const completa = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  if (completa) return `${completa[3]}/${completa[2]}/${completa[1]}`;
  const mes = /^(\d{4})-(\d{2})$/.exec(texto);
  if (mes) return `${mes[2]}/${mes[1]}`;
  return texto;
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "5 de julho a 13 de agosto de 2027" a partir de duas datas ISO. */
export function formatarPeriodo(inicio: string | null, fim: string | null): string | null {
  if (!inicio) return null;
  const a = /^(\d{4})-(\d{2})-(\d{2})/.exec(inicio);
  if (!a) return null;
  const [, ano, mes, dia] = a;
  const ini = { ano: Number(ano), mes: Number(mes), dia: Number(dia) };
  const b = fim ? /^(\d{4})-(\d{2})-(\d{2})/.exec(fim) : null;
  if (!b) return `${ini.dia} de ${MESES[ini.mes - 1]} de ${ini.ano}`;
  const f = { ano: Number(b[1]), mes: Number(b[2]), dia: Number(b[3]) };
  if (f.ano === ini.ano && f.mes === ini.mes) {
    return `${ini.dia} a ${f.dia} de ${MESES[f.mes - 1]} de ${f.ano}`;
  }
  if (f.ano === ini.ano) {
    return `${ini.dia} de ${MESES[ini.mes - 1]} a ${f.dia} de ${MESES[f.mes - 1]} de ${f.ano}`;
  }
  return `${ini.dia} de ${MESES[ini.mes - 1]} de ${ini.ano} a ${f.dia} de ${MESES[f.mes - 1]} de ${f.ano}`;
}

// ---------------------------------------------------------------------------
// Formas de pagamento (product.attributes.payment_terms)
// ---------------------------------------------------------------------------

export type LinhaPagamento = { rotulo: string; detalhe: string };
export type ResumoPagamento = { linhas: LinhaPagamento[]; observacoes: string[] };

type Obj = Record<string, unknown>;
const ehObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const txt = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * Converte `attributes.payment_terms` em linhas de leitura. Tolerante: campo
 * ausente nao quebra, so some. Nao inventa nada que nao esteja no catalogo.
 */
export function resumirPagamento(attributes: unknown): ResumoPagamento | null {
  if (!ehObj(attributes) || !ehObj(attributes.payment_terms)) return null;
  const pt = attributes.payment_terms;
  const moeda = txt(pt.moeda) ?? "";
  const dinheiro = (v: number | null) => (v == null ? null : formatarMoeda(v, moeda));
  const linhas: LinhaPagamento[] = [];
  const observacoes: string[] = [];

  // Cronograma em etapas (UBC).
  if (Array.isArray(pt.cronograma)) {
    for (const e of pt.cronograma) {
      if (!ehObj(e)) continue;
      const quando = txt(e.quando);
      const oQue = txt(e.o_que);
      if (!quando || !oQue) continue;
      const valor = dinheiro(num(e.valor));
      const detalhe = txt(e.detalhe);
      linhas.push({
        rotulo: /^no /i.test(quando) ? quando.charAt(0).toUpperCase() + quando.slice(1) : `Até ${formatarData(quando)}`,
        detalhe: [oQue, valor, detalhe ? `(${detalhe})` : null].filter(Boolean).join(": ").replace(": (", " ("),
      });
    }
  }

  // Entrada + saldo (FISK) ou entrada + parcelas (Malta).
  if (ehObj(pt.entrada)) {
    const valor = dinheiro(num(pt.entrada.valor));
    const quando = txt(pt.entrada.quando);
    const taxa = dinheiro(num(pt.entrada.taxa_servico));
    const deposito = dinheiro(num(pt.entrada.deposito_por_curso));
    if (valor) {
      // Entrada composta: taxa da EXP Tour (uma vez) + deposito da instituicao (por curso).
      const composicao = taxa && deposito ? ` (${taxa} de taxa de serviço EXP Tour + ${deposito} de depósito por curso)` : "";
      linhas.push({
        rotulo: "Entrada",
        detalhe: `${valor}${composicao}${quando ? `, em ${formatarData(quando)}` : ""}`,
      });
    }
  }
  if (ehObj(pt.saldo)) {
    const valor = dinheiro(num(pt.saldo.valor));
    const metodo = txt(pt.saldo.metodo);
    const ate = txt(pt.saldo.parcelas_ate);
    if (valor) {
      const partes = [valor];
      if (metodo === "pix") partes.push("no Pix");
      if (pt.saldo.juros === false) partes.push("sem juros");
      if (ate) partes.push(`parcelado até ${formatarData(ate)}`);
      linhas.push({ rotulo: "Saldo", detalhe: partes.join(", ") });
    }
  }
  if (ehObj(pt.parcelas)) {
    const qtd = num(pt.parcelas.quantidade);
    const valor = num(pt.parcelas.valor);
    const ultima = num(pt.parcelas.ultima);
    const metodo = txt(pt.metodo_saldo);
    if (qtd && valor != null) {
      let detalhe = `${qtd} parcelas${metodo === "pix" ? " no Pix" : ""}`;
      if (ultima != null && ultima !== valor) {
        detalhe += `: ${qtd - 1} de ${dinheiro(valor)} e a última de ${dinheiro(ultima)}`;
      } else {
        detalhe += ` de ${dinheiro(valor)}`;
      }
      linhas.push({ rotulo: "Parcelas", detalhe });
    }
  }

  const gst = num(pt.gst_pct);
  if (gst != null) {
    observacoes.push(`Imposto GST de ${numeroPtBr.format(gst)}% cobrado à parte, sobre ${txt(pt.gst_incide_sobre) ?? "os valores do programa"}.`);
  }
  const cambio = txt(pt.cambio) ?? (pt.cambio_projetado != null ? txt(pt.cambio_nota) : null);
  if (cambio) observacoes.push(`Câmbio: ${cambio.charAt(0).toLowerCase()}${cambio.slice(1)}.`.replace(/\.\.$/, "."));
  if (pt.needs_reschedule === true) {
    observacoes.push("O calendário exato de pagamento é combinado na reserva.");
  }

  if (linhas.length === 0 && observacoes.length === 0) return null;
  return { linhas, observacoes };
}

// ---------------------------------------------------------------------------
// HTML de descricao
// ---------------------------------------------------------------------------

const TAGS_PERMITIDAS = new Set(["p", "br", "strong", "em", "ul", "ol", "li"]);

/**
 * Sanitizador MINIMO para o HTML de descricao do catalogo: so mantem tags de
 * texto simples, sem atributos; remove script/style com o conteudo. Defesa em
 * profundidade: o conteudo e autorado pelo admin, mas vai a pagina publica.
 */
export function sanitizarHtmlSimples(html: string | null | undefined): string {
  if (!html) return "";
  const semBlocos = html.replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, "");
  return semBlocos.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (tag, nome: string) => {
    const n = nome.toLowerCase();
    if (!TAGS_PERMITIDAS.has(n)) return "";
    return tag.startsWith("</") ? `</${n}>` : n === "br" ? "<br>" : `<${n}>`;
  });
}

// ---------------------------------------------------------------------------
// Contato
// ---------------------------------------------------------------------------

/** wa.me com mensagem pronta sobre o programa. */
export function linkWhatsAppPrograma(whatsapp: string, nomePrograma: string): string {
  const numero = whatsapp.replace(/[^0-9]/g, "");
  const texto = `Olá! Quero saber mais sobre o programa "${nomePrograma}".`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

// ---------------------------------------------------------------------------
// Chips do cartao (idade, grupo) a partir de product.attributes
// ---------------------------------------------------------------------------

/** Rotulos curtos para o cartao: faixa etaria e formato de grupo. */
export function chipsDoPrograma(attributes: unknown): string[] {
  if (!ehObj(attributes)) return [];
  const chips: string[] = [];
  const min = num(attributes.idade_min);
  const max = num(attributes.idade_max);
  if (min != null && max != null) chips.push(`${min} a ${max} anos`);
  else if (min != null) chips.push(`${min}+ anos`);
  if (attributes.grupo === true) {
    const n = num(attributes.grupo_tamanho);
    chips.push(n ? `Viagem em grupo (${n} participantes)` : "Viagem em grupo");
  }
  return chips;
}

/**
 * Resumo das sessoes de um programa com varias datas (cursos on-campus):
 * "Sessões 1, 2 e 3" quando os rotulos seguem "Sessão N", senao os rotulos
 * separados por " · ". Null se o programa nao tem sessoes.
 */
export function resumoSessoes(attributes: unknown): string | null {
  if (!ehObj(attributes) || !Array.isArray(attributes.sessoes)) return null;
  const rotulos = attributes.sessoes
    .map((s) => (ehObj(s) ? txt(s.rotulo) : null))
    .filter((r): r is string => r != null);
  if (rotulos.length === 0) return null;
  const numeros = rotulos.map((r) => /^Sessão (\d+)$/.exec(r)?.[1]);
  if (numeros.every((n) => n != null)) {
    const ns = numeros as string[];
    if (ns.length === 1) return `Sessão ${ns[0]}`;
    return `Sessões ${ns.slice(0, -1).join(", ")} e ${ns[ns.length - 1]}`;
  }
  return rotulos.join(" · ");
}

/** Valor ADICIONAL da residencia (opcional) lido do catalogo, ou null. */
export function adicionalResidencia(attributes: unknown): { valor: number; moeda: string } | null {
  if (!ehObj(attributes) || !ehObj(attributes.acomodacao) || !ehObj(attributes.acomodacao.residencia)) return null;
  const r = attributes.acomodacao.residencia;
  const valor = num(r.valor);
  const moeda = txt(r.moeda);
  return valor != null && valor > 0 && moeda ? { valor, moeda: moeda.toUpperCase() } : null;
}

/** Programa agrupado numa colecao da vitrine (ex.: os cursos da UBC). */
export function colecaoDoPrograma(attributes: unknown): { titulo: string; descricao: string | null } | null {
  if (!ehObj(attributes)) return null;
  const titulo = txt(attributes.colecao_titulo);
  return titulo ? { titulo, descricao: txt(attributes.colecao_descricao) } : null;
}

/**
 * Quem pode abrir /vitrine e /api/vitrine diretamente. So o dominio configurado
 * em VITRINE_HOSTS (producao) ou deploys que nao sao de producao (preview da
 * Vercel e dev local). Em producao fora desses hosts, a vitrine nao existe:
 * evita expor o catalogo de um tenant sob a marca de outro. Falha fechada.
 */
export function acessoVitrinePermitido(opts: {
  host: string;
  hostsVitrine: string[];
  vercelEnv?: string | null;
  nodeEnv?: string | null;
}): boolean {
  const host = opts.host.toLowerCase().replace(/:\d+$/, "");
  if (opts.hostsVitrine.includes(host)) return true;
  if (opts.vercelEnv) return opts.vercelEnv !== "production";
  return opts.nodeEnv !== "production";
}
