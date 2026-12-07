import ProgramaCard from "@/components/vitrine/ProgramaCard";
import { baseVitrine } from "@/lib/vitrine-rota";
import { listarProgramasVitrine, type ProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { linkWhatsAppPrograma } from "@/lib/vitrine";

export const dynamic = "force-dynamic";

export default async function VitrineHome() {
  const base = await baseVitrine();
  const brand = getTenantBrand(process.env.CATALOGO_TENANT_SLUG ?? "forio");
  let programas: ProgramaVitrine[] = [];
  let falhou = false;
  try {
    programas = await listarProgramasVitrine();
  } catch {
    // Sem detalhe tecnico na pagina publica; o erro real fica no log do servidor.
    falhou = true;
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
        ) : (
          <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {programas.map((p) => (
              <ProgramaCard key={p.id} programa={p} base={base} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
