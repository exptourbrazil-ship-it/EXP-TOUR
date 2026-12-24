// Plano de pagamento de uma compra feita no site (PURO, testavel com node --test).
// O numero de parcelas depende da data da compra: quanto mais tarde, menos
// parcelas, sempre quitando ate a data-limite do programa.
//
//   - data-limite = 30 dias antes do inicio (Clausula 7.4) ou, se o programa
//     tiver `payment_terms.quitacao_ate` anterior a isso, essa data (UBC);
//   - parcelas mensais todo dia 15, a primeira 30 dias apos a compra;
//   - sem nenhum dia 15 na janela: parcela unica na data-limite;
//   - data-limite ja chegou: devolve null (nao vende pelo site).
import {
  dataLimiteQuitacaoProposta,
  dividirValorParcelas,
  somaParcelasConfere,
  vencimentosAteLimite,
  type ParcelaConversao,
} from "./parcelas.ts";
import { formatarData, formatarMoeda, type ResumoPagamento } from "./vitrine.ts";

export type PlanoCompra = { limite: string; parcelas: ParcelaConversao[] };

export function montarPlanoCompra(args: {
  total: number; // na moeda do programa
  entrada: number; // paga no Pix do checkout
  hojeISO: string;
  inicioISO: string | null | undefined;
  quitacaoAteISO?: string | null;
}): PlanoCompra | null {
  const total = Math.round(args.total * 100) / 100;
  const entrada = Math.round(args.entrada * 100) / 100;
  if (!(total > 0) || !(entrada > 0) || entrada > total) return null;
  // Sem data de inicio nao ha como aplicar a regra dos 30 dias: falha fechada.
  if (!args.inicioISO) return null;
  const limite = dataLimiteQuitacaoProposta(args.inicioISO, args.quitacaoAteISO);
  const hoje = args.hojeISO.slice(0, 10);
  if (!limite || limite <= hoje) return null;

  const parcelas: ParcelaConversao[] = [
    { numero: 1, descricao: "Entrada", valor: entrada, vencimento: hoje, is_entrada: true },
  ];
  const saldo = Math.round((total - entrada) * 100) / 100;
  if (saldo > 0) {
    const datas = vencimentosAteLimite(hoje, limite);
    const vencimentos = datas.length > 0 ? datas : [limite];
    const valores = dividirValorParcelas(saldo, vencimentos.length);
    vencimentos.forEach((vencimento, i) => {
      parcelas.push({
        numero: i + 2,
        descricao: `Pagamento ${i + 1} de ${vencimentos.length}`,
        valor: valores[i],
        vencimento,
        is_entrada: false,
      });
    });
  }
  return somaParcelasConfere(parcelas.map((p) => p.valor), total) ? { limite, parcelas } : null;
}

