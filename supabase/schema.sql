-- EXP Tour / Forio - Schema inicial da Area do Cliente
-- Titulares: responsavel financeiro / login por CPF
create table if not exists titulares (
  id uuid primary key default gen_random_uuid(),
  nome_completo text not null,
  cpf text not null unique,
  telefone text,
  tenant_id uuid,  -- FK -> tenant(id); marca do titular (e-mails por tenant). NULL -> padrao EXP Tour. Aplicado via migration titulares_tenant_id.
  created_at timestamptz not null default now()
  );
create index if not exists idx_titulares_tenant on titulares(tenant_id);
-- Anonimizacao (LGPD art. 18): marca quando/por quem/por que a PII do titular foi
-- redigida. Ver funcao anonimizar_titular e src/lib/anonimizacao-service.ts.
alter table if exists titulares add column if not exists anonimizado_em timestamptz;
alter table if exists titulares add column if not exists anonimizado_por text;
alter table if exists titulares add column if not exists anonimizado_justificativa text;

-- Data de inicio do programa do titular (usada na "regra dos 30 dias" e na regua
-- de cobranca). Aplicada originalmente direto no SQL Editor; registrada aqui para
-- alinhar o schema versionado com a producao.
alter table if exists titulares add column if not exists data_inicio date;
-- Id do contato no Zoho CRM (dedupe do webhook por CPF). Idem: aplicada no SQL
-- Editor; registrada aqui.
alter table if exists titulares add column if not exists zoho_contact_id text;

-- Arquivamento (soft-delete REVERSIVEL) do titular: some das listas operacionais
-- mas PRESERVA todo o historico (contratos, parcelas, ledger de pagamentos e de
-- consentimentos). Diferente da anonimizacao (LGPD, irreversivel, redige PII):
-- arquivar so oculta. Ver src/lib/cadastro-service.ts (arquivarTitular).
alter table if exists titulares add column if not exists arquivado_em timestamptz;
alter table if exists titulares add column if not exists arquivado_por text;
alter table if exists titulares add column if not exists arquivado_motivo text;
create index if not exists idx_titulares_arquivado on titulares(arquivado_em);

-- Perfil de ACESSO do titular na Area do Cliente (spec 1 §3): bloqueio
-- financeiro do Participante (Clausula 5.4.4 + LGPD). NULL => contratante
-- (acesso pleno, comportamento atual) via normalizacao em codigo
-- (src/lib/perfil-acesso.ts). Aplicado via migration titulares_perfil.
alter table if exists titulares add column if not exists perfil text
  check (perfil in ('contratante','participante','terceiro_pagador'));

-- Contratos: uma viagem/grupo contratado por um titular
create table if not exists contratos (
  id uuid primary key default gen_random_uuid(),
  titular_id uuid not null references titulares(id) on delete cascade,
  nome text not null,
  valor_total numeric(12,2) not null,
  moeda text not null default 'CAD',
  estudante_nome text,               -- nome do estudante (aparece na aba Inicio/Retorno)
  estudante_sexo text check (estudante_sexo in ('F','M')), -- artigo da msg de indicacao
  pais_destino text,                 -- slug do destino (ex.: 'canada','eua','nova_zelandia')
  -- Cancelamento (soft). Sem isto a regua de cobranca continuava enviando
  -- e-mail para quem ja tinha desistido: nao havia nada no modelo que
  -- representasse um contrato cancelado. Apagar o contrato apagaria as
  -- parcelas em cascata e destruiria o historico.
  cancelado_em timestamptz,          -- data EFETIVA (pode ser retroativa)
  cancelado_tipo text check (cancelado_tipo is null or cancelado_tipo in
    ('arrependimento','desistencia','erro_cadastro','outro')),
  cancelado_motivo text,
  cancelado_por text,                -- usuario admin que registrou
  created_at timestamptz not null default now()
  );
create index if not exists idx_contratos_cancelado_em on contratos(cancelado_em);
-- Fornecedor (escola) do contrato: base do Portal do Fornecedor (a escola so ve
-- os proprios estudantes). Preenchido por nome (viagem_info.escola_nome =
-- supplier.display_name, ambos vindos do Vendor_Name do Zoho). Nullable: um
-- contrato pode nao ter escola vinculada ainda.
alter table contratos add column if not exists supplier_id uuid references supplier(id);
create index if not exists idx_contratos_supplier on contratos(supplier_id);

-- Colunas aplicadas depois via SQL Editor em bancos ja existentes (o create
-- acima so vale para bancos novos). Ver CLAUDE.md sobre reconciliacao de DDL.
alter table if exists contratos add column if not exists estudante_nome text;
alter table if exists contratos add column if not exists estudante_sexo text
  check (estudante_sexo in ('F','M'));
alter table if exists contratos add column if not exists pais_destino text;
-- Resultado do visto do estudante (por contrato). A transicao para 'negado'
-- dispara o processo de excecao E1 (doc 01 §4) — ver src/lib/visto-service.ts.
alter table if exists contratos add column if not exists visto_status text
  check (visto_status is null or visto_status in ('em_analise','aprovado','negado'));
-- id do Contato no Zoho CRM: chave estavel de dedupe do webhook (independe de
-- qual CPF vira titular). Ver src/app/api/integrations/zoho/webhook/route.ts.
alter table if exists contratos add column if not exists zoho_contact_id text;
create index if not exists idx_contratos_zoho_contact on contratos(zoho_contact_id);
-- Etapa concluida do Anexo I (Clausula 9): OVERRIDE manual do admin da etapa de
-- retencao escalonada. Null = derivar dos sinais (entrada paga / LOA / visto).
-- Ver src/lib/etapa-anexo-i.ts e reembolso-anexo-i.ts. Aplicar no SQL Editor.
alter table if exists contratos add column if not exists etapa_anexo_i text;
-- Trava de remessa da Entrada (Clausulas 2.5.2 / 8.4 / CDC art. 49): enquanto o
-- direito de arrependimento (7 dias do aceite) corre, NAO se remete dinheiro ao
-- fornecedor, SALVO se o cliente marcou "processamento imediato". Default false =
-- protegido. Ver src/lib/trava-remessa.ts e executarRepasse. Aplicar no SQL Editor.
alter table if exists contratos add column if not exists processamento_imediato boolean not null default false;
-- Espelho operacional de quando a autorizacao de processamento imediato passou a
-- valer (ficha completa+autorizada, ou marcacao pelo admin). Aplicado via
-- migration processamento_imediato_marcado_em.
alter table if exists contratos add column if not exists processamento_imediato_marcado_em timestamptz;

-- ============================================================================
-- Ficha de Matricula bilingue (Clausulas 2.5e / 8.4). Assinada DEPOIS da Entrada
-- por marcacao eletronica no portal; signatarios pela IDADE do participante
-- (menor -> tambem o responsavel). O campo "processamento imediato" (marcado na
-- ficha) libera a trava da remessa. Ver src/lib/ficha-matricula.ts. Aplicar no
-- SQL Editor do Supabase.
-- ============================================================================
create table if not exists fichas_matricula (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid references titulares(id) on delete set null,
  versao text not null,
  status text not null default 'pendente' check (status in ('pendente','assinada')),
  processamento_imediato boolean not null default false,  -- o que foi marcado na ficha
  processamento_imediato_marcado_em timestamptz,          -- quando o cliente marcou (base da deducao, Clausula 8.4). Aplicado via migration processamento_imediato_marcado_em.
  hash_conteudo text,                                     -- impressao digital do texto+dados
  criada_em timestamptz not null default now(),
  atualizada_em timestamptz,
  assinada_em timestamptz,
  unique (contrato_id)                                    -- uma ficha por contrato
);
create index if not exists idx_fichas_matricula_contrato on fichas_matricula(contrato_id);
alter table if exists fichas_matricula enable row level security;

-- Assinaturas (multi-signatario por idade): uma prova por papel.
create table if not exists fichas_matricula_assinaturas (
  id uuid primary key default gen_random_uuid(),
  ficha_id uuid not null references fichas_matricula(id) on delete cascade,
  papel text not null check (papel in ('participante','responsavel')),
  assinante_nome text,
  ip text,
  user_agent text,
  session_id text,                                        -- id de sessao do ato (17.1)
  assinada_em timestamptz not null default now(),
  unique (ficha_id, papel)                                -- uma assinatura por papel
);
create index if not exists idx_fichas_assinaturas_ficha on fichas_matricula_assinaturas(ficha_id);
alter table if exists fichas_matricula_assinaturas enable row level security;

-- CONSENTIMENTOS (LGPD, Clausulas 15/16). LEDGER append-only por titular: conceder
-- e revogar geram linhas NOVAS; o estado vigente e a ultima linha por (titular,
-- tipo). Guardamos o texto+hash+versao consentidos, o IP e a origem — a prova do
-- ato. Nada e pre-marcado; imagem e opt-in facultativo (nao condiciona a
-- contratacao). Ver src/lib/consentimento.ts / consentimento-service.ts.
create table if not exists consentimentos (
  id uuid primary key default gen_random_uuid(),
  -- on delete RESTRICT (nao cascade): o ledger e a PROVA juridica do consentimento
  -- (onus da prova, LGPD art. 8o §2o). Apagar o titular nao pode destruir a prova
  -- em silencio; a eliminacao/retencao passa por um fluxo proprio (anonimizar/
  -- arquivar), decidido explicitamente — nao por cascata.
  titular_id uuid not null references titulares(id) on delete restrict,
  tipo text not null,                   -- saude | imagem | compartilhamento_fornecedores | transferencia_internacional
  concedido boolean not null,           -- false = revogacao/recusa
  versao text,                          -- versao do texto consentido
  texto_hash text,                      -- sha256 do texto determinístico (prova)
  ip text,
  origem text,                          -- 'portal' | admin
  criado_em timestamptz not null default now()
);
create index if not exists idx_consentimentos_titular on consentimentos(titular_id);
create index if not exists idx_consentimentos_titular_tipo on consentimentos(titular_id, tipo, criado_em desc);
alter table if exists consentimentos enable row level security;

-- Anonimizacao de dados do titular (LGPD art. 18). Modelo: ANONIMIZAR, nao apagar.
-- Redige a PII (titulares/contratos + IPs de prova) e apaga os documentos de
-- IDENTIDADE do cofre (origem titular/admin) numa UNICA transacao, sob lock —
-- PRESERVANDO os registros financeiros/contratuais e o ledger de consentimentos
-- (retencao legal, art. 16). Re-checa a elegibilidade SOB LOCK: so anonimiza
-- quando TODOS os contratos estao encerrados (cancelado, ou sem parcela em aberto
-- e programa ja iniciado). Retorna os storage_paths dos docs apagados para a rota
-- remover os objetos do Storage. Idempotente por titular (ja anonimizado -> raise).
create or replace function anonimizar_titular(
  p_titular_id uuid,
  p_autor text,
  p_justificativa text
) returns jsonb
language plpgsql
as $anon$
declare
  v_ja timestamptz;
  v_ativos int;
  v_docs jsonb;
begin
  select anonimizado_em into v_ja from titulares where id = p_titular_id for update;
  if not found then raise exception 'titular_nao_encontrado'; end if;
  if v_ja is not null then raise exception 'ja_anonimizado'; end if;

  -- Elegibilidade SOB LOCK: nenhum contrato ATIVO. Ativo = nao cancelado E (tem
  -- parcela em aberto OU sem data_inicio OU programa ainda nao iniciado).
  select count(*) into v_ativos
  from contratos c
  where c.titular_id = p_titular_id
    and c.cancelado_em is null
    and (
      exists (select 1 from parcelas p where p.contrato_id = c.id and p.status <> 'pago')
      or c.data_inicio is null
      or c.data_inicio >= current_date
    );
  if v_ativos > 0 then raise exception 'contrato_ativo'; end if;

  -- Coleta os documentos de IDENTIDADE (uploads do titular / do staff sobre ele)
  -- para a rota remover do Storage. Contrato assinado (origem 'sistema') e docs de
  -- fornecedor NAO entram (retencao / nao sao PII do titular).
  select coalesce(jsonb_agg(jsonb_build_object(
           'bucket', case when origem = 'admin' then 'documentos-admin' else 'documentos-titular' end,
           'path', storage_path)), '[]'::jsonb)
    into v_docs
  from documentos
  where titular_id = p_titular_id and origem in ('titular','admin') and storage_path is not null;

  -- Redige a PII do titular. cpf e NOT NULL UNIQUE -> tombstone unico por id (id
  -- inteiro, sem risco teorico de colisao). email e o canal de login: NULA.
  update titulares set
     nome_completo = '[anonimizado]',
     cpf = 'ANON:' || replace(id::text, '-', ''),
     telefone = null,
     email = null,
     anonimizado_em = now(),
     anonimizado_por = p_autor,
     anonimizado_justificativa = p_justificativa
   where id = p_titular_id;

  -- Contrato: nula a PII do estudante. O Quadro Resumo (snapshot IMUTAVEL) contem
  -- nome/cpf/email do contratante e participante — a eliminacao (art. 18) SOBREPÕE
  -- a imutabilidade: nula o snapshot e o hash (os TERMOS financeiros ficam nas
  -- colunas do contrato + parcelas + pagamentos, que sao preservadas).
  update contratos set
     estudante_nome = null, estudante_sexo = null, estudante_email = null,
     quadro_resumo = null, hash_quadro = null
   where titular_id = p_titular_id;

  -- IPs/PII de PROVA (mantem o registro do ato; remove o dado identificavel).
  update consentimentos set ip = null where titular_id = p_titular_id;
  update repactuacoes set ip = null where titular_id = p_titular_id;
  update aceites set ip = null, user_agent = null where titular_id = p_titular_id;
  -- Assinaturas da ficha: escopa por CONTRATO (fichas.titular_id e nullable/set null).
  update fichas_matricula_assinaturas set ip = null, assinante_nome = null, user_agent = null
   where ficha_id in (
     select id from fichas_matricula
     where contrato_id in (select id from contratos where titular_id = p_titular_id)
   );
  -- Espelho do envelope de assinatura (nome/email dos signatarios).
  update contratos_assinatura set signatarios = null
   where contrato_id in (select id from contratos where titular_id = p_titular_id);

  -- Apaga as LINHAS dos documentos de identidade (os objetos do Storage saem na rota).
  delete from documentos where titular_id = p_titular_id and origem in ('titular','admin');

  return jsonb_build_object('ok', true, 'documentos', v_docs);
end;
$anon$;

-- ============================================================================
-- Quadro Resumo (Clausula 17.1 / contrato-arquitetura item 3): snapshot IMUTAVEL
-- dos dados CONTRATADOS congelado no momento do aceite (contratante, participante,
-- programa, valores, regime de pagamento, itens, versao do Termo). E o "documento
-- aceito" junto das Condicoes Gerais + Anexos. Preenchido pela converter_cotacao;
-- nunca reescrito depois. Ver src/lib/quadro-resumo.ts.
--
-- Estes tres campos ficam no grao do CONTRATO (nao em `aceites`): cada conversao
-- e um ato de marcacao e produz um contrato, enquanto `aceites` e deduplicado por
-- (titular, termo) e nao comportaria metadados por-contrato sem ficar defasado.
--   quadro_resumo : o snapshot (jsonb).
--   hash_quadro   : sha256 da forma CANONICA do snapshot (chaves ordenadas). Para
--                   RE-VERIFICAR, reaplicar serializarQuadroResumo() ao objeto lido
--                   e hashear — NAO hashear quadro_resumo::text cru (o Postgres
--                   reordena as chaves do jsonb e o hash divergiria).
--   session_id    : identificador da sessao do ato de marcacao (17.1). Vem do
--                   cliente (wizard) ou UUID server-side. E METADADO DE AUDITORIA,
--                   nao controle de seguranca: pode ser forjado/repetido.
alter table if exists contratos add column if not exists quadro_resumo jsonb;
alter table if exists contratos add column if not exists hash_quadro text;
-- Snapshot IMUTÁVEL do Anexo III emitido (Cláusula 18.2). Congelado na emissão
-- (emitirAnexoIII); depois disso os itens vivos (anexo_iii_itens) ficam travados,
-- então o que o cliente vê == o que foi emitido. hash = sha256 da forma canônica.
-- Aplicado via migration anexo_iii_snapshot.
alter table if exists contratos add column if not exists anexo_iii_snapshot jsonb;
alter table if exists contratos add column if not exists hash_anexo_iii text;
alter table if exists contratos add column if not exists anexo_iii_emitido_em timestamptz;
alter table if exists contratos add column if not exists anexo_iii_emitido_por text;
alter table if exists contratos add column if not exists session_id text;
-- Máquina de estados do contrato (P1, docs/03 §2.1). NULL => derivar em leitura a
-- partir dos fatos (deriveEstadoContrato em src/lib/contrato-estados.ts) — sem
-- backfill big-bang. Preenchido quando uma transição é registrada. Aplicado via
-- migration contrato_estado_maquina.
alter table if exists contratos add column if not exists estado text;
-- Direito de arrependimento (CDC art. 49): fim da janela de 7 dias GRAVADO 1x no
-- aceite, por contrato (não recomputar a cada leitura). É a fonte da verdade da
-- trava de remessa (avaliarTravaRemessa aceita fimArrependimentoISO). Preenchido
-- pelo wrapper acceptQuote logo após converter_cotacao (UPDATE best-effort =
-- created_at+7d) e backfillado (created_at+7d). Aplicado via migration
-- contrato_data_fim_arrependimento.
alter table if exists contratos add column if not exists data_fim_arrependimento timestamptz;

-- Ledger IMUTÁVEL de transições da máquina de estados do contrato (histórico com
-- causa + timestamp). Um registro por transição; nunca se apaga/edita.
create table if not exists contrato_transicoes (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  de text,                                   -- estado anterior (null na 1a transição)
  para text not null,                        -- novo estado
  origem text not null default 'sistema'
    check (origem in ('sistema','admin','webhook')),
  autor text,                                -- admin (e-mail) ou identificador do sistema
  motivo text,                               -- justificativa (override) ou causa (evento)
  override boolean not null default false,   -- true = transição fora da tabela de válidas
  event_id uuid references events(id),       -- opcional: liga ao ledger de eventos
  created_at timestamptz not null default now()
);
create index if not exists idx_contrato_transicoes_contrato
  on contrato_transicoes(contrato_id, created_at);
alter table if exists contrato_transicoes enable row level security;

-- Parcelas: cronograma de pagamento de cada contrato
create table if not exists parcelas (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  numero int not null,
  descricao text not null,
  valor_original numeric(12,2) not null,
  valor_atual numeric(12,2) not null, -- valor efetivo na MOEDA DO PROGRAMA (com ajustes do cliente)
  cotacao_aplicada numeric(12,6), -- VET aplicada na geracao do Pix (aplicado direto no SQL Editor)
  valor_cobrado_brl numeric(12,2), -- BRL cobrado na geracao do Pix (migration parcelas_valor_cobrado_brl); limpo ao cancelar
  vencimento date not null,
  is_entrada boolean not null default false,
  status text not null default 'pendente' check (status in ('pendente','pago','atrasado')),
  payment_link text,
  qr_code_url text,
  external_payment_id text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (contrato_id, numero)
  );

create index if not exists idx_parcelas_contrato on parcelas(contrato_id);
create index if not exists idx_contratos_titular on contratos(titular_id);

-- Disputa de pagamento (processo E9, doc 01 §4). Sinaliza que uma parcela paga
-- teve o pagamento CONTESTADO no Mercado Pago (MED Pix / chargeback). O status
-- 'pago' e preservado (o ledger de pagamentos e imutavel); a flag congela o
-- "efeito" e alimenta o processo E9 (aberto pelo webhook). Ver disputa-service.ts.
alter table if exists parcelas add column if not exists em_disputa boolean not null default false;
alter table if exists parcelas add column if not exists disputa_status text; -- status do MP: in_mediation | charged_back

-- Ledger de pagamentos: um lancamento imutavel por parcela paga, com o cambio
-- aplicado e o montante em BRL efetivamente pago (do transaction_amount do
-- Mercado Pago), alem do montante na moeda do programa. A divida vive sempre
-- na moeda do programa; este ledger registra a "fotografia" do cambio no
-- momento de cada pagamento, para conciliacao contabil. Escrito na confirmacao
-- do pagamento (ver src/lib/mp-processar-pagamento.ts). A chave unica
-- (parcela_id, external_payment_id) garante idempotencia no reprocessamento.
create table if not exists pagamentos (
  id uuid primary key default gen_random_uuid(),
  parcela_id uuid not null references parcelas(id) on delete cascade,
  contrato_id uuid not null references contratos(id) on delete cascade,
  external_payment_id text not null,       -- id do pagamento no Mercado Pago
  moeda text not null,                     -- moeda do programa (ex: CAD, USD)
  valor_programa numeric(12,2) not null,   -- montante na moeda do programa
  cotacao_aplicada numeric(12,6),          -- BRL por 1 unidade da moeda (VET)
  valor_brl numeric(12,2) not null,        -- BRL efetivamente pago
  pago_em timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (parcela_id, external_payment_id)
  );

create index if not exists idx_pagamentos_contrato on pagamentos(contrato_id);
create index if not exists idx_pagamentos_parcela on pagamentos(parcela_id);
-- Saldo devedor remanescente na moeda APOS este pagamento (Clausula 6.5.2 (f)),
-- CONGELADO no instante da liquidacao (= mesma base do recibo por e-mail: soma do
-- valor_atual das parcelas ainda nao pagas). Frozen porque o recibo e documento
-- historico/imprimivel e `contratos.valor_total` muda em alteracao de escopo (E3)
-- — reconstruir a partir dele mudaria um recibo antigo retroativamente. Preenchido
-- best-effort no processamento; ausente (cobrancas antigas) -> reconstrucao no
-- data layer. Aplicar no SQL Editor do Supabase.
alter table if exists pagamentos add column if not exists saldo_apos_moeda numeric(12,2);

-- Events: barramento/ledger de eventos externos (webhooks). Fonte de
-- idempotencia e auditoria. Cada notificacao externa vira uma linha; o efeito
-- (ex: marcar parcela como paga) e aplicado no maximo uma vez por
-- idempotency_key. Permite log de tentativas e reprocessamento manual.
create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  source text not null,                 -- ex: 'mercadopago'
  event_type text not null,             -- ex: 'payment'
  idempotency_key text not null unique, -- ex: 'mercadopago:payment:<paymentId>'
  external_id text,                     -- id do recurso na origem (ex: paymentId)
  payload jsonb,                        -- corpo bruto recebido, para auditoria/replay
  status text not null default 'pendente'
    check (status in ('pendente','processado','ignorado','erro')),
  tentativas int not null default 0,
  erro text,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
  );

create index if not exists idx_events_status on events(status);
create index if not exists idx_events_source on events(source);
create index if not exists idx_events_external on events(source, external_id);

