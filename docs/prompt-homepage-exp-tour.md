# Prompt: homepage da vitrine EXP Tour (exp-tour.com)

Referência visual: Dribbble "Travel Guide & Travelmate Finder Bento Branding Motion"
(Taqwah, https://dribbble.com/shots/27366401). Usar como inspiração de linguagem,
sem copiar a marca "Traw" nem as imagens.

---

## Prompt

Crie a homepage (`/`) da vitrine pública da EXP Tour (exp-tour.com), uma operadora de
intercâmbio e viagens educacionais para estudantes brasileiros e suas famílias. A lista de
programas passa a viver em `/programas`; a homepage apresenta a marca, gera confiança e
leva para os programas.

### Linguagem visual (extraída da referência)
- **Grade bento** em desktop: blocos retangulares de tamanhos diferentes (1x1, 2x1, 1x2, 2x2)
  com cantos bem arredondados (20 a 28 px), gap de 12 a 16 px, alinhados numa grade de 12
  colunas. Em celular, os blocos viram uma coluna única, na mesma ordem de leitura.
- **Mistura de blocos:** fotografia imersiva de pessoas reais em atividades ao ar livre e em
  sala de aula (blocos de imagem cheia, com a marca ou um rótulo curto sobreposto), blocos
  de tipografia grande e pesada, um bloco escuro de destaque com o logotipo, e cartões
  minimalistas de interface (mockup de celular ou cartão flutuante) mostrando um programa,
  uma data de saída ou um status.
- **Tipografia:** sem serifa, geométrica, títulos muito grandes e compactos (entrelinha
  apertada, peso 700 a 800), texto de apoio leve. Frase de impacto em um bloco só de texto.
- **Cores da referência:** fundo creme claro `#F6F7EF`, acentos em verde-limão suave
  (`#E5E99B`, `#D3E25C`, `#B5E748`), texto e bloco escuro em quase preto `#070909`, apoios em
  cinza-esverdeado (`#A6B1AF`, `#3C4B4A`, `#6C848C`). Usar como proporção e clima (claro,
  fresco, com um bloco escuro de contraste). **A paleta final deve vir dos tokens da marca EXP
  Tour já existentes no projeto** (`getTenantBrand`); se a marca pedir outra cor de acento,
  manter o dourado `#c9a35e` apenas para "próxima ação" e nunca usar vermelho na vitrine.
- **Movimento:** entrada dos blocos em sequência curta (fade + leve subida, 400 a 600 ms,
  atraso de 60 ms entre blocos), hover com leve elevação nos cartões, carrossel horizontal de
  destinos dentro de um bloco. Respeitar `prefers-reduced-motion` (sem animação nesse caso).

### Conteúdo (sem inventar dados)
1. **Bloco de abertura (grande):** proposta de valor em uma frase, por exemplo
   "Intercâmbio com acompanhamento do primeiro formulário ao voo de volta", e um botão
   principal "Ver programas" que leva a `/programas`. Um único botão primário na tela.
2. **Bloco escuro com o logotipo da EXP Tour** (arquivo real do logo, nunca redesenhado).
3. **Blocos de foto:** usar imagens reais fornecidas pela EXP Tour. Onde não houver foto,
   deixar um espaço reservado claramente identificado ("Foto a enviar"), como já é feito nos
   cards de programa.
4. **Bloco "Programas em destaque":** ler do catálogo real (`listarProgramasVitrine`) e
   mostrar 3 programas com nome, destino, período e preço quando houver. Incluir a coleção
   "UBC Future Global Leaders 2027" como destaque, com link para `/programas`.
5. **Bloco de confiança:** como funciona em 3 passos (escolher o programa, reservar com Pix,
   equipe acompanha), com texto curto. Sem depoimentos, números ou logos inventados.
6. **Bloco de contato:** botão "Falar no WhatsApp" (o mesmo número já usado na vitrine).
7. Rodapé simples com links para `/programas` e contato.

### Regras do projeto
- Next.js 16 App Router + Tailwind; reutilizar componentes e tokens existentes da vitrine
  (`src/app/vitrine`, `src/components/vitrine`). Não criar sistema de cores novo.
- A homepage é a rota `/` do host da vitrine; `/programas` e `/programas/[slug]` continuam como
  estão. Ajustar `src/proxy.ts` para que `/` aponte para a nova página e `/programas` para a
  lista atual.
- Texto em português do Brasil, frases curtas, verbo no botão. **Nunca usar travessão** em
  textos de interface.
- Acessibilidade: contraste AA, foco visível, alvos de toque de 44 px, texto base de 16 px ou
  mais, imagens com `alt`.
- Desempenho: imagens otimizadas (`next/image`), sem biblioteca de animação pesada (CSS ou
  uma API leve).
- Estados: carregamento com skeleton, falha ao ler o catálogo mostra mensagem simples e o
  botão para `/programas`.
- Entregar com testes para qualquer lógica pura nova e rodar `npx tsc --noEmit` e
  `npm run build` (conferir o exit code).