type Obj = Record<string, unknown>;
const ehObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Troca as linhas fixas de "Saldo" e "Parcelas" do catalogo pelo plano de quem
// compra HOJE. So vale para programas de entrada + saldo simples: cronograma em
// etapas (UBC), entrada composta e calendario a combinar ficam como estao.
export function resumoComPlanoDeHoje(
  resumo: ResumoPagamento | null,
  attributes: unknown,
  compra: { total: number; moeda: string; hojeISO: string; inicioISO: string | null | undefined },
): ResumoPagamento | null {
  if (!resumo || !ehObj(attributes) || !ehObj(attributes.payment_terms)) return resumo;
  const pt = attributes.payment_terms;
  const contrato = totalDoContrato([{ valor: compra.total, attributes }]);
  if (!contrato || !ehObj(pt.entrada) || pt.moeda !== compra.moeda) return resumo;
  const plano = montarPlanoCompra({
    total: contrato.total,
    entrada: Number(pt.entrada.valor),
    hojeISO: compra.hojeISO,
    inicioISO: compra.inicioISO,
    quitacaoAteISO: contrato.quitacaoAte,
  });
  // As parcelas substituem saldo, parcelas fixas e o cronograma em etapas.
  const fixas = resumo.linhas.filter((l) => l.rotulo === "Entrada");
  const comAcrescimo = contrato.total !== compra.total;
  if (!plano) {
    return { ...resumo, linhas: [...fixas, { rotulo: "Saldo", detalhe: "Prazo de parcelamento encerrado: combine o pagamento com a equipe." }] };
  }
  const mensais = plano.parcelas.filter((x) => !x.is_entrada);
  if (mensais.length === 0) return resumo;
  const dinheiro = (v: number) => formatarMoeda(v, compra.moeda);
  const primeira = mensais[0];
  const ultima = mensais[mensais.length - 1];
  const via = pt.metodo_saldo === "pix" ? " no Pix" : "";
  let detalhe: string;
  if (mensais.length === 1) {
    detalhe = `1 pagamento${via} de ${dinheiro(primeira.valor)} até ${formatarData(primeira.vencimento)}`;
  } else {
    const valores = ultima.valor === primeira.valor
      ? `${mensais.length} parcelas${via} de ${dinheiro(primeira.valor)}`
      : `${mensais.length} parcelas${via}: ${mensais.length - 1} de ${dinheiro(primeira.valor)} e a última de ${dinheiro(ultima.valor)}`;
    detalhe = `${valores}, todo dia 15, de ${formatarData(primeira.vencimento)} a ${formatarData(ultima.vencimento)}`;
  }
  return {
    linhas: [...fixas, { rotulo: "Parcelas", detalhe }],
    observacoes: [
      ...(comAcrescimo
        ? [
            ...resumo.observacoes.filter((o) => !o.startsWith("Imposto GST")),
            `Total de ${dinheiro(contrato.total)}, já com a taxa de serviço EXP Tour e o GST (curso sem residência).`,
          ]
        : resumo.observacoes),
      `Parcelamento calculado para compra hoje, com quitação até ${formatarData(plano.limite)}. Comprando mais tarde, são menos parcelas.`,
    ],
  };
}

// Valor TOTAL do contrato de uma reserva e a data-limite propria do programa.
// Soma os cursos (ja com a residencia escolhida); quando a entrada tem taxa de
// servico da EXP Tour, soma a taxa TOTAL uma vez (`taxa_servico_total`); aplica o
// GST sobre tudo. Falha fechada: taxa sem total definido => null (nao gera
// parcelas automaticamente).
export function totalDoContrato(
  itens: Array<{ valor: number; attributes: unknown }>,
): { total: number; quitacaoAte: string | null } | null {
  let soma = 0;
  let taxa = 0;
  let gst = 0;
  let quitacaoAte: string | null = null;
  for (const item of itens) {
    if (!(item.valor > 0) || !ehObj(item.attributes) || !ehObj(item.attributes.payment_terms)) return null;
    const pt = item.attributes.payment_terms;
    if (pt.needs_reschedule === true) return null;
    // Programa com cronograma em etapas (UBC): a pagina ainda mostra as etapas,
    // nao as parcelas. So gera conta automatica quando o catalogo declarar o
    // parcelamento mensal (junto com a pagina exibindo o mesmo plano).
    if (Array.isArray(pt.cronograma) && pt.parcelamento_mensal !== true) return null;
    soma += item.valor;
    if (ehObj(pt.entrada) && pt.entrada.taxa_servico != null) {
      const totalTaxa = Number(pt.taxa_servico_total);
      if (!(totalTaxa >= Number(pt.entrada.taxa_servico))) return null;
      taxa = Math.max(taxa, totalTaxa);
    }
    if (pt.gst_pct != null) {
      const pct = Number(pt.gst_pct);
      if (!(pct >= 0 && pct < 30)) return null;
      gst = Math.max(gst, pct);
    }
    if (pt.quitacao_ate != null) {
      if (typeof pt.quitacao_ate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(pt.quitacao_ate)) return null;
      if (!quitacaoAte || pt.quitacao_ate < quitacaoAte) quitacaoAte = pt.quitacao_ate;
    }
  }
  if (!(soma > 0)) return null;
  return { total: Math.round((soma + taxa) * (100 + gst)) / 100, quitacaoAte };
}
