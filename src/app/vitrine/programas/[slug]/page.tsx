import { resumoComPlanoDeHoje } from "@/lib/plano-vitrine";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import PrecoBloco from "@/components/vitrine/PrecoBloco";
import { baseVitrine } from "@/lib/vitrine-rota";
import { carregarProgramaVitrine } from "@/lib/vitrine-service";
import { getTenantBrand } from "@/lib/tenant-brand";
import { slugTenantVitrine } from "@/lib/vitrine-tenant";
import { rotuloPais } from "@/lib/paises";
import { entradaDoPagamento, opcoesDoPrograma, reservaAberta } from "@/lib/pedido-vitrine";
import {
  chipsDoPrograma,
  formatarData,
  formatarMoeda,
  formatarPeriodo,
  linkWhatsAppPrograma,
  resumirPagamento,
  sanitizarHtmlSimples,
} from "@/lib/vitrine";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  try {
    const p = await carregarProgramaVitrine(slug);
    return p ? { title: p.nome } : { title: "Programa não encontrado" };
  } catch {
    return { title: "Programa" };
  }
}

function Lista({ titulo, itens, tipo }: { titulo: string; itens: string[]; tipo: "sim" | "nao" }) {
  if (itens.length === 0) return null;
  return (
    <section aria-labelledby={`t-${tipo}`} className="border-b border-[#dddddd] pb-8">
      <h2 id={`t-${tipo}`} className="font-serif text-[22px]">
        {titulo}
      </h2>
      <ul className="mt-4 space-y-2 text-sm text-neutral-700">
        {itens.map((i) => (
          <li key={i} className="flex gap-3">
            {/* Estado sempre com icone + texto, nunca so cor */}
            <span aria-hidden="true" className={tipo === "sim" ? "text-brand" : "text-neutral-500"}>
              {tipo === "sim" ? "✓" : "–"}
            </span>
            <span>{i}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function ProgramaPage({ params }: Props) {
  const { slug } = await params;
  const base = await baseVitrine();
  const brand = getTenantBrand(slugTenantVitrine());
  const p = await carregarProgramaVitrine(slug).catch(() => null);
  if (!p) notFound();

  const periodo = formatarPeriodo(p.inicio, p.fim);
  const chips = chipsDoPrograma(p.atributos);
  const html = sanitizarHtmlSimples(p.conteudo.descricaoHtml);
  const zap = linkWhatsAppPrograma(brand.supportWhatsApp, p.nome);
  // Reserva online so para produto 'sellable' com entrada e preco na mesma moeda.
  const entrada = entradaDoPagamento(p.atributos);
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const janela = reservaAberta(p.atributos, hoje);
  // Recalculado a cada visita: o numero de parcelas diminui conforme o tempo passa.
  const resumo = resumirPagamento(p.atributos);
  const pagamento = p.preco
    ? resumoComPlanoDeHoje(resumo, p.atributos, { total: p.preco.total, moeda: p.preco.moeda, hojeISO: hoje, inicioISO: p.inicio })
    : resumo;
  const opcoes = p.preco ? opcoesDoPrograma(p.atributos, p.preco.moeda) : null;
  const opcoesOk = !opcoes || (opcoes.sessoes.length > 0 && opcoes.acomodacoes.length > 0);
  const reservaOnline =
    p.visibilidade === "sellable" &&
    entrada != null &&
    p.preco != null &&
    p.preco.moeda === entrada.moeda &&
    opcoesOk &&
    janela.aberta;

  return (
    <>
      <section className="border-b border-[#dddddd] pb-6 pt-4">
        <div className="mx-auto max-w-6xl px-4 sm:px-5">
          <Link href={`${base}/programas`} className="inline-flex min-h-[44px] items-center text-sm font-medium underline">
            ← Todos os programas
          </Link>
          <p className="mt-2 text-xs font-semibold uppercase tracking-widest text-brand-golddark">
            {p.cidade}
            {p.pais ? `, ${rotuloPais(p.pais)}` : ""}
          </p>
          <h1 className="mt-2 max-w-3xl font-serif text-[28px] leading-tight">{p.nome}</h1>
          {!opcoes && periodo ? <p className="mt-3 text-base text-[#6a6a6a]">{periodo}</p> : null}
          {chips.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {chips.map((c) => (
                <li key={c} className="rounded-full border border-[#dddddd] px-3 py-1 text-xs font-medium">
                  {c}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-5 py-10 lg:grid-cols-[1fr_340px]">
        <div className="space-y-8">
          {html ? (
            <section className="border-b border-[#dddddd] pb-8">
              <h2 className="font-serif text-[22px]">Sobre o programa</h2>
              <div
                className="mt-3 space-y-3 text-sm text-neutral-700"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            </section>
          ) : null}

          {p.conteudo.destaques.length > 0 && (
            <section className="border-b border-[#dddddd] pb-8">
              <h2 className="font-serif text-[22px]">Destaques</h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {p.conteudo.destaques.map((d) => (
                  <li key={d} className="rounded-xl bg-brand-cream px-4 py-3 text-sm text-brand">
                    {d}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            <Lista titulo="O que está incluso" itens={p.conteudo.inclusos} tipo="sim" />
            <Lista titulo="O que não está incluso" itens={p.conteudo.naoInclusos} tipo="nao" />
          </div>

          {opcoes && opcoes.sessoes.length > 0 && p.preco && (
            <section className="border-b border-[#dddddd] pb-8" aria-labelledby="t-sessoes">
              <h2 id="t-sessoes" className="font-serif text-[22px]">
                Sessões e acomodação
              </h2>
              <p className="mt-2 text-sm text-neutral-700">
                Você escolhe a sessão e se quer a residência na hora de reservar.
              </p>
              <dl className="mt-4 divide-y divide-neutral-200 text-sm">
                {opcoes.sessoes.map((s) => (
                  <div key={s.codigo} className="grid gap-1 py-3 sm:grid-cols-[120px_1fr]">
                    <dt className="font-medium text-brand">{s.rotulo}</dt>
                    <dd className="text-neutral-700">
                      {formatarPeriodo(s.inicio, s.fim)}
                      {s.residenciaInicio && s.residenciaFim ? (
                        <span className="block text-xs text-neutral-600">
                          Residência: {formatarPeriodo(s.residenciaInicio, s.residenciaFim)}
                        </span>
                      ) : null}
                    </dd>
                  </div>
                ))}
              </dl>
              <ul className="mt-3 space-y-2 text-sm text-neutral-700">
                {opcoes.acomodacoes.map((a) => (
                  <li key={a.codigo}>
                    <strong className="text-brand">{a.rotulo}</strong>
                    {a.valor > 0 ? `: + ${formatarMoeda(a.valor, p.preco!.moeda)} por sessão` : ""}
                    {a.detalhe ? <span className="block text-xs text-neutral-600">{a.detalhe}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {pagamento && (
            <section className="border-b border-[#dddddd] pb-8" aria-labelledby="t-pagamento">
              <h2 id="t-pagamento" className="font-serif text-[22px]">
                Como pagar
              </h2>
              {pagamento.linhas.length > 0 && (
                <dl className="mt-4 divide-y divide-neutral-200 text-sm">
                  {pagamento.linhas.map((l) => (
                    <div key={l.rotulo + l.detalhe} className="grid gap-1 py-3 sm:grid-cols-[180px_1fr]">
                      <dt className="font-medium text-brand">{l.rotulo}</dt>
                      <dd className="text-neutral-700">{l.detalhe}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {pagamento.observacoes.length > 0 && (
                <ul className="mt-3 space-y-1 text-xs text-neutral-600">
                  {pagamento.observacoes.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start" aria-label="Resumo e contato">
          <div className="rounded-2xl border border-[#dddddd] bg-white p-6 shadow-flutua">
            <PrecoBloco programa={p} tamanho="destaque" />
            {p.preco && p.preco.partes.length > 0 && (
              <dl className="mt-4 space-y-2 border-t border-neutral-200 pt-4 text-sm">
                {p.preco.partes.map((parte) => (
                  <div key={parte.rotulo} className="flex justify-between gap-4">
                    <dt className="text-neutral-600">{parte.rotulo}</dt>
                    <dd className="font-medium text-brand">{formatarMoeda(parte.valor, p.preco!.moeda)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {p.preco && p.preco.opcionais.length > 0 && (
              <div className="mt-4 border-t border-neutral-200 pt-4 text-xs text-neutral-600">
                <p className="font-medium text-neutral-700">Opcionais, fora do total</p>
                <ul className="mt-1 space-y-1">
                  {p.preco.opcionais.map((o) => (
                    <li key={o.nome}>
                      {o.nome}: {formatarMoeda(o.valor, o.moeda)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {reservaOnline && entrada ? (
              <>
                <Link
                  href={`${base}/programas/${p.slug}/reservar`}
                  className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg transition hover:opacity-90"
                >
                  Reservar com Pix: entrada de {formatarMoeda(entrada.valor, entrada.moeda)}
                </Link>
                {entrada.taxaServico != null && entrada.depositoPorCurso != null ? (
                  <p className="mt-2 text-xs text-neutral-600">
                    A entrada soma {formatarMoeda(entrada.taxaServico, entrada.moeda)} da taxa de serviço da EXP Tour (uma vez) e{" "}
                    {formatarMoeda(entrada.depositoPorCurso, entrada.moeda)} de depósito da UBC por curso. Você pode reservar até 3 cursos na mesma compra, desde que as datas não se sobreponham.
                  </p>
                ) : null}
                {janela.ate ? (
                  <p className="mt-2 text-center text-xs text-neutral-600">Reservas online até {formatarData(janela.ate)}.</p>
                ) : null}
                <a
                  href={zap}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-neutral-300 px-4 text-sm font-medium text-brand transition hover:bg-neutral-50"
                >
                  Tirar dúvidas no WhatsApp
                </a>
              </>
            ) : (
              <>
                <a
                  href={zap}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-cta px-4 text-sm font-medium text-cta-fg transition hover:opacity-90"
                >
                  Falar com a EXP Tour sobre este programa
                </a>
                <p className="mt-2 text-center text-xs text-neutral-500">
                  {!janela.aberta
                    ? `As reservas online ${janela.ate ? `foram até ${formatarData(janela.ate)}` : "estão encerradas"}. A equipe confirma se ainda há vagas.`
                    : "A reserva online chega em breve. Por enquanto, a equipe confirma vaga e valores com você."}
                </p>
              </>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
