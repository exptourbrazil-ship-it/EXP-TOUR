import { test } from "node:test";
import assert from "node:assert/strict";
import {
  entradaDoPagamento,
  valorEntradaBRL,
  valorPagoConfere,
  gerarTokenPedido,
  hashTokenPedido,
  tokenPedidoPlausivel,
  idadeEm,
  validarPedido,
  rotuloStatusPedido,
  descricaoPix,
  opcoesDoPrograma,
  escolherOpcoes,
  reservaAberta,
  validarCombinacao,
  calcularEntrada,
  chaveItens,
  type ItemEscolhido,
} from "./pedido-vitrine.ts";

const CPF_OK = "529.982.247-25"; // CPF valido de teste

const base = {
  nome: "Maria da Silva",
  cpf: CPF_OK,
  email: "Maria@Email.com",
  telefone: "(11) 91234-5678",
  participanteMesmaPessoa: false,
  participanteNome: "Joao da Silva",
  participanteNascimento: "2010-03-15",
  responsavelLegal: true,
  aceite: true,
};
const ctx = { hojeISO: "2026-12-07", idadeMinima: 13, inicioProgramaISO: "2028-01-10" };

// ---- entrada ----

test("entrada: FISK le entrada.valor", () => {
  const e = entradaDoPagamento({ payment_terms: { moeda: "CAD", entrada: { valor: 800 } } });
  assert.deepEqual(e, { valor: 800, moeda: "CAD" });
});

test("entrada: UBC le a etapa 'no aceite' do cronograma", () => {
  const e = entradaDoPagamento({
    payment_terms: {
      moeda: "CAD",
      cronograma: [
        { quando: "no aceite", o_que: "50% da taxa", valor: 350 },
        { quando: "2027-02-02", o_que: "resto", valor: 850 },
      ],
    },
  });
  assert.deepEqual(e, { valor: 350, moeda: "CAD" });
});

test("entrada: Malta em EUR", () => {
  const e = entradaDoPagamento({ payment_terms: { moeda: "eur", entrada: { valor: 100, quando: "2026-11" } } });
  assert.deepEqual(e, { valor: 100, moeda: "EUR" });
});

test("entrada: sem payment_terms, sem entrada ou moeda invalida => null (falha fechada)", () => {
  assert.equal(entradaDoPagamento({}), null);
  assert.equal(entradaDoPagamento(null), null);
  assert.equal(entradaDoPagamento({ payment_terms: { moeda: "CAD" } }), null);
  assert.equal(entradaDoPagamento({ payment_terms: { moeda: "", entrada: { valor: 100 } } }), null);
  assert.equal(entradaDoPagamento({ payment_terms: { moeda: "CAD", entrada: { valor: 0 } } }), null);
  assert.equal(
    entradaDoPagamento({ payment_terms: { moeda: "CAD", cronograma: [{ quando: "2027-02-02", valor: 850 }] } }),
    null,
  );
});

test("valorEntradaBRL: converte pela VET e rejeita valores invalidos", () => {
  assert.equal(valorEntradaBRL(800, 4.1), 3280);
  assert.equal(valorEntradaBRL(350, 4.1), 1435);
  assert.equal(valorEntradaBRL(100, 6.0709), 607.09);
  assert.throws(() => valorEntradaBRL(0, 4));
  assert.throws(() => valorEntradaBRL(100, 0));
  assert.throws(() => valorEntradaBRL(100, NaN));
});

test("valorPagoConfere: exige o valor cobrado (tolerancia de 1 centavo)", () => {
  assert.equal(valorPagoConfere(3280, 3280), true);
  assert.equal(valorPagoConfere("3280.00", 3280), true);
  assert.equal(valorPagoConfere(3280.01, 3280), true);
  assert.equal(valorPagoConfere(3279, 3280), false);
  assert.equal(valorPagoConfere(1, 3280), false);
  assert.equal(valorPagoConfere(null, 3280), false);
  assert.equal(valorPagoConfere(undefined, 3280), false);
});

// ---- token ----

