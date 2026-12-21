import { test } from "node:test";
import assert from "node:assert/strict";
import { slugTenantVitrine } from "./vitrine-tenant.ts";

test("slugTenantVitrine: VITRINE_TENANT_SLUG tem prioridade", () => {
  assert.equal(slugTenantVitrine({ VITRINE_TENANT_SLUG: "exp-tour", CATALOGO_TENANT_SLUG: "forio" }), "exp-tour");
});
test("slugTenantVitrine: cai no tenant do deploy e depois em forio", () => {
  assert.equal(slugTenantVitrine({ CATALOGO_TENANT_SLUG: "exp-tour" }), "exp-tour");
  assert.equal(slugTenantVitrine({ VITRINE_TENANT_SLUG: "  " }), "forio");
  assert.equal(slugTenantVitrine({}), "forio");
});
