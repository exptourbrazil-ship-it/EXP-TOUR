import { headers } from "next/headers";

// Base dos links da vitrine. No dominio publico (exp-tour.com) o proxy reescreve
// "/" e "/programas/*" para "/vitrine/*" e marca a requisicao com x-vitrine=1:
// ai os links ficam limpos ("/programas/x"). Em qualquer outro host (preview da
// Vercel, localhost) as paginas vivem em "/vitrine/*" e os links acompanham.
export async function baseVitrine(): Promise<string> {
  const h = await headers();
  return h.get("x-vitrine") === "1" ? "" : "/vitrine";
}

/** True quando a requisicao veio pelo dominio publico da vitrine. */
export async function ehDominioVitrine(): Promise<boolean> {
  const h = await headers();
  return h.get("x-vitrine") === "1";
}