test("token: 43 chars base64url, hash estavel e diferente do token", () => {
  const { token, hash } = gerarTokenPedido();
  assert.equal(tokenPedidoPlausivel(token), true);
  assert.equal(hash, hashTokenPedido(token));
  assert.notEqual(hash, token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(gerarTokenPedido().token, token);
});

test("token: formato invalido e rejeitado", () => {
  assert.equal(tokenPedidoPlausivel("abc"), false);
  assert.equal(tokenPedidoPlausivel(""), false);
  assert.equal(tokenPedidoPlausivel(undefined), false);
  assert.equal(tokenPedidoPlausivel("a".repeat(43) + "!"), false);
  assert.equal(tokenPedidoPlausivel("a".repeat(43)), true);
});

// ---- idade ----

test("idadeEm: antes e depois do aniversario, datas invalidas", () => {
  assert.equal(idadeEm("2010-03-15", "2026-03-14"), 15);
  assert.equal(idadeEm("2010-03-15", "2026-03-15"), 16);
  assert.equal(idadeEm("2008-12-07", "2026-12-07"), 18);
  assert.equal(idadeEm("2010-02-30", "2026-12-07"), null);
  assert.equal(idadeEm("15/03/2010", "2026-12-07"), null);
});

// ---- validacao ----

test("validar: pedido de menor com responsavel e aceite e valido e normalizado", () => {
  const r = validarPedido(base, ctx);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.dados.cpf, "52998224725");
  assert.equal(r.dados.email, "maria@email.com");
  assert.equal(r.dados.telefone, "11912345678");
  assert.equal(r.dados.menor, true);
  assert.equal(r.dados.participanteMesmaPessoa, false);
});

test("validar: menor sem declaracao de responsavel legal e barrado", () => {
  const r = validarPedido({ ...base, responsavelLegal: false }, ctx);
  assert.deepEqual(r.ok === false && r.erro, "responsavel_obrigatorio");
});

test("validar: comprador menor de idade (participante = comprador) e barrado", () => {
  const r = validarPedido({ ...base, participanteMesmaPessoa: true, participanteNascimento: "2010-03-15" }, ctx);
  assert.deepEqual(r.ok === false && r.erro, "comprador_menor");
});

test("validar: adulto viajando sozinho nao precisa de responsavel", () => {
  const r = validarPedido(
    { ...base, participanteMesmaPessoa: true, participanteNascimento: "1990-05-01", responsavelLegal: false },
    { hojeISO: "2026-12-07", idadeMinima: null },
  );
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.dados.menor, false);
    assert.equal(r.dados.participanteNome, "Maria da Silva");
  }
});

test("validar: idade minima do programa vale na data de inicio", () => {
  // 12 anos hoje, 13 no inicio (jan/2028 > aniversario em mar/2027)? nasce 2014-03-15 => 13 em 2027-03, ok em 2028
  const ok = validarPedido({ ...base, participanteNascimento: "2014-03-15" }, ctx);
  assert.equal(ok.ok, true);
  const cedo = validarPedido({ ...base, participanteNascimento: "2015-06-01" }, ctx); // 12 em jan/2028
  assert.deepEqual(cedo.ok === false && cedo.erro, "idade_minima");
});

test("validar: erros de campo", () => {
  const e = (o: object) => {
    const r = validarPedido({ ...base, ...o }, ctx);
    return r.ok ? "ok" : r.erro;
  };
  assert.equal(e({ nome: "Maria" }), "nome_invalido");
  assert.equal(e({ cpf: "111.111.111-11" }), "cpf_invalido");
  assert.equal(e({ cpf: "123" }), "cpf_invalido");
  assert.equal(e({ email: "maria@" }), "email_invalido");
  assert.equal(e({ telefone: "123" }), "telefone_invalido");
  assert.equal(e({ participanteNome: "Joao" }), "participante_invalido");
  assert.equal(e({ participanteNascimento: "" }), "nascimento_invalido");
  assert.equal(e({ participanteNascimento: "2030-01-01" }), "nascimento_invalido");
  assert.equal(e({ aceite: false }), "aceite_obrigatorio");
  assert.equal(e({ aceite: "true" }), "aceite_obrigatorio");
});