-- Lead: pedido de matricula vindo do orcamento lead-facing (/orcamento). Guarda
-- o TITULAR (responsavel financeiro, ja provisionado em titulares pelo CPF) e o
-- PARTICIPANTE (aluno) quando for outra pessoa, mais o programa escolhido e os
-- parametros do orcamento (semanas, inicio, acomodacao, parcelas, total). Origem
-- do funil comercial; um admin da sequencia (contato -> cotacao -> contrato).
create table if not exists lead (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  titular_id uuid references titulares(id) on delete set null,
  nome text not null,              -- nome do titular/contato
  cpf text,
  email text,
  telefone text,
  participante_nome text,          -- aluno, quando != titular
  programa_id uuid,                -- product escolhido (sem FK: catalogo pode mudar)
  programa_nome text,
  escola text,
  origem text not null default 'orcamento',
  status text not null default 'novo'
    check (status in ('novo','em_contato','cotacao','convertido','descartado')),
  params jsonb,                    -- weeks, inicio, accom, seguro, parcelas, total, moeda...
  ip text,
  -- quote_id (cotacao criada na conversao, Fatia 2) adicionado por ALTER apos a
  -- tabela `quote` (definida mais abaixo) para nao depender da ordem de criacao.
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists idx_lead_tenant_status on lead(tenant_id, status, created_at desc);
create index if not exists idx_lead_titular on lead(titular_id);
alter table if exists lead enable row level security;

-- Lembretes de cobranca (regua): registra cada lembrete ja enviado por
-- (parcela, janela), garantindo idempotencia do cron da regua de cobranca
-- (ver src/app/api/cron/regua-cobranca). A constraint unique impede reenvio
-- do mesmo lembrete. Escrita/leitura apenas via service role (cron).
create table if not exists lembretes_cobranca (
  id uuid primary key default gen_random_uuid(),
  parcela_id uuid not null references parcelas(id) on delete cascade,
  janela text not null,               -- 'D-3' | 'D0' | 'D+1' | 'D+5'
  enviado_at timestamptz not null default now(),
  unique (parcela_id, janela)
  );

create index if not exists idx_lembretes_parcela on lembretes_cobranca(parcela_id);

-- Regua de QUITACAO (Clausula 7.12): lembretes D-30/D-15/D-5 antes da
-- data-limite de quitacao, por contrato (distinta da regua por parcela acima).
-- Ja aplicado no banco (migracao lembretes_quitacao).
create table if not exists lembretes_quitacao (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  janela text not null,               -- 'D-30' | 'D-15' | 'D-5'
  enviado_at timestamptz not null default now(),
  unique (contrato_id, janela)
  );

create index if not exists idx_lembretes_quitacao_contrato on lembretes_quitacao(contrato_id);
alter table if exists lembretes_quitacao enable row level security;

-- Anexo III (Politica de Pagamento dos Fornecedores, Clausula 7.5.2): itens por
-- contrato, exibidos ao cliente. Ja aplicado no banco (migracao
-- anexo_iii_fornecedores). Requisitos migratorios (III.3) entram como itens com
-- fornecedor = "Requisito migratorio (...)".
create table if not exists anexo_iii_itens (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  fornecedor text not null,
  natureza text,
  valor numeric(12,2),
  moeda text,
  prazo text,
  evento text,
  documento_viabiliza text,
  consequencia_atraso text,
  politica_cancelamento text,
  fonte text,
  ordem int not null default 0,
  created_at timestamptz not null default now()
  );

create index if not exists idx_anexo_iii_contrato on anexo_iii_itens(contrato_id);
alter table if exists anexo_iii_itens enable row level security;

-- Antecipacoes por exigencia de visto/fornecedor (Clausula 7.5): registradas
-- pela equipe com lastro documental e exibidas ao cliente. Ja aplicado no banco
-- (migracao antecipacoes_exigencia).
create table if not exists antecipacoes (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  documento text not null,              -- documento que o pagamento viabiliza
  justificativa text,                   -- composicao/motivo da exigencia
  valor numeric(12,2) not null,         -- valor a antecipar, na moeda do programa
  moeda text not null,
  data_limite date not null,            -- data-limite fixada pelo terceiro
  comprovante_url text,                 -- lastro documental (link), quando houver
  status text not null default 'pendente'
    check (status in ('pendente','atendida','cancelada')),
  criado_por text,
  created_at timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
  );

create index if not exists idx_antecipacoes_contrato on antecipacoes(contrato_id);
create index if not exists idx_antecipacoes_status on antecipacoes(status);
alter table if exists antecipacoes enable row level security;

-- Rate limiting: cada "hit" e uma tentativa (ex.: pedido de codigo de acesso),
-- identificada por uma chave (ex.: "req-code:ip:1.2.3.4"). O limite e checado
-- contando os hits de uma chave dentro de uma janela de tempo. Escrita/leitura
-- apenas via service role (rotas de API). Ver src/lib/rate-limit.ts.
create table if not exists rate_limit_hits (
  id uuid primary key default gen_random_uuid(),
  chave text not null,
  criado_em timestamptz not null default now()
  );

create index if not exists idx_rate_limit_chave_tempo on rate_limit_hits(chave, criado_em);

-- Trilha de auditoria de acoes administrativas sensiveis: quem (usuario) fez
-- qual acao, sobre qual alvo, com que detalhe, de qual IP e quando. Escrita
-- apenas via service role nas rotas admin. Ver src/lib/admin-audit.ts.
create table if not exists admin_audit (
  id uuid primary key default gen_random_uuid(),
  usuario text not null,
  acao text not null,
  alvo text,
  detalhe jsonb,
  ip text,
  criado_em timestamptz not null default now()
  );

create index if not exists idx_admin_audit_criado on admin_audit(criado_em desc);
create index if not exists idx_admin_audit_acao on admin_audit(acao);

-- Contas administrativas individuais com papel (RBAC). Evolui o login por codigo
-- de e-mail: em vez de um destinatario fixo (ADMIN_EMAIL), o login passa a
-- aceitar qualquer e-mail ativo aqui, e o papel entra na sessao admin.
-- Ver docs/07-arquitetura-area-administrativa.md (Secao 2) e src/lib/admin-roles.ts.
-- RLS habilitado sem policies: autorizacao e feita em codigo (service role).
create table if not exists admin_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  nome text,
  papel text not null default 'operacao'
    check (papel in ('gestor','operacao','financeiro','consultor')),
  ativo boolean not null default true,
  criado_por text,
  created_at timestamptz not null default now()
  );

-- Fila do Dia: tarefas operacionais do admin (doc 07, Secoes 3.1 e 5). Fontes
-- automaticas (documento enviado, parcela em D+10, SLA estourado) e manuais.
-- A v1 da tela tambem compoe a fila por consulta ao vivo; esta tabela guarda
-- tarefas materializadas/manuais e o estado. Ver src/lib/fila-do-dia.ts.
create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  categoria text not null
    check (categoria in ('documento','parcela','proposta','fornecedor','excecao','sistema','outro')),
  titulo text not null,
  contexto text,
  alvo_tipo text,
  alvo_id uuid,
  href text,
  dono text,
  papel text,
  estado text not null default 'aberto'
    check (estado in ('aberto','em_andamento','concluido')),
  prazo timestamptz,
  origem text not null default 'manual',
  chave_dedupe text unique,
  criado_por text,
  criado_em timestamptz not null default now(),
  concluido_em timestamptz
  );

create index if not exists idx_tasks_estado on tasks(estado, criado_em desc);
create index if not exists idx_tasks_dono on tasks(dono) where estado <> 'concluido';

-- Processos de EXCECAO (doc 01, Secao 4; doc 07, Secao 3.2). Uma excecao NAO e
-- um estado da linha principal: e um processo paralelo, com maquina propria,
-- que ao abrir SUSPENDE partes do motor (cobranca/lembretes/avanco) e ao fechar
-- retoma/redireciona/encerra a jornada. Ancorada no CONTRATO (visto negado,
-- deferral etc. sao por estudante/contrato); titular_id denormalizado para o
-- Caso 360 agregar. O "processo ativo" de um contrato e a excecao nao-terminal.
-- Vocabulario e maquina de estados vivem em src/lib/excecao.ts (puro, testado).
-- RLS habilitado sem policies: autorizacao e feita em codigo (service role).
create table if not exists case_exceptions (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid not null references titulares(id) on delete cascade,
  tipo text not null,                       -- slug E1..E11 (ver src/lib/excecao.ts)
  status text not null default 'aberta'
    check (status in ('aberta','em_andamento','resolvida','cancelada')),
  suspende jsonb not null default '[]'::jsonb, -- dominios suspensos: cobranca/lembretes/avanco
  etapa text,                               -- ponto de decisao atual dentro do processo
  motivo text,                              -- por que foi aberta
  desfecho text                             -- ao resolver: retomada/redirecionamento/encerramento
    check (desfecho is null or desfecho in ('retomada','redirecionamento','encerramento')),
  resolucao text,                           -- nota de resolucao
  aberta_por text,                          -- admin_users.email (ou 'sistema' quando automatica)
  resolvida_por text,
  aberta_em timestamptz not null default now(),
  resolvida_em timestamptz,
  atualizada_em timestamptz not null default now()
  );

create index if not exists idx_case_exceptions_contrato on case_exceptions(contrato_id);
create index if not exists idx_case_exceptions_titular on case_exceptions(titular_id);
-- Fila "excecoes abertas por idade" (doc 07, Secao 1) e "processo ativo" do caso.
create index if not exists idx_case_exceptions_ativas on case_exceptions(status, aberta_em desc)
  where status in ('aberta','em_andamento');
-- No maximo UMA excecao ativa do mesmo tipo por contrato: o pre-check em codigo
-- (abrirExcecao) e read-then-insert e nao segura duas aberturas concorrentes;
-- este indice unico parcial e a garantia real no banco.
create unique index if not exists uidx_case_exceptions_ativa
  on case_exceptions(contrato_id, tipo) where status in ('aberta','em_andamento');
alter table if exists case_exceptions enable row level security;

-- Acertos de cancelamento/alteracao (motor de acerto — doc 01 §4 E4/E5/E6/E7;
-- doc 07 §3.5). NESTE passo guarda o RASCUNHO calculado (retencao/multa, saldo a
-- devolver, memoria de calculo) para o Financeiro revisar. NAO propoe ao cliente,
-- NAO coleta aceite, NAO executa refund (marcos proprios; dinheiro so muda por
-- webhook confirmado). `provisorio` = regras de retencao ainda placeholder
-- (pendentes de validacao juridica). Vocabulario/calculo em src/lib/acerto.ts.
-- RLS habilitado sem policies: autorizacao e feita em codigo (service role).
create table if not exists acertos (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid not null references titulares(id) on delete cascade,
  excecao_id uuid references case_exceptions(id),
  tipo_cancelamento text,                 -- slug da excecao de origem (E4/E5/E6/E7)
  status text not null default 'rascunho'
    check (status in ('rascunho','proposto','aceito','executado','cancelado')),
  moeda text,
  valor_total numeric(12,2),
  total_pago numeric(12,2),
  retencao_percentual numeric(6,4),
  retencao_valor numeric(12,2),
  refund_escola_esperado numeric(12,2),
  saldo_devolver_cliente numeric(12,2),
  memoria jsonb,                          -- linhas da memoria de calculo
  provisorio boolean not null default true,
  criado_por text,
  criado_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
  );

create index if not exists idx_acertos_contrato on acertos(contrato_id);
create index if not exists idx_acertos_titular on acertos(titular_id);
-- Execucao do acerto (Fatia B): proposta ao cliente + aceite eletronico.
alter table if exists acertos add column if not exists proposto_em timestamptz;
alter table if exists acertos add column if not exists aceito_em timestamptz;
-- termo_id sem FK: `termos` e definido mais abaixo no arquivo (integridade
-- garantida em codigo, no padrao RLS-sem-policy do portal).
alter table if exists acertos add column if not exists termo_id uuid;
-- Execucao do acerto (Fatia C/D): meio do refund e quando foi executado.
alter table if exists acertos add column if not exists refund_meio text;
alter table if exists acertos add column if not exists executado_em timestamptz;

-- No maximo UM rascunho por (contrato, EXCECAO de origem): recalcular atualiza o
-- rascunho daquela excecao (o read-then-write em codigo nao segura duas
-- requisicoes concorrentes). Por excecao — e nao so por contrato — para um
-- cancelamento (E4-E7) e um credito de escopo (E3) coexistirem sem se
-- sobrescrever quando ambas as excecoes estao ativas no mesmo contrato.
drop index if exists uidx_acertos_rascunho;
create unique index if not exists uidx_acertos_rascunho
  on acertos(contrato_id, excecao_id) where status = 'rascunho';
alter table if exists acertos enable row level security;

-- Config de RETENCAO por instancia (motor de acerto, Fatia A). Tira as faixas do
-- hardcode: o motor le daqui. Enquanto `validado_juridicamente=false`, a memoria
-- do acerto marca `provisorio=true` (aviso na tela). Uma unica linha vigente
-- (portal single-tenant). Gerida por config.gerir (so Gestor). RLS sem policy.
create table if not exists config_retencao (
  id uuid primary key default gen_random_uuid(),
  faixas jsonb not null,                     -- [{minDiasAteInicio, percentual}]
  tipos_sem_retencao jsonb not null default '[]'::jsonb, -- ex.: ["cancelamento_escola"]
  validado_juridicamente boolean not null default false,
  vigente boolean not null default true,
  observacao text,
  atualizado_por text,
  criado_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
  );
-- No maximo UMA config vigente.
create unique index if not exists uidx_config_retencao_vigente
  on config_retencao(vigente) where vigente = true;
alter table if exists config_retencao enable row level security;

-- Seed: replica o PLACEHOLDER atual como config NAO validada (mantem o
-- comportamento provisorio=true ate a validacao juridica). So insere se vazia.
insert into config_retencao (faixas, tipos_sem_retencao, validado_juridicamente, observacao)
select
  '[{"minDiasAteInicio":60,"percentual":0.10},{"minDiasAteInicio":30,"percentual":0.25},{"minDiasAteInicio":0,"percentual":0.50}]'::jsonb,
  '["cancelamento_escola"]'::jsonb,
  false,
  'Seed placeholder (a validar juridicamente).'
where not exists (select 1 from config_retencao where vigente = true);

-- Ledger de ESTORNOS (motor de acerto, Fatia C/D): um lancamento por refund
-- (estorno via MP) ou devolucao manual. Espelha o padrao imutavel de
-- `pagamentos`. A execucao (Fatia D) grava aqui e so marca o acerto `executado`
-- quando o webhook de estorno confirma. RLS habilitado sem policy.
create table if not exists estornos (
  id uuid primary key default gen_random_uuid(),
  acerto_id uuid not null references acertos(id) on delete cascade,
  pagamento_id uuid references pagamentos(id),
  external_refund_id text,                 -- id do refund no Mercado Pago
  valor_brl numeric(12,2),
  meio text not null default 'mp' check (meio in ('mp','manual')),
  status text not null default 'pendente'
    check (status in ('pendente','confirmado','erro','manual')),
  erro text,
  comprovante_url text,                     -- devolucao manual
  criado_por text,
  criado_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
  );
create index if not exists idx_estornos_acerto on estornos(acerto_id);
-- Idempotencia: um estorno por (acerto, pagamento) e um por refund id do MP.
create unique index if not exists uidx_estornos_acerto_pagamento
  on estornos(acerto_id, pagamento_id) where pagamento_id is not null;
create unique index if not exists uidx_estornos_refund
  on estornos(external_refund_id) where external_refund_id is not null;
-- Idempotencia da devolucao MANUAL (pagamento_id NULL, fora dos indices acima):
-- no maximo UMA por acerto, para nao pagar a mao duas vezes.
create unique index if not exists uidx_estornos_manual
  on estornos(acerto_id) where meio = 'manual';
alter table if exists estornos enable row level security;

-- Alteracoes de plano (motor de alteracao — E2 adiamento; doc 01 §4). NESTE
-- passo guarda a PREVIA do plano recalculado (nova data-limite de quitacao +
-- reagendamento do saldo em aberto) como RASCUNHO para o Financeiro/Operacao
-- revisar. NAO reescreve parcelas nem gera aditivo (aplicacao = marco proprio).
-- Calculo em src/lib/parcelas.ts (calcularPlanoDeferral). RLS sem policy.
create table if not exists alteracoes (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid not null references titulares(id) on delete cascade,
  excecao_id uuid references case_exceptions(id),
  -- Discrimina o motor de alteracao: 'deferral' (E2, so move datas) ou
  -- 'escopo' (E3, muda o valor do programa -> delta financeiro).
  tipo text not null default 'deferral'
    check (tipo in ('deferral','escopo')),
  status text not null default 'rascunho'
    check (status in ('rascunho','aplicado','cancelado')),
  data_inicio_atual date,
  nova_data_inicio date,
  nova_data_quitacao date,
  saldo_devedor numeric(12,2),
  moeda text,
  num_parcelas int,
  plano_proposto jsonb,                   -- [{numero, vencimento, valor}]
  -- Campos do E3 (alteracao de escopo); nulos para 'deferral'.
  valor_programa_atual numeric(12,2),
  valor_programa_novo numeric(12,2),
  delta numeric(12,2),                     -- novo - atual (na moeda)
  ja_pago numeric(12,2),
  credito_cliente numeric(12,2),           -- refund a apurar (motor de acerto)
  sentido text check (sentido in ('aditivo','credito','neutro')),
  provisorio boolean not null default true,
  criado_por text,
  criado_em timestamptz not null default now(),
  atualizada_em timestamptz not null default now()
  );

-- Colunas adicionadas apos a criacao inicial da tabela (bancos ja migrados).
alter table if exists alteracoes add column if not exists tipo text not null default 'deferral';
alter table if exists alteracoes add column if not exists valor_programa_atual numeric(12,2);
alter table if exists alteracoes add column if not exists valor_programa_novo numeric(12,2);
alter table if exists alteracoes add column if not exists delta numeric(12,2);
alter table if exists alteracoes add column if not exists ja_pago numeric(12,2);
alter table if exists alteracoes add column if not exists credito_cliente numeric(12,2);
alter table if exists alteracoes add column if not exists sentido text;
-- CHECKs para bancos ja migrados (o create table acima so vale em banco novo).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'alteracoes_tipo_check') then
    alter table alteracoes add constraint alteracoes_tipo_check check (tipo in ('deferral','escopo'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'alteracoes_sentido_check') then
    alter table alteracoes add constraint alteracoes_sentido_check check (sentido in ('aditivo','credito','neutro'));
  end if;
end $$;

-- Execucao em cascata: quando/quem aplicou o rascunho.
alter table if exists alteracoes add column if not exists aplicada_em timestamptz;
alter table if exists alteracoes add column if not exists aplicada_por text;
-- Aditivo de compra (E3 delta>0, Fatia E): consentimento eletronico do cliente.
-- termo_id sem FK (termos vem depois no arquivo; integridade em codigo).
alter table if exists alteracoes add column if not exists aditivo_termo_id uuid;
alter table if exists alteracoes add column if not exists aditivo_proposto_em timestamptz;
alter table if exists alteracoes add column if not exists aditivo_aceito_em timestamptz;

create index if not exists idx_alteracoes_contrato on alteracoes(contrato_id);
create index if not exists idx_alteracoes_titular on alteracoes(titular_id);
-- Um rascunho por (contrato, tipo): E2 e E3 podem coexistir sem colidir.
drop index if exists uidx_alteracoes_rascunho;
create unique index if not exists uidx_alteracoes_rascunho
  on alteracoes(contrato_id, tipo) where status = 'rascunho';
alter table if exists alteracoes enable row level security;

-- ---------------------------------------------------------------------------
-- Execucao em cascata do motor de alteracao (E2/E3): aplica o RASCUNHO revisado
-- reescrevendo as parcelas EM ABERTO, atualizando o contrato e marcando a
-- alteracao como aplicada — tudo em UMA transacao (a funcao roda atomica).
-- Invariantes preservadas: parcelas pagas nunca sao tocadas; recusa se houver
-- Pix em aberto ou parcela em disputa; a soma das parcelas continua igual ao
-- valor do contrato (na moeda); dinheiro nao muda de estado (so cria cobrancas
-- a vencer, pagas via webhook). A validacao de negocio (posse, excecao ativa,
-- credito -> acerto, plano nao-vencido) fica no servico; a funcao re-checa os
-- invariantes de dinheiro dentro da transacao para fechar corridas.
-- ---------------------------------------------------------------------------
create or replace function aplicar_alteracao(
  p_alteracao_id uuid,
  p_tipo text,
  p_expected_saldo numeric,
  p_expected_valor_atual numeric, -- E3: valor do programa que o rascunho assumiu (revalida sob lock)
  p_new_total numeric,            -- E3: novo valor do programa; E2: ignorado
  p_new_data_inicio date,
  p_parcelas jsonb,
  p_autor text,
  p_ip text
) returns jsonb
language plpgsql
as $$
declare
  v_alt alteracoes%rowtype;
  v_contrato_id uuid;
  v_valor_total numeric;
  v_data_inicio date;
  v_cancelado_em timestamptz;
  v_new_total numeric;
  v_sum_paid numeric;
  v_sum_proposto numeric;
  v_max_numero int;
  v_count_bloqueio int;
  v_item jsonb;
  v_before jsonb;
  v_after jsonb;
begin
  -- Trava o rascunho e valida o estado.
  select * into v_alt from alteracoes where id = p_alteracao_id for update;
  if not found then raise exception 'alteracao_nao_encontrada'; end if;
  if v_alt.status <> 'rascunho' then raise exception 'nao_rascunho'; end if;

  -- Trava o contrato.
  select id, valor_total, data_inicio, cancelado_em
    into v_contrato_id, v_valor_total, v_data_inicio, v_cancelado_em
    from contratos where id = v_alt.contrato_id for update;
  if not found then raise exception 'contrato_nao_encontrado'; end if;
  -- Guarda: contrato cancelado nao pode ter cronograma reescrito.
  if v_cancelado_em is not null then raise exception 'contrato_cancelado'; end if;

  -- Trava as parcelas EM ABERTO: serializa contra a geracao de Pix concorrente
  -- (que atua na parcela), fechando a janela de pagamento orfao.
  perform 1 from parcelas
    where contrato_id = v_contrato_id and status <> 'pago' for update;

  -- Guarda: nenhuma parcela nao-paga com cobranca em aberto (Pix gerado OU
  -- external_payment_id remanescente) — evita ordem/QR apontando p/ parcela deletada.
  select count(*) into v_count_bloqueio from parcelas
    where contrato_id = v_contrato_id and status <> 'pago'
      and (qr_code_url is not null or external_payment_id is not null);
  if v_count_bloqueio > 0 then raise exception 'pix_em_aberto'; end if;

  -- Guarda: nenhuma parcela em disputa (E9) — dinheiro contestado.
  select count(*) into v_count_bloqueio from parcelas
    where contrato_id = v_contrato_id and em_disputa = true;
  if v_count_bloqueio > 0 then raise exception 'em_disputa'; end if;

  -- Novo total do contrato, decidido SOB LOCK (nao confia cegamente no chamador):
  --  - E3 (escopo): revalida que o valor atual continua o que o rascunho assumiu
  --    (senao um upgrade/alteracao concorrente seria sobrescrito) e usa o novo valor;
  --  - E2 (deferral): o total NAO muda — mantem o valor travado.
  if p_tipo = 'escopo' then
    if round(v_valor_total, 2) <> round(p_expected_valor_atual, 2) then
      raise exception 'desatualizado';
    end if;
    v_new_total := p_new_total;
  else
    v_new_total := v_valor_total;
  end if;

  -- Invariante de soma: novo saldo aplicavel = novo total - pago (parcelas).
  select coalesce(sum(valor_atual), 0) into v_sum_paid from parcelas
    where contrato_id = v_contrato_id and status = 'pago';
  if round(v_new_total - v_sum_paid, 2) <> round(p_expected_saldo, 2) then
    raise exception 'desatualizado';
  end if;

  -- A soma do plano proposto tem de bater com o saldo esperado.
  select coalesce(sum((x->>'valor')::numeric), 0) into v_sum_proposto
    from jsonb_array_elements(p_parcelas) as x;
  if round(v_sum_proposto, 2) <> round(p_expected_saldo, 2) then
    raise exception 'plano_invalido';
  end if;

  -- Snapshot antes (auditoria/replay).
  select jsonb_build_object(
    'valor_total', v_valor_total,
    'data_inicio', v_data_inicio,
    'parcelas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'numero', numero, 'valor', valor_atual, 'vencimento', vencimento, 'status', status
      ) order by numero), '[]'::jsonb)
      from parcelas where contrato_id = v_contrato_id)
  ) into v_before;

  -- Reescreve o saldo em aberto: remove as nao-pagas (nenhuma tem cobranca) e recria.
  delete from parcelas where contrato_id = v_contrato_id and status <> 'pago';
  select coalesce(max(numero), 0) into v_max_numero from parcelas where contrato_id = v_contrato_id;

  for v_item in select * from jsonb_array_elements(p_parcelas)
  loop
    insert into parcelas (contrato_id, numero, descricao, valor_original, valor_atual, vencimento, status, is_entrada)
    values (
      v_contrato_id,
      v_max_numero + (v_item->>'numero')::int,
      coalesce(v_item->>'descricao', 'Parcela'),
      (v_item->>'valor')::numeric,
      (v_item->>'valor')::numeric,
      (v_item->>'vencimento')::date,
      'pendente',
      false
    );
  end loop;

  -- Atualiza o contrato: E3 muda o valor_total (sob lock); E2 regrava o mesmo
  -- valor travado e desloca a data_inicio.
  update contratos
    set valor_total = v_new_total,
        data_inicio = coalesce(p_new_data_inicio, data_inicio)
    where id = v_contrato_id;

  -- Marca o rascunho como aplicado (libera o indice unico de rascunho).
  update alteracoes
    set status = 'aplicado', aplicada_em = now(), aplicada_por = p_autor, atualizada_em = now()
    where id = p_alteracao_id;

  -- Snapshot depois.
  select jsonb_build_object(
    'valor_total', v_new_total,
    'data_inicio', coalesce(p_new_data_inicio, v_data_inicio),
    'parcelas', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'numero', numero, 'valor', valor_atual, 'vencimento', vencimento, 'status', status
      ) order by numero), '[]'::jsonb)
      from parcelas where contrato_id = v_contrato_id)
  ) into v_after;

  -- Evento no ledger (idempotente por idempotency_key) — dentro da transacao.
  insert into events (source, event_type, idempotency_key, external_id, payload, status, processed_at)
  values ('portal', 'alteracao_aplicada', 'alteracao:aplicar:' || p_alteracao_id::text, p_alteracao_id::text,
          jsonb_build_object('tipo', v_alt.tipo, 'antes', v_before, 'depois', v_after, 'autor', p_autor),
          'processado', now())
  on conflict (idempotency_key) do nothing;

  -- Trilha de auditoria — dentro da MESMA transacao (a reescrita nunca fica sem trilha).
  insert into admin_audit (usuario, acao, alvo, detalhe, ip)
  values (p_autor, 'alteracao.aplicar', v_contrato_id::text,
          jsonb_build_object(
            'alteracao_id', p_alteracao_id, 'tipo', v_alt.tipo,
            'novo_total', v_new_total, 'nova_data_inicio', p_new_data_inicio,
            'num_parcelas', jsonb_array_length(p_parcelas)
          ), p_ip);

  return jsonb_build_object('ok', true, 'antes', v_before, 'depois', v_after);
