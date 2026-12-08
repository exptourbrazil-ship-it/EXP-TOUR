import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { obterIp, checarELimitar } from "@/lib/rate-limit";
import { normalizarCpf, validarCpf } from "@/lib/cpf";
import { criarPedidoVitrine, PedidoInvalido } from "@/lib/pedido-vitrine-service";
import { MENSAGEM_ERRO_PEDIDO, type ErroPedido } from "@/lib/pedido-vitrine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/vitrine/pedidos — PUBLICA. Cria o pedido da vitrine e devolve o Pix
// da entrada. O cliente NAO envia preco: o servidor calcula tudo a partir do
// catalogo. Rate-limit FECHA em falha (identidade/PII/dinheiro), por IP e CPF.
function mensagem(codigo: string): string {
  if (codigo in MENSAGEM_ERRO_PEDIDO) return MENSAGEM_ERRO_PEDIDO[codigo as ErroPedido];
  switch (codigo) {
    case "programa_indisponivel": return "Programa não encontrado.";
    case "nao_vendavel": return "Este programa ainda não aceita reserva online. Fale com a nossa equipe.";
    case "sem_entrada":
    case "sem_preco":
    case "moeda_divergente": return "Este programa não está disponível para reserva online agora. Fale com a nossa equipe.";
    case "sem_cambio": return "Não conseguimos calcular o valor agora. Tente novamente em alguns minutos.";
    case "falha_pix": return "Não foi possível gerar o Pix agora. Tente novamente.";
    default: return "Não foi possível concluir a reserva. Tente novamente.";
  }
}

// Aceita `itens: [{ slug, sessao, acomodacao }]` (1 a 3 cursos) ou, por
// compatibilidade, `slug` (+ sessao/acomodacao) de um programa so. So CODIGOS:
// nenhum valor vem do cliente. Tamanho limitado antes de qualquer consulta.
function itensDoCorpo(body: Record<string, unknown>): { slug: unknown; sessao?: unknown; acomodacao?: unknown }[] {
  if (Array.isArray(body.itens)) {
    return body.itens.slice(0, 10).map((i) => {
      const o = (i && typeof i === "object" ? i : {}) as Record<string, unknown>;
      return { slug: o.slug, sessao: o.sessao, acomodacao: o.acomodacao };
    });
  }
  return [{ slug: body.slug, sessao: body.sessao, acomodacao: body.acomodacao }];
}

export async function POST(request: Request) {
  const ip = obterIp(request);
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
  );

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, erro: "Corpo inválido." }, { status: 400 });
  }

  const okIp = await checarELimitar(supabase, `vitrine-pedido-ip:${ip}`, 10, 3600, Date.now(), true);
  const cpfDigitos = normalizarCpf(body.cpf);
  const okCpf = validarCpf(cpfDigitos)
    ? await checarELimitar(supabase, `vitrine-pedido-cpf:${cpfDigitos}`, 5, 3600, Date.now(), true)
    : true;
  if (!okIp || !okCpf) {
    return NextResponse.json({ ok: false, erro: "Muitos pedidos. Tente novamente em alguns minutos." }, { status: 429 });
  }

  try {
    const r = await criarPedidoVitrine({
      itens: itensDoCorpo(body),
      nome: body.nome,
      cpf: body.cpf,
      email: body.email,
      telefone: body.telefone,
      participanteMesmaPessoa: body.participanteMesmaPessoa,
      participanteNome: body.participanteNome,
      participanteNascimento: body.participanteNascimento,
      responsavelLegal: body.responsavelLegal,
      aceite: body.aceite,
      ip,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    if (err instanceof PedidoInvalido) {
      const servidor = err.codigo.startsWith("falha_");
      return NextResponse.json(
        { ok: false, motivo: err.codigo, erro: mensagem(err.codigo) },
        { status: servidor ? 502 : 400 },
      );
    }
    console.error("[vitrine/pedidos] erro interno ao criar pedido");
    return NextResponse.json({ ok: false, erro: "Erro interno." }, { status: 500 });
  }
}
