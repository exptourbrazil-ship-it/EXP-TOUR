import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReservaForm, { type CarrinhoReserva, type CursoCatalogo } from "@/components/vitrine/ReservaForm";
import { baseVitrine } from "@/lib/vitrine-rota";
import { carregarProgramaVitrine, listarProgramasVitrine, type ProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { MAX_CURSOS_POR_PEDIDO, entradaDoPagamento, opcoesDoPrograma, reservaAberta } from "@/lib/pedido-vitrine";
import { colecaoDoPrograma, estimarBRL, formatarBRL, formatarData, formatarMoeda, formatarPeriodo, linkWhatsAppPrograma } from "@/lib/vitrine";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

// Pagina de compra: nunca indexada.
export const metadata: Metadata = { title: "Reservar", robots: { index: false, follow: false } };

// Curso como a tela o recebe, ou null se nao pode ser reservado agora.
function cursoParaTela(p: Pick<ProgramaVitrine, "slug" | "nome" | "visibilidade" | "preco" | "atributos">, hoje: string): CursoCatalogo | null {
  if (p.visibilidade !== "sellable" || !p.preco) return null;
  if (!reservaAberta(p.atributos, hoje).aberta) return null;
  const o = opcoesDoPrograma(p.atributos, p.preco.moeda);
  if (!o || o.sessoes.length === 0 || o.acomodacoes.length === 0) return null;
  const res = o.acomodacoes.find((a) => a.codigo === "residencia");
  const sem = o.acomodacoes.find((a) => a.codigo === "sem_residencia");
  const a = p.atributos as { curso_nome?: unknown; formato_curso?: unknown };
  return {
    slug: p.slug,
    nome: typeof a.curso_nome === "string" && a.curso_nome ? a.curso_nome : p.nome,
    formato: typeof a.formato_curso === "string" ? a.formato_curso : null,
    cursoValor: p.preco.total,
    sessoes: o.sessoes.map((s) => ({
      codigo: s.codigo,
      rotulo: s.rotulo,
      periodo: formatarPeriodo(s.inicio, s.fim) ?? "",
      inicio: s.inicio,
      fim: s.fim,
      residenciaInicio: s.residenciaInicio,
      residenciaFim: s.residenciaFim,
      residenciaPeriodo: formatarPeriodo(s.residenciaInicio, s.residenciaFim),
    })),
    residencia: res ? { rotulo: res.rotulo, detalhe: res.detalhe, valor: res.valor } : null,
    semResidencia: sem ? { rotulo: sem.rotulo, detalhe: sem.detalhe } : null,
    atributos: { payment_terms: (p.atributos as { payment_terms?: unknown }).payment_terms },
  };
}

export default async function ReservarPage({ params }: Props) {
  const { slug } = await params;
  const base = await baseVitrine();
  const brand = getTenantBrand(slugTenantVitrine());
  const p = await carregarProgramaVitrine(slug).catch(() => null);
  if (!p) notFound();

  const entrada = entradaDoPagamento(p.atributos);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const janela = reservaAberta(p.atributos, hoje);
  const opcoes = p.preco ? opcoesDoPrograma(p.atributos, p.preco.moeda) : null;
  const opcoesOk = !opcoes || (opcoes.sessoes.length > 0 && opcoes.acomodacoes.length > 0);
  const pode =
    p.visibilidade === "sellable" && entrada != null && p.preco != null && p.preco.moeda === entrada.moeda && opcoesOk && janela.aberta;
  const voltar = `${base}/programas/${p.slug}`;

  if (!pode || !entrada) {
    return (
      <div className="mx-auto max-w-xl px-5 py-12">
        <h1 className="font-serif text-3xl text-brand">
          {janela.aberta ? "Reserva online indisponível" : "Reservas online encerradas"}
        </h1>
        <p className="mt-3 text-sm text-neutral-700">
          {janela.aberta
            ? "Este programa ainda não aceita reserva pelo site. Fale com a nossa equipe e garantimos a sua vaga."
            : `As reservas pelo site deste programa ${janela.ate ? `foram até ${formatarData(janela.ate)}` : "estão encerradas"}. Fale com a nossa equipe para saber se ainda há vagas.`}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={linkWhatsAppPrograma(brand.supportWhatsApp, p.nome)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[48px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg"
          >
            Falar com a EXP Tour
          </a>
          <Link href={voltar} className="inline-flex min-h-[48px] items-center px-2 text-sm text-brand underline">
            Voltar ao programa
          </Link>
        </div>
      </div>
    );
  }

  const idadeMin = Number((p.atributos as { idade_min?: unknown }).idade_min);
  const canc = (p.atributos as { cancelamento?: unknown }).cancelamento;
  const cancelamento = Array.isArray(canc) ? canc.filter((c): c is string => typeof c === "string") : [];
  const est = estimarBRL(entrada.valor, p.vet);

  // Programa com cursos/sessoes: monta o catalogo de cursos que podem entrar na
  // MESMA reserva (mesma colecao, mesma moeda e mesma composicao da entrada).
  let carrinho: CarrinhoReserva | null = null;
  if (opcoes) {
    const atual = cursoParaTela(p, hoje);
    if (atual) {
      const colecao = colecaoDoPrograma(p.atributos)?.titulo ?? null;
      const combina = colecao != null && entrada.taxaServico != null && entrada.depositoPorCurso != null;
      let catalogo: CursoCatalogo[] = [atual];
      let vet = p.vet;
      if (combina) {
        const todos = await listarProgramasVitrine().catch(() => [] as ProgramaVitrine[]);
        const mesmos = todos.filter((x) => {
          if (x.slug === p.slug || colecaoDoPrograma(x.atributos)?.titulo !== colecao) return false;
          const e = entradaDoPagamento(x.atributos);
          return (
            e != null &&
            x.preco?.moeda === p.preco!.moeda &&
            e.moeda === entrada.moeda &&
            e.taxaServico === entrada.taxaServico &&
            e.depositoPorCurso === entrada.depositoPorCurso
          );
        });
        const outros = mesmos.map((x) => cursoParaTela(x, hoje)).filter((c): c is CursoCatalogo => c != null);
        catalogo = [atual, ...outros].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
        vet = p.vet ?? mesmos.find((x) => x.vet != null)?.vet ?? null;
      }
      carrinho = {
        moeda: p.preco!.moeda,
        vet,
        taxaServico: entrada.taxaServico ?? entrada.valor,
        depositoPorCurso: entrada.depositoPorCurso ?? 0,
        maxCursos: combina ? MAX_CURSOS_POR_PEDIDO : 1,
        catalogo,
        cursoInicial: p.slug,
      };
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-5 py-10">
      <Link href={voltar} className="inline-flex min-h-[44px] items-center text-sm text-brand underline">
        ← Voltar ao programa
      </Link>
      <h1 className="mt-2 font-serif text-3xl text-brand sm:text-4xl">Reservar: {p.nome}</h1>
      <p className="mt-2 text-sm text-neutral-700">
        Preencha os dados, gere o Pix da entrada e a sua vaga fica reservada assim que o pagamento for confirmado.
      </p>
      <div className="mt-8">
        <ReservaForm
          slug={p.slug}
          carrinho={carrinho}
          reservaAteTexto={janela.ate ? formatarData(janela.ate) : null}
          programaNome={p.nome}
          base={base}
          entradaTexto={formatarMoeda(entrada.valor, entrada.moeda)}
          entradaEstimativaBRL={est != null ? formatarBRL(est) : null}
          idadeMinima={Number.isFinite(idadeMin) && idadeMin > 0 ? idadeMin : null}
          cancelamento={cancelamento}
        />
      </div>
    </div>
  );
}