end;
$$;

-- Avaliacoes NPS coletadas na aba Retorno: nota 0-10, classificacao
-- (detrator/neutro/promotor) e comentario opcional. Uma resposta por
-- titular+contrato (o reenvio atualiza a anterior). Escrita/leitura apenas via
-- service role (rota /api/nps e paineis admin). Ver src/lib/nps.ts.
create table if not exists nps_respostas (
  id uuid primary key default gen_random_uuid(),
  titular_id uuid not null references titulares(id) on delete cascade,
  contrato_id uuid references contratos(id) on delete cascade,
  nota int not null check (nota >= 0 and nota <= 10),
  classificacao text check (classificacao in ('detrator','neutro','promotor')),
  comentario text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
  );

create index if not exists idx_nps_titular on nps_respostas(titular_id);
create index if not exists idx_nps_contrato on nps_respostas(contrato_id);

-- Checklist de pre-embarque (aba Embarque): guarda o estado das TAREFAS manuais
-- que o aluno marca (itens de documento marcam sozinhos pelo cofre, nao entram
-- aqui). Uma linha por (titular, contrato, item). Escrita/leitura via service
-- role (rota /api/embarque/checklist). Ver src/lib/embarque.ts.
create table if not exists embarque_checklist (
  id uuid primary key default gen_random_uuid(),
  titular_id uuid not null references titulares(id) on delete cascade,
  contrato_id uuid references contratos(id) on delete cascade,
  item_chave text not null,
  concluido boolean not null default true,
  atualizado_em timestamptz not null default now(),
  unique (titular_id, contrato_id, item_chave)
  );

create index if not exists idx_embarque_titular on embarque_checklist(titular_id);

-- Dados estruturados da aba Viagem (escola, acomodacao e contato local),
-- preenchidos pela equipe. Um registro por contrato. Escrita/leitura via
-- service role. Ver src/app/viagem e src/lib/viagem.ts.
create table if not exists viagem_info (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null unique references contratos(id) on delete cascade,
  escola_nome text,
  escola_endereco text,
  acomodacao_endereco text,
  contato_local_nome text,
  contato_local_telefone text,
  observacoes text,
  atualizado_em timestamptz not null default now()
  );

-- ============================================================================
-- Modelo de seguranca / RLS (revisado)
-- ============================================================================
-- O login e customizado (CPF + codigo por e-mail via Resend, fora do Supabase
-- Auth), entao nao ha auth.uid() para basear policies por linha. Decisao de
-- arquitetura:
--   * TODO acesso ao banco e feito server-side (rotas de API / server
--     components) usando a SERVICE ROLE, que IGNORA o RLS.
--   * A anon key (publica, NEXT_PUBLIC_SUPABASE_ANON_KEY) NAO e usada para ler
--     dados no app. Com RLS habilitado e SEM policies, o acesso anon fica
--     bloqueado por padrao (deny-by-default) -- que e o comportamento desejado.
-- Resultado: RLS habilitado em TODAS as tabelas e ZERO policies publicas.
-- Os buckets de Storage (documentos-admin / documentos-titular) sao privados;
-- os downloads usam URLs assinadas de curta duracao geradas no servidor.
--
-- OBS: varias tabelas abaixo foram criadas direto no SQL Editor (nao ha um
-- "create table" correspondente neste arquivo) -- por isso o "if exists".
-- Reconciliar o DDL completo dessas tabelas aqui e uma divida conhecida
-- (ver CLAUDE.md). Ao criar QUALQUER tabela nova, habilite o RLS dela.

alter table if exists titulares          enable row level security;
alter table if exists contratos          enable row level security;
alter table if exists parcelas           enable row level security;
alter table if exists pagamentos         enable row level security;
alter table if exists documentos         enable row level security;
alter table if exists codigos_acesso     enable row level security;
alter table if exists cotacoes_cambio    enable row level security;
-- Spread/IOF que compuseram a cotacao_vet (para o recibo decompor com os MESMOS
-- percentuais do dia da cobranca, nao com o env vigente no pagamento). Gravados
-- pelo cron atualizar-cambio e pelo cambio-manual; congelados na parcela em
-- gerar-cobranca (parcelas.spread_aplicado/iof_aplicado). Linhas antigas ficam
-- null -> o recibo cai no fallback legado 6,6% (o que ja foi pago permanece).
alter table if exists cotacoes_cambio add column if not exists spread numeric(6,4);
alter table if exists cotacoes_cambio add column if not exists iof numeric(6,4);
alter table if exists parcelas add column if not exists spread_aplicado numeric(6,4);
alter table if exists parcelas add column if not exists iof_aplicado numeric(6,4);
alter table if exists events             enable row level security;
alter table if exists email_logs         enable row level security;
alter table if exists whatsapp_logs      enable row level security;
alter table if exists lembretes_cobranca enable row level security;
alter table if exists rate_limit_hits    enable row level security;
alter table if exists admin_audit        enable row level security;
alter table if exists admin_users        enable row level security;
alter table if exists tasks              enable row level security;
alter table if exists nps_respostas      enable row level security;
alter table if exists embarque_checklist enable row level security;
alter table if exists viagem_info        enable row level security;

-- ============================================================================
-- Zoho Sign — contrato assinado (ver docs/plano-zoho-sign.md)
-- ============================================================================
-- Aplicar tambem no SQL Editor do Supabase de producao (ver CLAUDE.md).

-- Liga o documento (PDF assinado) ao contrato certo (um titular pode ter mais
-- de um contrato). Opcional para os demais documentos.
alter table if exists documentos add column if not exists contrato_id uuid references contratos(id);
create index if not exists idx_documentos_contrato on documentos(contrato_id);

-- Motivo da rejeicao de um documento (Caso 360, analise inline pelo admin).
-- Preenchido quando status='rejeitado'; vai no e-mail de aviso ao titular.
alter table if exists documentos add column if not exists motivo_rejeicao text;
-- Quando o documento foi rejeitado (carimbado na transicao para 'rejeitado';
-- limpo quando sai de rejeitado). Base do E11: documento rejeitado nao reenviado
-- ha >= 30 dias -> cliente incontactavel (ver cron escalar-incontactavel).
alter table if exists documentos add column if not exists rejeitado_em timestamptz;

-- Dados do estudante necessarios ao Zoho Sign: a data de nascimento decide a
-- regra multi-signatario por idade (menor -> so o pagante assina); o e-mail e
-- para o estudante maior assinar. Ambos opcionais (podem ser preenchidos no
-- envio quando faltarem).
alter table if exists contratos add column if not exists estudante_data_nascimento date;
alter table if exists contratos add column if not exists estudante_email text;

-- CHECK de documentos.origem. Inclui 'sistema' (PDF do Zoho Sign) e 'fornecedor'
-- (documento enviado pela escola pelo Portal do Parceiro).
alter table if exists documentos drop constraint if exists documentos_origem_check;
alter table if exists documentos add constraint documentos_origem_check
  check (origem in ('zoho','admin','titular','sistema','fornecedor'));

-- CHECK de documentos.tipo_documento: deve acompanhar TIPOS_DOCUMENTO em
-- src/lib/documentos.ts. Estava defasado (faltavam certificado_conclusao,
-- relatorio_academico, carta_aceite, carta_recusa_visto, invoice_escola_net e
-- visto_eua) e o upload do admin falhava ao salvar o registro.
alter table if exists documentos drop constraint if exists documentos_tipo_documento_check;
alter table if exists documentos add constraint documentos_tipo_documento_check
  check (tipo_documento in (
    'documento_identidade','passaporte','visto','visto_2','visto_eua','certidao_vacinacao',
    'passagem_aerea','eta','autorizacao_viagem_domestico','autorizacao_viagem_internacional',
    'atestado_medico','carta_matricula','carta_aceite','carta_recusa_visto','coe',
    'carta_acomodacao','carta_transfer','documento_visto_escola','seguro_saude',
    'contrato_prestacao_servicos','invoice_escola','invoice_escola_net','recibo_pagamento',
    'certificado_conclusao','relatorio_academico','outro'
  ));

-- ============================================================================
-- Documentos compartilhados com o fornecedor (Portal do Parceiro)
-- ============================================================================
-- O admin decide, documento a documento, o que a escola pode ver no detalhe do
-- estudante (nada vaza por padrao). A visibilidade e sempre por CONTRATO: um
-- doc so aparece para a escola dona daquele contrato (isolamento entre escolas).
-- Documentos enviados PELA escola (origem 'fornecedor') sao sempre visiveis a
-- ela. Aplicar tambem no SQL Editor do Supabase de producao (ver CLAUDE.md).
alter table if exists documentos add column if not exists compartilhado_fornecedor boolean not null default false;
alter table if exists documentos add column if not exists compartilhado_em timestamptz;
alter table if exists documentos add column if not exists compartilhado_por text;
-- Quem (supplier_user) enviou o documento, quando a origem e 'fornecedor'.
alter table if exists documentos add column if not exists enviado_por_supplier_user uuid references supplier_user(id);
-- Indice parcial: so as linhas compartilhadas, consultadas por contrato.
create index if not exists idx_documentos_compartilhado on documentos(contrato_id) where compartilhado_fornecedor;

-- Storage: criar o bucket PRIVADO "documentos-fornecedor" (uploads da escola),
-- no mesmo padrao dos demais (documentos-titular/-admin/-contratos). Downloads
-- usam URLs assinadas de curta duracao geradas no servidor.

-- Envelope de assinatura: espelho local do estado no Zoho Sign. Uma linha por
-- solicitacao de assinatura de um contrato.
create table if not exists contratos_assinatura (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  envelope_id_zoho text unique,        -- request_id do Zoho Sign
  status text not null default 'rascunho'
    check (status in ('rascunho','enviado','em_andamento','assinado','recusado','expirado')),
  signatarios jsonb,                    -- lista de signatarios (nome/email/papel)
  documento_id uuid references documentos(id), -- PDF final no cofre
  enviado_em timestamptz,
  assinado_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
  );

create index if not exists idx_contratos_assinatura_contrato on contratos_assinatura(contrato_id);
create index if not exists idx_contratos_assinatura_envelope on contratos_assinatura(envelope_id_zoho);

alter table if exists contratos_assinatura enable row level security;

-- Storage: criar o bucket PRIVADO "documentos-contratos" (como os demais); os
-- downloads usam URLs assinadas de curta duracao. Feito no painel do Supabase.

-- ============================================================================
-- Termo de Adesao + aceites (prova de consentimento no checkout / area do cliente)
-- ============================================================================
-- Ja aplicado no banco de producao (migracao aceite_termo_adesao).

-- Versoes do Termo de Adesao. `hash` = SHA-256 do `conteudo` (ver lib/termos.ts).
create table if not exists termos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null default 'adesao',
  versao text not null,
  conteudo text,
  storage_path text,
  hash text not null,
  vigente_desde timestamptz not null default now(),
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (tipo, versao)
  );

-- Prova imutavel do aceite: quem, qual versao, qual hash do texto, quando, IP e
-- user-agent. titular_id vira null se o titular for removido (preserva a prova).
create table if not exists aceites (
  id uuid primary key default gen_random_uuid(),
  titular_id uuid references titulares(id) on delete set null,
  proposta_id uuid,
  termo_id uuid not null references termos(id),
  versao text not null,
  hash_conteudo text not null,
  contexto text not null default 'area_cliente' check (contexto in ('checkout','area_cliente')),
  ip text,
  user_agent text,
  data_hora timestamptz not null default now(),
  arrependido_em timestamptz,           -- CDC art. 49: quando o cliente desistiu (7 dias)
  created_at timestamptz not null default now()
  );

create index if not exists idx_aceites_titular on aceites(titular_id);
create index if not exists idx_aceites_termo on aceites(termo_id);
-- Idempotencia atomica da prova: no maximo UM aceite por (titular, termo). Fecha
-- a corrida de duplo-clique/retry do aceite (o read-then-write nao segurava).
create unique index if not exists uidx_aceites_titular_termo on aceites(titular_id, termo_id);

alter table if exists termos  enable row level security;
alter table if exists aceites enable row level security;

-- Propostas (checkout / estados 0-1, Clausula 2.5): criada pela equipe com
-- validade de 10 dias e token para o link publico; ao aceitar (assinatura),
-- provisiona titular + contrato + parcelas. Ja aplicado no banco (migracao
-- propostas_checkout).
create table if not exists propostas (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default gen_random_uuid()::text,
  status text not null default 'rascunho'
    check (status in ('rascunho','enviada','aceita','expirada','cancelada')),
  nome_completo text,
  cpf text,
  email text,
  telefone text,
  programa_nome text,
  estudante_nome text,
  pais_destino text,
  moeda text,
  custo_programa numeric(12,2),          -- saldo devedor inicial, na moeda
  plano jsonb,                           -- plano sugerido de parcelas
  data_inicio date,
  validade date not null default (now() + interval '10 days')::date,
  aceito_em timestamptz,
  contrato_id uuid references contratos(id),
  criado_por text,
  created_at timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
  );

create index if not exists idx_propostas_token on propostas(token);
create index if not exists idx_propostas_status on propostas(status);
alter table if exists propostas enable row level security;

-- codigos_acesso: aplicada direto no Supabase (ver nota no CLAUDE.md sobre
-- tabelas criadas pelo SQL Editor). Registrada aqui para referencia.
--
-- codigo_hash: o codigo de 6 digitos era gravado em TEXTO CLARO e a tabela
-- nunca era expurgada — com o tempo virava um acervo crescente de credenciais
-- de login legiveis. Hoje gravamos apenas HMAC-SHA256 (ver
-- src/lib/codigo-acesso.ts) e o cron limpar-rate-limit apaga o que passa de
-- 24h. A coluna `codigo` segue existindo apenas para nao derrubar quem estiver
-- no meio de um login no momento do deploy; pode ser removida depois.
alter table if exists codigos_acesso add column if not exists codigo_hash text;
-- `codigo` precisa ser opcional: o fluxo novo grava so o hash. Enquanto era
-- NOT NULL, todo insert falhava (incidente de 15/08/2026).
alter table if exists codigos_acesso alter column codigo drop not null;
create index if not exists idx_codigos_acesso_titular_ativo
  on codigos_acesso(titular_id, used_at, created_at desc);

-- ============================================================================
-- Modulo Catalogo/Preco/Cotacao — Marco 1 (spec-catalogo-preco-cotacao.md 3.1-3.3)
-- Adaptado ao ADR-001: identificadores em ingles, tenant_id em toda tabela
-- (single-tenant hoje, multi-tenant preparado), RLS habilitado sem policies
-- (autorizacao em codigo/service role). Enums via text + CHECK.
-- ============================================================================

create table if not exists tenant (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  default_locale text not null default 'pt-BR',
  default_presentment_currency char(3) not null default 'BRL',
  logo_url text, brand_color text,
  contact_email text, contact_phone text, website text, address text,
  about_us_html text, -- institucional da agencia, exibido na aba "About Us" da cotacao
  chat_url text, -- link do chat (ex.: Chat da Forio) exibido como botao na aba "Sobre nos"
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);

create table if not exists tenant_fx_policy (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  markup_percent numeric(6,4) not null default 0,
  rounding_mode text not null default 'none' check (rounding_mode in ('none','up_1','up_10','up_100')),
  rate_source text not null default 'manual',
  max_rate_age_hours int not null default 24,
  disclaimer text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz
);

-- Parametros de negocio por TENANT (config por instancia no banco). Substitui,
-- gradualmente, os parametros lidos so por env — permitindo tenants diferentes no
-- mesmo deploy. Precedencia de leitura (ver src/lib/tenant-config.ts): linha do
-- tenant -> env -> default de codigo. Toda coluna e NULLABLE (null = cair no env/
-- default), entao a tabela vazia preserva o comportamento atual. Fica aqui, logo
-- apos `tenant`, para a FK tenant_id nao referenciar uma tabela ainda inexistente
-- num apply limpo. Aplicar no SQL Editor do Supabase.
create table if not exists tenant_config (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  spread_cambio numeric,        -- fracao (ex.: 0.05) — [cambio: migracao futura]
  iof_cambio numeric,           -- fracao (ex.: 0.035) — [cambio: migracao futura]
  mora_multa numeric,           -- fracao (ex.: 0.02)
  mora_juros_mes numeric,       -- fracao ao mes (ex.: 0.01)
  mora_indice numeric,          -- fracao (correcao monetaria; ex.: 0)
  reembolso_teto numeric,       -- teto do total retido (ex.: 800), na moeda de referencia
  reembolso_etapas jsonb,       -- [{chave, rotulo, percentual}] do Anexo I
  atualizado_em timestamptz not null default now()
);
alter table if exists tenant_config enable row level security;
-- Parametros da REPACTUACAO (Clausula 7.11) por instancia. Nullable = cair no
-- env/default (ver src/lib/repactuacao-service.ts). valor_minimo na moeda do
-- programa; limite self-service por trimestre; D-min da proxima parcela.
alter table if exists tenant_config add column if not exists repactuacao_valor_minimo_parcela numeric;
alter table if exists tenant_config add column if not exists repactuacao_limite_trimestre int;
alter table if exists tenant_config add column if not exists repactuacao_dias_min_proxima int;

-- REPACTUACOES (Clausula 7.11): registro de cada repactuacao do cronograma de
-- parcelas. O aceite eletronico do cliente vale como ADITIVO — por isso guardamos
-- o cronograma ANTERIOR e o NOVO (prova antes/depois), o texto+hash do Termo, o
-- IP e o instante do aceite. A 3a+ no trimestre entra como 'aguardando_aprovacao'
-- (nao aplica ate um admin aprovar). Ver src/lib/repactuacao-service.ts.
create table if not exists repactuacoes (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid references titulares(id),
  status text not null check (status in ('aguardando_aprovacao','aplicada','recusada','cancelada')),
  cronograma_anterior jsonb not null,   -- snapshot canonico (antes)
  cronograma_novo jsonb not null,       -- snapshot canonico (proposto/aplicado)
  parcelas_propostas jsonb,             -- payload cru (com ids) p/ replay na aprovacao
  termo_texto text,
  termo_hash text,                      -- sha256 do termo determinístico
  moeda text,
  total_moeda numeric(12,2),            -- soma do novo cronograma (== valor_total)
  exige_aprovacao boolean not null default false,
  solicitado_por text,                  -- 'cliente' (self-service) | admin
  ip text,
  aceito_em timestamptz,                -- quando o cliente aceitou o Termo
  aplicada_em timestamptz,
  aprovada_por text,                    -- admin (quando 3a+)
  aprovada_em timestamptz,
  recusa_motivo text,
  trimestre text,                       -- 'YYYY-Qn' (contagem self-service/trimestre)
  created_at timestamptz not null default now()
);
create index if not exists idx_repactuacoes_contrato on repactuacoes(contrato_id);
-- Contagem self-service por (contrato, trimestre): so as APLICADAS pelo cliente.
create index if not exists idx_repactuacoes_contrato_trimestre on repactuacoes(contrato_id, trimestre, status);
-- No maximo UMA repactuacao pendente por contrato (evita corrida de multiplas
-- solicitacoes 'aguardando_aprovacao' e aprovacao duplicada).
create unique index if not exists uidx_repactuacoes_pendente
  on repactuacoes(contrato_id) where status = 'aguardando_aprovacao';
alter table if exists repactuacoes enable row level security;

