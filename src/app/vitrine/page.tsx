import Image from "next/image";
import Link from "next/link";
import { Avisos, Baralho, Carrossel, ColunaPalavras } from "@/components/vitrine/Movimento";
import Logo from "@/components/Logo";
import { baseVitrine } from "@/lib/vitrine-rota";
import { listarProgramasVitrine, type ProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { formatarPeriodo, linkWhatsAppPrograma, resumoSessoes } from "@/lib/vitrine";
import { rotuloPais } from "@/lib/paises";
import { destaquesHome, resumoColecoes } from "@/lib/vitrine-home";
import { FOTOS_HOME } from "@/lib/vitrine-fotos";

export const dynamic = "force-dynamic";

const TITULO = "Intercâmbio com acompanhamento do primeiro formulário ao voo de volta";

const FAIXA = ["Vancouver", "UBC", "Reserva com Pix", "Acompanhamento da família", "Programas em grupo"];

const PALAVRAS = ["Escolher", "Reservar", "Embarcar", "Aprender", "Conhecer", "Voltar"];

const AVISOS = [
  { titulo: "Escolha o programa", texto: "Destino, datas e o que está incluso." },
  { titulo: "Reserve com Pix", texto: "A entrada garante a vaga." },
  { titulo: "Acompanhamento", texto: "Da documentação ao voo de volta." },
];

const PASSOS = [
  { n: "1", titulo: "Escolha o programa", texto: "Veja destino, datas, o que está incluso e como pagar." },
  { n: "2", titulo: "Reserve com Pix", texto: "Pague só a entrada para garantir a vaga." },
  { n: "3", titulo: "Nossa equipe acompanha", texto: "Da documentação ao voo de volta, a família tem a quem recorrer." },
];

export default async function VitrineInicio() {
  const base = await baseVitrine();
  const brand = getTenantBrand(slugTenantVitrine());
  let programas: ProgramaVitrine[] = [];
  try {
    programas = await listarProgramasVitrine();
  } catch {
    // Sem detalhe tecnico na pagina publica; o erro real fica no log do servidor.
  }
  const destaques = destaquesHome(programas, 3);
  const colecoes = resumoColecoes(programas);
  const whats = linkWhatsAppPrograma(brand.supportWhatsApp, "da EXP Tour");
  const hrefProgramas = `${base}/programas`;

  return (
    <div className="vitrine-home fundo-vivo">
      {/* Abertura: a marca ocupa a tela e recolhe */}
      <div className="intro fixed inset-0 z-40 flex items-center justify-center bg-brand" aria-hidden="true">
        <div className="intro-marca scale-150 sm:scale-[2.5]">
          <Logo escuro comAssinatura />
        </div>
      </div>
      {/* Abertura: fotos em slides na largura toda, com o titulo por cima */}
      <section
        className="relative flex min-h-[78svh] items-end overflow-hidden bg-brand text-brand-cream"
        aria-labelledby="titulo-abertura"
      >
        {FOTOS_HOME.hero.map((f, k) => (
          <div key={f.src} className="slide absolute inset-0" style={{ animationDelay: `${k * 5}s` }}>
            <Image src={f.src} alt={f.alt} fill sizes="100vw" priority={k === 0} className="object-cover" />
          </div>
        ))}
        {/* Escurece a base para o texto ter contraste sobre qualquer foto */}
        <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-brand via-brand/60 to-brand/10" />
        <div className="relative mx-auto w-full max-w-6xl px-4 pb-10 pt-24 sm:px-5 sm:pb-14">
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-gold">EXP Tour</p>
          <h1 id="titulo-abertura" className="mt-3 max-w-3xl font-serif text-4xl leading-[1.05] sm:text-5xl lg:text-6xl">
            {TITULO.split(" ").map((palavra, i) => (
              <span key={i} className="palavra-in mr-[0.25em]" style={{ animationDelay: `${150 + i * 70}ms` }}>
                {palavra}
              </span>
            ))}
          </h1>
          <p className="mt-4 max-w-md text-base text-brand-cream/90">
            Escolha o programa, veja o que está incluso e como pagar. Nossa equipe acompanha a família em cada etapa.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link
              href={hrefProgramas}
              className="inline-flex min-h-[48px] items-center rounded-lg bg-brand-gold px-6 text-base font-semibold text-brand transition hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-cream"
            >
              Ver programas
            </Link>
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" id="pausar-movimento" className="h-4 w-4 accent-current" />
              Pausar movimento
            </label>
          </div>
        </div>
      </section>

      {/* Carrossel so de fotos, na largura toda, com chamada para os programas */}
      <Carrossel fotos={FOTOS_HOME.carrossel} titulo="Fotos de Vancouver e do campus" className="!rounded-none py-6" />
      <div className="flex justify-center px-4 pt-6">
        <Link
          href={hrefProgramas}
          className="inline-flex min-h-[52px] items-center rounded-lg bg-cta px-8 text-base font-semibold text-cta-fg transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          Conhecer os programas
        </Link>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-5 sm:py-8">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:auto-rows-[minmax(14rem,auto)] lg:grid-cols-4">
        <div
          className="bento-in reveal logo-bento logo-vivo flex min-h-[11rem] lg:col-span-2 items-center justify-center rounded-3xl bg-[#021f12] p-6"
          style={{ animationDelay: "120ms" }}
        >
          <Logo escuro comAssinatura />
        </div>

        <Baralho fotos={FOTOS_HOME.baralho} className="lg:col-span-2" />

        <ColunaPalavras palavras={PALAVRAS} className="sm:col-span-2 lg:col-span-1 lg:row-span-2" />

        {/* Programas em destaque */}
        <section
          className="bento-in reveal card-bento rounded-3xl border border-neutral-200 bg-white p-6 sm:col-span-2 lg:row-span-2"
          style={{ animationDelay: "240ms" }}
          aria-labelledby="titulo-destaques"
        >
          <h2 id="titulo-destaques" className="font-serif text-2xl text-brand">
            Programas em destaque
          </h2>
          {destaques.length > 0 ? (
            <ul className="mt-4 divide-y divide-neutral-200">
              {destaques.map((p) => {
                const periodo = resumoSessoes(p.atributos) ?? formatarPeriodo(p.inicio, p.fim);
                return (
                  <li key={p.id}>
                    <Link
                      href={`${base}/programas/${p.slug}`}
                      className="group flex min-h-[44px] flex-col gap-0.5 py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
                    >
                      <span className="text-xs font-semibold uppercase tracking-widest text-brand-golddark">
                        {p.cidade}
                        {p.pais ? `, ${rotuloPais(p.pais)}` : ""}
                      </span>
                      <span className="font-serif text-lg leading-snug text-brand group-hover:underline">{p.nome}</span>
                      {periodo ? <span className="text-sm text-neutral-600">{periodo}</span> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-neutral-600">
              Estamos preparando os próximos programas. Fale com a nossa equipe e conte o que você procura.
            </p>
          )}
          <Link href={hrefProgramas} className="mt-2 inline-flex min-h-[44px] items-center text-sm font-semibold text-brand underline">
            Ver todos os programas
          </Link>
        </section>

        <Avisos avisos={AVISOS} className="sm:col-span-2 lg:col-span-1 lg:row-span-2" />

        {/* Colecao (ex.: UBC) */}
        {colecoes.slice(0, 1).map((c) => (
          <section
            key={c.titulo}
            className="bento-in reveal card-bento flex flex-col justify-between gap-4 rounded-3xl border border-brand-gold/50 bg-brand-cream p-6 sm:col-span-2 lg:col-span-4"
            style={{ animationDelay: "300ms" }}
          >
            <div>
              <p className="text-xs font-semibold uppercase tracking-widest text-brand-golddark">
                {c.quantidade} cursos para escolher
              </p>
              <h2 className="mt-2 font-serif text-2xl leading-snug text-brand">{c.titulo}</h2>
              {c.descricao ? <p className="mt-2 text-sm text-neutral-700">{c.descricao}</p> : null}
            </div>
            <Link
              href={hrefProgramas}
              className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand underline"
            >
              Ver os cursos
            </Link>
          </section>
        ))}


        {/* Como funciona */}
        <section
          className="bento-in reveal card-bento rounded-3xl border border-neutral-200 bg-white p-6 sm:col-span-2 lg:col-span-3"
          style={{ animationDelay: "480ms" }}
          aria-labelledby="titulo-passos"
        >
          <h2 id="titulo-passos" className="font-serif text-2xl text-brand">
            Como funciona
          </h2>
          <ol className="mt-4 grid gap-5 sm:grid-cols-3">
            {PASSOS.map((p) => (
              <li key={p.n}>
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-semibold text-brand-cream">
                  {p.n}
                </span>
                <p className="mt-2 font-medium text-brand">{p.titulo}</p>
                <p className="mt-1 text-sm text-neutral-600">{p.texto}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Contato */}
        <section
          className="bento-in reveal card-bento flex flex-col justify-between gap-4 rounded-3xl bg-brand-gold/90 p-6 text-brand"
          style={{ animationDelay: "540ms" }}
          aria-labelledby="titulo-contato"
        >
          <h2 id="titulo-contato" className="font-serif text-2xl leading-snug">
            Tem dúvidas? Fale com a equipe
          </h2>
          <a
            href={whats}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center self-start rounded-xl bg-brand px-4 text-sm font-semibold text-brand-cream hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            Falar no WhatsApp
          </a>
        </section>
      </div>

      {/* Faixa em movimento */}
      <div className="reveal mt-3 overflow-hidden rounded-3xl bg-brand py-5" aria-hidden="true">
        <div className="faixa-correndo flex w-max gap-10 whitespace-nowrap font-serif text-4xl text-brand-cream sm:text-6xl">
          {[0, 1].map((k) => (
            <div key={k} className="flex gap-10">
              {FAIXA.map((t) => (
                <span key={`${k}-${t}`} className="flex items-center gap-10">
                  {t}
                  <span className="text-brand-gold">&#10022;</span>
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
