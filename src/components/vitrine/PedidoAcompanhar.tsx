"use client";

import { useEffect, useRef, useState } from "react";

type Pedido = {
  status: "aguardando_pagamento" | "pago" | "expirado" | "cancelado";
  programaNome: string;
  programaSlug: string | null;
  participanteNome: string;
  moeda: string;
  entradaMoeda: number;
  valorCobradoBRL: number;
  pix: { copiaECola: string | null; qrCodeBase64: string | null; expiraEm: string | null } | null;
  pagoEm: string | null;
  cursos: { nome: string; sessaoTexto: string | null; acomodacaoTexto: string | null }[];
  areaClienteUrl: string | null;
};

type Props = {
  token: string;
  inicial: Pedido;
  base: string;
  whatsappHref: string;
};

const brl = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const moe = (n: number, m: string) => `${m} ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Cursos da reserva (so quando ha sessao/acomodacao escolhidas).
function ListaCursos({ cursos }: { cursos: Pedido["cursos"] }) {
  const com = cursos.filter((c) => c.sessaoTexto || c.acomodacaoTexto);
  if (com.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1 text-sm text-neutral-700">
      {com.map((c) => (
        <li key={`${c.nome}-${c.sessaoTexto}`}>
          <strong className="text-brand">{c.nome}</strong>
          {c.sessaoTexto ? <> · {c.sessaoTexto}</> : null}
          {c.acomodacaoTexto ? <> · {c.acomodacaoTexto}</> : null}
        </li>
      ))}
    </ul>
  );
}

export default function PedidoAcompanhar({ token, inicial, base, whatsappHref }: Props) {
  const [pedido, setPedido] = useState<Pedido>(inicial);
  const [copiado, setCopiado] = useState(false);
  const falhas = useRef(0);

  // Acompanha o pagamento: so LE o estado gravado pelo webhook (a tela nunca
  // confirma pagamento). Para quando nao esta mais aguardando.
  useEffect(() => {
    if (pedido.status !== "aguardando_pagamento") return;
    const id = setInterval(async () => {
      try {
        const r = await fetch(`/api/vitrine/pedidos/${token}`, { cache: "no-store" });
        if (!r.ok) {
          falhas.current += 1;
          return;
        }
        falhas.current = 0;
        const j = (await r.json()) as { ok?: boolean; pedido?: Pedido };
        if (j.ok && j.pedido) setPedido(j.pedido);
      } catch {
        falhas.current += 1;
      }
    }, 5000);
    return () => clearInterval(id);
  }, [pedido.status, token]);

  async function copiar() {
    if (!pedido.pix?.copiaECola) return;
    try {
      await navigator.clipboard.writeText(pedido.pix.copiaECola);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 3000);
    } catch {
      /* o campo de texto abaixo permite copiar manualmente */
    }
  }

  const voltar = pedido.programaSlug ? `${base}/programas/${pedido.programaSlug}` : base || "/";

  if (pedido.status === "pago") {
    return (
      <div role="status" className="rounded-2xl border border-brand-gold/60 bg-white p-6">
        <p className="text-sm font-semibold text-brand">
          <span aria-hidden="true">✓ </span>Pagamento confirmado
        </p>
        <h1 className="mt-2 font-serif text-3xl text-brand">Reserva recebida!</h1>
        <p className="mt-3 text-sm text-neutral-700">
          Recebemos a entrada de {moe(pedido.entradaMoeda, pedido.moeda)} ({brl(pedido.valorCobradoBRL)}) para{" "}
          <strong>{pedido.participanteNome}</strong> no programa <strong>{pedido.programaNome}</strong>.
        </p>
        <ListaCursos cursos={pedido.cursos} />
        <div className="mt-4 rounded-xl bg-brand-cream p-4 text-sm text-neutral-800">
          <p className="font-medium text-brand">Próximo passo</p>
          <p className="mt-1">
            {pedido.areaClienteUrl
              ? "Sua conta já está criada. Acesse a Área do Cliente com o CPF de quem comprou para ver as parcelas e os documentos."
              : "Nossa equipe entra em contato em breve para o contrato, os documentos e o calendário do saldo. Enviamos também a confirmação por e-mail."}
          </p>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {pedido.areaClienteUrl && (
            <a href={pedido.areaClienteUrl} className="inline-flex min-h-[48px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg">
              Acessar minha área
            </a>
          )}
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={
              pedido.areaClienteUrl
                ? "inline-flex min-h-[48px] items-center px-2 text-sm text-brand underline"
                : "inline-flex min-h-[48px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg"
            }
          >
            Falar com a EXP Tour
          </a>
        </div>
      </div>
    );
  }

  if (pedido.status === "expirado" || pedido.status === "cancelado") {
    return (
      <div role="status" className="rounded-2xl border border-neutral-300 bg-white p-6">
        <p className="text-sm font-semibold text-neutral-800">
          <span aria-hidden="true">⏱ </span>
          {pedido.status === "expirado" ? "Pix expirado" : "Reserva cancelada"}
        </p>
        <h1 className="mt-2 font-serif text-3xl text-brand">
          {pedido.status === "expirado" ? "O prazo do Pix acabou" : "Esta reserva foi cancelada"}
        </h1>
        <p className="mt-3 text-sm text-neutral-700">
          Nenhum valor foi cobrado. Se você já pagou, fale com a nossa equipe e confirmamos o pagamento.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <a href={pedido.programaSlug ? `${voltar}/reservar` : voltar} className="inline-flex min-h-[48px] items-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg">
            Gerar um novo Pix
          </a>
          <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[48px] items-center px-2 text-sm text-brand underline">
            Falar com a EXP Tour
          </a>
        </div>
      </div>
    );
  }

  const qr = pedido.pix?.qrCodeBase64 ? `data:image/png;base64,${pedido.pix.qrCodeBase64}` : null;
  return (
    <div className="rounded-2xl border border-brand-gold/60 bg-white p-6">
      <p role="status" aria-live="polite" className="text-sm font-semibold text-brand">
        <span aria-hidden="true">● </span>Aguardando o pagamento do Pix
      </p>
      <h1 className="mt-2 font-serif text-3xl text-brand">Pague o Pix para reservar</h1>
      <p className="mt-2 text-sm text-neutral-700">
        {pedido.programaNome} · {pedido.participanteNome}
      </p>
      <ListaCursos cursos={pedido.cursos} />
      <p className="mt-4 text-3xl font-semibold text-brand">{brl(pedido.valorCobradoBRL)}</p>
      <p className="text-xs text-neutral-600">
        Entrada de {moe(pedido.entradaMoeda, pedido.moeda)} pela cotação de hoje. O Pix vale até as 23h59 de hoje.
      </p>

      <div className="mt-5 grid gap-5 sm:grid-cols-[200px_1fr] sm:items-start">
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="QR Code do Pix" width={200} height={200} className="h-[200px] w-[200px] rounded-lg border border-neutral-200" />
        ) : null}
        <div>
          <p className="text-sm font-medium text-neutral-800">Ou use o Pix copia e cola</p>
          <textarea
            readOnly
            value={pedido.pix?.copiaECola ?? ""}
            aria-label="Código Pix copia e cola"
            rows={4}
            className="mt-1 w-full rounded-lg border border-neutral-300 bg-neutral-50 p-2 text-xs text-neutral-800"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" onClick={copiar} className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg hover:opacity-90">
            {copiado ? "Código copiado" : "Copiar código Pix"}
          </button>
        </div>
      </div>

      <p className="mt-5 text-xs text-neutral-600">
        Esta página confirma o pagamento sozinha, em poucos segundos. Se você fechar, guarde o link para voltar depois.
      </p>
    </div>
  );
}
