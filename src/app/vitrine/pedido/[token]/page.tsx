import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PedidoAcompanhar from "@/components/vitrine/PedidoAcompanhar";
import { baseVitrine } from "@/lib/vitrine-rota";
import { consultarPedidoPorToken } from "@/lib/pedido-vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { linkWhatsAppPrograma } from "@/lib/vitrine";

export const dynamic = "force-dynamic";

// Acompanhamento de pedido: privado por token, nunca indexado, sem cache.
export const metadata: Metadata = { title: "Sua reserva", robots: { index: false, follow: false } };

export default async function PedidoPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const pedido = await consultarPedidoPorToken(token).catch(() => null);
  if (!pedido) notFound();

  const base = await baseVitrine();
  const brand = getTenantBrand(slugTenantVitrine());
  return (
    <div className="mx-auto max-w-2xl px-5 py-10">
      <PedidoAcompanhar
        token={token}
        inicial={pedido}
        base={base}
        whatsappHref={linkWhatsAppPrograma(brand.supportWhatsApp, pedido.programaNome)}
      />
    </div>
  );
}
