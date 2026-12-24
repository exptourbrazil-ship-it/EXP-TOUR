import { test } from "node:test";
import assert from "node:assert/strict";
import { montarPlanoCompra, resumoComPlanoDeHoje, totalDoContrato } from "./plano-vitrine.ts";

const grupo = { total: 7400, entrada: 200, inicioISO: "2028-01-07" };
const mensais = (p: ReturnType<typeof montarPlanoCompra>) => p!.parcelas.filter((x) => !x.is_entrada);
const soma = (p: ReturnType<typeof montarPlanoCompra>) =>
  Math.round(p!.parcelas.reduce((s, x) => s + x.valor * 100, 0)) / 100;

test("grupo: quita 30 dias antes do inicio", () => {
  const p = montarPlanoCompra({ ...grupo, hojeISO: "2026-12-23" });
  assert.equal(p!.limite, "2027-12-08");
  assert.equal(mensais(p).length, 10);
  assert.equal(mensais(p)[0].vencimento, "2027-02-15");
  assert.equal(mensais(p).at(-1)!.vencimento, "2027-11-15");
  assert.equal(soma(p), 7400);
});

test("quem compra mais tarde tem menos parcelas", () => {
  const p = montarPlanoCompra({ ...grupo, hojeISO: "2027-07-01" });
  assert.equal(mensais(p).length, 4);
  assert.equal(soma(p), 7400);
});

test("UBC: tudo pago ate 5 de maio", () => {
  const p = montarPlanoCompra({
    total: 5000, entrada: 850, hojeISO: "2027-01-10",
    inicioISO: "2027-07-05", quitacaoAteISO: "2027-05-05",
  });
  assert.equal(p!.limite, "2027-05-05");
  assert.deepEqual(mensais(p).map((x) => x.vencimento), ["2027-02-15", "2027-03-15", "2027-04-15"]);
  assert.equal(soma(p), 5000);
});

test("sem dia 15 na janela: parcela unica na data-limite", () => {
  const p = montarPlanoCompra({ ...grupo, hojeISO: "2027-11-20" });
  assert.deepEqual(mensais(p).map((x) => x.vencimento), ["2027-12-08"]);
});

test("depois da data-limite nao vende", () => {
  assert.equal(montarPlanoCompra({ ...grupo, hojeISO: "2027-12-08" }), null);
});

test("dados incompletos falham fechado", () => {
  assert.equal(montarPlanoCompra({ ...grupo, inicioISO: null, hojeISO: "2027-01-01" }), null);
  assert.equal(montarPlanoCompra({ ...grupo, entrada: 8000, hojeISO: "2027-01-01" }), null);
});

test("pagina do programa: parcelas do dia substituem as fixas", () => {
  const atributos = { payment_terms: { moeda: "CAD", metodo_saldo: "pix", entrada: { valor: 200 }, parcelas: { quantidade: 12, valor: 600 } } };
  const resumo = { linhas: [{ rotulo: "Entrada", detalhe: "CAD 200" }, { rotulo: "Parcelas", detalhe: "12 parcelas" }], observacoes: [] };
  const r = resumoComPlanoDeHoje(resumo, atributos, { total: 7400, moeda: "CAD", hojeISO: "2026-12-23", inicioISO: "2028-01-07" });
  assert.equal(r!.linhas.length, 2);
  assert.match(r!.linhas[1].detalhe, /^10 parcelas no Pix de .*720/);
});

test("pagina do programa: UBC (cronograma) fica como esta", () => {
  const resumo = { linhas: [], observacoes: [] };
  const atributos = { payment_terms: { moeda: "CAD", cronograma: [] } };
  assert.equal(resumoComPlanoDeHoje(resumo, atributos, { total: 1, moeda: "CAD", hojeISO: "2027-01-01", inicioISO: "2027-07-05" }), resumo);
});

const ubc = { payment_terms: { entrada: { valor: 850, taxa_servico: 350, deposito_por_curso: 500 }, taxa_servico_total: 700, gst_pct: 5, quitacao_ate: "2027-05-01" } };

test("UBC: taxa de 700 uma vez e GST de 5% sobre tudo", () => {
  assert.deepEqual(totalDoContrato([{ valor: 3000, attributes: ubc }, { valor: 2000, attributes: ubc }]), {
    total: 5985, quitacaoAte: "2027-05-01",
  });
});

test("taxa sem total definido ou calendario a combinar: nao gera parcelas", () => {
  const semTotal = { payment_terms: { entrada: { valor: 850, taxa_servico: 350 } } };
  assert.equal(totalDoContrato([{ valor: 3000, attributes: semTotal }]), null);
  assert.equal(totalDoContrato([{ valor: 1132, attributes: { payment_terms: { needs_reschedule: true } } }]), null);
});

test("grupo sem taxa nem GST: total e o preco", () => {
  assert.equal(totalDoContrato([{ valor: 7400, attributes: { payment_terms: { entrada: { valor: 200 } } } }])!.total, 7400);
});

test("cronograma em etapas sem parcelamento declarado: nao gera conta", () => {
  const atributos = { payment_terms: { entrada: { valor: 850 }, cronograma: [] } };
  assert.equal(totalDoContrato([{ valor: 3000, attributes: atributos }]), null);
});

test("pagina UBC com parcelamento declarado: total com taxa e GST e parcelas ate 1/5", () => {
  const atributos = { payment_terms: { ...ubc.payment_terms, moeda: "CAD", parcelamento_mensal: true, cronograma: [] } };
  const resumo = { linhas: [{ rotulo: "Até 01/05/2027", detalhe: "Saldo" }, { rotulo: "Entrada", detalhe: "CAD 850" }], observacoes: [] };
  const r = resumoComPlanoDeHoje(resumo, atributos, { total: 3000, moeda: "CAD", hojeISO: "2026-12-23", inicioISO: "2027-07-05" })!;
  assert.deepEqual(r.linhas.map((l) => l.rotulo), ["Entrada", "Parcelas"]);
  assert.match(r.linhas[1].detalhe, /^3 parcelas/);
  assert.match(r.observacoes[0], /3\.885/);
});