test("validar: telefone com 55 na frente e normalizado", () => {
  const r = validarPedido({ ...base, telefone: "+55 (11) 91234-5678" }, ctx);
  assert.equal(r.ok && r.dados.telefone, "11912345678");
});

// ---- apresentacao ----

test("status: cada estado tem rotulo e proxima acao, sem travessao", () => {
  for (const s of ["aguardando_pagamento", "pago", "expirado", "cancelado"] as const) {
    const r = rotuloStatusPedido(s);
    assert.ok(r.rotulo.length > 0 && r.proximaAcao.length > 0);
    assert.ok(!r.rotulo.includes("—") && !r.proximaAcao.includes("—"));
  }
});

test("descricaoPix: limita o tamanho", () => {
  assert.equal(descricaoPix("UBC Future Global Leaders"), "Reserva UBC Future Global Leaders");
  assert.ok(descricaoPix("x".repeat(300)).length <= 100);
});

test("validar: nome com HTML ou gigante e barrado", () => {
  const e = (o: object) => {
    const r = validarPedido({ ...base, ...o }, ctx);
    return r.ok ? "ok" : r.erro;
  };
  assert.equal(e({ nome: "<a href=//x>Pague agora" }), "nome_invalido");
  assert.equal(e({ nome: "Maria " + "a".repeat(200) }), "nome_invalido");
  assert.equal(e({ participanteNome: "Joao <b>Silva" }), "participante_invalido");
  assert.equal(e({ nome: "Maria D'Ávila-Souza Jr." }), "ok");
});

// ---- opcoes: sessao e acomodacao ----

const attrsCurso = {
  reserva_ate: "2027-01-31",
  sessoes: [
    { codigo: "s1", rotulo: "Sessão 1", inicio: "2027-07-05", fim: "2027-07-16", residencia_inicio: "2027-07-04", residencia_fim: "2027-07-17" },
    { codigo: "s3", rotulo: "Sessão 3", inicio: "2027-08-02", fim: "2027-08-13", residencia_inicio: "2027-08-01", residencia_fim: "2027-08-14" },
  ],
  acomodacao: {
    sem_residencia: { rotulo: "Sem residência" },
    residencia: { rotulo: "Residência no campus", valor: 2730, moeda: "CAD" },
  },
};

test("opcoes: le sessoes e acomodacoes do catalogo", () => {
  const o = opcoesDoPrograma(attrsCurso, "CAD");
  assert.ok(o);
  assert.equal(o.sessoes.length, 2);
  assert.deepEqual(o.acomodacoes.map((a) => [a.codigo, a.valor]), [["sem_residencia", 0], ["residencia", 2730]]);
});

test("opcoes: programa sem `sessoes` nao usa opcoes; sessoes invalidas ficam vazias", () => {
  assert.equal(opcoesDoPrograma({}, "CAD"), null);
  assert.equal(opcoesDoPrograma(null, "CAD"), null);
  const o = opcoesDoPrograma({ sessoes: [{ codigo: "S 1", inicio: "x", fim: "y" }, { codigo: "s2", inicio: "2027-07-19", fim: "2027-07-01" }] }, "CAD");
  assert.deepEqual(o?.sessoes, []);
});

test("opcoes: residencia em outra moeda ou sem valor nao existe", () => {
  const eur = opcoesDoPrograma({ ...attrsCurso, acomodacao: { residencia: { valor: 2730, moeda: "EUR" } } }, "CAD");
  assert.equal(eur?.acomodacoes.length, 0);
  const zero = opcoesDoPrograma({ ...attrsCurso, acomodacao: { residencia: { valor: 0, moeda: "CAD" } } }, "CAD");
  assert.equal(zero?.acomodacoes.length, 0);
});

