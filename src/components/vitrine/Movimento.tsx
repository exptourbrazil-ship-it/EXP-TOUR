import Image from "next/image";
import type { FotoHome } from "@/lib/vitrine-fotos";

// Blocos com movimento continuo da homepage (so CSS, sem JavaScript no cliente).
// Os keyframes ficam em globals.css ("Homepage da vitrine"). Conteudo duplicado
// para o laco sem emenda fica com aria-hidden.

const BLOCO = "relative h-full min-h-[14rem] overflow-hidden rounded-3xl";

/** Tres fotos que se revezam com zoom lento. */
export function FotoRotativa({ fotos, className = "" }: { fotos: FotoHome[]; className?: string }) {
  return (
    <div className={`${BLOCO} bento-in ${className}`}>
      {fotos.slice(0, 3).map((f, i) => (
        <div key={f.src} className="rotativa absolute inset-0" style={{ animationDelay: `${i * 4 - 12}s` }}>
          <Image src={f.src} alt={f.alt} fill sizes="(min-width: 1024px) 50vw, 100vw" priority={i === 0} className="object-cover" />
        </div>
      ))}
    </div>
  );
}

/** Quatro fotos empilhadas: a da frente sai de lado e volta para o fim da pilha. */
export function Baralho({ fotos, className = "" }: { fotos: FotoHome[]; className?: string }) {
  return (
    <div className={`${BLOCO} bento-in bg-white ${className}`}>
      {fotos.slice(0, 4).map((f, i) => (
        <div
          key={f.src}
          className="carta absolute left-1/2 top-1/2 h-40 w-32 overflow-hidden rounded-2xl shadow-lg"
          style={{ animationDelay: `${i * 3 - 12}s` }}
        >
          <Image src={f.src} alt={f.alt} fill sizes="128px" className="object-cover" />
        </div>
      ))}
    </div>
  );
}

/** Fileira de fotos que desliza sem parar. */
export function Carrossel({ fotos, titulo, className = "" }: { fotos: FotoHome[]; titulo: string; className?: string }) {
  return (
    <section className={`${BLOCO} bento-in flex flex-col justify-between gap-3 bg-white py-5 ${className}`} aria-label={titulo}>
      <h2 className="px-6 font-serif text-2xl text-brand">{titulo}</h2>
      <div className="overflow-hidden">
        <div className="deslizando flex w-max gap-3 pr-3">
          {[0, 1].map((k) => (
            <div key={k} className="flex gap-3" aria-hidden={k === 1 ? true : undefined}>
              {fotos.map((f) => (
                <div key={`${k}-${f.src}`} className="relative h-36 w-52 overflow-hidden rounded-2xl">
                  <Image src={f.src} alt={k === 0 ? f.alt : ""} fill sizes="208px" loading="eager" className="object-cover" />
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Palavra grande correndo atras de uma foto com mascara que muda de forma. */
export function Mascara({ foto, palavra, className = "" }: { foto: FotoHome; palavra: string; className?: string }) {
  return (
    <div className={`${BLOCO} bento-in bg-brand-gold ${className}`}>
      <div aria-hidden="true" className="absolute inset-0 flex items-center overflow-hidden">
        <div className="deslizando flex w-max whitespace-nowrap font-serif text-8xl uppercase text-brand-cream">
          {[0, 1].map((k) => (
            <span key={k} className="pr-10">
              {palavra} &#10022; {palavra} &#10022;
            </span>
          ))}
        </div>
      </div>
      <div className="mascara absolute left-1/2 top-1/2 h-[72%] w-[68%] overflow-hidden">
        <Image src={foto.src} alt={foto.alt} fill sizes="(min-width: 1024px) 35vw, 70vw" className="zoom-lento object-cover" />
      </div>
    </div>
  );
}

/** Coluna de palavras que sobe em laco. */
export function ColunaPalavras({ palavras, className = "" }: { palavras: string[]; className?: string }) {
  return (
    <div className={`${BLOCO} bento-in bg-brand-cream px-6 ${className}`}>
      <p className="sr-only">{palavras.join(", ")}</p>
      <div aria-hidden="true" className="coluna-subindo absolute inset-x-6 top-0">
        {[0, 1, 2].map((k) => (
          <ul key={k}>
            {palavras.map((p, i) => (
              <li key={p} className={`h-14 font-serif text-4xl leading-[3.5rem] text-brand ${i % 3 === 2 ? "italic text-brand-golddark" : ""}`}>
                {p}
              </li>
            ))}
          </ul>
        ))}
      </div>
    </div>
  );
}

/** Tres avisos empilhados que se revezam. */
export function Avisos({ avisos, className = "" }: { avisos: { titulo: string; texto: string }[]; className?: string }) {
  return (
    <div className={`${BLOCO} bento-in bg-white ${className}`}>
      {avisos.slice(0, 3).map((a, i) => (
        <div
          key={a.titulo}
          className="aviso absolute inset-x-4 top-1/2 flex h-28 flex-col justify-center rounded-2xl bg-brand px-4 py-3 text-brand-cream shadow-lg"
          style={{ animationDelay: `${i * 3 - 9}s` }}
        >
          <p className="text-sm font-semibold text-brand-gold">{a.titulo}</p>
          <p className="text-sm">{a.texto}</p>
        </div>
      ))}
    </div>
  );
}
