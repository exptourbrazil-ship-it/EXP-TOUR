import { test } from "node:test";
import assert from "node:assert/strict";
import { intervalosSobrepoem, periodoOcupado, sessoesLivres } from "./vitrine-carrinho.ts";

const S = (inicio: string, fim: string, ri: string, rf: string) => ({ inicio, fim, residenciaInicio: ri, residenciaFim: rf });
const s1 = S("2027-07-05", "2027-07-16", "2027-07-04", "2027-07-17");
const s2 = S("2027-07-19", "2027-07-30", "2027-07-18", "2027-07-31");
const s3 = S("2027-08-02", "2027-08-13", "2027-08-01", "2027-08-14");

test("intervalos: tocam-se nas pontas e separados nao", () => {
  assert.equal(intervalosSobrepoem(["2027-07-01", "2027-07-10"], ["2027-07-10", "2027-07-20"]), true);
  assert.equal(intervalosSobrepoem(["2027-07-01", "2027-07-09"], ["2027-07-10", "2027-07-20"]), false);
});

test("periodoOcupado: residencia alarga o periodo", () => {
  assert.deepEqual(periodoOcupado(s1, false), ["2027-07-05", "2027-07-16"]);
  assert.deepEqual(periodoOcupado(s1, true), ["2027-07-04", "2027-07-17"]);
  assert.deepEqual(periodoOcupado({ ...s1, residenciaInicio: null, residenciaFim: null }, true), ["2027-07-05", "2027-07-16"]);
});

test("sessoesLivres: tira as sessoes que tocam periodos ja ocupados", () => {
  const todas = [s1, s2, s3];
  assert.deepEqual(sessoesLivres(todas, [periodoOcupado(s1, false)]), [s2, s3]);
  assert.deepEqual(sessoesLivres(todas, [periodoOcupado(s1, true), periodoOcupado(s3, false)]), [s2]);
  assert.deepEqual(sessoesLivres(todas, []), todas);
  // sessoes consecutivas (residencia termina sabado, proxima chega domingo) convivem
  assert.deepEqual(periodoOcupado(s1, true)[1] < periodoOcupado(s2, true)[0], true);
});
