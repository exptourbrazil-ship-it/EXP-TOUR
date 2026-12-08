import Link from "next/link";
import PrecoBloco from "@/components/vitrine/PrecoBloco";
import { chipsDoPrograma, formatarPeriodo, resumoSessoes } from "@/lib/vitrine";
import { rotuloPais } from "@/lib/paises";
import type { ProgramaVitrine } from "@/lib/vitrine-service";

// Cartao de programa da home. A faixa de cima e um ESPACO RESERVADO identificado
// para a foto real do programa (a EXP Tour envia os arquivos): nada de banco de
// imagem nem foto inventada.
export default function ProgramaCard({ programa, base }: { programa: ProgramaVitrine; base: string }) {
  // Cursos com varias sessoes mostram as sessoes, nao o intervalo geral de datas.
  const periodo = resumoSessoes(programa.atributos) ?? formatarPeriodo(programa.inicio, programa.fim);
  const chips = chipsDoPrograma(programa.atributos);
  const href = `${base}/programas/${programa.slug}`;
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm transition hover:shadow-md">
      <div className="relative flex h-40 items-end bg-brand p-5">
        <p className="font-serif text-2xl text-brand-cream">
          {programa.cidade}
          {programa.pais ? <span className="text-brand-gold">, {rotuloPais(programa.pais)}</span> : null}
        </p>
        <span className="absolute right-3 top-3 rounded-full border border-brand-gold/50 px-2 py-0.5 text-xs text-brand-cream/80">
          Foto do programa a enviar
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div>
          <h2 className="font-serif text-xl leading-snug text-brand">
            <Link href={href} className="hover:underline focus-visible:underline">
              {programa.nome}
            </Link>
          </h2>
          {periodo ? <p className="mt-1 text-sm text-neutral-600">{periodo}</p> : null}
        </div>
        {chips.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <li key={c} className="rounded-full bg-brand-cream px-3 py-1 text-xs font-medium text-brand">
                {c}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-auto flex flex-col gap-3">
          <PrecoBloco programa={programa} />
          <Link
            href={href}
            className="inline-flex min-h-[44px] w-full items-center justify-center whitespace-nowrap rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg transition hover:opacity-90"
          >
            Ver programa
          </Link>
        </div>
      </div>
    </article>
  );
}
