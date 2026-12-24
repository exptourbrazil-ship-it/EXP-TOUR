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