test("escolher: soma curso + residencia no servidor, so por codigo", () => {
  const o = opcoesDoPrograma(attrsCurso, "CAD")!;
  const a = escolherOpcoes(o, "s3", "residencia", 2940);
  assert.ok(a.ok);
  if (a.ok) {
    assert.equal(a.escolha.total, 5670);
    assert.equal(a.escolha.sessao.inicio, "2027-08-02");
  }
  const b = escolherOpcoes(o, "s1", "sem_residencia", 2700);
  assert.ok(b.ok && b.escolha.total === 2700);
});

test("escolher: sessao ou acomodacao fora do catalogo e barrada", () => {
  const o = opcoesDoPrograma(attrsCurso, "CAD")!;
  assert.deepEqual(escolherOpcoes(o, "s2", "residencia", 2700), { ok: false, erro: "sessao_invalida" });
  assert.deepEqual(escolherOpcoes(o, undefined, "residencia", 2700), { ok: false, erro: "sessao_invalida" });
  assert.deepEqual(escolherOpcoes(o, "s1", "hotel", 2700), { ok: false, erro: "acomodacao_invalida" });
  assert.deepEqual(escolherOpcoes(o, "s1", undefined, 2700), { ok: false, erro: "acomodacao_invalida" });
});

test("escolher: residencia sem datas de chegada/saida nao vende", () => {
  const sem = { ...attrsCurso, sessoes: [{ codigo: "s1", inicio: "2027-07-05", fim: "2027-07-16" }] };
  const o = opcoesDoPrograma(sem, "CAD")!;
  assert.deepEqual(escolherOpcoes(o, "s1", "residencia", 2700), { ok: false, erro: "acomodacao_invalida" });
  assert.ok(escolherOpcoes(o, "s1", "sem_residencia", 2700).ok);
});

test("reservaAberta: inclusiva ate a data; sem campo nao limita", () => {
  assert.deepEqual(reservaAberta(attrsCurso, "2027-01-31"), { aberta: true, ate: "2027-01-31" });
  assert.deepEqual(reservaAberta(attrsCurso, "2027-02-01"), { aberta: false, ate: "2027-01-31" });
  assert.deepEqual(reservaAberta({}, "2030-01-01"), { aberta: true, ate: null });
  assert.deepEqual(reservaAberta({ reserva_ate: null }, "2030-01-01"), { aberta: true, ate: null });
  // malformado => fecha (falha fechada)
  assert.deepEqual(reservaAberta({ reserva_ate: "31/01/2027" }, "2020-01-01"), { aberta: false, ate: null });
  assert.deepEqual(reservaAberta({ reserva_ate: 20270131 }, "2020-01-01"), { aberta: false, ate: null });
});

// ---- varios cursos na mesma reserva ----

const attrsUbc = (extra: object = {}) => ({
  ...attrsCurso,
  sessoes: [
    { codigo: "s1", rotulo: "Sessão 1", inicio: "2027-07-05", fim: "2027-07-16", residencia_inicio: "2027-07-04", residencia_fim: "2027-07-17" },
    { codigo: "s2", rotulo: "Sessão 2", inicio: "2027-07-19", fim: "2027-07-30", residencia_inicio: "2027-07-18", residencia_fim: "2027-07-31" },
    { codigo: "s3", rotulo: "Sessão 3", inicio: "2027-08-02", fim: "2027-08-13", residencia_inicio: "2027-08-01", residencia_fim: "2027-08-14" },
  ],
  payment_terms: { moeda: "CAD", entrada: { valor: 850, taxa_servico: 350, deposito_por_curso: 500 } },
  ...extra,
});

function item(slug: string, sessao: string, acomodacao: "residencia" | "sem_residencia", colecao: string | null = "UBC"): ItemEscolhido {
  const a = attrsUbc();
  const o = opcoesDoPrograma(a, "CAD")!;
  const r = escolherOpcoes(o, sessao, acomodacao, 2700);
  assert.ok(r.ok);
  return { slug, colecao, entrada: entradaDoPagamento(a)!, escolha: r.ok ? r.escolha : (null as never) };
}

