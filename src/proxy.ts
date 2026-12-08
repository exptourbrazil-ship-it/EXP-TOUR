import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ADMIN_SESSION_COOKIE } from "@/lib/session-constants";
import { acessoVitrinePermitido } from "@/lib/vitrine";

// 1) Vitrine publica (exp-tour.com). Quando o host da requisicao esta em
//    VITRINE_HOSTS (lista separada por virgula, so no deploy da vitrine),
//    "/" e "/programas/*" sao REESCRITOS para "/vitrine/*" e a requisicao e
//    marcada com x-vitrine=1 (as paginas usam isso para gerar links limpos e
//    liberar indexacao). Sem a env, nada muda: a Area do Cliente continua no "/".
//    Falha fechada: lista vazia = nenhum host reescrito.
//
// 2) Protege todas as rotas /admin/* exigindo a presenca do cookie de sessao
//    de admin. A verificacao completa da assinatura (HMAC) e feita nas paginas
//    no runtime Node; aqui, na borda, fazemos apenas o redirecionamento rapido
//    para /admin/login quando nao ha sessao. A propria pagina de login e as
//    rotas de API de login/logout ficam liberadas.
// No Next 16 a convencao "middleware" foi renomeada para "proxy" (arquivo
// proxy.ts + funcao exportada "proxy").

function hostsDaVitrine(): string[] {
  return (process.env.VITRINE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Acesso DIRETO a /vitrine e /api/vitrine: so no dominio da vitrine ou em
  // preview/dev. Em producao, em qualquer outro host (ex.: Area do Cliente),
  // responde 404 em vez de expor o catalogo.
  if (pathname === "/vitrine" || pathname.startsWith("/vitrine/") || pathname.startsWith("/api/vitrine/")) {
    const host = request.headers.get("host") ?? "";
    const liberado = acessoVitrinePermitido({
      host,
      hostsVitrine: hostsDaVitrine(),
      vercelEnv: process.env.VERCEL_ENV,
      nodeEnv: process.env.NODE_ENV,
    });
    if (!liberado) return new NextResponse("Not found", { status: 404 });
    return NextResponse.next();
  }

  if (
    pathname === "/" ||
    pathname === "/programas" ||
    pathname.startsWith("/programas/") ||
    pathname.startsWith("/pedido/")
  ) {
    const host = (request.headers.get("host") ?? "").toLowerCase().replace(/:\d+$/, "");
    if (hostsDaVitrine().includes(host)) {
      const url = request.nextUrl.clone();
      url.pathname = pathname === "/" || pathname === "/programas" ? "/vitrine" : `/vitrine${pathname}`;
      const headers = new Headers(request.headers);
      headers.set("x-vitrine", "1");
      return NextResponse.rewrite(url, { request: { headers } });
    }
    return NextResponse.next();
  }

  const ehLogin = pathname === "/admin/login";
  const token = request.cookies.get(ADMIN_SESSION_COOKIE)?.value;

  if (!token && !ehLogin) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/programas/:path*", "/pedido/:path*", "/vitrine/:path*", "/vitrine", "/api/vitrine/:path*", "/admin/:path*"],
};
