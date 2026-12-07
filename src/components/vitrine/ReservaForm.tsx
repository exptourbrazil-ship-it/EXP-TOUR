"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { mascararCpf } from "@/lib/cpf";

// Opcoes ja formatadas pelo servidor (valores e textos): a tela so exibe e devolve
// os CODIGOS escolhidos. O preco e recalculado no servidor.
export type OpcoesReserva = {
  sessoes: { codigo: string; rotulo: string; periodo: string; residenciaPeriodo: string | null }[];
  acomodacoes: { codigo: string; rotulo: string; detalhe: string | null; adicionalTexto: string | null; totalTexto: string; totalBRLTexto: string | null }[];
  cursoTexto: string; // ex.: "CAD 2.700"
};

type Props = {
  slug: string;
  opcoes?: OpcoesReserva | null;
  reservaAteTexto?: string | null; // ex.: "31/01/2027"
  programaNome: string;
  base: string; // "" no dominio publico, "/vitrine" em previews
  entradaTexto: string; // ex.: "CAD 800"
  entradaEstimativaBRL: string | null; // ex.: "R$ 3.280"
  idadeMinima: number | null;
  cancelamento: string[];
};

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
  const [sessao, setSessao] = useState(p.opcoes && p.opcoes.sessoes.length === 1 ? p.opcoes.sessoes[0].codigo : "");
  const [acomodacao, setAcomodacao] = useState("");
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

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviando) return;
    setErro(null);
    if (p.opcoes && !sessao) {
      setErro("Escolha a sessão do curso.");
      return;
    }
    if (p.opcoes && !acomodacao) {
      setErro("Escolha se vai ficar na residência ou não.");
      return;
    }
    setEnviando(true);
    try {
      const r = await fetch("/api/vitrine/pedidos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: p.slug,
          sessao: p.opcoes ? sessao : undefined,
          acomodacao: p.opcoes ? acomodacao : undefined,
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

  return (
    <form onSubmit={enviar} noValidate className="space-y-8" aria-describedby={erro ? "erro-reserva" : undefined}>
      {p.opcoes && (
        <section className="space-y-6" aria-labelledby="t-curso">
          <h2 id="t-curso" className="font-serif text-2xl text-brand">
            1. Sessão e acomodação
          </h2>
          <fieldset>
            <legend className={rot}>{p.opcoes.sessoes.length === 1 ? "Sessão do curso" : "Escolha a sessão"}</legend>
            <div className="mt-2 grid gap-3">
              {p.opcoes.sessoes.map((s) => (
                <label key={s.codigo} className={`flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${sessao === s.codigo ? "border-brand bg-brand-cream" : "border-neutral-300 bg-white"}`}>
                  <input type="radio" name="sessao" className="mt-1 h-5 w-5" checked={sessao === s.codigo} onChange={() => setSessao(s.codigo)} />
                  <span>
                    <span className="block font-medium text-brand">{s.rotulo}</span>
                    <span className="block text-neutral-700">{s.periodo}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className={rot}>Vai ficar na residência do campus?</legend>
            <div className="mt-2 grid gap-3">
              {p.opcoes.acomodacoes.map((a) => {
                const sel = p.opcoes!.sessoes.find((s) => s.codigo === sessao);
                return (
                  <label key={a.codigo} className={`flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${acomodacao === a.codigo ? "border-brand bg-brand-cream" : "border-neutral-300 bg-white"}`}>
                    <input type="radio" name="acomodacao" className="mt-1 h-5 w-5" checked={acomodacao === a.codigo} onChange={() => setAcomodacao(a.codigo)} />
                    <span className="flex-1">
                      <span className="block font-medium text-brand">
                        {a.rotulo}
                        {a.adicionalTexto ? <span className="font-normal text-neutral-700"> · + {a.adicionalTexto}</span> : null}
                      </span>
                      {a.detalhe ? <span className="block text-neutral-700">{a.detalhe}</span> : null}
                      {a.codigo === "residencia" && sel?.residenciaPeriodo ? (
                        <span className="block text-neutral-600">Na residência: {sel.residenciaPeriodo}.</span>
                      ) : null}
                      <span className="mt-1 block text-neutral-800">
                        Total {a.codigo === "residencia" ? "com residência" : "do curso"}: <strong>{a.totalTexto}</strong>
                        {a.totalBRLTexto ? <> (cerca de {a.totalBRLTexto})</> : null}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-neutral-600">
              Valores da UBC, sem a taxa de serviço da EXP Tour e sem o imposto GST de 5%, cobrados à parte.
            </p>
          </fieldset>
        </section>
      )}

      <section className="space-y-4" aria-labelledby="t-comprador">
        <h2 id="t-comprador" className="font-serif text-2xl text-brand">
          {p.opcoes ? "2" : "1"}. Quem está reservando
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
          {p.opcoes ? "3" : "2"}. Quem vai viajar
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
          {p.opcoes ? "4" : "3"}. Pagamento da entrada
        </h2>
        <div className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-800">
          <p>
            A entrada é <strong>{p.entradaTexto}</strong>
            {p.entradaEstimativaBRL ? <> (cerca de {p.entradaEstimativaBRL})</> : null}, paga por Pix.
          </p>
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
