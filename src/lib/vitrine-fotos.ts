// Fotos reais da homepage da vitrine, em public/vitrine/. Chave null = espaco
// reservado identificado ("Foto a enviar"): nada de banco de imagem nem foto inventada.
// Para trocar uma foto, coloque o arquivo em public/vitrine/ e ajuste o caminho aqui.
export type FotoHome = { src: string; alt: string };

export const FOTOS_HOME: Record<"abertura" | "grupo" | "destino" | "sala", FotoHome | null> = {
  abertura: {
    src: "/vitrine/ubc-estudantes-conversa.jpg",
    alt: "Estudantes conversando em uma sala de convivência no campus da UBC",
  },
  grupo: {
    src: "/vitrine/ubc-grupo-formatura.jpg",
    alt: "Grupo de estudantes na formatura do programa UBC Future Global Leaders",
  },
  destino: {
    src: "/vitrine/vancouver-vista-aerea.jpg",
    alt: "Vista aérea de Vancouver, com o centro da cidade, a baía e as montanhas ao fundo",
  },
  sala: {
    src: "/vitrine/ubc-sala-equipe.jpg",
    alt: "Quatro estudantes em sala de aula com as mãos juntas em sinal de equipe",
  },
};
