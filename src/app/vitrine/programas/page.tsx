import ProgramaCard from "@/components/vitrine/ProgramaCard";
import { baseVitrine } from "@/lib/vitrine-rota";
import { listarProgramasVitrine, type ProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { colecaoDoPrograma, linkWhatsAppPrograma } from "@/lib/vitrine";

export const dynamic = "force-dynamic";

export const metadata = { title: "Programas" };

export default async function VitrineProgramas() {
  const base = await baseVitrine();
  const brand = getTenantBrand(slugTenantVitrine());
  let programas: ProgramaVitrine[] = [];
  let falhou = false;
  try {
    programas = await listarProgramasVitrine();
  } catch {
    // Sem detalhe tecnico na pagina publica; o erro real fica no log do servidor.
    falhou = true;
  }

  // Cursos de uma mesma colecao (ex.: UBC Future Global Leaders) ficam numa secao propria.
  const avulsos = programas.filter((p) => colecaoDoPrograma(p.atributos) == null);
  const colecoes = new Map<string, { descricao: string | null; programas: ProgramaVitrine[] }>();
  for (const p of programas) {
    const c = colecaoDoPrograma(p.atributos);
    if (!c) continue;
    const grupo = colecoes.get(c.titulo) ?? { descricao: c.descricao, programas: [] };
    grupo.programas.push(p);
    colecoes.set(c.titulo, grupo);
  }

  return (
    <>
      <section className="bg-brand pb-14 pt-10 text-brand-cream">
        <div className="mx-auto max-w-5xl px-5">
          <p className="text-xs font-semibold uppercase tracking-widest text-brand-gold">Programas EXP Tour</p>
          <h1 className="mt-3 max-w-2xl font-serif text-4xl leading-tight sm:text-5xl">
            Intercâmbio com acompanhamento do primeiro formulário ao voo de volta
          </h1>
          <p className="mt-4 max-w-xl text-base text-brand-cream/85">
            Escolha o programa, veja o que está incluso e como pagar. Nossa equipe acompanha a família em cada etapa.
          </p>
        </div>
      </section>

      {falhou || programas.length === 0 || avulsos.length > 0 ? (
      <section className="mx-auto max-w-5xl px-5 py-12" aria-labelledby="titulo-programas">
        <h2 id="titulo-programas" className="font-serif text-3xl text-brand">
          Próximos programas
        </h2>

        {falhou ? (
          <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-6">
            <p className="font-medium text-brand">Não conseguimos carregar os programas agora.</p>
            <p className="mt-1 text-sm text-neutral-600">Tente de novo em instantes ou fale com a nossa equipe.</p>
            <a
              href={linkWhatsAppPrograma(brand.supportWhatsApp, "da EXP Tour")}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg"
            >
              Falar no WhatsApp
            </a>
          </div>
        ) : programas.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-6">
            <p className="font-medium text-brand">Estamos preparando os próximos programas.</p>
            <p className="mt-1 text-sm text-neutral-600">
              Fale com a nossa equipe e conte o que você procura: destino, época e idade do estudante.
            </p>
            <a
              href={linkWhatsAppPrograma(brand.supportWhatsApp, "da EXP Tour")}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg"
            >
              Falar no WhatsApp
            </a>
          </div>
        ) : avulsos.length > 0 ? (
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {avulsos.map((p) => (
              <ProgramaCard key={p.id} programa={p} base={base} />
            ))}
          </div>
        ) : null}
      </section>
      ) : (
        <div className="pt-12" />
      )}

      {Array.from(colecoes.entries()).map(([titulo, grupo], i) => (
        <section key={titulo} className="mx-auto max-w-5xl px-5 pb-12" aria-labelledby={`colecao-${i}`}>
          <h2 id={`colecao-${i}`} className="font-serif text-3xl text-brand">
            {titulo}
          </h2>
          {grupo.descricao ? <p className="mt-2 max-w-2xl text-sm text-neutral-700">{grupo.descricao}</p> : null}
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {grupo.programas.map((p) => (
              <ProgramaCard key={p.id} programa={p} base={base} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
