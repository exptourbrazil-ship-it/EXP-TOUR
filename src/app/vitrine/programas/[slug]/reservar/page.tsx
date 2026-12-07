import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import ReservaForm from "@/components/vitrine/ReservaForm";
import { baseVitrine } from "@/lib/vitrine-rota";
import { carregarProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { entradaDoPagamento } from "@/lib/pedido-vitrine";
import { estimarBRL, formatarBRL, formatarMoeda, linkWhatsAppPrograma } from "@/lib/vitrine";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

// Pagina de compra: nunca indexada.
export const metadata: Metadata = { title: "Reservar", robots: { index: false, follow: false } };

export default async function ReservarPage({ params }: Props) {
  const { slug } = await params;
  const base = await baseVitrine();
  const brand = getTenantBrand(process.env.CATALOGO_TENANT_SLUG ?? "forio");
  const p = await carregarProgramaVitrine(slug).catch(() => null);
  if (!p) notFound();

  const entrada = entradaDoPagamento(p.atributos);
  const pode = p.visibilidade === "sellable" && entrada != null && p.preco != null && p.preco.moeda === entrada.moeda;
  const voltar = `${base}/programas/${p.slug}`;

  if (!pode || !entrada) {
    return (
      <div className="mx-auto max-w-xl px-5 py-12">
        <h1 className="font-serif text-3xl text-brand">Reserva online indisponível</h1>
        <p className="mt-3 text-sm text-neutral-700">
          Este programa ainda não aceita reserva pelo site. Fale com a nossa equipe e garantimos a sua vaga.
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
