import { adicionalResidencia, estimarBRL, formatarBRL, formatarData, formatarMoeda, resumoSessoes } from "@/lib/vitrine";
import type { ProgramaVitrine } from "@/lib/vitrine-service";

// Bloco de preco da vitrine: total na moeda do programa e estimativa em reais.
// O valor vem pronto do servidor (nunca calculado aqui). Sem preco vigente, diz
// "sob consulta" em vez de mostrar numero inventado.
export default function PrecoBloco({
  programa,
  tamanho = "card",
}: {
  programa: ProgramaVitrine;
  tamanho?: "card" | "destaque";
}) {
  const { preco, vet, dataCambio } = programa;
  if (!preco) {
    return (
      <div>
        <p className="text-sm font-medium text-neutral-600">Preço sob consulta</p>
        <p className="text-xs text-neutral-500">Fale com a EXP Tour para receber a proposta.</p>
      </div>
    );
  }
  const brl = estimarBRL(preco.total, vet);
  // Curso com sessoes: o valor e do CURSO; a residencia e opcional e entra a parte.
  const comSessoes = resumoSessoes(programa.atributos) != null;
  const residencia = comSessoes ? adicionalResidencia(programa.atributos) : null;
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-widest text-brand-golddark">
        {comSessoes ? "Valor do curso" : "Total por aluno"}
      </p>
      <p className={`font-serif text-brand ${tamanho === "destaque" ? "text-4xl" : "text-2xl"}`}>
        {formatarMoeda(preco.total, preco.moeda)}
      </p>
      {brl != null && (
        <p className="text-sm text-neutral-600">
          Cerca de {formatarBRL(brl)}
          {tamanho === "destaque" && dataCambio ? (
            <span className="block text-xs text-neutral-500">
              Estimativa pelo câmbio de {formatarData(dataCambio)}. O valor em reais é o do dia de cada pagamento.
            </span>
          ) : null}
        </p>
      )}
      {residencia && residencia.moeda === preco.moeda ? (
        <p className="mt-1 text-xs text-neutral-600">
          Residência opcional: + {formatarMoeda(residencia.valor, residencia.moeda)} por sessão
        </p>
      ) : null}
    </div>
  );
}