-- Aplicacao ATOMICA do cronograma de parcelas (repactuacao / editor). Reescreve o
-- plano numa unica transacao, sob LOCK do contrato — fecha a janela de estado
-- parcial (delete/update/insert sequencial) e a corrida de dupla submissao. Os
-- guarda-corpos de NEGOCIO (atraso, D-3, valor minimo, 30 dias, limite/trimestre)
-- sao validados no app (motor puro, antes); esta funcao garante SOB LOCK os
-- invariantes de DINHEIRO: a soma bate com a divida; nenhuma parcela paga/com Pix
-- e alterada ou removida; contrato cancelado nao e reescrito.
-- `p_parcelas` = [{id?, numero, descricao, valor, vencimento}].
create or replace function aplicar_cronograma_parcelas(
  p_contrato_id uuid,
  p_parcelas jsonb,
  p_tolerancia numeric default 0.01
) returns jsonb
language plpgsql
as $aplcron$
declare
  v_valor_total numeric;
  v_cancelado_em timestamptz;
  v_anchor numeric;
  v_soma numeric;
  v_ids uuid[];
  v_removidas int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contrato_id::text, 0));

  select valor_total, cancelado_em into v_valor_total, v_cancelado_em
    from contratos where id = p_contrato_id for update;
  if not found then raise exception 'contrato_nao_encontrado'; end if;
  if v_cancelado_em is not null then raise exception 'contrato_cancelado'; end if;
  perform 1 from parcelas where contrato_id = p_contrato_id and status <> 'pago' for update;

  v_anchor := coalesce(nullif(v_valor_total, 0),
    (select coalesce(sum(valor_atual), 0) from parcelas where contrato_id = p_contrato_id));
  if v_anchor is null or not (v_anchor > 0) then raise exception 'total_indisponivel'; end if;

  select coalesce(sum((e->>'valor')::numeric), 0) into v_soma
    from jsonb_array_elements(p_parcelas) e;
  if abs(v_soma - v_anchor) > p_tolerancia then raise exception 'soma_diverge'; end if;

  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_parcelas) e
    where (e ? 'id') and nullif(e->>'id', '') is not null;

  if exists (
    select 1 from unnest(v_ids) t(id)
    where not exists (select 1 from parcelas pa where pa.id = t.id and pa.contrato_id = p_contrato_id)
  ) then raise exception 'parcela_nao_encontrada'; end if;

  if exists (
    select 1 from parcelas pa
    where pa.contrato_id = p_contrato_id
      and (pa.status = 'pago' or pa.qr_code_url is not null or pa.external_payment_id is not null)
      and not (pa.id = any(v_ids))
  ) then raise exception 'parcela_bloqueada_removida'; end if;

  if exists (
    select 1 from jsonb_array_elements(p_parcelas) e
    join parcelas pa on pa.id = (e->>'id')::uuid and pa.contrato_id = p_contrato_id
    where (pa.status = 'pago' or pa.qr_code_url is not null or pa.external_payment_id is not null)
      and ( round((e->>'valor')::numeric, 2) <> round(pa.valor_atual, 2)
            or (e->>'vencimento')::date <> pa.vencimento )
  ) then raise exception 'parcela_bloqueada_alterada'; end if;

  delete from parcelas pa
   where pa.contrato_id = p_contrato_id and not (pa.id = any(v_ids));
  get diagnostics v_removidas = row_count;

  -- Desloca TODAS as parcelas restantes (INCLUSIVE as bloqueadas) para uma faixa
  -- negativa temporaria antes de aplicar os numeros finais. O cliente reenvia o
  -- cronograma inteiro renumerado (1..N na ordem de exibicao); depois de uma
  -- parcela paga, uma NAO bloqueada pode assumir o numero que a paga ainda
  -- carrega. Se as bloqueadas nao forem deslocadas junto, esse cruzamento viola
  -- transitoriamente o unique(contrato_id, numero) e ABORTA a transacao (era o
  -- que impedia repactuar depois de pagar uma parcela). Renumerar e SO ordenacao:
  -- nao altera o valor pago, o valor_original, o vencimento nem o ledger.
  -- Negativos nao colidem com os finais (positivos).
  update parcelas pa set numero = -pa.numero - 1
   where pa.contrato_id = p_contrato_id;

  -- Numero final das BLOQUEADAS: SO a ordenacao muda. valor_atual, vencimento,
  -- descricao e valor_original ficam congelados (o guarda-corpo ja provou que o
  -- corpo os manda inalterados) — o que foi pago permanece intacto.
  update parcelas pa set
      numero = (e->>'numero')::int
  from jsonb_array_elements(p_parcelas) e
  where (e ? 'id') and nullif(e->>'id', '') is not null
    and pa.id = (e->>'id')::uuid and pa.contrato_id = p_contrato_id
    and (pa.status = 'pago' or pa.qr_code_url is not null or pa.external_payment_id is not null);

  -- Numero final + redistribuicao do valor/vencimento das NAO bloqueadas.
  update parcelas pa set
      numero = (e->>'numero')::int,
      descricao = coalesce(e->>'descricao', pa.descricao),
      valor_atual = (e->>'valor')::numeric,
      vencimento = (e->>'vencimento')::date
  from jsonb_array_elements(p_parcelas) e
  where (e ? 'id') and nullif(e->>'id', '') is not null
    and pa.id = (e->>'id')::uuid and pa.contrato_id = p_contrato_id
    and not (pa.status = 'pago' or pa.qr_code_url is not null or pa.external_payment_id is not null);

  insert into parcelas (contrato_id, numero, descricao, valor_original, valor_atual, vencimento, status, is_entrada)
  select p_contrato_id, (e->>'numero')::int,
         coalesce(e->>'descricao', 'Parcela ' || (e->>'numero')),
         (e->>'valor')::numeric, (e->>'valor')::numeric, (e->>'vencimento')::date,
         'pendente', false
  from jsonb_array_elements(p_parcelas) e
  where not (e ? 'id') or nullif(e->>'id', '') is null;

  return jsonb_build_object('ok', true, 'anchor', v_anchor, 'soma', v_soma, 'removidas', v_removidas);
end;
$aplcron$;

-- Baixa MANUAL de uma parcela (pagamento recebido "por fora" do Pix/Mercado Pago,
-- lancado por um admin financeiro). Excecao CONTROLADA a regra "dinheiro so muda
-- por webhook": aqui a confirmacao vem de um admin autorizado, mas com o mesmo
-- rigor — transacao unica sob advisory lock por contrato, espelhando o efeito do
-- webhook (marca a parcela paga + grava o lancamento imutavel em `pagamentos`).
-- O admin informa o BRL recebido e o valor na moeda do programa; a COTACAO e
-- calculada aqui (VET = BRL / moeda). A referencia sintetica `manual:<uuid>` (em
-- p_external_payment_id) distingue do id do Mercado Pago e casa com a unique
-- (parcela_id, external_payment_id) do ledger. Idempotente: parcela ja paga
-- aborta; o insert usa on conflict do nothing.
create or replace function registrar_pagamento_manual(
  p_contrato_id uuid,
  p_parcela_id uuid,
  p_valor_brl numeric,
  p_valor_programa numeric,
  p_pago_em timestamptz,
  p_external_payment_id text
) returns jsonb
language plpgsql
as $pagman$
declare
  v_moeda text;
  v_status text;
  v_em_disputa boolean;
  v_qr text;
  v_ext text;
  v_cotacao numeric;
  v_saldo numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contrato_id::text, 0));

  if p_valor_brl is null or not (p_valor_brl > 0) then raise exception 'valor_brl_invalido'; end if;
  if p_valor_programa is null or not (p_valor_programa > 0) then raise exception 'valor_programa_invalido'; end if;
  if p_external_payment_id is null or p_external_payment_id = '' then raise exception 'referencia_invalida'; end if;

  select moeda into v_moeda from contratos where id = p_contrato_id;
  if not found then raise exception 'contrato_nao_encontrado'; end if;

  select status, em_disputa, qr_code_url, external_payment_id
    into v_status, v_em_disputa, v_qr, v_ext
    from parcelas where id = p_parcela_id and contrato_id = p_contrato_id for update;
  if not found then raise exception 'parcela_nao_encontrada'; end if;
  if v_status = 'pago' then raise exception 'parcela_ja_paga'; end if;
  if coalesce(v_em_disputa, false) then raise exception 'parcela_em_disputa'; end if;
  -- Cobranca Pix EM VOO (QR gerado ou ordem MP pendente): NAO sobrescrever o
  -- external_payment_id do Mercado Pago. Se sobrescrevesse, o QR continuaria
  -- pagavel e o webhook nao casaria mais a parcela -> pagamento em dobro com o
  -- registro do MP perdido. O admin deve CANCELAR o Pix antes da baixa manual.
  if v_qr is not null or v_ext is not null then raise exception 'parcela_com_cobranca_em_voo'; end if;

  v_cotacao := round(p_valor_brl / p_valor_programa, 6);

  update parcelas set
    status = 'pago',
    paid_at = p_pago_em,
    external_payment_id = p_external_payment_id,
    valor_cobrado_brl = round(p_valor_brl, 2),
    cotacao_aplicada = v_cotacao
  where id = p_parcela_id and contrato_id = p_contrato_id;

  -- saldo remanescente (moeda do programa) CONGELADO no instante da baixa —
  -- mesma base do recibo (soma do valor_atual das parcelas ainda nao pagas).
  select coalesce(sum(valor_atual), 0) into v_saldo
    from parcelas where contrato_id = p_contrato_id and status <> 'pago';

  insert into pagamentos (parcela_id, contrato_id, external_payment_id, moeda,
                          valor_programa, cotacao_aplicada, valor_brl, pago_em, saldo_apos_moeda)
  values (p_parcela_id, p_contrato_id, p_external_payment_id, coalesce(v_moeda, 'BRL'),
          round(p_valor_programa, 2), v_cotacao, round(p_valor_brl, 2), p_pago_em, v_saldo)
  on conflict (parcela_id, external_payment_id) do nothing;

  return jsonb_build_object('ok', true, 'cotacao', v_cotacao, 'saldo_apos_moeda', v_saldo,
                            'external_payment_id', p_external_payment_id);
end;
$pagman$;

-- Estorno de uma baixa MANUAL lancada errada. So reverte pagamentos manuais
-- (external_payment_id `manual:%`) — NUNCA toca um pagamento do Mercado Pago
-- (esse tem seu proprio fluxo de disputa/reembolso). Remove o lancamento manual
-- do ledger e devolve a parcela para 'pendente', limpando os campos de cobranca.
-- O estorno em si e auditado no servico (audit_log + evento).
create or replace function estornar_pagamento_manual(
  p_contrato_id uuid,
  p_parcela_id uuid
) returns jsonb
language plpgsql
as $estman$
declare
  v_status text;
  v_ext text;
  v_valor_brl numeric;
  v_valor_programa numeric;
  v_cotacao numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contrato_id::text, 0));

  select status, external_payment_id into v_status, v_ext
    from parcelas where id = p_parcela_id and contrato_id = p_contrato_id for update;
  if not found then raise exception 'parcela_nao_encontrada'; end if;
  if v_status <> 'pago' then raise exception 'parcela_nao_paga'; end if;
  if v_ext is null or v_ext not like 'manual:%' then raise exception 'nao_e_pagamento_manual'; end if;

  -- Snapshot do que esta sendo revertido (para a trilha de auditoria).
  select valor_brl, valor_programa, cotacao_aplicada
    into v_valor_brl, v_valor_programa, v_cotacao
    from pagamentos
   where parcela_id = p_parcela_id and contrato_id = p_contrato_id and external_payment_id = v_ext
   limit 1;

  delete from pagamentos
   where parcela_id = p_parcela_id and contrato_id = p_contrato_id and external_payment_id = v_ext;

  update parcelas set
    status = 'pendente',
    paid_at = null,
    external_payment_id = null,
    valor_cobrado_brl = null,
    cotacao_aplicada = null
  where id = p_parcela_id and contrato_id = p_contrato_id;

  return jsonb_build_object('ok', true, 'external_payment_id', v_ext,
                            'valor_brl', v_valor_brl, 'valor_programa', v_valor_programa,
                            'cotacao', v_cotacao);
end;
$estman$;