test("entrada: le taxa da EXP Tour + deposito por curso quando somam a entrada", () => {
  const e = entradaDoPagamento(attrsUbc());
  assert.deepEqual(e, { valor: 850, moeda: "CAD", taxaServico: 350, depositoPorCurso: 500 });
  // componentes que nao somam a entrada sao ignorados (so o valor fechado vale)
  const x = entradaDoPagamento({ payment_terms: { moeda: "CAD", entrada: { valor: 850, taxa_servico: 300, deposito_por_curso: 500 } } });
  assert.deepEqual(x, { valor: 850, moeda: "CAD" });
});

test("calcularEntrada: 1 curso = 850; 2 = 350 + 2x500; 3 = 350 + 3x500", () => {
  const e = entradaDoPagamento(attrsUbc())!;
  assert.equal(calcularEntrada([e])?.valor, 850);
  assert.equal(calcularEntrada([e, e])?.valor, 1350);
  assert.equal(calcularEntrada([e, e, e])?.valor, 1850);
});

test("calcularEntrada: varios cursos sem componentes, moedas ou valores diferentes => null", () => {
  const e = entradaDoPagamento(attrsUbc())!;
  assert.equal(calcularEntrada([]), null);
  assert.equal(calcularEntrada([{ valor: 800, moeda: "CAD" }, { valor: 800, moeda: "CAD" }]), null);
  assert.equal(calcularEntrada([e, { ...e, moeda: "EUR" }]), null);
  assert.equal(calcularEntrada([e, { ...e, depositoPorCurso: 600, valor: 950 }]), null);
  assert.equal(calcularEntrada([{ valor: 800, moeda: "CAD" }])?.valor, 800);
});

test("combinacao: sessoes diferentes de cursos diferentes sao aceitas", () => {
  const r = validarCombinacao([item("a", "s1", "residencia"), item("b", "s2", "sem_residencia"), item("c", "s3", "residencia")]);
  assert.deepEqual(r, { ok: true });
});

test("combinacao: mesma sessao ou mesmo curso e barrado", () => {
  assert.deepEqual(validarCombinacao([item("a", "s1", "sem_residencia"), item("b", "s1", "sem_residencia")]), { ok: false, erro: "cursos_sobrepostos" });
  assert.deepEqual(validarCombinacao([item("a", "s1", "sem_residencia"), item("a", "s2", "sem_residencia")]), { ok: false, erro: "curso_repetido" });
});

test("combinacao: limites, colecao diferente e lista vazia", () => {
  assert.deepEqual(validarCombinacao([]), { ok: false, erro: "cursos_invalidos" });
  const quatro = ["a", "b", "c", "d"].map((x, i) => item(x, ["s1", "s2", "s3", "s3"][i], "sem_residencia"));
  assert.deepEqual(validarCombinacao(quatro), { ok: false, erro: "cursos_invalidos" });
  assert.deepEqual(validarCombinacao([item("a", "s1", "sem_residencia"), item("b", "s2", "sem_residencia", "Outra")]), { ok: false, erro: "cursos_invalidos" });
  assert.deepEqual(validarCombinacao([item("a", "s1", "sem_residencia", null), item("b", "s2", "sem_residencia", null)]), { ok: false, erro: "cursos_invalidos" });
  assert.deepEqual(validarCombinacao([item("solo", "s1", "residencia", null)]), { ok: true });
});

test("chaveItens: independe da ordem e distingue sessao e acomodacao", () => {
  const a = chaveItens([{ slug: "x", sessao: "s1", acomodacao: "residencia" }, { slug: "y", sessao: "s2", acomodacao: null }]);
  const b = chaveItens([{ slug: "y", sessao: "s2", acomodacao: null }, { slug: "x", sessao: "s1", acomodacao: "residencia" }]);
  assert.equal(a, b);
  assert.notEqual(a, chaveItens([{ slug: "x", sessao: "s1", acomodacao: "sem_residencia" }, { slug: "y", sessao: "s2", acomodacao: null }]));
});
