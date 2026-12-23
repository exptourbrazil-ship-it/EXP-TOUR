// Fotos reais da homepage da vitrine, em public/vitrine/ (material do programa
// UBC Future Global Leaders e de Vancouver). Para trocar uma foto, coloque o
// arquivo em public/vitrine/ e ajuste o caminho aqui. Nada de foto inventada.
export type FotoHome = { src: string; alt: string };

const foto = (arquivo: string, alt: string): FotoHome => ({ src: `/vitrine/${arquivo}`, alt });

const conversa = foto("ubc-estudantes-conversa.jpg", "Estudantes conversando em uma sala de convivência no campus da UBC");
const formatura = foto("ubc-grupo-formatura.jpg", "Grupo de estudantes na formatura do programa UBC Future Global Leaders");
const sala = foto("ubc-sala-equipe.jpg", "Quatro estudantes em sala de aula com as mãos juntas em sinal de equipe");
const vancouver = foto("vancouver-vista-aerea.jpg", "Vista aérea de Vancouver, com o centro da cidade, a baía e as montanhas ao fundo");
const campus = foto("ubc-campus-vista.jpg", "Vista aérea do campus da UBC, com a baía ao fundo");
const totem = foto("ubc-campus-totem.jpg", "Totem e alameda arborizada no campus da UBC");
const auditorio = foto("ubc-preparacao.jpg", "Auditório cheio de estudantes durante uma aula");
const biblioteca = foto("ubc-atividade-social.jpg", "Duas estudantes observando um material na biblioteca");
const passeio = foto("ubc-fim-de-semana.jpg", "Cinco estudantes em um passeio, com pinheiros ao fundo");
const refeitorio = foto("ubc-refeitorio.jpg", "Estudantes à mesa no refeitório do campus");

export const FOTOS_HOME = {
  /** Revezam no bloco grande. */
  rotativas: [conversa, auditorio, sala],
  /** Cartas do baralho. */
  baralho: [formatura, passeio, biblioteca, refeitorio],
  /** Carrossel de cenas. */
  carrossel: [vancouver, campus, refeitorio, totem, auditorio, passeio],
  /** Dentro da máscara que muda de forma. */
  mascara: vancouver,
};
