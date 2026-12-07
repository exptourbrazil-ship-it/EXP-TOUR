import { test } from "node:test";
import assert from "node:assert/strict";
import {
  precoDoPacote,
  formatarMoeda,
  formatarBRL,
  estimarBRL,
  formatarData,
  formatarPeriodo,
  resumirPagamento,
  sanitizarHtmlSimples,
  linkWhatsAppPrograma,
  resumoSessoes,
  adicionalResidencia,
  colecaoDoPrograma,
} from "./vitrine.ts";

test("UBC: soma de itens + taxa obrigatoria = CAD 17.470", () => {
  const itens = [
    { grupo: "program", quantidade: 1, precoUnitario: 2700, moeda: "CAD" },
    { grupo: "program", quantidade: 1, precoUnitario: 2940, moeda: "CAD" },
    { grupo: "program", quantidade: 1, precoUnitario: 2940, moeda: "CAD" },
    { grupo: "accommodation", quantidade: 1, precoUnitario: 2730, moeda: "CAD" },
    { grupo: "accommodation", quantidade: 1, precoUnitario: 2730, moeda: "CAD" },
    { grupo: "accommodation", quantidade: 1, precoUnitario: 2730, moeda: "CAD" },
  ];
  const taxas = [{ nome: "Taxa de serviço EXP Tour", valor: 700, moeda: "CAD", obrigatoria: true }];
  const p = precoDoPacote("sum_of_items", null, itens, taxas);
  assert.ok(p);
  assert.equal(p.total, 17470);
  assert.deepEqual(p.partes, [
    { rotulo: "Curso", valor: 8580 },
    { rotulo: "Acomodação", valor: 8190 },
    { rotulo: "Taxa de serviço EXP Tour", valor: 700 },
  ]);
});

test("FISK: preco fechado CAD 7.400 sem partes extras", () => {
  const p = precoDoPacote("fixed_price", { valor: 7400, moeda: "CAD" }, [], []);
  assert.ok(p);
  assert.equal(p.total, 7400);
  assert.equal(p.moeda, "CAD");
  assert.deepEqual(p.partes, []);
});

test("Malta: taxas opcionais nao entram no total", () => {
  const p = precoDoPacote("fixed_price", { valor: 1132, moeda: "EUR" }, [], [
    { nome: "Alta temporada", valor: 74, moeda: "EUR", obrigatoria: false },
    { nome: "Material didático", valor: 61, moeda: "EUR", obrigatoria: false },
  ]);
  assert.ok(p);
  assert.equal(p.total, 1132);
  assert.equal(p.opcionais.length, 2);
});

test("sem preco ou moedas misturadas: null (vitrine mostra 'sob consulta')", () => {
  assert.equal(precoDoPacote("fixed_price", null, [], []), null);
  assert.equal(precoDoPacote("fixed_price", { valor: 0, moeda: "CAD" }, [], []), null);
  assert.equal(precoDoPacote("sum_of_items", null, [], []), null);
  assert.equal(
    precoDoPacote("sum_of_items", null, [
      { grupo: "program", quantidade: 1, precoUnitario: 100, moeda: "CAD" },
      { grupo: "program", quantidade: 1, precoUnitario: 100, moeda: "EUR" },
    ], []),
    null,
  );
  // taxa obrigatoria em outra moeda tambem invalida (nao converte em silencio)
  assert.equal(
    precoDoPacote("fixed_price", { valor: 100, moeda: "CAD" }, [], [
      { nome: "x", valor: 5, moeda: "EUR", obrigatoria: true },
    ]),
    null,
  );
});

test("arredonda por linha e depois soma", () => {
  const p = precoDoPacote("sum_of_items", null, [
    { grupo: "program", quantidade: 3, precoUnitario: 33.335, moeda: "CAD" },
  ], []);
  assert.ok(p);
  assert.equal(p.total, 100.01);
});

