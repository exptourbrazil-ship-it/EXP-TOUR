import Image from "next/image";
import Link from "next/link";
import PrecoBloco from "@/components/vitrine/PrecoBloco";
import { chipsDoPrograma, formatarPeriodo, resumoSessoes } from "@/lib/vitrine";
import { rotuloPais } from "@/lib/paises";
import { fotoDoCartao } from "@/lib/vitrine-fotos";
import type { ProgramaVitrine } from "@/lib/vitrine-service";

// Cartao de programa. A faixa de cima mostra a foto real do programa; sem ela,
// um ESPACO RESERVADO identificado. Nada de banco de imagem nem foto inventada.
export default function ProgramaCard({ programa, base }: { programa: ProgramaVitrine; base: string }) {
  // Cursos com varias sessoes mostram as sessoes, nao o intervalo geral de datas.
  const periodo = resumoSessoes(programa.atributos) ?? formatarPeriodo(programa.inicio, programa.fim);
  const chips = chipsDoPrograma(programa.atributos);
  const href = `${base}/programas/${programa.slug}`;
  const foto = fotoDoCartao(programa.nome);
  return (
    <article className="group flex flex-col gap-3">
      <div className="relative flex aspect-[4/3] items-end overflow-hidden rounded-2xl bg-brand-cream p-4 transition group-hover:shadow-flutua">
        {foto ? (
          <>
            <Image
              src={foto.src}
              alt={foto.alt}
              fill
              sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
              className="object-cover"
            />
            {/* Escurece a base para a cidade ter contraste sobre a foto */}
            <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-brand/85 via-brand/20 to-transparent" />
          </>
        ) : null}
        <p className={`relative font-serif text-2xl ${foto ? "text-brand-cream" : "text-brand"}`}>
          {programa.cidade}
          {programa.pais ? (
            <span className={foto ? "text-brand-gold" : "text-brand-golddark"}>, {rotuloPais(programa.pais)}</span>
          ) : null}
        </p>
        {foto ? null : (
          <span className="absolute right-3 top-3 rounded-full bg-white px-3 py-1 text-xs text-[#6a6a6a]">
            Foto do programa a enviar
          </span>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-3">
        <div>
          <h2 className="font-serif text-base leading-snug text-[#222222]">
            <Link href={href} className="hover:underline focus-visible:underline">
              {programa.nome}
            </Link>
          </h2>
          {periodo ? <p className="mt-1 text-sm text-[#6a6a6a]">{periodo}</p> : null}
        </div>
        {chips.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {chips.map((c) => (
              <li key={c} className="rounded-full border border-[#dddddd] px-3 py-1 text-xs font-medium text-brand">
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
