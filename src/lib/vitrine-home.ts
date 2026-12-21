// Selecao pura dos programas em destaque da homepage (sem rede/DB).
import { colecaoDoPrograma } from "./vitrine.ts";

type ComAtributos = { id: string; atributos: Record<string, unknown> };

/**
 * Ate `max` programas: primeiro os avulsos (ex.: viagem em grupo), depois UM
 * representante de cada colecao (ex.: o primeiro curso da UBC), na ordem recebida.
 * A colecao inteira tem bloco proprio; aqui ela nao pode ocupar todos os destaques.
 */
export function destaquesHome<T extends ComAtributos>(programas: T[], max = 3): T[] {
  const avulsos = programas.filter((p) => colecaoDoPrograma(p.atributos) == null);
  const vistas = new Set<string>();
  const representantes: T[] = [];
  for (const p of programas) {
    const c = colecaoDoPrograma(p.atributos);
    if (!c || vistas.has(c.titulo)) continue;
    vistas.add(c.titulo);
    representantes.push(p);
  }
  return [...avulsos, ...representantes].slice(0, Math.max(0, max));
}

/** Colecoes com a quantidade de cursos, na ordem em que aparecem. */
export function resumoColecoes<T extends ComAtributos>(programas: T[]): { titulo: string; descricao: string | null; quantidade: number }[] {
  const mapa = new Map<string, { titulo: string; descricao: string | null; quantidade: number }>();
  for (const p of programas) {
    const c = colecaoDoPrograma(p.atributos);
    if (!c) continue;
    const atual = mapa.get(c.titulo);
    if (atual) atual.quantidade += 1;
    else mapa.set(c.titulo, { titulo: c.titulo, descricao: c.descricao, quantidade: 1 });
  }
  return Array.from(mapa.values());
}
