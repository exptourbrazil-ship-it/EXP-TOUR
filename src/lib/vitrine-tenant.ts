// Slug do tenant da VITRINE publica. O portal (Area do Cliente) e a vitrine rodam
// no mesmo deploy, mas podem ser de tenants diferentes (ex.: portal Forio e vitrine
// EXP Tour). VITRINE_TENANT_SLUG tem prioridade; sem ela, vale o tenant do deploy.
export function slugTenantVitrine(env: Record<string, string | undefined> = process.env): string {
  const v = env.VITRINE_TENANT_SLUG?.trim();
  if (v) return v;
  const c = env.CATALOGO_TENANT_SLUG?.trim();
  return c || "forio";
}