create table if not exists supplier (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  display_name text not null, legal_name text, country_code char(2), website text, logo_url text,
  relationship_status text not null default 'prospect'
    check (relationship_status in ('prospect','requested','connected','paused','declined','disconnected')),
  is_preferred boolean not null default false,
  verified_at timestamptz, internal_notes text, owner_user_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_supplier_tenant_status on supplier(tenant_id, relationship_status);
-- Id do Vendor no Zoho CRM: chave de idempotencia da sincronizacao Vendors ->
-- supplier. Indice unico simples: o Postgres permite varios NULLs, entao os
-- suppliers cadastrados a mao (sem Vendor) convivem, e o upsert por
-- zoho_vendor_id tem um arbitro valido.
alter table supplier add column if not exists zoho_vendor_id text;
create unique index if not exists idx_supplier_zoho_vendor on supplier(zoho_vendor_id);

create table if not exists supplier_group (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  name text not null,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create table if not exists supplier_group_member (
  supplier_group_id uuid not null references supplier_group(id) on delete cascade,
  supplier_id uuid not null references supplier(id) on delete cascade,
  primary key (supplier_group_id, supplier_id)
);

create table if not exists supplier_agreement (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  valid_from date not null, valid_until date,
  commission_basis text not null check (commission_basis in ('tuition','tuition_plus_fees','total','none')),
  commission_type text not null check (commission_type in ('percent','fixed_per_sale','fixed_per_week')),
  commission_value numeric(14,4) not null, currency char(3),
  payment_terms text, document_url text, notes text,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_supplier_agreement_supplier on supplier_agreement(supplier_id, valid_from desc);

-- Usuarios do Portal do Fornecedor (login por e-mail + codigo, doc 06 secao 1).
-- Cada usuario pertence a um supplier (a instituicao). O login busca por e-mail;
-- por isso o e-mail e unico globalmente (guardado em minusculas). Papel e flags
-- de alerta controlam telas/notificacoes (matriz da doc 06 secao 2/3.7).
-- Sem RLS por policy: autorizacao feita em codigo, como o resto do projeto.
create table if not exists supplier_user (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  email text not null unique,
  name text not null,
  role text not null default 'admissions'
    check (role in ('supplier_admin','admissions','finance','marketing')),
  language char(2) not null default 'en' check (language in ('en','pt')),
  alert_flags jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  -- Vendor de origem no Zoho (so no usuario admin criado pela sincronizacao).
  -- Chave de dedup da sync: uma vez marcado, uma nova sincronizacao ATUALIZA
  -- este usuario em vez de criar outro. Usuarios convidados a mao ficam NULL
  -- (varios NULLs sao permitidos no indice unico) e nao sao tocados pela sync.
  zoho_vendor_id text,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  archived_at timestamptz
);
create index if not exists idx_supplier_user_supplier on supplier_user(supplier_id);
create unique index if not exists idx_supplier_user_zoho_vendor on supplier_user(zoho_vendor_id);
alter table supplier_user enable row level security;

create table if not exists campus (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  name text not null, country_code char(2) not null, region text, city text not null,
  address text, postal_code text, latitude numeric(9,6), longitude numeric(9,6),
  timezone text not null, base_currency char(3) not null,
  phone text, email text, website text, logo_url text, cover_image_url text,
  status text not null default 'draft' check (status in ('draft','active','inactive')),
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_campus_tenant_supplier_status on campus(tenant_id, supplier_id, status);

create table if not exists campus_settings (
  campus_id uuid primary key references campus(id) on delete cascade,
  units_enabled text[] not null default '{week}',
  lesson_minutes int, course_min_age int, course_max_age int,
  course_min_duration int, course_max_duration int, course_language_level_required text,
  accommodation_min_age int, accommodation_max_age int,
  accommodation_min_duration int, accommodation_max_duration int, accommodation_checkout_weekday int,
  multi_course_fee_rule text not null default 'charge_highest'
    check (multi_course_fee_rule in ('charge_highest','charge_lowest','charge_all')),
  default_unit text not null default 'week',
  created_at timestamptz not null default now(), updated_at timestamptz
);

create table if not exists campus_content (
  campus_id uuid not null references campus(id) on delete cascade,
  locale text not null,
  highlights jsonb, highlights_footer text, description_html text,
  is_machine_translated boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz,
  primary key (campus_id, locale)
);

create table if not exists campus_media (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  url text not null, kind text check (kind in ('photo','video','brochure')),
  sort int not null default 0, caption text,
  -- Internalizacao (migracao-midia-internalizacao.sql): `url` passa a apontar para o
  -- Storage (bucket publico midia-catalogo); `source_url` guarda o hotlink original.
  source_url text, internalize_attempts int not null default 0, internalize_error text,
  created_at timestamptz not null default now()
);
create index if not exists idx_campus_media_tenant_campus on campus_media(tenant_id, campus_id);

create table if not exists campus_document (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  locale text not null,
  kind text not null check (kind in ('terms_and_conditions','payment_refund_policy','application_instructions')),
  body_html text not null, version int not null default 1, published_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz,
  unique (campus_id, locale, kind)
);

create table if not exists campus_calendar_entry (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  kind text not null check (kind in ('course_start','accommodation_arrival','holiday','closure')),
  date date not null, label text, applies_to_product_ids uuid[],
  created_at timestamptz not null default now()
);
create index if not exists idx_campus_calendar on campus_calendar_entry(campus_id, kind, date);

-- Calendário de feriados por PAÍS (base do motor de dias úteis, src/lib/dias-uteis.ts).
-- Feriado nacional: tenant_id NULL = vale para todos; um tenant pode adicionar/
-- sobrepor os seus. pais = slug do destino (contratos.pais_destino). Aplicado via
-- migration feriado_calendario_dias_uteis.
create table if not exists feriado (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenant(id),
  pais text not null,
  data date not null,
  nome text,
  created_at timestamptz not null default now()
);
create unique index if not exists uq_feriado_nacional on feriado(pais, data) where tenant_id is null;
create unique index if not exists uq_feriado_tenant on feriado(tenant_id, pais, data) where tenant_id is not null;
create index if not exists idx_feriado_pais_data on feriado(pais, data);
alter table if exists feriado enable row level security;

-- Política de retenção do FORNECEDOR em escada, por CAMPUS e ÂNCORA (spec 2).
-- Consumida pelo motor puro src/lib/politica-retencao.ts. Duas âncoras possíveis
-- por campus (início do curso e chegada da acomodação) — uma linha por âncora.
-- Aplicado via migration politica_retencao_por_campus.
create table if not exists politica_retencao (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  -- v3.1 (migracao-retencao-ancoras-v3.1.sql): assinatura/reserva além de
  -- inicio_curso/chegada_acomodacao (VanWest conta da assinatura; OISE/Regent da reserva).
  ancora text not null check (ancora in ('inicio_curso','chegada_acomodacao','assinatura','reserva')),
  unidade text not null check (unidade in ('dias_corridos','dias_uteis','semanas','percent_horas')),
  -- degraus: [{ ate, retencaoPercentual | retencaoValor | retencaoSemanas(+retencaoSemanasBase),
  --   minimo | minimoSemanas(+minimoSemanasBase), rotulo }] — ver src/lib/politica-retencao.ts
  degraus jsonb not null default '[]'::jsonb,
  moeda char(3),                 -- null => base_currency do campus
  teto numeric(12,2),            -- cap do valor retido
  minimo numeric(12,2),          -- piso do valor retido
  ativo boolean not null default true,
  fonte text,                    -- proveniência (invoice/site + data)
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create unique index if not exists uq_politica_retencao_ativa on politica_retencao(campus_id, ancora) where ativo;
create index if not exists idx_politica_retencao_campus on politica_retencao(campus_id);
alter table if exists politica_retencao enable row level security;

-- Solicitação de cancelamento DELIBERADO do cliente no portal (spec 1 §3). A tela
-- não cancela nem mexe em dinheiro: registra a solicitação (valor que o cliente
-- confirmou NOMEANDO + snapshot das consequências) e abre o E4 para a equipe
-- conduzir o acerto. Aplicado via migration cancelamento_solicitacao.
create table if not exists cancelamento_solicitacao (
  id uuid primary key default gen_random_uuid(),
  contrato_id uuid not null references contratos(id) on delete cascade,
  titular_id uuid not null references titulares(id) on delete cascade,
  motivo text not null,
  motivo_detalhe text,
  valor_ciente_brl numeric(12,2),        -- valor retido que o cliente digitou p/ confirmar
  reembolso_estimado_brl numeric(12,2),  -- estimativa de devolução no momento
  moeda_programa text,
  memoria jsonb,                         -- snapshot da memória de consequências (auditoria)
  status text not null default 'solicitado'
    check (status in ('solicitado','em_analise','concluido','cancelado')),
  origem text not null default 'portal',
  ip text,
  criado_em timestamptz not null default now()
);
create index if not exists idx_cancelamento_solic_contrato on cancelamento_solicitacao(contrato_id, criado_em desc);
create index if not exists idx_cancelamento_solic_titular on cancelamento_solicitacao(titular_id, criado_em desc);
alter table if exists cancelamento_solicitacao enable row level security;

-- ── Anexo III / Contrato v3.1 — entidades NOVAS (aplicado via
-- migracao-anexo3-v3.1.sql). Complementam politica_retencao (escada por campus,
-- já existente). Ver src/lib/anexo3-entidades.ts (domínio puro/validadores) e
-- docs/forio-especificacao-anexo3-sistema.md (§3).

-- Componente Educacional (Cláusula 1.1.g.1): base da Remuneração por Serviços
-- Prestados, ≠ Custo do Programa. Default educacional; terceiros marcam 'terceiro'.
alter table if exists product
  add column if not exists componente text not null default 'educacional'
  check (componente in ('educacional','terceiro'));

-- Taxas que compõem a Entrada, por campus (além de `fee`).
create table if not exists taxa_obrigatoria (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  nome text not null,
  valor numeric(14,2) not null check (valor >= 0),
  moeda char(3) not null,
  condicao_aplicacao text not null default 'sempre'
    check (condicao_aplicacao in ('sempre','com_acomodacao','com_residencia','duracao_min','destino_especifico')),
  duracao_minima_semanas int,
  reembolsavel boolean not null default false,
  vencimento_dias int not null default 0 check (vencimento_dias >= 0),
  componente text not null default 'educacional' check (componente in ('educacional','terceiro')),
  ativo boolean not null default true,
  ordem int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists idx_taxa_obrigatoria_campus on taxa_obrigatoria(campus_id) where ativo;
alter table if exists taxa_obrigatoria enable row level security;

-- Exigência de antecipação: REGRA por campus que ativa a Cláusula 7.5 (distinta da
-- tabela `antecipacoes`, que é a instância por-contrato).
create table if not exists exigencia_antecipacao (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  ativa boolean not null default false,
  evento_gerador text not null
    check (evento_gerador in ('emissao_documento_visto','confirmacao_reserva','manutencao_reserva')),
  documento_viabilizado text not null,
  valor numeric(14,2) check (valor is null or valor >= 0),
  percentual numeric(6,3) check (percentual is null or (percentual >= 0 and percentual <= 100)),
  moeda char(3),
  data_limite_ancora text not null
    check (data_limite_ancora in ('inicio_curso','chegada_acomodacao','assinatura','reserva')),
  data_limite_unidade text not null
    check (data_limite_unidade in ('dias_corridos','dias_uteis','semanas')),
  data_limite_valor numeric(10,2) not null,
  comprovante_ref text,
  condicao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint exig_valor_xor_pct check (num_nonnulls(valor, percentual) = 1),
  constraint exig_valor_moeda check (valor is null or moeda is not null),
  constraint exig_ativa_comprovante check (not ativa or comprovante_ref is not null)
);
create index if not exists idx_exig_antecip_campus on exigencia_antecipacao(campus_id) where ativa;
alter table if exists exigencia_antecipacao enable row level security;

-- Política do campus (1:1): intake máximo vendável, reembolso, proteção estudantil,
-- fonte da política, país do calendário para regras em dias úteis. Moeda = campus.base_currency.
create table if not exists campus_politica (
  campus_id uuid primary key references campus(id) on delete cascade,
  tenant_id uuid not null references tenant(id),
  intake_maximo_vendavel date,
  prazo_pagamento_ancora text not null default 'inicio_curso'
    check (prazo_pagamento_ancora in ('inicio_curso','chegada_acomodacao','assinatura','reserva')),
  prazo_pagamento_unidade text not null default 'dias_corridos'
    check (prazo_pagamento_unidade in ('dias_corridos','dias_uteis','semanas')),
  prazo_pagamento_valor numeric(10,2) not null default 30,
  reembolso_destinatario text not null default 'agencia' check (reembolso_destinatario in ('agencia','aluno')),
  reembolso_prazo_dias int not null default 0 check (reembolso_prazo_dias >= 0),
  reembolso_forma text not null default 'dinheiro' check (reembolso_forma in ('dinheiro','credito')),
  credito_validade_meses int check (credito_validade_meses is null or credito_validade_meses > 0),
  credito_transferivel boolean not null default false,
  credito_escopo text,
  politica_fonte text not null default 'contrato_representacao'
    check (politica_fonte in ('contrato_representacao','site')),
  politica_url text,
  politica_snapshot_ref text,
  politica_versao text,
  politica_data date,
  protecao_estudantil text not null default 'nenhum'
    check (protecao_estudantil in ('conta_fiduciaria','fundo','garantia','nenhum')),
  calendario_feriados_pais text,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  constraint campus_pol_credito check (reembolso_forma <> 'credito' or credito_validade_meses is not null)
);
create index if not exists idx_campus_politica_tenant on campus_politica(tenant_id);
alter table if exists campus_politica enable row level security;

-- IOF-câmbio por VIGÊNCIA (Contrato v3.1 §8, migracao-iof-vigencia.sql). Fonte
-- única da alíquota de IOF; global (federal). Alíquota vigente = maior
-- vigente_desde <= data. Ver src/lib/iof-vigencia.ts. Seed 0,035 = default de código.
create table if not exists iof_vigencia (
  id uuid primary key default gen_random_uuid(),
  aliquota numeric(6,4) not null check (aliquota >= 0 and aliquota <= 1),
  vigente_desde date not null unique,
  observacao text,
  criado_em timestamptz not null default now()
);
alter table if exists iof_vigencia enable row level security;

-- Spread de intermediacao e cambio por VIGENCIA. Mesmo desenho (e mesmo motivo)
-- de iof_vigencia: o spread compoe a VET que o cliente paga, entao nao pode viver
-- so numa variavel de ambiente — foi assim que 6,6% rodou em producao enquanto a
-- proposta anunciava 5%. O cron e o cambio manual leem daqui, com fallback ao env.
create table if not exists spread_cambio_vigencia (
  id uuid primary key default gen_random_uuid(),
  percentual numeric(6,4) not null check (percentual >= 0 and percentual <= 1),
  vigente_desde date not null unique,
  observacao text,
  criado_em timestamptz not null default now()
);
alter table if exists spread_cambio_vigencia enable row level security;

create table if not exists market (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  name text not null, country_codes char(2)[] not null, is_default boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_market_tenant on market(tenant_id);

alter table if exists tenant                 enable row level security;
alter table if exists tenant_fx_policy       enable row level security;
alter table if exists supplier               enable row level security;
alter table if exists supplier_group         enable row level security;
alter table if exists supplier_group_member  enable row level security;
alter table if exists supplier_agreement     enable row level security;
alter table if exists campus                 enable row level security;
alter table if exists campus_settings        enable row level security;
alter table if exists campus_content         enable row level security;
alter table if exists campus_media           enable row level security;
alter table if exists campus_document        enable row level security;
alter table if exists campus_calendar_entry  enable row level security;
alter table if exists market                 enable row level security;

-- ============================================================================
-- Modulo Catalogo/Preco/Cotacao — Marco 3 (spec 3.4-3.6): produtos, elegibilidade,
-- preco, taxas, promocoes. Mesmas convencoes do Marco 1 (ingles, tenant_id, RLS
-- sem policies, enums text+CHECK). Ligavel ao motor de preco (src/lib/pricing.ts)
-- e aos helpers puros (src/lib/catalog.ts: resolveMarket, evaluateEligibility).
-- ============================================================================

create table if not exists product (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  kind text not null check (kind in ('program','accommodation','insurance','other','package')),
  name text not null, internal_code text,
  source text not null default 'internal' check (source in ('internal','supplier')),
  visibility text not null default 'internal' check (visibility in ('hidden','internal','quotable','sellable')),
  status text not null default 'draft' check (status in ('draft','active','inactive')),
  default_unit text not null default 'week', min_duration int, max_duration int,
  available_from date, available_until date,
  attributes jsonb not null default '{}', created_by_user_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_product_catalog on product(tenant_id, campus_id, kind, status);
create index if not exists idx_product_attributes on product using gin (attributes);

create table if not exists product_type_schema (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  kind text not null, key text not null, label text not null,
  json_schema jsonb not null, search_facets text[] not null default '{}',
  created_at timestamptz not null default now(), updated_at timestamptz,
  unique (tenant_id, kind, key)
);

create table if not exists program_detail (
  product_id uuid primary key references product(id) on delete cascade,
  education_type text, subject text, language text,
  delivery_method text check (delivery_method in ('in_person','online','hybrid')),
  -- format = formato da AULA (quantos alunos por professor). Dimensao de preco:
  -- a mesma carga horaria custa varias vezes mais em individual do que em grupo.
  format text check (format in ('group','mini_group','one_to_one','combined')),
  institution_type text, grades text[],
  lessons_per_week int, hours_per_week numeric(5,2),
  is_pathway boolean, includes_activities boolean, timetable jsonb
);
create table if not exists accommodation_detail (
  product_id uuid primary key references product(id) on delete cascade,
  accommodation_type text check (accommodation_type in ('homestay','residence','shared_apartment','studio','hotel','other')),
  room_type text check (room_type in ('private','shared_2','shared_3plus')),
  bathroom_type text check (bathroom_type in ('private','shared')),
  meal_plan text check (meal_plan in ('none','breakfast','half_board','full_board','self_catering')),
  distance_to_campus_minutes int, check_in_weekday int, check_out_weekday int
);
create table if not exists insurance_detail (
  product_id uuid primary key references product(id) on delete cascade,
  provider_name text, coverage_summary text,
  policy_unit text check (policy_unit in ('day','week','month')), max_duration_days int
);
create table if not exists other_product_detail (
  product_id uuid primary key references product(id) on delete cascade,
  charge_unit text not null check (charge_unit in ('once','day','night','week','person','unit')), category text
);
create table if not exists package (
  product_id uuid primary key references product(id) on delete cascade,
  valid_from date, valid_until date,
  pricing_mode text not null check (pricing_mode in ('sum_of_items','fixed_price'))
);
create table if not exists package_item (
  id uuid primary key default gen_random_uuid(),
  package_product_id uuid not null references product(id) on delete cascade,
  item_product_id uuid not null references product(id) on delete cascade,
  quantity numeric(10,2), unit text, is_optional boolean not null default false, sort int not null default 0
);
create table if not exists product_content (
  product_id uuid not null references product(id) on delete cascade,
  locale text not null,
  description_html text, highlights jsonb, inclusions jsonb, exclusions jsonb,
  is_machine_translated boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz,
  primary key (product_id, locale)
);
create table if not exists product_media (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  product_id uuid not null references product(id) on delete cascade,
  url text not null, kind text, sort int not null default 0, caption text,
  created_at timestamptz not null default now()
);

create table if not exists eligibility_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  product_id uuid not null references product(id) on delete cascade,
  group_index int not null default 0,
  attribute text not null check (attribute in
    ('age_at_start','nationality','residence_country','language_level','education_level','onshore_status','has_visa')),
  operator text not null check (operator in ('between','in','not_in','gte','lte','eq')),
  value jsonb not null, is_blocking boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_eligibility_product on eligibility_rule(product_id, group_index);

create table if not exists price_template (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  name text not null,
  price_basis text not null check (price_basis in ('duration','quantity','fixed','per_person')),
  duration_type text not null default 'flexible' check (duration_type in ('flexible','fixed_sessions')),
  unit text not null, currency char(3) not null,
  min_quantity int, max_quantity int,
  charge_in_tiers boolean not null default false,
  market_id uuid references market(id),
  valid_from date not null, valid_until date,
  status text not null default 'draft' check (status in ('draft','active','expired')),
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_price_template_campus on price_template(campus_id, market_id, status);
-- Tabela expirada se arquiva sozinha (e a reativada volta a ficar visivel ao
-- motor). Ver supabase/migracao-arquivar-tabela-expirada.sql.
create or replace function price_template_arquivar_expirada()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'expired' and new.archived_at is null then
    new.archived_at := now();
  elsif tg_op = 'UPDATE'
        and old.status = 'expired'
        and new.status <> 'expired'
        and new.archived_at is not null
        and new.archived_at is not distinct from old.archived_at then
    new.archived_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_price_template_arquivar_expirada on price_template;
create trigger trg_price_template_arquivar_expirada
  before insert or update on price_template
  for each row execute function price_template_arquivar_expirada();
create table if not exists price_tier (
  id uuid primary key default gen_random_uuid(),
  price_template_id uuid not null references price_template(id) on delete cascade,
  min_quantity int not null, unit_price numeric(14,2) not null, sort int not null default 0,
  unique (price_template_id, min_quantity)
);
create table if not exists price_template_product (
  price_template_id uuid not null references price_template(id) on delete cascade,
  product_id uuid not null references product(id) on delete cascade,
  primary key (price_template_id, product_id)
);
create table if not exists price_transition_rule (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid references campus(id) on delete cascade,
  strategy text not null check (strategy in ('split_by_period','use_start_date_price','use_booking_date_price')),
  applies_to_kind text, created_at timestamptz not null default now()
);

create table if not exists fee (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  name text not null,
  fee_type text not null check (fee_type in
    ('registration','material','bank','placement','service','courier','courier_of_documents','custom')),
  charge_basis text not null check (charge_basis in ('once_per_quote','once_per_item','per_unit','per_person')),
  amount numeric(14,2), currency char(3), price_template_id uuid references price_template(id),
  is_refundable boolean, is_mandatory boolean not null default true,
  applies_to_kinds text[] not null default '{}', valid_from date, valid_until date,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz,
  constraint fee_amount_xor_template check ((amount is not null) <> (price_template_id is not null))
);
create table if not exists fee_product (
  fee_id uuid not null references fee(id) on delete cascade,
  product_id uuid not null references product(id) on delete cascade,
  primary key (fee_id, product_id)
);

create table if not exists promotion (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid references campus(id) on delete cascade,
  supplier_id uuid not null references supplier(id) on delete cascade,
  name text not null,
  promo_type text not null check (promo_type in
    ('percent_off','fixed_off','free_units','waive_fee','free_product','override_price')),
  value numeric(14,4),
  free_units_semantics text check (free_units_semantics in ('bonus_on_top','discount_on_booked')),
  applies_to text not null check (applies_to in
    ('tuition','accommodation','insurance','fees','specific_fee','total','specific_product')),
  -- min + max desenham a FAIXA de quantidade em que a promocao vale. Sem o
  -- teto, duas faixas de preco promocional se sobrepoem na mesma cotacao.
  applies_to_ref_id uuid, min_quantity int, max_quantity int, max_discount_amount numeric(14,2),
  -- So para free_units: faixa de preco a usar no lugar da quantidade contratada.
  free_units_tier_quantity int,
  is_stackable boolean not null default false, priority int not null default 100,
  booking_from date, booking_until date, travel_from date, travel_until date,
  status text not null default 'draft' check (status in ('draft','active','expired')),
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz,
  -- F3.3: promocao publicada a partir de uma proposta lida por IA (promotion_submission).
  source_submission_id uuid
);
create index if not exists idx_promotion_supplier on promotion(tenant_id, supplier_id, status);
create table if not exists promotion_target (
  id uuid primary key default gen_random_uuid(),
  promotion_id uuid not null references promotion(id) on delete cascade,
  dimension text not null check (dimension in ('market','nationality','campus','partner','product','education_type')),
  value text not null
);
create index if not exists idx_promotion_target on promotion_target(promotion_id, dimension);

alter table if exists product                enable row level security;
alter table if exists product_type_schema    enable row level security;
alter table if exists program_detail         enable row level security;
alter table if exists accommodation_detail   enable row level security;
alter table if exists insurance_detail       enable row level security;
alter table if exists other_product_detail   enable row level security;
alter table if exists package                enable row level security;
alter table if exists package_item           enable row level security;
alter table if exists product_content        enable row level security;
alter table if exists product_media          enable row level security;
alter table if exists eligibility_rule       enable row level security;
alter table if exists price_template         enable row level security;
alter table if exists price_tier             enable row level security;
alter table if exists price_template_product enable row level security;
alter table if exists price_transition_rule  enable row level security;
alter table if exists fee                    enable row level security;
alter table if exists fee_product            enable row level security;
alter table if exists promotion              enable row level security;
alter table if exists promotion_target       enable row level security;

-- ============================================================================
-- Modulo Catalogo/Preco/Cotacao — Marco 4 (spec 3.7 estudante + 3.8 cotacao).
-- Convencoes ADR-001. fx_rate e referencia global (sem tenant_id).
-- ============================================================================

create table if not exists student (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  first_name text not null, last_name text not null, preferred_name text,
  email text, phone text, whatsapp text, birth_date date, gender text,
  nationality_code char(2), residence_country_code char(2), city text,
  language_level text, education_level text,
  passport_number text, visa_country_code char(2), visa_type text, visa_expiry date,
  onshore_status text check (onshore_status in ('onshore','offshore')),
  source text, owner_user_id uuid, consent jsonb,
  status text not null default 'lead' check (status in ('lead','active','archived')),
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz
);
create index if not exists idx_student_tenant on student(tenant_id, status);
create table if not exists student_contact (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  student_id uuid not null references student(id) on delete cascade,
  relationship text check (relationship in ('parent','guardian','spouse','other')),
  name text not null, email text, phone text, is_payer boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists custom_field_definition (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  entity text not null check (entity in ('student','quote','supplier')),
  key text not null, label text not null, field_type text not null,
  options jsonb, sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, entity, key)
);
create table if not exists custom_field_value (
  id uuid primary key default gen_random_uuid(),
  definition_id uuid not null references custom_field_definition(id) on delete cascade,
  record_id uuid not null, value jsonb not null,
  unique (definition_id, record_id)
);

create table if not exists quote (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  reference text not null,
  student_id uuid not null references student(id),
  owner_user_id uuid not null,
  locale text not null default 'pt-BR',
  source_currency char(3), presentment_currency char(3) not null default 'BRL',
  fx_rate numeric(18,8), fx_rate_at timestamptz, fx_source text, fx_markup_percent numeric(6,4),
  issue_date date, valid_until date,
  status text not null default 'draft'
    check (status in ('draft','issued','viewed','option_selected','expired','cancelled','converted')),
  public_token text unique, token_revoked_at timestamptz,
  student_context jsonb not null default '{}',
  notes_html text, selected_option_id uuid,
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz,
  unique (tenant_id, reference)
);
create index if not exists idx_quote_tenant_status on quote(tenant_id, status);
create index if not exists idx_quote_owner on quote(owner_user_id);
create table if not exists quote_option (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_id uuid not null references quote(id) on delete cascade,
  label text not null, sort int not null default 0,
  deposit_amount numeric(14,2), deposit_currency char(3),
  is_recommended boolean not null default false, selected_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz
);
create index if not exists idx_quote_option_quote on quote_option(quote_id, sort);
create table if not exists quote_item (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_option_id uuid not null references quote_option(id) on delete cascade,
  "group" text not null check ("group" in ('program','accommodation','insurance','other','package')),
  product_id uuid references product(id), campus_id uuid references campus(id),
  product_snapshot jsonb not null default '{}',
  start_date date, end_date date,
  quantity numeric(10,2) not null, delivered_quantity numeric(10,2) not null,
  unit text not null, unit_price numeric(14,2) not null, gross_amount numeric(14,2) not null,
  currency char(3) not null, price_breakdown jsonb not null default '{}', sort int not null default 0,
  -- Taxas NAO obrigatorias que o consultor incluiu neste item. Gravadas para o
  -- recalculo do rascunho nao derrubar a escolha e fazer o price_breakdown
  -- divergir das linhas ja cobradas.
  optional_fee_ids uuid[],
  created_at timestamptz not null default now(), updated_at timestamptz
);
create index if not exists idx_quote_item_option on quote_item(quote_option_id, sort);
create table if not exists quote_item_fee (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_item_id uuid not null references quote_item(id) on delete cascade,
  fee_id uuid references fee(id),
  name text not null, amount numeric(14,2) not null, currency char(3) not null,
  is_refundable boolean, basis text not null
);
create table if not exists quote_discount (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_option_id uuid not null references quote_option(id) on delete cascade,
  quote_item_id uuid references quote_item(id) on delete cascade,
  promotion_id uuid references promotion(id),
  name text not null,
  discount_type text not null check (discount_type in ('percent','fixed','free_units')),
  value numeric(14,4) not null, applies_to text not null,
  amount numeric(14,2) not null, currency char(3) not null, is_manual boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists quote_payment_plan (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_option_id uuid not null unique references quote_option(id) on delete cascade,
  installments_count int not null, first_due_date date,
  method text check (method in ('pix','boleto','card','bank_transfer','mixed')), notes text,
  created_at timestamptz not null default now(), updated_at timestamptz
);
create table if not exists quote_payment_installment (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references quote_payment_plan(id) on delete cascade,
  sequence int not null, due_date date not null,
  amount numeric(14,2) not null, currency char(3) not null, description text,
  unique (plan_id, sequence)
);
create table if not exists quote_event (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_id uuid not null references quote(id) on delete cascade,
  kind text not null check (kind in
    ('created','issued','sent','opened','option_viewed','downloaded','option_selected','expired','reissued')),
  actor_type text check (actor_type in ('user','student','system')),
  actor_user_id uuid, metadata jsonb, occurred_at timestamptz not null default now()
);
create index if not exists idx_quote_event_quote on quote_event(quote_id, occurred_at desc);
create table if not exists saved_note (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  title text not null, body_html text not null, locale text not null default 'pt-BR',
  created_by_user_id uuid, created_at timestamptz not null default now()
);
create table if not exists fx_rate (
  id uuid primary key default gen_random_uuid(),
  base_currency char(3) not null, quote_currency char(3) not null,
  rate numeric(18,8) not null, source text not null, effective_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_fx_rate_lookup on fx_rate(base_currency, quote_currency, effective_at desc);

alter table if exists student                   enable row level security;
alter table if exists student_contact           enable row level security;
alter table if exists custom_field_definition   enable row level security;
alter table if exists custom_field_value        enable row level security;
alter table if exists quote                     enable row level security;
alter table if exists quote_option              enable row level security;
alter table if exists quote_item                enable row level security;
alter table if exists quote_item_fee            enable row level security;
alter table if exists quote_discount            enable row level security;
-- F5: prazo da promoção congelado na linha de desconto (= promotion.booking_until ao
-- cotar; linhas antigas null = sem prazo). Aplicado em prod 16/09/2026
-- (migracao-quote-discount-valid-until.sql).
alter table if exists quote_discount add column if not exists valid_until date;
alter table if exists quote_payment_plan        enable row level security;
alter table if exists quote_payment_installment enable row level security;
alter table if exists quote_event               enable row level security;
alter table if exists saved_note                enable row level security;
alter table if exists fx_rate                   enable row level security;

-- ============================================================================
-- Checkout / conversao da cotacao -> contrato (so aceite, sem pagamento)
-- ============================================================================
-- Fecha a ponte que faltava: a cotacao emitida, apos o estudante escolher uma
-- opcao (status 'option_selected'), pode ser CONVERTIDA num contrato real
-- (titular + contrato + parcelas + prova de aceite do Termo de Adesao), pelo
-- checkout publico por token. Nao cobra: o pagamento continua sendo por parcela,
-- via Pix, depois, na Area do Cliente. Aplicar tambem no SQL Editor de producao.

-- Colunas defensivas: ja existem em producao (aplicadas via SQL Editor), mas nao
-- estavam nos create acima. A funcao converter_cotacao referencia titulares.email
-- (canal de login) e contratos.data_inicio; sem estes alter, um banco novo a
-- partir deste schema quebraria na primeira conversao.
alter table if exists contratos  add column if not exists data_inicio date;
alter table if exists titulares  add column if not exists email text;

-- Liga a cotacao ao contrato gerado e marca quando/como converteu. converted_at
-- + converted_contract_id tornam a conversao IDEMPOTENTE (reconhecivel sob lock).
alter table if exists quote add column if not exists converted_at timestamptz;
alter table if exists quote add column if not exists converted_contract_id uuid references contratos(id);

-- Novos tipos de evento na telemetria da cotacao: 'accepted' (aceite do termo)
-- e 'converted' (contrato provisionado). Recria o CHECK para inclui-los.
-- 20/09/2026: somados 'note_published' e 'note_hidden' (notas pos-emissao).
alter table if exists quote_event drop constraint if exists quote_event_kind_check;
alter table if exists quote_event add constraint quote_event_kind_check
  check (kind in ('created','issued','sent','opened','option_viewed','downloaded',
                  'option_selected','expired','reissued','accepted','converted',
                  'note_published','note_hidden'));

-- Funcao TRANSACIONAL da conversao (tudo-ou-nada), no molde de aplicar_alteracao.
-- Valida sob lock -> resolve titular por CPF (contato de titular JA existente
-- fica INTOCADO: nem sobrescreve nem preenche em branco; o e-mail e o canal de
-- login e o checkout e publico -> um CPF alheio nunca vincula/rouba a conta) ->
-- cria contrato + parcelas -> grava aceite (prova imutavel) -> registra evento
-- no barramento + telemetria + trilha -> marca a cotacao 'converted'. Idempotente
-- por cotacao: se ja convertida, devolve o contrato existente sem duplicar nada.
--
-- CONTRATO COM O CHAMADOR (rota da Fatia 2): p_valor_total, p_parcelas e p_moeda
-- tem de ser DERIVADOS NO SERVIDOR a partir da opcao selecionada da propria quote
-- (getPublicQuote/carregarTotaisPorOpcao), NUNCA de input livre do estudante. A
-- funcao confere a coerencia interna do plano (soma == total, sem negativos), mas
-- nao recomputa o preco da opcao aqui; a origem server-side do valor e a garantia.
-- A prova de aceite e por (titular, termo): um titular que ja aceitou esta versao
-- do termo nao gera segunda linha (a trilha desta conversao fica em events +
-- quote_event + admin_audit, amarrados ao contrato gerado).
-- A funcao ganhou p_anexo_iii (Anexo III multi-item), o que muda a assinatura.
-- Dropa a versao anterior (20 args) antes de recriar; o DEFAULT no novo param
-- mantem compat com chamadas de 20 args na janela de deploy. Reaplicar e seguro
-- (o drop e "if exists" e a versao nova ja tem 21 args).
-- Assinaturas anteriores (20 args pre-Anexo III; 21 args pos-Anexo III). Como
-- estamos ADICIONANDO parametros, e preciso DROP das versoes antigas antes do
-- CREATE (o create-or-replace nao troca a assinatura, e duas assinaturas com
-- default causariam "function is not unique" na chamada por nome).
drop function if exists converter_cotacao(uuid,uuid,text,text,text,text,text,numeric,text,text,text,date,uuid,jsonb,uuid,text,text,text,text,int);
drop function if exists converter_cotacao(uuid,uuid,text,text,text,text,text,numeric,text,text,text,date,uuid,jsonb,uuid,text,text,text,text,int,jsonb);
create or replace function converter_cotacao(
  p_quote_id uuid,
  p_tenant_id uuid,
  p_cpf text,
  p_nome text,
  p_email text,
  p_telefone text,
  p_contrato_nome text,
  p_valor_total numeric,
  p_moeda text,
  p_estudante_nome text,
  p_pais_destino text,
  p_data_inicio date,
  p_supplier_id uuid,
  p_parcelas jsonb,
  p_termo_id uuid,
  p_versao text,
  p_hash text,
  p_ip text,
  p_user_agent text,
  p_option_index int,
  p_anexo_iii jsonb default '[]'::jsonb,
  p_quadro_resumo jsonb default '{}'::jsonb,
  p_hash_quadro text default null,
  p_session_id text default null
) returns jsonb
language plpgsql
as $$
declare
  v_status text;
  v_tenant uuid;
  v_selected uuid;
  v_converted_contract uuid;
  v_valid_until date;
  v_token_revoked timestamptz;
  v_titular_id uuid;
  v_titular_tenant uuid;
  v_contrato_id uuid;
  v_sum numeric;
  v_neg int;
  v_item jsonb;
  v_reference text;
  v_fornecedor text;
  v_prazo text;
begin
  -- Trava a cotacao e le o estado sob lock (serializa conversoes concorrentes).
  select status, tenant_id, selected_option_id, converted_contract_id, valid_until, token_revoked_at, reference
    into v_status, v_tenant, v_selected, v_converted_contract, v_valid_until, v_token_revoked, v_reference
    from quote where id = p_quote_id and tenant_id = p_tenant_id for update;
  if not found then raise exception 'quote_nao_encontrada'; end if;

  -- Idempotente: ja convertida -> devolve o contrato existente, sem duplicar.
  if v_status = 'converted' then
    return jsonb_build_object('ja_convertida', true, 'contrato_id', v_converted_contract, 'titular_id', null);
  end if;
  if v_status <> 'option_selected' then raise exception 'nao_selecionada'; end if;
  if v_selected is null then raise exception 'sem_opcao'; end if;
  -- Link publico ainda valido: nao converte cotacao com token revogado nem vencida
  -- por data (a expiracao por data nao muda o status sozinha).
  if v_token_revoked is not null then raise exception 'token_revogado'; end if;
  if v_valid_until is not null and v_valid_until < current_date then raise exception 'cotacao_expirada'; end if;
  if p_valor_total <= 0 then raise exception 'valor_invalido'; end if;

  -- A soma do plano tem de bater com o valor do contrato (invariante de dinheiro)
  -- e nenhuma parcela pode ser negativa (defesa: soma pode fechar com negativos
  -- que se anulam).
  select coalesce(sum((x->>'valor')::numeric), 0),
         count(*) filter (where (x->>'valor')::numeric < 0)
    into v_sum, v_neg
    from jsonb_array_elements(p_parcelas) as x;
  if v_neg > 0 then raise exception 'plano_invalido'; end if;
  if round(v_sum, 2) <> round(p_valor_total, 2) then raise exception 'plano_invalido'; end if;

  -- Titular por CPF. Contato de titular JA existente fica INTOCADO (nem
  -- sobrescreve nem preenche em branco): o e-mail e o canal de login e o checkout
  -- e publico -> um CPF alheio nunca vincula um e-mail a uma conta existente. O
  -- do-update e um no-op (regrava o proprio cpf) so para o RETURNING funcionar.
  -- Contato so e definido quando o titular e CRIADO agora (CPF novo).
  insert into titulares (cpf, nome_completo, telefone, email, tenant_id)
  values (p_cpf, p_nome, p_telefone, p_email, v_tenant)
  on conflict (cpf) do update set cpf = excluded.cpf
  returning id, tenant_id into v_titular_id, v_titular_tenant;

  -- Guarda cross-tenant: um titular pre-existente de OUTRO tenant nao recebe o
  -- contrato desta cotacao (senao o programa/valor vazaria para o login daquele
  -- CPF no outro tenant). NULL = tenant padrao, nao conflita.
  if v_titular_tenant is not null and v_tenant is not null and v_titular_tenant <> v_tenant then
    raise exception 'titular_outro_tenant';
  end if;

  -- Contrato novo (na moeda de origem da opcao; conversao p/ BRL e por parcela).
  -- Congela o Quadro Resumo (snapshot IMUTAVEL) + hash + id de sessao do ato de
  -- marcacao (Clausula 17.1). O hash so e gravado junto de um snapshot presente
  -- (nunca hash orfao com quadro null).
  insert into contratos (titular_id, nome, valor_total, moeda, estudante_nome, pais_destino, data_inicio, supplier_id, quadro_resumo, hash_quadro, session_id)
  values (v_titular_id, p_contrato_nome, p_valor_total, coalesce(p_moeda, 'BRL'),
          p_estudante_nome, p_pais_destino, p_data_inicio, p_supplier_id,
          nullif(p_quadro_resumo, '{}'::jsonb),
          case when p_quadro_resumo is not null and p_quadro_resumo <> '{}'::jsonb then p_hash_quadro else null end,
          p_session_id)
  returning id into v_contrato_id;

  -- Parcelas (entrada + mensais) do plano ja validado.
  for v_item in select * from jsonb_array_elements(p_parcelas)
  loop
    insert into parcelas (contrato_id, numero, descricao, valor_original, valor_atual, vencimento, is_entrada, status)
    values (
      v_contrato_id,
      (v_item->>'numero')::int,
      coalesce(v_item->>'descricao', 'Parcela'),
      (v_item->>'valor')::numeric,
      (v_item->>'valor')::numeric,
      (v_item->>'vencimento')::date,
      coalesce((v_item->>'is_entrada')::boolean, false),
      'pendente'
    );
  end loop;

  -- Anexo III (Politica de Pagamento dos Fornecedores, Clausula 7.5.2): a cotacao
  -- aceita vira o CONTEUDO BASE. MULTI-ITEM: se o chamador enviou linhas
  -- (p_anexo_iii, uma por item da opcao), insere uma a uma; senao cai no item-base
  -- unico (compat + fallback). Os campos de POLITICA da escola (evento, documento,
  -- consequencia, cancelamento) ficam null p/ a equipe completar no /admin/anexo-iii.
  -- So na 1a conversao (a funcao retorna cedo quando ja convertida) -> nao duplica.
  if jsonb_array_length(coalesce(p_anexo_iii, '[]'::jsonb)) > 0 then
    for v_item in select * from jsonb_array_elements(p_anexo_iii)
    loop
      insert into anexo_iii_itens
        (contrato_id, fornecedor, natureza, valor, moeda, prazo,
         evento, documento_viabiliza, consequencia_atraso, politica_cancelamento, fonte, ordem)
      values (
        v_contrato_id,
        coalesce(nullif(v_item->>'fornecedor', ''), 'Fornecedor a confirmar'),
        v_item->>'natureza',
        (v_item->>'valor')::numeric,
        coalesce(nullif(v_item->>'moeda', ''), coalesce(p_moeda, 'BRL')),
        v_item->>'prazo',
        v_item->>'evento',
        v_item->>'documento_viabiliza',
        v_item->>'consequencia_atraso',
        v_item->>'politica_cancelamento',
        v_item->>'fonte',
        coalesce((v_item->>'ordem')::int, 0)
      );
    end loop;
  else
    v_fornecedor := coalesce(
      (select display_name from supplier where id = p_supplier_id and tenant_id = v_tenant),
      'Fornecedor a confirmar');
    v_prazo := case
      when p_data_inicio is not null
        then 'Ate ' || to_char(p_data_inicio - interval '30 days', 'DD/MM/YYYY') || ' (30 dias antes do inicio)'
      else '30 dias antes do inicio do programa'
    end;
    insert into anexo_iii_itens (contrato_id, fornecedor, natureza, valor, moeda, prazo, fonte, ordem)
    values (
      v_contrato_id, v_fornecedor, p_contrato_nome, p_valor_total, coalesce(p_moeda, 'BRL'), v_prazo,
      'Cotacao ' || coalesce(v_reference, p_quote_id::text), 0
    );
  end if;

  -- Prova imutavel do aceite (contexto 'checkout') = versao+hash do TEXTO do Termo.
  -- Idempotente pelo indice unico (titular, termo): duplo-clique/retry nao gera
  -- segunda prova. Registra tambem os elementos da marcacao eletronica da
  -- Clausula 17.1 disponiveis por-aceite: IP, user-agent e id de sessao (assim o
  -- proprio aceite e prova auto-suficiente). Por causa do dedup (titular, termo),
  -- esses metadados sao os do PRIMEIRO aceite daquele termo; o grao por-contrato
  -- do ato (hash do Quadro Resumo, id de sessao daquela assinatura) fica em
  -- `contratos`, que permanece a fonte autoritativa por contrato.
  insert into aceites (titular_id, termo_id, versao, hash_conteudo, contexto, ip, user_agent, sessao_id)
  values (v_titular_id, p_termo_id, p_versao, p_hash, 'checkout', p_ip, p_user_agent, p_session_id)
  on conflict (titular_id, termo_id) do nothing;

  -- Evento no barramento (auditoria/replay externo). Idempotente por cotacao.
  insert into events (source, event_type, idempotency_key, external_id, payload, status, processed_at)
  values ('portal_estudante', 'quote_converted', 'quote:converted:' || p_quote_id::text, p_quote_id::text,
          jsonb_build_object('contrato_id', v_contrato_id, 'titular_id', v_titular_id, 'option_index', p_option_index),
          'processado', now())
  on conflict (idempotency_key) do nothing;

  -- Telemetria da cotacao + trilha administrativa (autor = checkout do estudante).
  insert into quote_event (tenant_id, quote_id, kind, actor_type, metadata)
  values (v_tenant, p_quote_id, 'converted', 'student',
          jsonb_build_object('contrato_id', v_contrato_id, 'option_index', p_option_index));
  insert into admin_audit (usuario, acao, alvo, detalhe, ip)
  values ('checkout:estudante', 'quote.converted', p_quote_id::text,
          jsonb_build_object('contrato_id', v_contrato_id, 'titular_id', v_titular_id,
                             'valor_total', p_valor_total, 'moeda', p_moeda),
          p_ip);

  -- Marca a cotacao convertida (guarda de corrida: so a partir de option_selected).
  update quote
    set status = 'converted', converted_at = now(), converted_contract_id = v_contrato_id, updated_at = now()
    where id = p_quote_id and status = 'option_selected';

  return jsonb_build_object('ja_convertida', false, 'contrato_id', v_contrato_id,
                            'titular_id', v_titular_id, 'parcelas', jsonb_array_length(p_parcelas));
end;
$$;

-- ============================================================================
-- Disponibilidade por programa (Portal do Fornecedor, doc 06 secao 3.5)
-- ============================================================================
-- Ancorada no catalogo estilo Edvisor: um `product` (kind='program') sob um
-- `campus` (que pertence a um `supplier`). Aqui adicionamos a DISPONIBILIDADE
-- por data de inicio (intake): status + capacidade, self-service, publica na
-- hora. Aplicar tambem no SQL Editor do Supabase de producao (ver CLAUDE.md).
create table if not exists product_availability (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  product_id uuid not null references product(id) on delete cascade,
  start_date date not null,
  status text not null default 'open'
    check (status in ('open','limited','closed','waitlist')),
  capacity int,                       -- vagas (opcional)
  notes text,
  updated_by text,                    -- e-mail/id de quem alterou por ultimo
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (product_id, start_date)     -- uma linha por (programa, data de inicio)
);
create index if not exists idx_product_availability on product_availability(product_id, start_date);
alter table if exists product_availability enable row level security;

-- Trilha (append-only) das mudancas de disponibilidade — "com log" da spec.
-- Serve tanto para a escola (portal) quanto para o admin.
create table if not exists product_availability_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  product_id uuid not null references product(id) on delete cascade,
  start_date date,
  action text not null,               -- 'upsert' | 'delete'
  status text,
  capacity int,
  actor text,
  actor_kind text not null check (actor_kind in ('supplier','admin')),
  created_at timestamptz not null default now()
);
create index if not exists idx_product_availability_log on product_availability_log(product_id, created_at);
alter table if exists product_availability_log enable row level security;

-- Um unico campus AUTO-PROVISIONADO (rascunho) por fornecedor: guarda contra
-- corrida no SELECT-then-INSERT de garantirCampusDoFornecedor (duplo clique,
-- escola+admin ao mesmo tempo). Campus 'active' multiplos continuam permitidos
-- (Edvisor e multi-campus); so o placeholder de rascunho e unico por supplier.
create unique index if not exists idx_campus_supplier_draft on campus(supplier_id) where status = 'draft';

-- Disponibilidade de ACOMODACAO (doc 06 §3.5): por PERIODO (nao por data de
-- inicio como o programa) e com status aberto/fechado/sob consulta. Pendura no
-- product(kind='accommodation'). Reaproveita product_availability_log para a
-- trilha (period_start vai no campo start_date do log). Aplicar tambem no SQL
-- Editor de producao (ver CLAUDE.md).
create table if not exists accommodation_availability (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  product_id uuid not null references product(id) on delete cascade,
  period_start date not null,
  period_end date, -- null = "em diante"
  status text not null default 'open' check (status in ('open','closed','on_request')),
  notes text,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (product_id, period_start)
);
create index if not exists idx_accommodation_availability on accommodation_availability(product_id, period_start);
alter table if exists accommodation_availability enable row level security;

-- Pedido de confirmacao de disponibilidade (doc 06, alerta 5). O admin/consultor
-- dispara do Caso 360 (vinculado ao contrato); a escola aceita/recusa no portal;
-- a resposta fica registrada no caso. Aplicar no SQL Editor de producao.
create table if not exists availability_confirmation (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  contrato_id uuid references contratos(id) on delete set null,
  kind text not null default 'vaga' check (kind in ('vaga','adiamento','alteracao')),
  message text,
  status text not null default 'pending' check (status in ('pending','accepted','declined')),
  response_note text,
  requested_by text,        -- usuario admin que pediu
  responded_by text,        -- supplier_user (e-mail) que respondeu
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_avail_confirm_supplier on availability_confirmation(supplier_id, status);
create index if not exists idx_avail_confirm_contrato on availability_confirmation(contrato_id);
alter table if exists availability_confirmation enable row level security;

-- ============================================================================
-- Price list submission (Fase C): a escola sobe o price list, a IA extrai um
-- RASCUNHO (jsonb, editavel), a escola aprova e o Admin publica. Nada de preco
-- vivo aqui: a materializacao em price_template/fee (status active) so acontece
-- na aprovacao final do Admin (fatia seguinte). Aplicar no SQL Editor de prod.
-- ============================================================================
create table if not exists price_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  campus_id uuid references campus(id) on delete set null,
  -- PDF de origem no bucket privado documentos-fornecedor (nao e doc de titular).
  source_storage_path text,
  source_filename text,
  currency char(3),
  -- Rascunho normalizado extraido do PDF (cursos/faixas/taxas), editavel pela escola.
  extracted jsonb not null default '{}'::jsonb,
  -- 'processing' = trava atomica durante a materializacao (impede aprovacao
  -- concorrente da mesma submission de duplicar preco).
  status text not null default 'draft'
    check (status in ('draft','pending_admin','processing','approved','rejected')),
  extract_status text, -- 'ok' | 'sem_ia' | 'erro' (diagnostico da extracao)
  created_by text,
  submitted_by text, supplier_approved_at timestamptz,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

-- F3.3 — PROMOCAO lida por IA -> proposta PENDENTE (uma linha por promocao extraida
-- de um material). `entrada` = proposta no formato de validarPromocao, editavel pelo
-- admin; `avisos` = auditoria da IA. So a aprovacao cria a promotion viva.
-- Migracao: supabase/migracao-promotion-submission.sql (aplicada em prod 2026-09-16).
create table if not exists promotion_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  campus_id uuid references campus(id) on delete set null,
  source_material_id uuid references material(id) on delete set null,
  source_filename text,
  extracted jsonb not null default '{}'::jsonb,
  entrada jsonb not null default '{}'::jsonb,
  avisos jsonb not null default '[]'::jsonb,
  status text not null default 'pending_admin'
    check (status in ('pending_admin','processing','approved','rejected')),
  promotion_id uuid references promotion(id) on delete set null,
  created_by text, submitted_by text,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists promotion_submission_tenant_status_idx on promotion_submission(tenant_id, status);
create index if not exists promotion_submission_material_idx on promotion_submission(source_material_id);
alter table if exists promotion_submission enable row level security;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'promotion_source_submission_fk') then
    alter table promotion add constraint promotion_source_submission_fk
      foreign key (source_submission_id) references promotion_submission(id) on delete set null;
  end if;
end $$;

-- F3.4 — DISPONIBILIDADE lida por IA -> proposta PENDENTE (uma linha por leitura de
-- material; `plano` = itens criar/alterar/igual ja comparados ao publicado). So a
-- aprovacao grava product_availability/accommodation_availability (salvarIntake/
-- salvarPeriodo). Migracao: supabase/migracao-availability-submission.sql (prod 2026-09-16).
create table if not exists availability_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  source_material_id uuid references material(id) on delete set null,
  source_filename text,
  extracted jsonb not null default '{}'::jsonb,
  plano jsonb not null default '{}'::jsonb,
  avisos jsonb not null default '[]'::jsonb,
  status text not null default 'pending_admin'
    check (status in ('pending_admin','processing','approved','rejected')),
  aplicacao jsonb,
  created_by text, submitted_by text,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists availability_submission_tenant_status_idx on availability_submission(tenant_id, status);
create index if not exists availability_submission_material_idx on availability_submission(source_material_id);
alter table if exists availability_submission enable row level security;


create index if not exists idx_price_submission_supplier on price_submission(supplier_id, status);
create index if not exists idx_price_submission_status on price_submission(tenant_id, status);
alter table if exists price_submission enable row level security;

-- Versionamento da materializacao (Fase C, fatia 2): as linhas de catalogo
-- geradas pela aprovacao de um price list carregam o submission de origem. Um
-- novo price list aprovado da MESMA escola supersede o anterior (expira os
-- templates/produtos/taxas daquele submission); o que o admin cria a mao fica
-- com source_submission_id NULL e nunca e tocado. Aplicar no SQL Editor de prod.
alter table if exists product        add column if not exists source_submission_id uuid references price_submission(id);
alter table if exists price_template add column if not exists source_submission_id uuid references price_submission(id);
alter table if exists fee            add column if not exists source_submission_id uuid references price_submission(id);
create index if not exists idx_product_source_submission on product(source_submission_id);
create index if not exists idx_price_template_source_submission on price_template(source_submission_id);
create index if not exists idx_fee_source_submission on fee(source_submission_id);

-- Se a price_submission ja existir sem o estado 'processing', atualiza o CHECK.
alter table if exists price_submission drop constraint if exists price_submission_status_check;
alter table if exists price_submission add constraint price_submission_status_check
  check (status in ('draft','pending_admin','processing','approved','rejected'));

-- Fase B1 — staging de CONTEUDO DE PROGRAMA proposto pelo fornecedor
-- ("propoe -> admin aprova"). Aprovacao materializa em product_content /
-- product_media / program_detail. Ver migracao-content-submission.sql.
create table if not exists content_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  product_id uuid not null references product(id) on delete cascade,
  kind text not null default 'program',
  payload jsonb not null default '{}',
  status text not null default 'draft'
    check (status in ('draft','pending_admin','approved','rejected')),
  created_by text, submitted_by text, supplier_approved_at timestamptz,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, reject_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz
);
create index if not exists idx_content_submission_supplier on content_submission(supplier_id, status);
create index if not exists idx_content_submission_status on content_submission(tenant_id, status);
create index if not exists idx_content_submission_product on content_submission(product_id);
create unique index if not exists uq_content_submission_aberta
  on content_submission(product_id) where status in ('draft','pending_admin');
alter table if exists content_submission enable row level security;

-- Fase B2 — conteudo de ESCOLA (campus): colunas novas + staging.
-- Ver migracao-campus-conteudo.sql.
alter table if exists campus add column if not exists amenities text[] not null default '{}';
alter table if exists campus add column if not exists accreditations text[] not null default '{}';
alter table if exists campus add column if not exists nationality_mix jsonb not null default '[]';
create table if not exists campus_content_submission (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  campus_id uuid not null references campus(id) on delete cascade,
  payload jsonb not null default '{}',
  status text not null default 'draft'
    check (status in ('draft','pending_admin','approved','rejected')),
  created_by text, submitted_by text, supplier_approved_at timestamptz,
  admin_approved_by text, admin_approved_at timestamptz,
  rejected_by text, rejected_at timestamptz, reject_reason text,
  created_at timestamptz not null default now(), updated_at timestamptz
);
create index if not exists idx_campus_content_sub_supplier on campus_content_submission(supplier_id, status);
create index if not exists idx_campus_content_sub_status on campus_content_submission(tenant_id, status);
create index if not exists idx_campus_content_sub_campus on campus_content_submission(campus_id);
create unique index if not exists uq_campus_content_sub_aberta
  on campus_content_submission(campus_id) where status in ('draft','pending_admin');
alter table if exists campus_content_submission enable row level security;

-- Fatia 2 da matricula: liga o lead a cotacao criada na conversao (ALTER aqui
-- porque `lead` e definida antes de `quote`). Ver migracao-lead-quote.sql.
alter table if exists lead add column if not exists quote_id uuid references quote(id) on delete set null;
create index if not exists idx_lead_quote on lead(quote_id);

-- ============================================================================
-- Extrato financeiro do fornecedor — repasses / pagamento as escolas (D-30)
-- (doc 05 secao 2, doc 06 secao 3.6). Aplicar tambem no SQL Editor de prod.
-- ============================================================================
-- Prazo de pagamento por fornecedor: quantos dias ANTES do inicio do programa
-- a remessa vence (padrao D-30). Configuravel por instituicao (doc 05: "por que
-- configuravel, e nao fixo") — algumas escolas exigem antecipado para a LOA.
alter table if exists supplier add column if not exists prazo_pagamento_dias int not null default 30;

-- Ledger de remessas EXECUTADAS ao fornecedor (contas a pagar). UMA remessa por
-- caso (indice unico em (tenant_id, contrato_id) — impede dupla marcacao de
-- pagamento sob concorrencia; remessa parcial/adicional e trabalho futuro com
-- outra chave). Registra o valor bruto do programa (moeda de origem), a comissao
-- retida pela EXP Tour e o liquido remetido, alem do comprovante compartilhado
-- com a escola pelo portal. Dinheiro so entra aqui por acao confirmada e
-- auditada do Admin (Fatia 2), nunca por previsao — a PREVISAO
-- (bruto/comissao/liquido/vencimento D-30) e calculada ao vivo a partir de
-- contratos + supplier_agreement, e nao vive nesta tabela. A previsao vira
-- "Pago" no extrato quando existe uma linha aqui.
create table if not exists supplier_payout (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  contrato_id uuid not null references contratos(id) on delete cascade,
  currency char(3) not null,
  gross_amount numeric(14,2) not null,             -- bruto do programa (moeda de origem)
  commission_amount numeric(14,2) not null default 0, -- comissao retida pela EXP Tour
  net_amount numeric(14,2) not null,               -- liquido efetivamente remetido
  due_date date,                                   -- vencimento previsto (D-30) na execucao
  reference text,                                  -- referencia externa da remessa (TED/wire/swift)
  proof_storage_path text,                         -- comprovante no bucket privado documentos-fornecedor
  proof_filename text,
  notes text,
  paid_at timestamptz not null default now(),
  paid_by text,                                    -- usuario admin que executou
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists idx_supplier_payout_supplier on supplier_payout(supplier_id, paid_at desc);
-- UNICO: uma remessa por caso. Guarda de banco contra dupla marcacao de
-- pagamento (o check-then-insert da aplicacao nao basta sob concorrencia).
create unique index if not exists idx_supplier_payout_contrato on supplier_payout(tenant_id, contrato_id);
alter table if exists supplier_payout enable row level security;

-- ============================================================================
-- Conferencia automatica de fatura (doc 05 secao 1/2). Aplicar no SQL Editor.
-- ============================================================================
-- A escola sobe a fatura (documentos.tipo_documento = 'invoice_escola'). A IA
-- extrai os campos e o veredito cruza contra a PREVISAO do caso (bruto do
-- contrato / moeda / estudante). Uma linha por contrato (a fatura vigente); um
-- novo upload re-confere (upsert por contrato_id). Nao move dinheiro — so
-- sinaliza a fila de contas a pagar (verde/amarelo/sem fatura).
create table if not exists fatura_conferencia (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  contrato_id uuid not null references contratos(id) on delete cascade,
  documento_id uuid references documentos(id) on delete set null,
  extracted jsonb not null default '{}'::jsonb,      -- fatura extraida (normalizada)
  valor_fatura numeric(14,2),                        -- bruto extraido da fatura
  currency char(3),
  -- 'indeterminado' = fatura extraida mas faltou comparador essencial (valor do
  -- contrato, moeda ou nome) — trava a fila como amarelo, nunca vira "conferida".
  status text not null default 'pendente'
    check (status in ('pendente','conferida','divergente','indeterminado','sem_fatura','erro')),
  divergencias jsonb not null default '[]'::jsonb,   -- lista de {campo, fatura, esperado, severidade}
  extract_status text,                               -- ok | sem_ia | erro | sem_pdf
  conferido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (tenant_id, contrato_id)
);
create index if not exists idx_fatura_conferencia_tenant_status on fatura_conferencia(tenant_id, status);
alter table if exists fatura_conferencia enable row level security;

-- Conferencia de fatura: DUAS faturas por caso (gross e net). A escola sobe a
-- gross (invoice_escola) e a net (invoice_escola_net); a comissao sai de
-- gross - net e o NET e o valor a remeter. Aplicar no SQL Editor de prod.
alter table if exists fatura_conferencia add column if not exists valor_gross numeric(14,2);
alter table if exists fatura_conferencia add column if not exists valor_net numeric(14,2);
alter table if exists fatura_conferencia add column if not exists commission numeric(14,2);
alter table if exists fatura_conferencia add column if not exists documento_net_id uuid references documentos(id) on delete set null;

-- ============================================================================
-- Materiais do fornecedor (doc 06 secao 3.3). Biblioteca que a escola mantem
-- sozinha (brochura, fotos, video-link, apresentacao, midia kit, logotipo,
-- termos). Cada material e um ARQUIVO (bucket privado documentos-fornecedor,
-- prefixo materiais/) OU um LINK (video YouTube/Vimeo etc.). Permissao de uso:
-- 'interno' (so o representante) vs 'cliente' (pode ser exposto ao cliente
-- final). Escopo por supplier. Aplicar no SQL Editor de prod.
create table if not exists material (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  tipo text not null check (tipo in ('brochura','price_list','promocao','calendario','foto','video','apresentacao','midia_kit','logotipo','termos','outro')),
  titulo text not null,
  idioma char(2) not null default 'en' check (idioma in ('en','pt','es')),
  programa text,                 -- programa relacionado (texto livre, opcional)
  validade date,                 -- validade/expiracao (opcional; vencido sai de circulacao na Fatia 2)
  permissao text not null default 'interno' check (permissao in ('interno','cliente')),
  -- ARQUIVO ou LINK (ao menos um; o codigo garante exatamente um).
  storage_path text,
  nome_arquivo text,
  mime text,
  link_url text,
  created_by text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  -- XOR: exatamente um de arquivo/link (nao "ao menos um") — o codigo ja garante,
  -- mas a constraint fecha a porta para qualquer writer futuro.
  constraint material_arquivo_ou_link check ((storage_path is not null) <> (link_url is not null))
);
create index if not exists idx_material_supplier on material(supplier_id, archived_at);
create index if not exists idx_material_tenant_perm on material(tenant_id, permissao, archived_at);
alter table if exists material enable row level security;

-- APROVAÇÃO de material (F2 Fornecedores; migracao-material-aprovacao.sql, aplicada
-- em prod 16/09/2026): fornecedor sobe -> 'pendente' -> admin publica/recusa; admin
-- sobe -> 'aprovado'. Só 'aprovado' alcança cliente/cotação. Default 'aprovado'
-- mantém os materiais pré-existentes publicados.
alter table if exists material add column if not exists status text not null default 'aprovado'
  check (status in ('pendente','aprovado','rejeitado'));
alter table if exists material add column if not exists submitted_by text;
alter table if exists material add column if not exists aprovado_por text;
alter table if exists material add column if not exists aprovado_em timestamptz;
alter table if exists material add column if not exists rejeitado_por text;
alter table if exists material add column if not exists rejeitado_em timestamptz;
alter table if exists material add column if not exists motivo_rejeicao text;
create index if not exists idx_material_tenant_status on material(tenant_id, status, archived_at);
-- Teto do motivo da recusa (a rota limita a 1000; a constraint fecha para writers futuros).
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'material_motivo_rejeicao_len') then
    alter table material add constraint material_motivo_rejeicao_len
      check (motivo_rejeicao is null or length(motivo_rejeicao) <= 1000);
  end if;
end $$;

-- F3.1: LEITURA por IA (migracao-material-leitura-ia.sql, aplicada em prod 16/09/2026).
-- material.leitura_status: nao_aplicavel (tipo nao legivel) | pendente (na fila) | lendo
-- (claim) | lida (proposta gerada) | sem_ia | erro | precisa_campus | nao_suportado (so PDF).
-- price_submission.source_material_id liga a proposta ao material que a gerou.
alter table if exists material add column if not exists leitura_status text not null default 'nao_aplicavel'
  check (leitura_status in ('nao_aplicavel','pendente','lendo','lida','sem_ia','erro','precisa_campus','nao_suportado'));
alter table if exists material add column if not exists leitura_em timestamptz;
alter table if exists material add column if not exists leitura_erro text;
alter table if exists material add column if not exists leitura_tentativas int not null default 0;
create index if not exists idx_material_leitura on material(tenant_id, leitura_status) where archived_at is null;
alter table if exists price_submission add column if not exists source_material_id uuid references material(id) on delete set null;
create index if not exists idx_price_submission_source_material on price_submission(source_material_id);
-- F3.2: brochura -> proposta de CONTEUDO (migracao-material-leitura-brochura.sql, prod 16/09/2026).
alter table if exists content_submission add column if not exists source_material_id uuid references material(id) on delete set null;
alter table if exists campus_content_submission add column if not exists source_material_id uuid references material(id) on delete set null;
create index if not exists idx_content_submission_source_material on content_submission(source_material_id);
create index if not exists idx_campus_content_submission_source_material on campus_content_submission(source_material_id);

-- ============================================================================
-- Dados bancarios do fornecedor, para o REPASSE (contas-a-pagar). Ate aqui o
-- repasse era 100% manual: o admin transferia pelo proprio banco/gateway e so
-- REGISTRAVA depois (supplier_payout.reference e texto livre) — nenhuma conta
-- vinculada em lugar nenhum. Isto e dinheiro de destino: uma conta errada e
-- fraude/prejuizo real, entao NENHUMA proposta do fornecedor vira "a conta
-- usada no repasse" sem confirmacao humana do admin. Fluxo: o fornecedor
-- PROPOE (pending_admin) -> o admin CONFIRMA (vira a conta vigente; a
-- confirmada anterior vira superseded, nunca apagada) ou REJEITA (com motivo).
-- Suporta tanto IBAN/SWIFT (escolas fora do Brasil) quanto conta+agencia (BR)
-- e Pix — todos os campos de conta sao opcionais individualmente, mas exige-se
-- ao menos UM identificador completo (constraint abaixo). Aplicar tambem no
-- SQL Editor de prod.
create table if not exists supplier_bank_account (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  supplier_id uuid not null references supplier(id) on delete cascade,
  status text not null default 'pending_admin'
    check (status in ('pending_admin','confirmed','rejected','superseded')),
  account_holder_name text not null,
  bank_name text,
  country_code char(2),
  currency char(3),
  iban text,
  swift_bic text,
  account_number text,
  routing_code text,             -- agencia/routing number (nome generico, multi-pais)
  pix_key text,
  proposed_by text not null,     -- e-mail do supplier_user que propos
  reviewed_by text,              -- admin que confirmou/rejeitou
  reviewed_at timestamptz,
  rejection_reason text,
  notes text,                    -- observacao livre do fornecedor
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  -- Exige AO MENOS UM identificador de conta utilizavel: IBAN, OU conta+algum
  -- roteamento (agencia/routing), OU chave Pix. O formulario pode pedir so os
  -- campos relevantes pro pais da escola; o schema aceita qualquer combinacao.
  constraint chk_supplier_bank_account_identificador check (
    (iban is not null and length(trim(iban)) > 0)
    or (pix_key is not null and length(trim(pix_key)) > 0)
    or (
      account_number is not null and length(trim(account_number)) > 0
      and routing_code is not null and length(trim(routing_code)) > 0
    )
  ),
  constraint chk_supplier_bank_account_motivo_len check (rejection_reason is null or length(rejection_reason) <= 1000),
  constraint chk_supplier_bank_account_notes_len check (notes is null or length(notes) <= 1000)
);
create index if not exists idx_supplier_bank_account_supplier_status on supplier_bank_account(tenant_id, supplier_id, status);
-- Guarda de banco: no maximo UMA conta 'confirmed' por fornecedor (a vigente).
-- A funcao confirmar_conta_bancaria_fornecedor abaixo ja rebaixa a anterior
-- para 'superseded' antes de confirmar a nova, mas o indice fecha a porta
-- para qualquer escrita futura que tente contornar a funcao.
create unique index if not exists uq_supplier_bank_account_confirmed
  on supplier_bank_account(supplier_id) where status = 'confirmed';
alter table if exists supplier_bank_account enable row level security;

-- Confirmacao ATOMICA de uma proposta de conta bancaria do fornecedor: rebaixa
-- a conta 'confirmed' atual (se houver) para 'superseded' e promove a proposta
-- 'pending_admin' para 'confirmed', sob advisory lock por fornecedor (mesmo
-- padrao de substituir_elegibilidade). Nunca deixa duas linhas 'confirmed'
-- simultaneas sob concorrencia (o indice unico acima e o cinto de seguranca).
-- Retorna false se o id nao existir no tenant ou nao estiver mais pending_admin
-- (outro admin ja decidiu) — o chamador nao audita nesse caso.
create or replace function confirmar_conta_bancaria_fornecedor(
  p_tenant_id uuid,
  p_id uuid,
  p_reviewed_by text
) returns boolean
language plpgsql
as $confbank$
declare
  v_supplier_id uuid;
  v_status text;
begin
  select supplier_id, status into v_supplier_id, v_status
    from supplier_bank_account
   where id = p_id and tenant_id = p_tenant_id
   for update;

  if v_supplier_id is null or v_status is distinct from 'pending_admin' then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_supplier_id::text, 1));

  update supplier_bank_account
     set status = 'superseded', updated_at = now()
   where tenant_id = p_tenant_id and supplier_id = v_supplier_id and status = 'confirmed';

  update supplier_bank_account
     set status = 'confirmed', reviewed_by = p_reviewed_by, reviewed_at = now(), updated_at = now()
   where id = p_id and tenant_id = p_tenant_id and status = 'pending_admin';

  return true;
end;
$confbank$;

-- Substituicao ATOMICA das regras de elegibilidade de um produto (compliance-
-- sensivel: is_blocking impede a emissao da cotacao). delete+insert numa unica
-- transacao, sob advisory lock por produto — sem fail-open em falha parcial nem
-- corrida com a emissao. Chamada por src/lib/elegibilidade-admin-service.ts.
create or replace function substituir_elegibilidade(
  p_tenant_id uuid,
  p_product_id uuid,
  p_regras jsonb
) returns int
language plpgsql
as $subelig$
declare
  v_total int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_product_id::text, 0));

  delete from eligibility_rule
   where tenant_id = p_tenant_id and product_id = p_product_id;

  insert into eligibility_rule (tenant_id, product_id, group_index, attribute, operator, value, is_blocking)
  select p_tenant_id,
         p_product_id,
         coalesce((r->>'group_index')::int, 0),
         r->>'attribute',
         r->>'operator',
         r->'value',
         coalesce((r->>'is_blocking')::boolean, false)
    from jsonb_array_elements(coalesce(p_regras, '[]'::jsonb)) as r;

  get diagnostics v_total = row_count;
  return v_total;
end;
$subelig$;

-- Substituicao ATOMICA do conjunto de parcelas de um contrato (delete + update +
-- insert numa transacao, sob advisory lock por contrato). Reforca a invariante de
-- dinheiro SOB O LOCK: parcela TRAVADA (status 'pago' OU qr_code_url != null) e
-- imutavel e obrigatoria — nunca e atualizada nem removida, mesmo que o corpo
-- tente (fecha a janela de corrida com o webhook de pagamento). p_parcelas e um
-- array jsonb {id?, numero, descricao, valor, vencimento}; itens com id sao
-- existentes (pass-through se travados), sem id sao novos. Retorna o total apos o
-- replace. A validacao de negocio (soma == total, regra dos 30 dias) fica no
-- servico (parcelas-edit); aqui garantimos atomicidade + protecao das travadas.
create or replace function substituir_parcelas(
  p_contrato_id uuid,
  p_parcelas jsonb
) returns int
language plpgsql
as $subparc$
declare
  v_input_ids uuid[];
  v_travada_faltando int;
  v_total int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contrato_id::text, 0));

  -- ids das parcelas existentes que o corpo mantem no plano.
  select coalesce(array_agg((p->>'id')::uuid), '{}')
    into v_input_ids
    from jsonb_array_elements(coalesce(p_parcelas, '[]'::jsonb)) as p
   where p ? 'id' and nullif(p->>'id', '') is not null;

  -- TRAVADA = paga OU Pix gerado OU com ordem MP em voo (external_payment_id,
  -- pagavel por copia-e-cola mesmo sem qr_code_url). Mesma regra de
  -- aplicar_cronograma_parcelas — evita ordem orfa (pagamento que o webhook nao
  -- concilia por a parcela ter sumido/mudado).

  -- FALHA FECHADA: nenhuma travada pode ser removida. Se alguma travada atual
  -- nao esta no corpo, aborta a transacao inteira.
  select count(*) into v_travada_faltando
    from parcelas
   where contrato_id = p_contrato_id
     and (status = 'pago' or qr_code_url is not null or external_payment_id is not null)
     and not (id = any(v_input_ids));
  if v_travada_faltando > 0 then
    raise exception 'parcela_travada_removida' using errcode = 'P0001';
  end if;

  -- 1) Remove as NAO-travadas ausentes do corpo.
  delete from parcelas
   where contrato_id = p_contrato_id
     and not (status = 'pago' or qr_code_url is not null or external_payment_id is not null)
     and not (id = any(v_input_ids));

  -- 2a) Desloca TODAS as parcelas mantidas (INCLUSIVE as travadas) para faixa
  --     negativa temporaria antes de aplicar os numeros finais. O corpo renumera
  --     o cronograma inteiro (1..N); depois de uma parcela paga, uma NAO travada
  --     pode assumir o numero que a travada ainda carrega. Se as travadas nao
  --     forem deslocadas junto, esse cruzamento viola transitoriamente o
  --     unique(contrato_id, numero) e aborta a transacao. Renumerar e SO
  --     ordenacao: nao altera o valor pago, o valor_original nem o vencimento das
  --     travadas. Negativos nao colidem com os finais (positivos).
  update parcelas t set numero = -t.numero - 1
   where t.contrato_id = p_contrato_id;

  -- 2b) Numero final das TRAVADAS: SO a ordenacao. valor/vencimento/descricao
  --     ficam congelados (pass-through) — o que foi pago permanece intacto.
  update parcelas t
     set numero = coalesce((p->>'numero')::int, t.numero)
    from jsonb_array_elements(coalesce(p_parcelas, '[]'::jsonb)) as p
   where t.contrato_id = p_contrato_id
     and t.id = (p->>'id')::uuid
     and (t.status = 'pago' or t.qr_code_url is not null or t.external_payment_id is not null);

  -- 2c) Atualiza as NAO-travadas presentes. valor_original NAO e tocado.
  update parcelas t
     set numero = coalesce((p->>'numero')::int, t.numero),
         descricao = p->>'descricao',
         valor_atual = (p->>'valor')::numeric,
         vencimento = (p->>'vencimento')::date
    from jsonb_array_elements(coalesce(p_parcelas, '[]'::jsonb)) as p
   where t.contrato_id = p_contrato_id
     and t.id = (p->>'id')::uuid
     and not (t.status = 'pago' or t.qr_code_url is not null or t.external_payment_id is not null);

  -- 3) Insere as novas (sem id): valor_original = valor_atual = valor; pendente.
  insert into parcelas (contrato_id, numero, descricao, valor_original, valor_atual, vencimento, status, is_entrada)
  select p_contrato_id,
         (p->>'numero')::int,
         p->>'descricao',
         (p->>'valor')::numeric,
         (p->>'valor')::numeric,
         (p->>'vencimento')::date,
         'pendente',
         false
    from jsonb_array_elements(coalesce(p_parcelas, '[]'::jsonb)) as p
   where not (p ? 'id') or nullif(p->>'id', '') is null;

  select count(*) into v_total from parcelas where contrato_id = p_contrato_id;
  return v_total;
