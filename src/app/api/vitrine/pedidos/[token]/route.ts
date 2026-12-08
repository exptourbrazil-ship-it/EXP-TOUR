import { NextResponse } from "next/server";
import { consultarPedidoPorToken } from "@/lib/pedido-vitrine-service";
import { tokenPedidoPlausivel } from "@/lib/pedido-vitrine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/vitrine/pedidos/:token — PUBLICA, so leitura. Usada pela tela de
// confirmacao para saber se o Pix foi pago. Apenas le o estado gravado pelo
// webhook; nunca altera nada. Token invalido ou desconhecido => 404 igual.
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!tokenPedidoPlausivel(token)) {
    return NextResponse.json({ ok: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const pedido = await consultarPedidoPorToken(token).catch(() => null);
  if (!pedido) {
    return NextResponse.json({ ok: false }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json({ ok: true, pedido }, { headers: { "Cache-Control": "no-store" } });
}