test("formatacao de moeda, BRL e datas", () => {
  assert.equal(formatarMoeda(17470, "CAD"), "CAD 17.470");
  assert.equal(formatarMoeda(1132.5, "EUR"), "EUR 1.132,50");
  assert.equal(formatarBRL(6872.4), "R$ 6.872");
  assert.equal(estimarBRL(1132, 6.0709), 6872.26);
  assert.equal(estimarBRL(1132, null), null);
  assert.equal(formatarData("2027-05-01"), "01/05/2027");
  assert.equal(formatarData("2026-11"), "11/2026");
  assert.equal(formatarData("no aceite"), "no aceite");
});

test("periodo legivel", () => {
  assert.equal(formatarPeriodo("2027-07-05", "2027-08-13"), "5 de julho a 13 de agosto de 2027");
  assert.equal(formatarPeriodo("2027-07-05", "2027-07-16"), "5 a 16 de julho de 2027");
  assert.equal(formatarPeriodo("2027-12-20", "2028-01-10"), "20 de dezembro de 2027 a 10 de janeiro de 2028");
  assert.equal(formatarPeriodo("2028-09-04", null), "4 de setembro de 2028");
  assert.equal(formatarPeriodo(null, null), null);
});

test("pagamento FISK: entrada + saldo no Pix sem juros", () => {
  const r = resumirPagamento({
    payment_terms: {
      moeda: "CAD",
      entrada: { valor: 800 },
      saldo: { valor: 6600, metodo: "pix", juros: false, parcelas_ate: "2027-12-15" },
      cambio: "câmbio do dia do pagamento de cada parcela",
    },
  });
  assert.ok(r);
  assert.deepEqual(r.linhas, [
    { rotulo: "Entrada", detalhe: "CAD 800" },
    { rotulo: "Saldo", detalhe: "CAD 6.600, no Pix, sem juros, parcelado até 15/12/2027" },
  ]);
  assert.equal(r.observacoes.length, 1);
});

test("pagamento Malta: parcelas com ultima diferente e aviso de reprogramacao", () => {
  const r = resumirPagamento({
    payment_terms: {
      moeda: "EUR",
      metodo_saldo: "pix",
      entrada: { valor: 100, quando: "2026-11" },
      parcelas: { quantidade: 21, valor: 49, ultima: 52 },
      needs_reschedule: true,
    },
  });
  assert.ok(r);
  assert.equal(r.linhas[1].detalhe, "21 parcelas no Pix: 20 de EUR 49 e a última de EUR 52");
  assert.ok(r.observacoes.some((o) => o.includes("combinado na reserva")));
});

test("pagamento UBC: cronograma em etapas + GST", () => {
  const r = resumirPagamento({
    payment_terms: {
      moeda: "CAD",
      gst_pct: 5,
      gst_incide_sobre: "valores da UBC e taxa de servico EXP Tour",
      cronograma: [
        { quando: "no aceite", o_que: "50% da taxa de servico EXP Tour", valor: 350 },
        { quando: "2027-02-02", o_que: "50% restante da taxa e deposito pago a UBC", valor: 850, detalhe: "taxa 350 + deposito UBC 500" },
        { quando: "2027-05-01", o_que: "saldo integral a UBC" },
      ],
    },
  });
  assert.ok(r);
  assert.equal(r.linhas.length, 3);
  assert.equal(r.linhas[0].rotulo, "No aceite");
  assert.equal(r.linhas[1].rotulo, "Até 02/02/2027");
  assert.equal(r.linhas[1].detalhe, "50% restante da taxa e deposito pago a UBC: CAD 850 (taxa 350 + deposito UBC 500)");
  assert.equal(r.linhas[2].detalhe, "saldo integral a UBC");
  assert.ok(r.observacoes[0].includes("GST de 5%"));
});

test("sem payment_terms: null", () => {
  assert.equal(resumirPagamento({}), null);
  assert.equal(resumirPagamento(null), null);
  assert.equal(resumirPagamento({ payment_terms: {} }), null);
});

test("sanitizador remove script, atributos e tags nao permitidas", () => {
  assert.equal(sanitizarHtmlSimples('<p onclick="x()">Oi <strong>você</strong></p><script>alert(1)</script>'), "<p>Oi <strong>você</strong></p>");
  assert.equal(sanitizarHtmlSimples('<a href="javascript:x">link</a><img src=x onerror=y>'), "link");
  assert.equal(sanitizarHtmlSimples(null), "");
});

