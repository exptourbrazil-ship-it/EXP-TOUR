import { test } from "node:test";
import assert from "node:assert/strict";
import { destaquesHome, resumoColecoes } from "./vitrine-home.ts";

const avulso = (id: string) => ({ id, atributos: {} as Record<string, unknown> });
const curso = (id: string, colecao = "UBC") => ({ id, atributos: { colecao_titulo: colecao } as Record<string, unknown> });

test("destaquesHome: avulsos primeiro, depois um por colecao", () => {
  const r = destaquesHome([curso("u1"), curso("u2"), avulso("a1"), avulso("a2")]);
  assert.deepEqual(r.map((p) => p.id), ["a1", "a2", "u1"]);
});
test("destaquesHome: respeita o maximo e nao quebra sem programas", () => {
  assert.equal(destaquesHome([avulso("a"), avulso("b"), avulso("c"), avulso("d")], 3).length, 3);
  assert.deepEqual(destaquesHome([]), []);
  assert.deepEqual(destaquesHome([avulso("a")], 0), []);
});
test("resumoColecoes: conta cursos por colecao", () => {
  const r = resumoColecoes([curso("u1"), curso("u2"), curso("o1", "Outra"), avulso("a")]);
  assert.deepEqual(r.map((c) => [c.titulo, c.quantidade]), [["UBC", 2], ["Outra", 1]]);
});
