// Fotos reais da homepage da vitrine. A EXP Tour envia os arquivos: coloque-os em
// public/vitrine/ e preencha o caminho aqui (ex.: "/vitrine/grupo-vancouver.jpg").
// Enquanto a chave estiver vazia, o bloco mostra um espaco reservado identificado
// ("Foto a enviar"): nada de banco de imagem nem foto inventada.
export type FotoHome = { src: string; alt: string };

export const FOTOS_HOME: Record<"abertura" | "grupo" | "destino" | "sala", FotoHome | null> = {
  abertura: null,
  grupo: null,
  destino: null,
  sala: null,
};
