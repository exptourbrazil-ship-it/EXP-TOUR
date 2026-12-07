// Regras PURAS e client-safe da reserva com varios cursos (sem node:crypto, sem
// rede). Usadas pelo formulario (para mostrar so as sessoes livres) e pelo
// servidor (que revalida tudo em validarCombinacao). A tela so orienta: quem
// decide e o servidor.

export type Intervalo = [string, string]; // [inicio, fim] AAAA-MM-DD, inclusivos

export type SessaoDatas = {
  inicio: string;
  fim: string;
  residenciaInicio: string | null;
  residenciaFim: string | null;
};

/** Dois intervalos de datas ISO se tocam (inclusive nas pontas). */
export function intervalosSobrepoem(a: Intervalo, b: Intervalo): boolean {
  return a[0] <= b[1] && b[0] <= a[1];
}

/** Periodo ocupado: com residencia vai da chegada a saida; sem, so a sessao. */
export function periodoOcupado(s: SessaoDatas, comResidencia: boolean): Intervalo {
  if (comResidencia && s.residenciaInicio && s.residenciaFim) return [s.residenciaInicio, s.residenciaFim];
  return [s.inicio, s.fim];
}

/**
 * Sessoes de um curso que ainda cabem na reserva: nao tocam nenhum periodo ja
 * ocupado pelos outros cursos escolhidos. A sessao candidata e medida pelo
 * periodo mais largo possivel (com residencia), para nao oferecer o que o
 * servidor depois recusaria.
 */
export function sessoesLivres<T extends SessaoDatas>(sessoes: T[], ocupados: Intervalo[]): T[] {
  return sessoes.filter((s) => !ocupados.some((o) => intervalosSobrepoem(periodoOcupado(s, true), o)));
}
