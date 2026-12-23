import type { Metadata } from "next";
import Link from "next/link";
import Logo from "@/components/Logo";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { baseVitrine, ehDominioVitrine } from "@/lib/vitrine-rota";
import { linkWhatsAppPrograma } from "@/lib/vitrine";

// So o dominio publico e indexado. Preview da Vercel e /vitrine em outros hosts
// ficam fora do Google ate o Rodrigo aprovar o conteudo.
export async function generateMetadata(): Promise<Metadata> {
  const publico = await ehDominioVitrine();
  return {
    title: { default: "EXP Tour | Intercâmbio e viagens educacionais", template: "%s | EXP Tour" },
    description: "Programas de intercâmbio e viagens em grupo da EXP Tour, com o que está incluso e como pagar.",
    robots: publico ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default async function VitrineLayout({ children }: { children: React.ReactNode }) {
  const brand = getTenantBrand(slugTenantVitrine());
  const base = await baseVitrine();
  const whatsapp = brand.supportWhatsApp;
  return (
    <div className="vitrine-airbnb min-h-screen bg-white text-[#222222]" style={brand.styleVars}>
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2"
      >
        Pular para o conteúdo
      </a>
      <header className="bg-brand">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 sm:min-h-[80px] sm:px-5">
          <Link href={base || "/"} aria-label="EXP Tour, página inicial">
            <Logo escuro comAssinatura={false} />
          </Link>
          <nav aria-label="Principal" className="flex items-center gap-2">
            <Link
              href={`${base}/programas`}
              className="inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-medium text-brand-cream hover:bg-white/10"
            >
              Programas
            </Link>
            <a
              href={linkWhatsAppPrograma(whatsapp, "da EXP Tour")}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center rounded-lg border border-brand-gold/60 px-4 text-sm font-medium text-brand-cream hover:bg-white/10"
            >
              Falar no WhatsApp
            </a>
          </nav>
        </div>
      </header>
      <main id="conteudo">{children}</main>
      <footer className="mt-16 border-t border-[#dddddd] bg-brand-cream/40">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-8 text-sm text-neutral-600 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p>EXP Tour. Programas de intercâmbio e viagens em grupo.</p>
            <p className="text-xs">Fotos de Vancouver: Destination BC.</p>
          </div>
          <p>
            Dúvidas?{" "}
            <a
              href={linkWhatsAppPrograma(whatsapp, "da EXP Tour")}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-brand underline"
            >
              WhatsApp {whatsapp}
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