end;
$subparc$;

-- ---------------------------------------------------------------------------
-- Retaguarda (camada detectiva 7-F): achados de inconsistencia persistidos.
-- O detective (src/lib/retaguarda.ts) varre os dados e grava aqui cada achado
-- por `chave` estavel; a reconciliacao abre/reabre/mantem/resolve entre rodadas.
-- Escopado por tenant (tenant_id NOT NULL: o detective roda por deploy-tenant).
-- Toda leitura/escrita em retaguarda_achado DEVE filtrar por tenant_id (feito em
-- retaguarda-service.ts). Esse servico nao entra no guardrail tenant-isolation.
-- test.ts porque tambem le parcelas/pagamentos (escopadas por contrato, nao por
-- tenant_id) — ver a nota nesse teste.
-- Sem FK em contrato_id/entidade: um achado pode citar entidade ja apagada.
create table if not exists retaguarda_achado (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  chave text not null,
  categoria text not null,
  severidade text not null check (severidade in ('alto','medio','baixo')),
  entidade_tipo text not null,
  entidade_id text not null,
  contrato_id uuid,
  resumo text not null,
  status text not null default 'aberto' check (status in ('aberto','resolvido')),
  primeira_vez timestamptz not null default now(),
  ultima_vez timestamptz not null default now(),
  resolvido_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Uma linha por (tenant, chave): re-deteccao ATUALIZA em vez de duplicar.
create unique index if not exists uq_retaguarda_achado_chave
  on retaguarda_achado(tenant_id, chave);
-- Painel de saude: abertos por severidade, do tenant.
create index if not exists idx_retaguarda_achado_status
  on retaguarda_achado(tenant_id, status, severidade);
-- Ack humano da resolução de achados ALTO. Quando um ALTO some da deteccao, o
-- ciclo o marca 'resolvido' com confirmado=FALSE (aguardando confirmacao humana),
-- para que um encobrimento por edicao dos campos observados nao apague a
-- evidencia em silencio (achado da revisao de seguranca F7). MEDIO/BAIXO
-- resolvem confirmados (confirmado=TRUE, default) — self-healing. Um admin
-- confirma (confirmado=TRUE + confirmado_por/em). Reabertura reseta para TRUE.
alter table if exists retaguarda_achado add column if not exists confirmado boolean not null default true;
alter table if exists retaguarda_achado add column if not exists confirmado_por text;
alter table if exists retaguarda_achado add column if not exists confirmado_em timestamptz;
-- Fila de confirmacao: resolvidos ainda nao confirmados, do tenant.
create index if not exists idx_retaguarda_achado_aguardando
  on retaguarda_achado(tenant_id) where status = 'resolvido' and confirmado = false;
alter table if exists retaguarda_achado enable row level security;

-- Isolamento por tenant nas rotas admin (ver supabase/migracao-anexo-iii-tenant.sql).
-- Estas colunas ficam AQUI (fora dos blocos CREATE) de proposito: o guardrail em
-- src/lib/tenant-isolation.test.ts deriva as tabelas "tenant-scoped" dos blocos
-- CREATE que contem `tenant_id` e passa a EXIGIR filtro por tenant em toda query
-- delas. admin_users (consulta por e-mail unico) e contratos (consulta por id /
-- via titular) NAO devem entrar nessa varredura, entao o `tenant_id` e adicionado
-- por ALTER e nao dentro do CREATE.
-- admin_users.tenant_id: NULL = admin GLOBAL (ve todos os tenants).
alter table if exists admin_users add column if not exists tenant_id uuid references tenant(id);
create index if not exists idx_admin_users_tenant on admin_users(tenant_id);
-- contratos.tenant_id: coluna direta (antes derivada de titulares.tenant_id).
-- NULL = tenant legado (EXP Tour). Backfill fica na migracao (nao no schema).
alter table if exists contratos add column if not exists tenant_id uuid references tenant(id);
create index if not exists idx_contratos_tenant on contratos(tenant_id);
-- propostas.tenant_id: escopo comercial da proposta (pre-contrato). NULL ate o
-- backfill/insert gravar o tenant. Fora do CREATE pelo mesmo motivo acima.
alter table if exists propostas add column if not exists tenant_id uuid references tenant(id);
create index if not exists idx_propostas_tenant on propostas(tenant_id);

-- ============================================================================
-- Agente de Vistos (retaguarda §7-F.1): validade de documento vs. exigencia
-- ============================================================================
-- Camada detectiva: um documento (ex.: passaporte) cuja validade nao cobre a
-- exigencia do destino — expira antes de (inicio do programa + buffer de meses).
-- documentos.validade: data de expiracao do documento (nullable; so os que tem).
-- tenant_config.visto_validade_min_meses: buffer minimo por tenant (default de
-- codigo = 6). Aplicar tambem no SQL Editor de producao (ver CLAUDE.md).
alter table if exists documentos add column if not exists validade date;
alter table if exists tenant_config add column if not exists visto_validade_min_meses smallint;

-- ============================================================================
-- Agente de Seguro (retaguarda §7-F.1): cobertura vs. mínimo do destino
-- ============================================================================
-- Valor/moeda de cobertura da apólice (documento seguro_saude) e o mínimo de
-- cobertura por país no config do tenant (jsonb { "<pais>": {valor, moeda} }).
-- Aplicar tambem no SQL Editor de producao (ver CLAUDE.md).
alter table if exists documentos add column if not exists cobertura_valor numeric;
alter table if exists documentos add column if not exists cobertura_moeda text;
alter table if exists tenant_config add column if not exists seguro_cobertura_minima jsonb;

-- ============================================================================
-- Agente de Passagens (retaguarda §7-F.1): datas do bilhete vs. programa
-- ============================================================================
-- Data de ida (embarque) e volta do bilhete, no documento passagem_aerea. A ida
-- deve ser compatível com o início do programa; a volta cobrir o fim (checagem
-- futura). Aplicar tambem no SQL Editor de producao (ver CLAUDE.md).
alter table if exists documentos add column if not exists passagem_data_ida date;
alter table if exists documentos add column if not exists passagem_data_volta date;

-- Passagens (§7-F.1) "compra posterior ao visto": data de COMPRA do bilhete.
-- Compara com a data (created_at) do documento de visto do titular. Aplicar
-- tambem no SQL Editor de producao.
alter table if exists documentos add column if not exists passagem_data_compra date;

-- Data de TÉRMINO do programa (contratos.data_fim). Alimenta as verificações de
-- retaguarda de Seguro (vigência cobrindo o período) e Passagens (volta vs. fim).
-- Preenchida pela equipe no Caso 360. Aplicar tambem no SQL Editor de producao.
alter table if exists contratos add column if not exists data_fim date;

-- ============================================================================
-- Agente de Vistos (retaguarda §7-F.1): requisitos publicados do consulado
-- ============================================================================
-- Checklist de documentos exigidos pelo consulado por país (destino) no config
-- do tenant: jsonb { "<pais>": ["<tipo_documento>", ...] }. O agente sinaliza
-- quando um tipo exigido está ausente no acervo do titular (programa futuro).
-- Aplicar tambem no SQL Editor de producao (ver CLAUDE.md).
alter table if exists tenant_config add column if not exists visto_requisitos_consulado jsonb;

-- ============================================================================
-- Agente de Documentacao (retaguarda §7-F.1): consistencia de identidade
-- ============================================================================
-- Identidade extraida de CADA documento (nome, data de nascimento, passaporte).
-- O agente compara estes campos entre todos os documentos do titular (mais o
-- nome canonico do titular e a data de nascimento do contrato) e sinaliza
-- divergencia. Preenchidos pela ingestao (rota de metadados). PII: nunca vao
-- para log/console nem para o resumo do achado. Aplicar tambem no SQL Editor.
alter table if exists documentos add column if not exists doc_nome text;
alter table if exists documentos add column if not exists doc_data_nascimento date;
alter table if exists documentos add column if not exists doc_passaporte text;

-- ============================================================================
-- Ajuste sazonal de acomodacao (migracao-ajuste-sazonal.sql, prod 19/09/2026)
-- ============================================================================
-- Alta/baixa temporada por semana, uma linha por intervalo; sem ano = recorrente.
-- POSITIVO = suplemento, NEGATIVO = desconto; entra como LINHA SEPARADA na cotacao.
create table if not exists seasonal_adjustment (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  campus_id uuid not null references campus(id) on delete cascade,
  -- Nulo = vale para TODAS as acomodacoes do campus; preenchido = so este produto.
  product_id uuid references product(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('high_season','low_season','other')),
  amount_per_week numeric(14,2) not null,
  currency char(3) not null,
  from_month int not null check (from_month between 1 and 12),
  from_day int not null check (from_day between 1 and 31),
  from_year int check (from_year between 2000 and 2100),
  to_month int not null check (to_month between 1 and 12),
  to_day int not null check (to_day between 1 and 31),
  to_year int check (to_year between 2000 and 2100),
  -- O que a escola publicou, palavra por palavra: auditoria da leitura/carga.
  source_text text,
  -- Faixa de duracao em que o ajuste vale (nulo = sem limite): a GSE cobra 45/sem
  -- ate 7 semanas, 26 de 8 a 23 e 11 acima disso.
  min_weeks int, max_weeks int,
  status text not null default 'active' check (status in ('active','archived')),
  created_at timestamptz not null default now(), updated_at timestamptz, archived_at timestamptz,
  -- Ajuste de zero nao muda nada e so polui a cotacao.
  constraint seasonal_adjustment_valor_nao_zero check (amount_per_week <> 0)
);

create index if not exists idx_seasonal_adjustment_lookup
  on seasonal_adjustment(tenant_id, campus_id, status);
-- A consulta real filtra tenant + campus + status (o campus-wide entra por
-- product_id nulo), e o produto quando especifico.
create index if not exists idx_seasonal_adjustment_produto
  on seasonal_adjustment(tenant_id, product_id, status) where product_id is not null;

alter table if exists seasonal_adjustment enable row level security;

-- ---------------------------------------------------------------------------
-- quote_note — notas POS-EMISSAO da cotacao (aplicado em 20/09/2026)
-- ---------------------------------------------------------------------------
-- `quote.notes_html` (aba "Observacoes" do link) congela na emissao: e parte da
-- proposta enviada e reescreve-la mudaria o que o aluno ja leu. Esta tabela e o
-- caminho para ACRESCENTAR um recado sem reemitir — o link atual continua
-- valendo. Append-only: nunca editar body_html; para retratar, preencher
-- hidden_at (some do portal, o registro fica).
create table if not exists quote_note (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  quote_id uuid not null references quote(id) on delete cascade,
  body_html text not null,             -- HTML montado por textoParaHtmlSimples (escape unico)
  created_at timestamptz not null default now(),
  created_by_user_id uuid,             -- admin_users.id; nulo via segredo de ambiente
  hidden_at timestamptz,
  hidden_by_user_id uuid
);

create index if not exists quote_note_quote_idx
  on quote_note (tenant_id, quote_id, created_at desc);

-- APPEND-ONLY no banco, nao so por convencao: a tabela existe para preservar o
-- que o aluno ja leu. Depois de gravada, so hidden_at/hidden_by_user_id mudam.
create or replace function quote_note_somente_retratacao()
returns trigger language plpgsql as $$
begin
  if new.body_html is distinct from old.body_html
     or new.created_at is distinct from old.created_at
     or new.quote_id is distinct from old.quote_id
     or new.tenant_id is distinct from old.tenant_id
     or new.created_by_user_id is distinct from old.created_by_user_id then
    raise exception 'quote_note e append-only: so hidden_at/hidden_by_user_id podem ser alterados';
  end if;
  return new;
end;
$$;

drop trigger if exists quote_note_append_only on quote_note;
create trigger quote_note_append_only
  before update on quote_note
  for each row execute function quote_note_somente_retratacao();

-- Autorizacao em CODIGO (service role nas rotas): RLS ligado, sem policies.
alter table quote_note enable row level security;

-- ---------------------------------------------------------------------------
-- supplier: redes sociais e favicon (aplicado em 20/09/2026)
-- ---------------------------------------------------------------------------
-- Os dois viram elemento CLICAVEL na proposta publica do estudante: o favicon
-- ao lado do nome da escola, as redes como icones com hyperlink. Ficam no
-- SUPPLIER (e nao no campus) porque a conta e da escola: o Instagram da LSI
-- vale para os 7 campi dela.
--
-- `social` e array [{rede,url}] — array, e nao objeto, para preservar a ordem.
-- A validacao mora em src/lib/redes-sociais.ts e e por REDE: a URL tem de ser
-- do host daquela rede. Sem isso o icone do Instagram poderia levar o estudante
-- para qualquer lugar.
alter table if exists supplier add column if not exists social jsonb;
alter table if exists supplier add column if not exists favicon_url text;
-- O CSP do portal publico restringe `img-src` a *.supabase.co, entao o favicon
-- hospedado no site da escola NAO renderiza. `favicon_url` passa a apontar para a
-- copia no bucket midia-catalogo e a origem fica aqui (procedencia e nova tentativa).
alter table if exists supplier add column if not exists favicon_source_url text;
-- Teto de tentativas, pelo mesmo motivo de campus_media: sem ele uma URL quebrada
-- volta para a fila do cron todo dia, para sempre, batendo no site de terceiro.
alter table if exists supplier add column if not exists favicon_internalize_attempts integer not null default 0;
alter table if exists supplier add column if not exists favicon_internalize_error text;

-- ---------------------------------------------------------------------------
-- Perfil institucional (nivel SUPPLIER, nao campus): apresentacao/contato da
-- escola como um todo, editado DIRETO pelo fornecedor na tela "Sobre a
-- instituicao" (mesmo padrao de decisao da tela "Marca": metadado de
-- apresentacao/contato, sem fluxo de aprovacao). Ficam FORA do alcance do
-- fornecedor os campos de controle interno da EXP Tour sobre o relacionamento
-- comercial (legal_name, internal_notes, relationship_status, is_preferred,
-- verified_at, owner_user_id) — a rota de API so le/grava as colunas abaixo.
alter table if exists supplier add column if not exists about text;
alter table if exists supplier add column if not exists contact_name text;
alter table if exists supplier add column if not exists contact_email text;
alter table if exists supplier add column if not exists contact_phone text;
alter table if exists supplier add column if not exists hq_address text;
alter table if exists supplier add column if not exists hq_city text;
alter table if exists supplier add column if not exists hq_country_code char(2);

