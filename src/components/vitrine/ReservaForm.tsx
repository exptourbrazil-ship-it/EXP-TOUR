"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { mascararCpf } from "@/lib/cpf";
import { estimarBRL, formatarBRL, formatarData, formatarMoeda } from "@/lib/vitrine";
import { montarPlanoCompra, totalDoContrato } from "@/lib/plano-vitrine";
import { periodoOcupado, sessoesLivres, type Intervalo } from "@/lib/vitrine-carrinho";

// Dados ja resolvidos pelo servidor. A tela so exibe e devolve CODIGOS (curso,
// sessao, acomodacao): o preco e a entrada sao recalculados no servidor.
export type CursoCatalogo = {
  slug: string;
  nome: string;
  formato: string | null; // "curso regular" | "mini school"
  cursoValor: number;
  sessoes: {
    codigo: string;
    rotulo: string;
    periodo: string;
    inicio: string;
    fim: string;
    residenciaInicio: string | null;
    residenciaFim: string | null;
    residenciaPeriodo: string | null;
  }[];
  residencia: { rotulo: string; detalhe: string | null; valor: number } | null;
  semResidencia: { rotulo: string; detalhe: string | null } | null;
  /** Atributos de pagamento do catalogo, para calcular total e parcelas na tela. */
  atributos: unknown;
};

export type CarrinhoReserva = {
  moeda: string;
  vet: number | null;
  taxaServico: number; // cobrada uma vez
  depositoPorCurso: number; // cobrado por curso
  maxCursos: number;
  catalogo: CursoCatalogo[];
  cursoInicial: string; // slug
};

type Props = {
  slug: string;
  programaNome: string;
  base: string; // "" no dominio publico, "/vitrine" em previews
  /** Programas com cursos/sessoes: a tela monta a reserva (1 a 3 cursos). */
  carrinho?: CarrinhoReserva | null;
  reservaAteTexto?: string | null; // ex.: "31/01/2027"
  /** Programas sem cursos (um valor de entrada fechado). */
  entradaTexto: string; // ex.: "CAD 800"
  entradaEstimativaBRL: string | null; // ex.: "R$ 3.280"
  idadeMinima: number | null;
  cancelamento: string[];
};

type ItemForm = { slug: string; sessao: string; acomodacao: string };

const camp =
  "mt-1 block min-h-[44px] w-full rounded-lg border border-neutral-300 bg-white px-3 text-base text-neutral-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30";
const rot = "block text-sm font-medium text-neutral-800";

function idadeHoje(nascISO: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(nascISO);
  if (!m) return null;
  const hoje = new Date();
  let idade = hoje.getFullYear() - Number(m[1]);
  const mes = hoje.getMonth() + 1 - Number(m[2]);
  if (mes < 0 || (mes === 0 && hoje.getDate() < Number(m[3]))) idade -= 1;
  return idade;
}