test("link de WhatsApp leva o nome do programa codificado", () => {
  const url = linkWhatsAppPrograma("+1 778-682-7927", 'Grupo "Malta"');
  assert.ok(url.startsWith("https://wa.me/17786827927?text="));
  assert.ok(url.includes(encodeURIComponent('Grupo "Malta"')));
});

test("chips do cartao", async () => {
  const { chipsDoPrograma } = await import("./vitrine.ts");
  assert.deepEqual(chipsDoPrograma({ idade_min: 15, idade_max: 18 }), ["15 a 18 anos"]);
  assert.deepEqual(chipsDoPrograma({ idade_min: 13, grupo: true }), ["13+ anos", "Viagem em grupo"]);
  assert.deepEqual(chipsDoPrograma({ grupo: true, grupo_tamanho: 15 }), ["Viagem em grupo (15 participantes)"]);
  assert.deepEqual(chipsDoPrograma(null), []);
});

test("acessoVitrinePermitido: producao so no host da vitrine; preview e dev liberados", async () => {
  const { acessoVitrinePermitido } = await import("./vitrine.ts");
  const hosts = ["exp-tour.com", "www.exp-tour.com"];
  assert.equal(acessoVitrinePermitido({ host: "exp-tour.com", hostsVitrine: hosts, vercelEnv: "production" }), true);
  assert.equal(acessoVitrinePermitido({ host: "WWW.exp-tour.com:443", hostsVitrine: hosts, vercelEnv: "production" }), true);
  assert.equal(acessoVitrinePermitido({ host: "portal.forio.com.br", hostsVitrine: hosts, vercelEnv: "production" }), false);
  assert.equal(acessoVitrinePermitido({ host: "portal.forio.com.br", hostsVitrine: [], vercelEnv: "production" }), false);
  assert.equal(acessoVitrinePermitido({ host: "x-git-branch.vercel.app", hostsVitrine: hosts, vercelEnv: "preview" }), true);
  assert.equal(acessoVitrinePermitido({ host: "localhost:3000", hostsVitrine: [], nodeEnv: "development" }), true);
  assert.equal(acessoVitrinePermitido({ host: "qualquer.com", hostsVitrine: [], nodeEnv: "production" }), false);
});

test("resumoSessoes: 'Sessões 1, 2 e 3', uma so, rotulos livres e ausencia", () => {
  const sess = (...r: string[]) => ({ sessoes: r.map((rotulo) => ({ rotulo })) });
  assert.equal(resumoSessoes(sess("Sessão 1", "Sessão 2", "Sessão 3")), "Sessões 1, 2 e 3");
  assert.equal(resumoSessoes(sess("Sessão 1", "Sessão 3")), "Sessões 1 e 3");
  assert.equal(resumoSessoes(sess("Sessão 2")), "Sessão 2");
  assert.equal(resumoSessoes(sess("Julho", "Agosto")), "Julho · Agosto");
  assert.equal(resumoSessoes({}), null);
  assert.equal(resumoSessoes({ sessoes: [] }), null);
});

test("adicionalResidencia e colecaoDoPrograma leem so o que esta no catalogo", () => {
  assert.deepEqual(adicionalResidencia({ acomodacao: { residencia: { valor: 2730, moeda: "cad" } } }), { valor: 2730, moeda: "CAD" });
  assert.equal(adicionalResidencia({ acomodacao: { residencia: { valor: 0, moeda: "CAD" } } }), null);
  assert.equal(adicionalResidencia({}), null);
  assert.deepEqual(colecaoDoPrograma({ colecao_titulo: "UBC", colecao_descricao: "x" }), { titulo: "UBC", descricao: "x" });
  assert.equal(colecaoDoPrograma({}), null);
});

test("resumirPagamento: entrada composta mostra taxa + deposito por curso", () => {
  const r = resumirPagamento({
    payment_terms: { moeda: "CAD", entrada: { valor: 850, taxa_servico: 350, deposito_por_curso: 500 } },
  });
  assert.equal(r?.linhas[0].rotulo, "Entrada");
  assert.match(r!.linhas[0].detalhe, /CAD 850 \(CAD 350 de taxa de serviço EXP Tour \+ CAD 500 de depósito por curso\)/);
});