-- ============================================================================
-- FAIXA DE PRECO derivada (Diagnostico Forio, item 0.5a) — ver migracao-faixa-preco.sql
-- ============================================================================
-- Faixa de preco DERIVADA do catalogo (item 0.5a do plano do Diagnostico
-- Forio). Alimenta o "escape de preco" do Chat da Forio: quem pede preco antes
-- de fechar destino e duracao recebe p25 / mediana / p75 por destino x semanas,
-- com o que esta incluido. Gravada pelo cron /api/cron/atualizar-faixa-preco
-- (diario, depois do cambio) e lida por GET /api/public/preco/faixa.
--
-- origem = 'derivado' (cron sobrescreve) | 'manual' (admin fixou; o cron NAO
-- toca). Aplicar no SQL Editor do Supabase e refletir em schema.sql.
create table if not exists faixa_preco (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  nivel text not null check (nivel in ('pais','cidade')),
  destino text not null,               -- rotulo do pais (ex.: 'UK') ou cidade (ex.: 'London')
  pais text not null,                  -- rotulo do pais (da cidade, quando nivel = cidade)
  semanas int not null check (semanas > 0),
  moeda char(3) not null,
  p25 numeric(12,2) not null,
  mediana numeric(12,2) not null,
  p75 numeric(12,2) not null,
  p25_brl numeric(12,2),
  mediana_brl numeric(12,2),
  p75_brl numeric(12,2),
  amostra int not null default 0,      -- programas que entraram na conta
  inclui text[] not null default '{}', -- linhas do orcamento presentes (curso, acomodacao, ...)
  origem text not null default 'derivado' check (origem in ('derivado','manual')),
  data_cambio date,                    -- cotacao usada na conversao BRL
  atualizado_em timestamptz not null default now(),
  unique (tenant_id, nivel, destino, semanas)
);
create index if not exists idx_faixa_preco_busca on faixa_preco(tenant_id, nivel, destino, semanas);
alter table if exists faixa_preco enable row level security;