export default function ReservaForm(p: Props) {
  const router = useRouter();
  const cat = p.carrinho ?? null;
  const [itens, setItens] = useState<ItemForm[]>(() => {
    if (!cat) return [];
    const c = cat.catalogo.find((x) => x.slug === cat.cursoInicial);
    return [{ slug: cat.cursoInicial, sessao: c && c.sessoes.length === 1 ? c.sessoes[0].codigo : "", acomodacao: "" }];
  });
  const [nome, setNome] = useState("");
  const [cpf, setCpf] = useState("");
  const [email, setEmail] = useState("");
  const [telefone, setTelefone] = useState("");
  const [mesma, setMesma] = useState(false);
  const [partNome, setPartNome] = useState("");
  const [nasc, setNasc] = useState("");
  const [responsavel, setResponsavel] = useState(false);
  const [aceite, setAceite] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const idade = useMemo(() => idadeHoje(nasc), [nasc]);
  const menor = idade != null && idade < 18;

  // ---- reserva com varios cursos (so exibicao; o servidor revalida) ----
  const curso = (slug: string) => cat?.catalogo.find((c) => c.slug === slug) ?? null;

  // Periodos ocupados pelos OUTROS cursos da reserva (indice `exceto`).
  function ocupadosPor(exceto: number): Intervalo[] {
    const lista: Intervalo[] = [];
    itens.forEach((it, i) => {
      if (i === exceto) return;
      const s = curso(it.slug)?.sessoes.find((x) => x.codigo === it.sessao);
      if (s) lista.push(periodoOcupado(s, it.acomodacao === "residencia"));
    });
    return lista;
  }

  const temLivre = (c: CursoCatalogo, exceto: number) => sessoesLivres(c.sessoes, ocupadosPor(exceto)).length > 0;

  function atualizar(i: number, parcial: Partial<ItemForm>) {
    setItens((atual) => atual.map((it, k) => (k === i ? { ...it, ...parcial } : it)));
  }

  function trocarCurso(i: number, slug: string) {
    const c = curso(slug);
    const livres = c ? sessoesLivres(c.sessoes, ocupadosPor(i)) : [];
    atualizar(i, { slug, sessao: livres.length === 1 ? livres[0].codigo : "", acomodacao: "" });
  }

  function adicionar() {
    if (!cat) return;
    const proximo = cat.catalogo.find((c) => !itens.some((x) => x.slug === c.slug) && temLivre(c, -1));
    if (!proximo) return;
    const livres = sessoesLivres(proximo.sessoes, ocupadosPor(-1));
    setItens((atual) => [...atual, { slug: proximo.slug, sessao: livres.length === 1 ? livres[0].codigo : "", acomodacao: "" }]);
  }

  const completo = itens.every((x) => x.sessao && x.acomodacao);
  const podeAdicionar =
    cat != null &&
    itens.length < cat.maxCursos &&
    itens.every((x) => x.sessao) &&
    cat.catalogo.some((c) => !itens.some((x) => x.slug === c.slug) && temLivre(c, -1));

  const resumo = (() => {
    if (!cat) return null;
    let total = 0;
    const linhas: { chave: string; texto: string; valor: number }[] = [];
    for (const it of itens) {
      const c = curso(it.slug);
      if (!c) continue;
      total += c.cursoValor;
      linhas.push({ chave: `${it.slug}-c`, texto: c.nome, valor: c.cursoValor });
      if (it.acomodacao === "residencia" && c.residencia) {
        total += c.residencia.valor;
        linhas.push({ chave: `${it.slug}-r`, texto: `Residência: ${c.nome}`, valor: c.residencia.valor });
      }
    }
    const n = itens.length;
    const entrada = Math.round((cat.taxaServico + cat.depositoPorCurso * n) * 100) / 100;
    const est = estimarBRL(entrada, cat.vet);
    // Mesmas funcoes usadas no servidor para gravar o contrato.
    const escolhidos = itens.flatMap((it) => {
      const c = curso(it.slug);
      const s = c?.sessoes.find((x) => x.codigo === it.sessao);
      if (!c || !s || !it.acomodacao) return [];
      const extra = it.acomodacao === "residencia" ? (c.residencia?.valor ?? 0) : 0;
      return [{ valor: c.cursoValor + extra, attributes: c.atributos, inicio: s.inicio }];
    });
    const contrato = escolhidos.length === n ? totalDoContrato(escolhidos) : null;
    const plano = contrato
      ? montarPlanoCompra({
          total: contrato.total,
          entrada,
          hojeISO: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()),
          inicioISO: escolhidos.map((x) => x.inicio).sort()[0],
          quitacaoAteISO: contrato.quitacaoAte,
        })
      : null;
    const mensais = plano?.parcelas.filter((x) => !x.is_entrada) ?? [];
    return { contrato, plano, mensais, linhas, total: Math.round(total * 100) / 100, entrada, entradaBRL: est != null ? formatarBRL(est) : null, n };
  })();

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setErro(null);
    if (cat) {
      if (itens.some((x) => !x.sessao)) {
        setErro("Escolha a sessão de cada curso.");
        return;
      }
      if (itens.some((x) => !x.acomodacao)) {
        setErro("Escolha se vai ficar na residência ou não em cada curso.");
        return;
      }
    }
    setEnviando(true);
    try {
      const r = await fetch("/api/vitrine/pedidos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itens: cat ? itens.map((x) => ({ slug: x.slug, sessao: x.sessao, acomodacao: x.acomodacao })) : [{ slug: p.slug }],
          nome,
          cpf,
          email,
          telefone,
          participanteMesmaPessoa: mesma,
          participanteNome: mesma ? nome : partNome,
          participanteNascimento: nasc,
          responsavelLegal: menor ? responsavel : false,
          aceite,
        }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; token?: string; erro?: string } | null;
      if (!r.ok || !j?.ok || !j.token) {
        setErro(j?.erro || "Não foi possível concluir a reserva. Tente novamente.");
        setEnviando(false);
        return;
      }
      router.push(`${p.base}/pedido/${j.token}`);
    } catch {
      setErro("Sem conexão no momento. Verifique a internet e tente novamente.");
      setEnviando(false);
    }
  }

  const n0 = cat ? 1 : 0; // deslocamento da numeracao das secoes

  return (
    <form onSubmit={enviar} noValidate className="space-y-8" aria-describedby={erro ? "erro-reserva" : undefined}>
      {cat && resumo && (
        <section className="space-y-5" aria-labelledby="t-cursos">
          <h2 id="t-cursos" className="font-serif text-2xl text-brand">
            1. {cat.maxCursos > 1 ? "Seus cursos" : "Seu curso"}
          </h2>
          {cat.maxCursos > 1 && (
            <p className="text-sm text-neutral-700">
              Você pode reservar até {cat.maxCursos} cursos, um por sessão. Cursos com datas que se sobrepõem não podem ser combinados.
            </p>
          )}

          {itens.map((it, i) => {
            const c = curso(it.slug);
            if (!c) return null;
            const livres = sessoesLivres(c.sessoes, ocupadosPor(i));
            const sel = c.sessoes.find((s) => s.codigo === it.sessao);
            const opcoesCurso = cat.catalogo.filter((x) => x.slug === it.slug || (!itens.some((y) => y.slug === x.slug) && temLivre(x, i)));
            const acomodacoes = [
              c.semResidencia ? { codigo: "sem_residencia", rotulo: c.semResidencia.rotulo, detalhe: c.semResidencia.detalhe, valor: 0 } : null,
              c.residencia ? { codigo: "residencia", rotulo: c.residencia.rotulo, detalhe: c.residencia.detalhe, valor: c.residencia.valor } : null,
            ].filter((a): a is { codigo: string; rotulo: string; detalhe: string | null; valor: number } => a != null);
            return (
              <div key={`${it.slug}-${i}`} className="space-y-5 rounded-2xl border border-neutral-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-semibold uppercase tracking-widest text-brand-golddark">Curso {i + 1}</p>
                  {itens.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setItens((atual) => atual.filter((_, k) => k !== i))}
                      className="min-h-[44px] px-2 text-sm text-brand underline"
                    >
                      Remover curso {i + 1}
                    </button>
                  )}
                </div>

                {opcoesCurso.length > 1 ? (
                  <div>
                    <label htmlFor={`curso-${i}`} className={rot}>Curso</label>
                    <select id={`curso-${i}`} className={camp} value={it.slug} onChange={(e) => trocarCurso(i, e.target.value)}>
                      {opcoesCurso.map((x) => (
                        <option key={x.slug} value={x.slug}>
                          {x.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="font-serif text-xl text-brand">{c.nome}</p>
                )}
                <p className="-mt-3 text-xs text-neutral-600">
                  {c.formato === "mini school" ? "Mini school: aulas de manhã e à tarde." : "Curso regular: aulas de manhã e workshops à tarde."} Valor do curso:{" "}
                  {formatarMoeda(c.cursoValor, cat.moeda)}.
                </p>

                <fieldset>
                  <legend className={rot}>{livres.length === 1 ? "Sessão" : "Escolha a sessão"}</legend>
                  {livres.length === 0 ? (
                    <p className="mt-2 text-sm text-neutral-700">Este curso não tem sessão livre com as datas dos outros cursos.</p>
                  ) : (
                    <div className="mt-2 grid gap-3">
                      {livres.map((s) => (
                        <label key={s.codigo} className={`flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${it.sessao === s.codigo ? "border-brand bg-brand-cream" : "border-neutral-300 bg-white"}`}>
                          <input type="radio" name={`sessao-${i}`} className="mt-1 h-5 w-5" checked={it.sessao === s.codigo} onChange={() => atualizar(i, { sessao: s.codigo })} />
                          <span>
                            <span className="block font-medium text-brand">{s.rotulo}</span>
                            <span className="block text-neutral-700">{s.periodo}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>

                <fieldset>
                  <legend className={rot}>Vai ficar na residência do campus?</legend>
                  <div className="mt-2 grid gap-3">
                    {acomodacoes.map((a) => (
                      <label key={a.codigo} className={`flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${it.acomodacao === a.codigo ? "border-brand bg-brand-cream" : "border-neutral-300 bg-white"}`}>
                        <input type="radio" name={`acomodacao-${i}`} className="mt-1 h-5 w-5" checked={it.acomodacao === a.codigo} onChange={() => atualizar(i, { acomodacao: a.codigo })} />
                        <span className="flex-1">
                          <span className="block font-medium text-brand">
                            {a.rotulo}
                            {a.valor > 0 ? <span className="font-normal text-neutral-700"> · + {formatarMoeda(a.valor, cat.moeda)}</span> : null}
                          </span>
                          {a.detalhe ? <span className="block text-neutral-700">{a.detalhe}</span> : null}
                          {a.codigo === "residencia" && sel?.residenciaPeriodo ? (
                            <span className="block text-neutral-600">Na residência: {sel.residenciaPeriodo}.</span>
                          ) : null}
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            );
          })}

          {cat.maxCursos > 1 && (
            <div>
              <button
                type="button"
                onClick={adicionar}
                disabled={!podeAdicionar}
                className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-brand px-4 text-sm font-medium text-brand transition hover:bg-brand-cream disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Adicionar outro curso
              </button>
              {!podeAdicionar && itens.length < cat.maxCursos && itens.some((x) => !x.sessao) ? (
                <p className="mt-1 text-xs text-neutral-600">Escolha a sessão do curso atual para ver os outros cursos possíveis.</p>
              ) : null}
            </div>
          )}

          <div className="rounded-xl border border-brand-gold/60 bg-brand-cream p-4 text-sm text-neutral-800" aria-live="polite">
            <p className="font-medium text-brand">Resumo da reserva</p>
            <dl className="mt-2 space-y-1">
              {resumo.linhas.map((l) => (
                <div key={l.chave} className="flex justify-between gap-4">
                  <dt className="text-neutral-700">{l.texto}</dt>
                  <dd className="font-medium">{formatarMoeda(l.valor, cat.moeda)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4 border-t border-neutral-300 pt-2">
                <dt>Total dos cursos {completo ? "" : "(até agora)"}</dt>
                <dd className="font-semibold text-brand">{formatarMoeda(resumo.total, cat.moeda)}</dd>
              </div>
            </dl>
            {resumo.contrato && resumo.plano && resumo.mensais.length > 0 ? (
              <div className="mt-3 rounded-xl bg-brand-cream p-3 text-sm">
                <p className="flex justify-between gap-4 font-semibold text-brand">
                  <span>Total com taxa de serviço e GST</span>
                  <span>{formatarMoeda(resumo.contrato.total, cat.moeda)}</span>
                </p>
                <p className="mt-2 text-neutral-800">
                  Entrada de {formatarMoeda(resumo.entrada, cat.moeda)} hoje e {resumo.mensais.length}{" "}
                  {resumo.mensais.length === 1 ? "pagamento" : "parcelas"} de {formatarMoeda(resumo.mensais[0].valor, cat.moeda)}, a partir de{" "}
                  {formatarData(resumo.mensais[0].vencimento)}, quitando até {formatarData(resumo.plano.limite)}.
                </p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-neutral-600">
                Valores da UBC. A parte da taxa de serviço da EXP Tour que não está na entrada e o imposto GST de 5% são cobrados à parte.
              </p>
            )}
          </div>
        </section>
      )}

      <section className="space-y-4" aria-labelledby="t-comprador">
        <h2 id="t-comprador" className="font-serif text-2xl text-brand">
          {1 + n0}. Quem está reservando
        </h2>
        <div>
          <label htmlFor="nome" className={rot}>Nome completo</label>
          <input id="nome" className={camp} value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" required />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="cpf" className={rot}>CPF</label>
            <input id="cpf" className={camp} value={cpf} onChange={(e) => setCpf(mascararCpf(e.target.value))} inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" required />
          </div>
          <div>
            <label htmlFor="telefone" className={rot}>Celular com DDD</label>
            <input id="telefone" className={camp} value={telefone} onChange={(e) => setTelefone(e.target.value)} inputMode="tel" placeholder="(11) 91234-5678" autoComplete="tel" required />
          </div>
        </div>
        <div>
          <label htmlFor="email" className={rot}>E-mail</label>
          <input id="email" type="email" className={camp} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="nome@email.com" required />
          <p className="mt-1 text-xs text-neutral-600">Enviamos a confirmação da reserva para este e-mail.</p>
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="t-part">
        <h2 id="t-part" className="font-serif text-2xl text-brand">
          {2 + n0}. Quem vai viajar
        </h2>
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-neutral-800">
          <input type="checkbox" className="h-5 w-5" checked={mesma} onChange={(e) => setMesma(e.target.checked)} />
          Eu mesmo vou viajar
        </label>
        {!mesma && (
          <div>
            <label htmlFor="partNome" className={rot}>Nome completo de quem vai viajar</label>
            <input id="partNome" className={camp} value={partNome} onChange={(e) => setPartNome(e.target.value)} required />
          </div>
        )}
        <div>
          <label htmlFor="nasc" className={rot}>Data de nascimento de quem vai viajar</label>
          <input id="nasc" type="date" className={camp} value={nasc} onChange={(e) => setNasc(e.target.value)} max={new Date().toISOString().slice(0, 10)} required />
          {p.idadeMinima ? (
            <p className="mt-1 text-xs text-neutral-600">Idade mínima do programa: {p.idadeMinima} anos.</p>
          ) : null}
        </div>
        {menor && (
          <div className="rounded-xl border border-brand-gold/60 bg-brand-cream p-4 text-sm text-neutral-800">
            <p className="font-medium text-brand">Quem vai viajar tem menos de 18 anos.</p>
            <p className="mt-1">Por isso, a reserva deve ser feita pelo responsável legal. Depois do pagamento, nossa equipe pede os documentos e a autorização de viagem.</p>
            <label className="mt-3 flex min-h-[44px] items-start gap-3">
              <input type="checkbox" className="mt-1 h-5 w-5" checked={responsavel} onChange={(e) => setResponsavel(e.target.checked)} />
              <span>Sou o responsável legal por {mesma ? "quem vai viajar" : partNome.trim() || "quem vai viajar"} e estou fazendo esta reserva em nome dele(a).</span>
            </label>
          </div>
        )}
      </section>

      <section className="space-y-4" aria-labelledby="t-pag">
        <h2 id="t-pag" className="font-serif text-2xl text-brand">
          {3 + n0}. Pagamento da entrada
        </h2>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-800">
          {cat && resumo ? (
            <>
              <p>
                A entrada é <strong>{formatarMoeda(resumo.entrada, cat.moeda)}</strong>
                {resumo.entradaBRL ? <> (cerca de {resumo.entradaBRL})</> : null}, paga por Pix.
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-neutral-700">
                <li>{formatarMoeda(cat.taxaServico, cat.moeda)} da taxa de serviço da EXP Tour (uma vez por reserva)</li>
                {cat.depositoPorCurso > 0 && (
                  <li>
                    {formatarMoeda(cat.depositoPorCurso, cat.moeda)} de depósito da UBC por curso
                    {resumo.n > 1 ? ` (${resumo.n} cursos: ${formatarMoeda(cat.depositoPorCurso * resumo.n, cat.moeda)})` : ""}
                  </li>
                )}
              </ul>
            </>
          ) : (
            <p>
              A entrada é <strong>{p.entradaTexto}</strong>
              {p.entradaEstimativaBRL ? <> (cerca de {p.entradaEstimativaBRL})</> : null}, paga por Pix.
            </p>
          )}
          <p className="mt-2 text-neutral-600">
            O valor exato em reais é definido pela cotação do dia e aparece na próxima tela, antes de você pagar. O Pix vale até as 23h59 de hoje. O saldo é combinado com a nossa equipe depois da reserva.
            {p.reservaAteTexto ? <> Reservas online até {p.reservaAteTexto}.</> : null}
          </p>
        </div>
        {p.cancelamento.length > 0 && (
          <div className="text-sm text-neutral-800">
            <p className="font-medium text-brand">Regras de cancelamento deste programa</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-neutral-700">
              {p.cancelamento.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        )}
        <label className="flex min-h-[44px] items-start gap-3 text-sm text-neutral-800">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
          <span>
            Li as condições de pagamento e cancelamento do programa {p.programaNome} e concordo com a{" "}
            <a href="/privacidade" target="_blank" rel="noopener noreferrer" className="underline">Política de Privacidade</a>.
          </span>
        </label>
      </section>

      {erro && (
        <p id="erro-reserva" role="alert" className="rounded-lg border border-neutral-300 bg-neutral-50 p-3 text-sm text-neutral-900">
          <span aria-hidden="true">⚠ </span>
          {erro}
        </p>
      )}

      <button
        type="submit"
        disabled={enviando}
        className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-cta px-4 text-base font-medium text-cta-fg transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {enviando ? "Gerando o Pix..." : "Gerar Pix da entrada"}
      </button>
    </form>
  );
}
