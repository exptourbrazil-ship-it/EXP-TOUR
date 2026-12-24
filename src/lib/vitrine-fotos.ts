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

// Grupo em Vancouver (fotos da EXP Tour, sem metadados de localizacao).
const curling = foto("grupo-curling.jpg", "Grupo de estudantes reunido na pista de curling");
const arena = foto("grupo-arena.jpg", "Grupo de estudantes com cartazes em uma arena esportiva");
const aeroporto = foto("grupo-aeroporto.jpg", "Grupo reunido no aeroporto com bandeiras do Brasil e do Canadá");
const englishBay = foto("grupo-english-bay.jpg", "Grupo de estudantes junto às esculturas de English Bay no fim da tarde");
const bandeiras = foto("grupo-bandeiras.jpg", "Grupo de estudantes em um saguão decorado com bandeiras de vários países");
const boliche = foto("grupo-boliche.jpg", "Grupo de estudantes no boliche");
const floresta = foto("grupo-floresta.jpg", "Quatro estudantes em um túnel de luzes no meio da floresta");
const ponte = foto("grupo-ponte.jpg", "Grupo atravessando uma ponte suspensa entre os pinheiros");
const atrio = foto("grupo-atrio.jpg", "Grupo de camiseta vermelha com a bandeira do Canadá");

// Vancouver (BC Content Hub, Destination BC).
const seawall = foto("van-seawall.jpg", "Ciclistas na orla do Stanley Park, com o centro de Vancouver ao fundo");
const scienceWorld = foto("van-science-world.jpg", "Science World, a esfera geodésica à beira da água em Vancouver");
const gastown = foto("van-gastown.jpg", "Relógio a vapor no bairro de Gastown");
const aerea = foto("van-aerea.jpg", "Vista aérea do centro de Vancouver, com a baía e as montanhas");
const canadaPlace = foto("van-canada-place.jpg", "Canada Place e os prédios do centro de Vancouver");
const neve = foto("van-seymour-neve.jpg", "Pessoas descendo de boia na neve em Mount Seymour");
const seymour = foto("van-seymour-aerea.jpg", "Vista aérea da estação de esqui de Mount Seymour, com floresta nevada");

export const FOTOS_HOME = {
  /** Slides do topo: as fotos de maior resolução. */
  hero: [seawall, curling, aerea, arena, canadaPlace, seymour],
  /** Cartas do baralho. */
  baralho: [formatura, passeio, biblioteca, refeitorio],
  /** Carrossel de cenas. */
  carrossel: [scienceWorld, bandeiras, gastown, floresta, neve, boliche, englishBay, ponte, atrio, aeroporto],
};

const grandHarbour = foto("malta-grand-harbour.jpg", "Grand Harbour, em Malta, com a bandeira do país em primeiro plano");

/**
 * Foto do cartao de um programa. Os cursos da UBC dividem a mesma foto e os grupos
 * de Vancouver e Orlando usam uma foto de grupo em Vancouver (de turma anterior). Programa sem foto
 * propria devolve null e o cartao mostra o espaco reservado.
 */
export function fotoDoCartao(nome: string): FotoHome | null {
  if (/\bUBC\b/i.test(nome)) return conversa;
  if (/Vancouver e Orlando/i.test(nome)) return englishBay;
  if (/\bMalta\b/i.test(nome)) return grandHarbour;
  return null;
}