-- Pedido da VITRINE publica (exp-tour.com): reserva paga por Pix (ENTRADA do
-- programa). Ainda NAO e contrato: depois do pagamento a equipe provisiona o
-- titular/contrato pelo fluxo normal. Dinheiro so muda de estado por webhook
-- confirmado do Mercado Pago (aguardando_pagamento -> pago), conferindo o valor.
-- Autorizacao em codigo (RLS ligado, sem policies; so service role). O comprador
-- acompanha pelo link com token aleatorio; so o HASH (sha256) fica aqui.
-- Aplicar no SQL Editor antes de habilitar produtos 'sellable'.
create table if not exists pedido_vitrine (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id),
  token_hash text not null unique,
  status text not null default 'aguardando_pagamento'
    check (status in ('aguardando_pagamento','pago','expirado','cancelado')),
  -- programa (snapshot: o catalogo pode mudar depois)
  produto_id uuid not null,             -- product (package) vendido; sem FK de proposito
  produto_nome text not null,
  moeda text not null,                  -- moeda do programa (ex.: CAD)
  valor_total_moeda numeric(12,2),      -- total do pacote no momento do pedido
  -- conteudo do pedido (cursos|sessao|acomodacao em ordem fixa): reaproveita o Pix num reenvio
  chave_itens text,
  valor_entrada_moeda numeric(12,2) not null,
  cotacao_vet numeric(14,6) not null,   -- BRL por 1 unidade da moeda (congelada)
  valor_cobrado_brl numeric(12,2) not null,
  -- comprador (responsavel financeiro)
  comprador_nome text not null,
  comprador_cpf text not null,
  comprador_email text not null,
  comprador_telefone text not null,
  -- participante (quem viaja)
  participante_nome text not null,
  participante_nascimento date not null,
  participante_mesma_pessoa boolean not null default false,
  participante_menor boolean not null default false,
  responsavel_legal_declarado boolean not null default false,
  -- aceite dos termos (LGPD + contratacao)
  aceite_termos_em timestamptz not null,
  aceite_termos_versao text not null,
  aceite_ip text,
  -- Pix (Mercado Pago)
  external_payment_id text unique,
  pix_copia_e_cola text,
  pix_qr_base64 text,
  pix_expira_em timestamptz,
  paid_at timestamptz,
  titular_id uuid references titulares(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_pedido_vitrine_tenant on pedido_vitrine(tenant_id, status, created_at desc);
create index if not exists idx_pedido_vitrine_cpf on pedido_vitrine(comprador_cpf);
alter table if exists pedido_vitrine enable row level security;
-- Cursos do pedido (um pedido pode ter ate 3 cursos sem sobreposicao de datas).
-- Bancos que ja tinham pedido_vitrine: chave_itens e esta tabela sao criadas por
-- supabase/aplicar-ubc-cursos-on-campus.sql.
alter table if exists pedido_vitrine add column if not exists chave_itens text;
create index if not exists idx_pedido_vitrine_chave on pedido_vitrine(tenant_id, chave_itens);
create table if not exists pedido_vitrine_item (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedido_vitrine(id) on delete cascade,
  tenant_id uuid not null references tenant(id),
  ordem int not null default 0,
  produto_id uuid not null,            -- product (package) do curso; sem FK de proposito
  produto_nome text not null,          -- snapshot do nome
  sessao_codigo text, sessao_rotulo text, sessao_inicio date, sessao_fim date,
  acomodacao text check (acomodacao in ('residencia','sem_residencia')),
  valor_curso_moeda numeric(12,2),
  valor_acomodacao_moeda numeric(12,2),
  created_at timestamptz not null default now(),
  unique (pedido_id, produto_id),
  unique (pedido_id, ordem)
);
create index if not exists idx_pedido_vitrine_item_tenant on pedido_vitrine_item(tenant_id);
create index if not exists idx_pedido_vitrine_item_pedido on pedido_vitrine_item(pedido_id, ordem);
alter table if exists pedido_vitrine_item enable row level security;

-- ---------------------------------------------------------------------------
-- Revisao de seguranca (14/10/2026): funcoes do schema public nao executaveis
-- por anon/authenticated e search_path fixo. Ver migracao-revogar-execute-funcoes-publicas.sql
-- (ja aplicada em producao). Funcoes novas nascem sem EXECUTE publico (default privileges).
-- ---------------------------------------------------------------------------

-- Origem do conteudo (product_content/campus_content.origem): ver migracao-origem-conteudo.sql (ja aplicada em producao).

-- Contas a receber de comissao das escolas (comissao_fatura, comissao_recebimento, tenant_config.fatura_emissor, registrar_recebimento_comissao): ver migracao-contas-a-receber-comissoes.sql (ja aplicada em producao).

-- Comissao por tipo de item e por produto + linhas na fatura (supplier_commission_rule, comissao_fatura_item): ver migracao-comissao-por-item.sql (ja aplicada em producao).

-- Vitrine: conta automatica apos o Pix. Ver supabase/vitrine-conta-automatica.sql
-- (colunas novas e funcao provisionar_pedido_vitrine).
-- Vitrine: conta na area do cliente criada automaticamente apos o Pix.
-- Aplicar no SQL Editor do Supabase (projeto Forio) ANTES de publicar o codigo.
alter table pedido_vitrine add column if not exists total_contrato_moeda numeric(12,2);
alter table pedido_vitrine add column if not exists data_inicio date;
alter table pedido_vitrine add column if not exists quitacao_ate date;
alter table pedido_vitrine add column if not exists spread_aplicado numeric;
alter table pedido_vitrine add column if not exists iof_aplicado numeric;
alter table pedido_vitrine add column if not exists contrato_id uuid references contratos(id) on delete set null;

alter table contratos add column if not exists quitacao_ate date;

-- Cria titular (se preciso), contrato, parcelas e o lancamento da entrada numa
-- unica transacao. Idempotente por pedido. Nunca altera os dados de um titular
-- que ja existe: se o CPF ja e de outra conta (outro e-mail ou tenant), devolve
-- o motivo e a equipe decide.
create or replace function provisionar_pedido_vitrine(p_pedido_id uuid, p_parcelas jsonb)
returns jsonb
language plpgsql
as $$
declare
  p pedido_vitrine%rowtype;
  t titulares%rowtype;
  v_contrato_id uuid;
  v_parcela_id uuid;
  v_item jsonb;
  v_soma numeric;
begin
  select * into p from pedido_vitrine where id = p_pedido_id for update;
  if not found or p.status <> 'pago' then
    return jsonb_build_object('ok', false, 'motivo', 'pedido_nao_pago');
  end if;
  if p.contrato_id is not null then
    return jsonb_build_object('ok', true, 'contrato_id', p.contrato_id, 'novo', false);
  end if;
  if p.total_contrato_moeda is null then
    return jsonb_build_object('ok', false, 'motivo', 'sem_total');
  end if;

  select coalesce(sum((x->>'valor')::numeric), 0) into v_soma from jsonb_array_elements(p_parcelas) x;
  if abs(v_soma - p.total_contrato_moeda) > 0.01
     or exists (select 1 from jsonb_array_elements(p_parcelas) x where (x->>'valor')::numeric <= 0)
     or (select count(*) from jsonb_array_elements(p_parcelas) x
          where (x->>'is_entrada')::boolean and (x->>'valor')::numeric = p.valor_entrada_moeda) <> 1 then
    return jsonb_build_object('ok', false, 'motivo', 'plano_invalido');
  end if;

  insert into titulares (cpf, nome_completo, telefone, email, tenant_id, data_inicio)
  values (p.comprador_cpf, p.comprador_nome, p.comprador_telefone, p.comprador_email, p.tenant_id, p.data_inicio)
  on conflict (cpf) do nothing;
  select * into t from titulares where cpf = p.comprador_cpf;
  -- tenant_id NULL = cliente antigo, que pertence por convencao a EXP Tour.
  if not (coalesce(t.tenant_id = p.tenant_id, false)
          or (t.tenant_id is null and exists (select 1 from tenant where id = p.tenant_id and slug = 'exp-tour')))
     or lower(trim(coalesce(t.email, ''))) <> lower(trim(p.comprador_email))
     or t.anonimizado_em is not null or t.arquivado_em is not null then
    return jsonb_build_object('ok', false, 'motivo', 'cpf_ja_cadastrado');
  end if;

  insert into contratos (titular_id, tenant_id, nome, valor_total, moeda, estudante_nome, data_inicio, quitacao_ate)
  values (t.id, p.tenant_id, p.produto_nome, p.total_contrato_moeda, p.moeda, p.participante_nome, p.data_inicio, p.quitacao_ate)
  returning id into v_contrato_id;

  for v_item in select * from jsonb_array_elements(p_parcelas) loop
    insert into parcelas (contrato_id, numero, descricao, valor_original, valor_atual, vencimento, is_entrada, status)
    values (v_contrato_id, (v_item->>'numero')::int, v_item->>'descricao',
            (v_item->>'valor')::numeric, (v_item->>'valor')::numeric,
            (v_item->>'vencimento')::date, (v_item->>'is_entrada')::boolean, 'pendente')
    returning id into v_parcela_id;
    if (v_item->>'is_entrada')::boolean then
      update parcelas set status = 'pago', paid_at = p.paid_at, external_payment_id = p.external_payment_id,
             cotacao_aplicada = p.cotacao_vet, valor_cobrado_brl = p.valor_cobrado_brl,
             spread_aplicado = p.spread_aplicado, iof_aplicado = p.iof_aplicado
       where id = v_parcela_id;
      insert into pagamentos (parcela_id, contrato_id, external_payment_id, moeda, valor_programa,
                              cotacao_aplicada, valor_brl, pago_em)
      values (v_parcela_id, v_contrato_id, p.external_payment_id, p.moeda, p.valor_entrada_moeda,
              p.cotacao_vet, p.valor_cobrado_brl, coalesce(p.paid_at, now()));
    end if;
  end loop;

  update pedido_vitrine set titular_id = t.id, contrato_id = v_contrato_id, updated_at = now() where id = p.id;

  insert into events (source, event_type, idempotency_key, external_id, payload, status, processed_at)
  values ('vitrine', 'Pedido_Vitrine_Provisionado', 'pedido-vitrine:provisionado:' || p.id::text, p.external_payment_id,
          jsonb_build_object('pedido_id', p.id, 'contrato_id', v_contrato_id, 'titular_id', t.id), 'processado', now())
  on conflict (idempotency_key) do nothing;

  return jsonb_build_object('ok', true, 'contrato_id', v_contrato_id, 'novo', true);
end;
$$;

-- So o servidor (service role) executa: sem isto a funcao ficaria chamavel pela API publica.
revoke all on function provisionar_pedido_vitrine(uuid, jsonb) from public, anon, authenticated;
grant execute on function provisionar_pedido_vitrine(uuid, jsonb) to service_role;


