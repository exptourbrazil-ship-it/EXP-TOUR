// Prazo proprio de quitacao do contrato (ex.: UBC, 1o de maio), quando anterior
// ao D-30. Consulta separada e tolerante: sem a coluna (migration ainda nao
// aplicada) devolve vazio e vale a regra dos 30 dias.
import type { SupabaseClient } from "@supabase/supabase-js";

export async function prazosProprios(supabase: SupabaseClient, contratoIds: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  for (let i = 0; i < contratoIds.length; i += 500) {
    const { data, error } = await supabase
      .from("contratos")
      .select("id, quitacao_ate")
      .in("id", contratoIds.slice(i, i + 500))
      .not("quitacao_ate", "is", null);
    if (error) break;
    for (const c of data ?? []) mapa.set(String(c.id), String(c.quitacao_ate).slice(0, 10));
  }
  return mapa;
}
