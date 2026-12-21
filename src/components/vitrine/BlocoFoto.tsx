import Image from "next/image";
import type { FotoHome } from "@/lib/vitrine-fotos";

// Bloco de foto da homepage. Com foto real (src/lib/vitrine-fotos.ts) mostra a
// imagem; sem ela, mostra um espaco reservado identificado, nunca imagem inventada.
export default function BlocoFoto({
  foto,
  rotulo,
  className = "",
  delay = 0,
}: {
  foto: FotoHome | null;
  rotulo: string;
  className?: string;
  delay?: number;
}) {
  return (
    <div
      className={`bento-in reveal group relative min-h-[11rem] overflow-hidden rounded-3xl ${className}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      {foto ? (
        <Image src={foto.src} alt={foto.alt} fill sizes="(min-width: 1024px) 50vw, 100vw" className="foto-parallax object-cover" />
      ) : (
        <div className="flex h-full min-h-[11rem] flex-col items-start justify-end gap-1 border-2 border-dashed border-brand-gold/60 bg-brand-cream p-5">
          <span className="rounded-full border border-brand-gold/60 px-2 py-0.5 text-xs font-medium text-brand">
            Foto a enviar
          </span>
          <span className="text-sm text-neutral-600">{rotulo}</span>
        </div>
      )}
    </div>
  );
}
