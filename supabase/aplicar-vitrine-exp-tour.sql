-- ============================================================================
-- APLICAR NO SQL EDITOR — Vitrine exp-tour.com (arquivo unico)
-- ============================================================================
-- Ordem: (1) tenant exp-tour  (2) tabela pedido_vitrine  (3) catalogo dos 3
-- programas  (4) conferencia. Tudo numa transacao: se algo falhar, nada fica.
-- Idempotente: pode rodar de novo sem duplicar.
--
-- ANTES DE RODAR:
--  * Rode primeiro numa BRANCH do Supabase, nao no banco principal.
--  * Confirme que o banco tem as tabelas do portal (tenant, titulares,
--    supplier, campus, product, package, price_template, fee, events...).
--  * Nenhum programa fica `sellable`: a venda online so liga quando voce
--    mudar a visibilidade de cada pacote (veja o fim do arquivo).
-- ============================================================================
begin;

-- (1) Tenant EXP Tour (mesmo id do seed-catalogo.sql; nao duplica se ja existir)
insert into tenant (id, name, slug, default_locale, default_presentment_currency, brand_color)
values ('10000000-0000-0000-0000-000000000002', 'EXP Tour', 'exp-tour', 'pt-BR', 'BRL', '#0f3d3e')
on conflict (slug) do nothing;

-- (2) Tabela de pedidos da vitrine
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

-- (3) Catalogo: UBC Future Global Leaders, FISK Vancouver e Orlando, Malta Easy School
-- ============================================================================
-- CARGA REAL — catalogo EXP Tour (vitrine exp-tour.com): 3 programas
-- ============================================================================
-- Fonte: proposta UBC Future Global Leaders (nov/2026), deck Canva "FISK
-- Vancouver e Orlando 2028" e deck Canva "Grupo Malta - Set 2028 Easy".
--
-- REVISAR ANTES DE RODAR. Nao e seed de demo: grava no tenant `exp-tour`.
-- Rode no SQL Editor do projeto Supabase do portal EXP Tour (ou num branch).
--
-- Idempotente: UUIDs fixos + ON CONFLICT DO NOTHING. Falha se o tenant
-- `exp-tour` nao existir (nao cria tenant).
--
-- Regras desta carga:
--  * Todos os produtos entram `quotable` ou `internal`. NENHUM `sellable`:
--    so vira venda direta quando o Rodrigo aprovar cada programa.
--  * Valores vem dos materiais. Onde o material nao diz, o campo fica nulo.
--  * Preco por pacote fechado = price_basis 'fixed' (valor da faixa = pacote).
--  * Formas de pagamento ficam em product.attributes->'payment_terms' (o
--    catalogo nao tem tabela de plano de pagamento; quote_payment_plan so
--    existe na cotacao).
--  * Sem depoimentos e sem nome de cliente (Mariana, grupo Thyalla).
--
-- PENDENCIAS (conferir com o Rodrigo):
--  [FISK] Confirmado pelo Rodrigo: entrada CAD 800 + CAD 6.600 parcelados no
--         Pix, sem juros, ate 15/12 (assumido 15/12/2027, pois o deck lista
--         parcelas de jan a dez/2027). Total CAD 7.400 por aluno. Conferir o
--         ano do titulo do deck (2028) e a data exata da 1a parcela.
--  [FISK] Passagem aerea: "preco a confirmar" (nao incluida).
--  [MALTA] Entrada de nov/2026 e 1a parcela de dez/2026 ja passaram:
--         payment_terms.needs_reschedule = true. Datas do curso: "setembro
--         de 2028, a confirmar".
--  [UBC]  Grade de cursos 2027 ainda nao fechada pela UBC. O valor da taxa de
--         servico (CAD 700) e da proposta de 3 sessoes; para sessao avulsa
--         o material nao diz.
--  [UBC]  GST de 5% e cobrado sobre valores da UBC e sobre a taxa: nao ha
--         tabela de imposto no catalogo; fica em attributes.payment_terms.
--  [GERAL] O fornecedor VanWest pode ja existir neste tenant com outro id:
--         conferir duplicidade antes de rodar.
-- ============================================================================

-- (begin do seed removido: a transacao e a deste arquivo)

do $$
declare
  t uuid := (select id from tenant where slug = 'exp-tour');
begin
  if t is null then
    raise exception 'Tenant exp-tour nao encontrado: abortando carga.';
  end if;

  -- ------------------------------------------------------------------------
  -- Fornecedores
  -- ------------------------------------------------------------------------
  insert into supplier (id, tenant_id, display_name, legal_name, country_code, website, relationship_status, is_preferred) values
    ('e1000000-0000-0000-0000-000000000001', t, 'University of British Columbia (Extended Learning)', 'The University of British Columbia', 'CA', 'https://extendedlearning.ubc.ca', 'connected', false),
    ('e1000000-0000-0000-0000-000000000002', t, 'VanWest College', null, 'CA', 'https://vanwest.com', 'connected', false),
    ('e1000000-0000-0000-0000-000000000003', t, 'Easy School of Languages', null, 'MT', null, 'connected', false)
  on conflict (id) do nothing;

  -- ------------------------------------------------------------------------
  -- Unidades
  -- ------------------------------------------------------------------------
  insert into campus (id, tenant_id, supplier_id, name, country_code, city, region, address, timezone, base_currency, status) values
    ('e2000000-0000-0000-0000-000000000001', t, 'e1000000-0000-0000-0000-000000000001', 'UBC Vancouver (campus)', 'CA', 'Vancouver', 'BC', null, 'America/Vancouver', 'CAD', 'active'),
    ('e2000000-0000-0000-0000-000000000002', t, 'e1000000-0000-0000-0000-000000000002', 'VanWest College Vancouver', 'CA', 'Vancouver', 'BC', null, 'America/Vancouver', 'CAD', 'active'),
    ('e2000000-0000-0000-0000-000000000003', t, 'e1000000-0000-0000-0000-000000000003', 'Easy School Valletta', 'MT', 'Valletta', null, '21 St Ursula Street, Valletta VLT 1230, Malta', 'Europe/Malta', 'EUR', 'active')
  on conflict (id) do nothing;

  insert into campus_settings (campus_id, units_enabled, default_unit, lesson_minutes) values
    ('e2000000-0000-0000-0000-000000000001', '{unit,week}', 'unit', null),
    ('e2000000-0000-0000-0000-000000000002', '{unit,week}', 'unit', null),
    ('e2000000-0000-0000-0000-000000000003', '{unit,week}', 'unit', 45)
  on conflict (campus_id) do nothing;

  -- ========================================================================
  -- 1) UBC FUTURE GLOBAL LEADERS 2027 (CAD)
  -- ========================================================================
  insert into product (id, tenant_id, campus_id, kind, name, internal_code, visibility, status, default_unit, available_from, available_until, attributes) values
    ('e3000000-0000-0000-0000-000000000101', t, 'e2000000-0000-0000-0000-000000000001', 'program',
     'UBC Future Global Leaders: Sessão 1 (5 a 16 jul 2027)', 'ubc-fgl-2027-s1', 'quotable', 'active', 'unit', '2027-07-05', '2027-07-16',
     '{"idade_min":15,"idade_max":18,"sessao":1,"formato_curso":"curso regular","curso_sugerido":"Introduction to Entrepreneurship and E-Commerce","grade_confirmada":false,"prazo_residencia":"2027-05-21 12:00"}'),
    ('e3000000-0000-0000-0000-000000000102', t, 'e2000000-0000-0000-0000-000000000001', 'program',
     'UBC Future Global Leaders: Sessão 2 (19 a 30 jul 2027)', 'ubc-fgl-2027-s2', 'quotable', 'active', 'unit', '2027-07-19', '2027-07-30',
     '{"idade_min":15,"idade_max":18,"sessao":2,"formato_curso":"mini school","curso_sugerido":"Psychology of Memory and Learning Mini School","grade_confirmada":false,"prazo_residencia":"2027-06-04 12:00"}'),
    ('e3000000-0000-0000-0000-000000000103', t, 'e2000000-0000-0000-0000-000000000001', 'program',
     'UBC Future Global Leaders: Sessão 3 (2 a 13 ago 2027)', 'ubc-fgl-2027-s3', 'quotable', 'active', 'unit', '2027-08-02', '2027-08-13',
     '{"idade_min":15,"idade_max":18,"sessao":3,"formato_curso":"mini school","curso_sugerido":"Urban Studies Mini School: Shaping Future Cities","grade_confirmada":false,"prazo_residencia":"2027-06-18 12:00"}'),
    ('e3000000-0000-0000-0000-000000000111', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation',
     'Residência UBC: Sessão 1', 'ubc-fgl-2027-res1', 'quotable', 'active', 'unit', '2027-07-04', '2027-07-17', '{"sessao":1}'),
    ('e3000000-0000-0000-0000-000000000112', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation',
     'Residência UBC: Sessão 2', 'ubc-fgl-2027-res2', 'quotable', 'active', 'unit', '2027-07-18', '2027-07-31', '{"sessao":2}'),
    ('e3000000-0000-0000-0000-000000000113', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation',
     'Residência UBC: Sessão 3', 'ubc-fgl-2027-res3', 'quotable', 'active', 'unit', '2027-08-01', '2027-08-14', '{"sessao":3}'),
    ('e3000000-0000-0000-0000-000000000121', t, 'e2000000-0000-0000-0000-000000000001', 'package',
     'UBC Future Global Leaders 2027: 3 sessões com residência (6 semanas)', 'ubc-fgl-2027-pkg', 'quotable', 'active', 'unit', '2027-07-04', '2027-08-14',
     jsonb_build_object(
       'idade_min', 15, 'idade_max', 18,
       'payment_terms', jsonb_build_object(
         'origem', 'proposta UBC FGL nov/2026',
         'moeda', 'CAD',
         'gst_pct', 5,
         'gst_incide_sobre', 'valores da UBC e taxa de servico EXP Tour',
         'cronograma', jsonb_build_array(
           jsonb_build_object('quando', 'no aceite', 'o_que', '50% da taxa de servico EXP Tour', 'valor', 350),
           jsonb_build_object('quando', '2027-02-02', 'o_que', '50% restante da taxa de servico e deposito pago a UBC', 'valor', 850, 'detalhe', 'taxa 350 + deposito UBC 500'),
           jsonb_build_object('quando', '2027-05-01', 'o_que', 'saldo integral a UBC (matriculas apos a data sao pagas na hora)')
         )),
       'cancelamento', jsonb_build_array(
         'Residência: reembolso, menos o depósito não reembolsável de CAD 500, se o aviso for até 6 semanas antes do início',
         'Negativa de visto ou motivo médico: reembolso menos CAD 100 de taxa administrativa, com documentação',
         'Curso cancelado pela UBC: reembolso integral'))),
    ('e3000000-0000-0000-0000-000000000122', t, 'e2000000-0000-0000-0000-000000000001', 'other',
     'Residência UBC: transfer, refeições e seguro local (incluídos)', 'ubc-fgl-2027-inc', 'hidden', 'inactive', 'unit', null, null, '{}')
  on conflict (id) do nothing;

  insert into program_detail (product_id, education_type, subject, language, delivery_method, format, lessons_per_week, includes_activities) values
    ('e3000000-0000-0000-0000-000000000101', 'summer_program', 'Negócios e empreendedorismo', 'English', 'in_person', 'group', null, true),
    ('e3000000-0000-0000-0000-000000000102', 'summer_program', 'Neurociência e comportamento', 'English', 'in_person', 'group', null, true),
    ('e3000000-0000-0000-0000-000000000103', 'summer_program', 'Arquitetura e cidades', 'English', 'in_person', 'group', null, true)
  on conflict (product_id) do nothing;

  insert into accommodation_detail (product_id, accommodation_type, room_type, meal_plan, check_in_weekday, check_out_weekday) values
    ('e3000000-0000-0000-0000-000000000111', 'residence', 'private', 'full_board', 0, 6),
    ('e3000000-0000-0000-0000-000000000112', 'residence', 'private', 'full_board', 0, 6),
    ('e3000000-0000-0000-0000-000000000113', 'residence', 'private', 'full_board', 0, 6)
  on conflict (product_id) do nothing;

  insert into other_product_detail (product_id, charge_unit, category) values
    ('e3000000-0000-0000-0000-000000000122', 'once', 'included')
  on conflict (product_id) do nothing;

  insert into package (product_id, valid_from, valid_until, pricing_mode) values
    ('e3000000-0000-0000-0000-000000000121', '2026-11-25', '2027-12-31', 'sum_of_items')
  on conflict (product_id) do nothing;

  insert into package_item (id, package_product_id, item_product_id, quantity, unit, is_optional, sort) values
    ('e3100000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000101', 1, 'unit', false, 0),
    ('e3100000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000111', 1, 'unit', false, 1),
    ('e3100000-0000-0000-0000-000000000003', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000102', 1, 'unit', false, 2),
    ('e3100000-0000-0000-0000-000000000004', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000112', 1, 'unit', false, 3),
    ('e3100000-0000-0000-0000-000000000005', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000103', 1, 'unit', false, 4),
    ('e3100000-0000-0000-0000-000000000006', 'e3000000-0000-0000-0000-000000000121', 'e3000000-0000-0000-0000-000000000113', 1, 'unit', false, 5)
  on conflict (id) do nothing;

  -- Precos UBC (tabela UBC para estudantes internacionais 2027, fonte 25/11/2026)
  insert into price_template (id, tenant_id, campus_id, name, price_basis, duration_type, unit, currency, min_quantity, max_quantity, valid_from, valid_until, status) values
    ('e4000000-0000-0000-0000-000000000001', t, 'e2000000-0000-0000-0000-000000000001', 'UBC FGL 2027: sessão 1, curso regular', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active'),
    ('e4000000-0000-0000-0000-000000000002', t, 'e2000000-0000-0000-0000-000000000001', 'UBC FGL 2027: sessão 2, mini school', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active'),
    ('e4000000-0000-0000-0000-000000000003', t, 'e2000000-0000-0000-0000-000000000001', 'UBC FGL 2027: sessão 3, mini school', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active'),
    ('e4000000-0000-0000-0000-000000000004', t, 'e2000000-0000-0000-0000-000000000001', 'UBC FGL 2027: residência por sessão', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active')
  on conflict (id) do nothing;

  insert into price_tier (id, price_template_id, min_quantity, unit_price, sort) values
    ('e4100000-0000-0000-0000-000000000001', 'e4000000-0000-0000-0000-000000000001', 1, 2700.00, 0),
    ('e4100000-0000-0000-0000-000000000002', 'e4000000-0000-0000-0000-000000000002', 1, 2940.00, 0),
    ('e4100000-0000-0000-0000-000000000003', 'e4000000-0000-0000-0000-000000000003', 1, 2940.00, 0),
    ('e4100000-0000-0000-0000-000000000004', 'e4000000-0000-0000-0000-000000000004', 1, 2730.00, 0)
  on conflict (id) do nothing;

  insert into price_template_product (price_template_id, product_id) values
    ('e4000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000101'),
    ('e4000000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000102'),
    ('e4000000-0000-0000-0000-000000000003', 'e3000000-0000-0000-0000-000000000103'),
    ('e4000000-0000-0000-0000-000000000004', 'e3000000-0000-0000-0000-000000000111'),
    ('e4000000-0000-0000-0000-000000000004', 'e3000000-0000-0000-0000-000000000112'),
    ('e4000000-0000-0000-0000-000000000004', 'e3000000-0000-0000-0000-000000000113')
  on conflict do nothing;

  -- Taxa de servico EXP Tour (proposta de 3 sessoes: CAD 700)
  insert into fee (id, tenant_id, campus_id, name, fee_type, charge_basis, amount, currency, is_refundable, is_mandatory, applies_to_kinds) values
    ('e5000000-0000-0000-0000-000000000001', t, 'e2000000-0000-0000-0000-000000000001', 'Taxa de serviço EXP Tour (vistos, documentos, suporte)', 'service', 'once_per_quote', 700.00, 'CAD', null, true, '{package}')
  on conflict (id) do nothing;
  insert into fee_product (fee_id, product_id) values
    ('e5000000-0000-0000-0000-000000000001', 'e3000000-0000-0000-0000-000000000121')
  on conflict do nothing;

  insert into campus_calendar_entry (id, tenant_id, campus_id, kind, date, label) values
    ('e6000000-0000-0000-0000-000000000001', t, 'e2000000-0000-0000-0000-000000000001', 'course_start', '2027-07-05', 'UBC FGL 2027: início da sessão 1'),
    ('e6000000-0000-0000-0000-000000000002', t, 'e2000000-0000-0000-0000-000000000001', 'course_start', '2027-07-19', 'UBC FGL 2027: início da sessão 2'),
    ('e6000000-0000-0000-0000-000000000003', t, 'e2000000-0000-0000-0000-000000000001', 'course_start', '2027-08-02', 'UBC FGL 2027: início da sessão 3'),
    ('e6000000-0000-0000-0000-000000000004', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation_arrival', '2027-07-04', 'Chegada na residência: sessão 1'),
    ('e6000000-0000-0000-0000-000000000005', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation_arrival', '2027-07-18', 'Chegada na residência: sessão 2'),
    ('e6000000-0000-0000-0000-000000000006', t, 'e2000000-0000-0000-0000-000000000001', 'accommodation_arrival', '2027-08-01', 'Chegada na residência: sessão 3')
  on conflict (id) do nothing;

  -- ========================================================================
  -- 2) FISK VANCOUVER + ORLANDO (grupo, jan/2028) — CAD 7.400 (800 + 6.600)
  -- ========================================================================
  insert into product (id, tenant_id, campus_id, kind, name, internal_code, visibility, status, default_unit, available_from, available_until, attributes) values
    ('e3000000-0000-0000-0000-000000000201', t, 'e2000000-0000-0000-0000-000000000002', 'package',
     'FISK Vancouver e Orlando: grupo, janeiro de 2028', 'fisk-van-orl-2028', 'quotable', 'active', 'unit', '2028-01-01', '2028-01-31',
     jsonb_build_object(
       'idade_min', 13,
       'grupo', true,
       'origem_porto_alegre', 'passagem aerea nao incluida: preco a confirmar',
       'payment_terms', jsonb_build_object(
         'origem', 'deck Canva FISK + confirmacao do Rodrigo',
         'moeda', 'CAD',
         'total', 7400,
         'entrada', jsonb_build_object('valor', 800, 'equivalente_brl', 3200, 'composicao', 'taxa de inscricao 200 + 1a parcela 600 (deck)'),
         'saldo', jsonb_build_object('valor', 6600, 'metodo', 'pix', 'juros', false, 'parcelas_ate', '2027-12-15', 'referencia_deck', '12 parcelas de CAD 550 (R$ 2.200), jan a dez/2027'),
         'cambio', 'câmbio do dia do pagamento de cada parcela (ref. Confidence Câmbio)',
         'aereo', 'parcelamento no cartão de crédito, valor a confirmar',
         'conferir', 'titulo do deck diz 2028; data exata da 1a parcela')))
  on conflict (id) do nothing;

  insert into package (product_id, valid_from, valid_until, pricing_mode) values
    ('e3000000-0000-0000-0000-000000000201', '2026-11-25', null, 'fixed_price')
  on conflict (product_id) do nothing;

  insert into price_template (id, tenant_id, campus_id, name, price_basis, duration_type, unit, currency, min_quantity, max_quantity, valid_from, valid_until, status) values
    ('e4000000-0000-0000-0000-000000000005', t, 'e2000000-0000-0000-0000-000000000002', 'FISK Vancouver e Orlando jan/2028: parte terrestre por aluno', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', null, 'active')
  on conflict (id) do nothing;
  insert into price_tier (id, price_template_id, min_quantity, unit_price, sort) values
    ('e4100000-0000-0000-0000-000000000005', 'e4000000-0000-0000-0000-000000000005', 1, 7400.00, 0)
  on conflict (id) do nothing;
  insert into price_template_product (price_template_id, product_id) values
    ('e4000000-0000-0000-0000-000000000005', 'e3000000-0000-0000-0000-000000000201')
  on conflict do nothing;

  -- ========================================================================
  -- 3) MALTA — EASY SCHOOL OF LANGUAGES (grupo, set/2028) — EUR
  -- ========================================================================
  insert into product (id, tenant_id, campus_id, kind, name, internal_code, visibility, status, default_unit, min_duration, max_duration, attributes) values
    ('e3000000-0000-0000-0000-000000000301', t, 'e2000000-0000-0000-0000-000000000003', 'program',
     'General English: 20 aulas por semana (Easy, Valletta)', 'easy-mt-general', 'quotable', 'active', 'week', 1, null,
     '{"nivel_min":"A1","nivel_max":"C1","aula_minutos":45,"turma_max":12}'),
    ('e3000000-0000-0000-0000-000000000311', t, 'e2000000-0000-0000-0000-000000000003', 'accommodation',
     'Apartamento compartilhado, self-catering (Valletta)', 'easy-mt-apto', 'quotable', 'active', 'week', null, null,
     '{"check_in":"a partir das 15h","check_out":"ate as 10h","caucao_eur":100,"caucao_reembolsavel":true,"caucao_paga":"na recepcao, no primeiro dia"}'),
    ('e3000000-0000-0000-0000-000000000321', t, 'e2000000-0000-0000-0000-000000000003', 'package',
     'Grupo Malta: 2 semanas de inglês com acomodação e traslado (set/2028)', 'easy-mt-grupo-set2028', 'quotable', 'active', 'unit', null, null,
     jsonb_build_object(
       'grupo', true,
       'grupo_tamanho', 15,
       'professor_lider', 'curso e acomodação gratuitos em grupos de 10 ou mais pagantes; paga traslado e eco tax',
       'datas', 'setembro de 2028, a confirmar; cursos começam às segundas-feiras',
       'reservas_ate', '2027-12-21',
       'payment_terms', jsonb_build_object(
         'origem', 'deck Canva Grupo Malta set/2028',
         'moeda', 'EUR',
         'metodo_saldo', 'pix',
         'entrada', jsonb_build_object('valor', 100, 'quando', '2026-11'),
         'parcelas', jsonb_build_object('quantidade', 21, 'valor', 49, 'ultima', 52, 'inicio', '2026-12', 'fim', '2028-08'),
         'saldo_apos_entrada', 1032,
         'cambio_projetado', 6.0709,
         'cambio_nota', 'Pix pago em reais pelo euro de cada data de pagamento; o valor em reais varia a cada parcela',
         'needs_reschedule', true,
         'needs_reschedule_nota', 'entrada de nov/2026 e 1a parcela de dez/2026 ja passaram em 05/12/2026')))
  on conflict (id) do nothing;

  insert into program_detail (product_id, education_type, subject, language, delivery_method, format, lessons_per_week, hours_per_week, includes_activities) values
    ('e3000000-0000-0000-0000-000000000301', 'language', 'General English', 'English', 'in_person', 'group', 20, 15.00, false)
  on conflict (product_id) do nothing;

  insert into accommodation_detail (product_id, accommodation_type, meal_plan) values
    ('e3000000-0000-0000-0000-000000000311', 'shared_apartment', 'self_catering')
  on conflict (product_id) do nothing;

  insert into package (product_id, valid_from, valid_until, pricing_mode) values
    ('e3000000-0000-0000-0000-000000000321', '2026-11-25', '2027-12-21', 'fixed_price')
  on conflict (product_id) do nothing;

  insert into package_item (id, package_product_id, item_product_id, quantity, unit, is_optional, sort) values
    ('e3100000-0000-0000-0000-000000000011', 'e3000000-0000-0000-0000-000000000321', 'e3000000-0000-0000-0000-000000000301', 2, 'week', false, 0),
    ('e3100000-0000-0000-0000-000000000012', 'e3000000-0000-0000-0000-000000000321', 'e3000000-0000-0000-0000-000000000311', 2, 'week', false, 1)
  on conflict (id) do nothing;

  insert into price_template (id, tenant_id, campus_id, name, price_basis, duration_type, unit, currency, min_quantity, max_quantity, valid_from, valid_until, status) values
    ('e4000000-0000-0000-0000-000000000006', t, 'e2000000-0000-0000-0000-000000000003', 'Grupo Malta set/2028: pacote por pessoa (2 semanas)', 'fixed', 'fixed_sessions', 'unit', 'EUR', 1, 1, '2026-11-25', '2027-12-21', 'active')
  on conflict (id) do nothing;
  insert into price_tier (id, price_template_id, min_quantity, unit_price, sort) values
    ('e4100000-0000-0000-0000-000000000006', 'e4000000-0000-0000-0000-000000000006', 1, 1132.00, 0)
  on conflict (id) do nothing;
  insert into price_template_product (price_template_id, product_id) values
    ('e4000000-0000-0000-0000-000000000006', 'e3000000-0000-0000-0000-000000000321')
  on conflict do nothing;

  -- Taxas opcionais de Malta (nao entram no total de EUR 1.132)
  insert into fee (id, tenant_id, campus_id, name, fee_type, charge_basis, amount, currency, is_refundable, is_mandatory, applies_to_kinds, valid_from, valid_until) values
    ('e5000000-0000-0000-0000-000000000002', t, 'e2000000-0000-0000-0000-000000000003', 'Alta temporada (por pessoa, por semana; não vale para setembro)', 'custom', 'per_unit', 74.00, 'EUR', null, false, '{package}', '2028-07-04', '2028-08-28'),
    ('e5000000-0000-0000-0000-000000000003', t, 'e2000000-0000-0000-0000-000000000003', 'Material didático (opcional)', 'material', 'once_per_item', 61.00, 'EUR', null, false, '{package}', null, null)
  on conflict (id) do nothing;
  insert into fee_product (fee_id, product_id) values
    ('e5000000-0000-0000-0000-000000000002', 'e3000000-0000-0000-0000-000000000321'),
    ('e5000000-0000-0000-0000-000000000003', 'e3000000-0000-0000-0000-000000000321')
  on conflict do nothing;

  -- ========================================================================
  -- Conteudo (pt-BR). Sem depoimentos, sem nome de cliente.
  -- ========================================================================
  insert into product_content (product_id, locale, description_html, highlights, inclusions, exclusions) values
    ('e3000000-0000-0000-0000-000000000121', 'pt-BR',
     '<p>O Future Global Leaders é o programa de verão da University of British Columbia para estudantes de 15 a 18 anos. Aulas de nível de primeiro ano universitário, com professores da UBC, sem provas, e vida completa no campus. São três sessões de 2 semanas, uma área de interesse por sessão. A grade de cursos de 2027 ainda está sendo finalizada pela UBC; as vagas são confirmadas na abertura das matrículas (2 de fevereiro de 2027).</p>',
     '["15 a 18 anos, alunos do mundo todo","2 semanas por sessão, 3 sessões no verão","Nível universitário, sem provas","Aulas das 9h às 12h; workshops de preparação para a universidade à tarde"]',
     '["Curso de cada sessão","Residência no campus (quarto individual) em cada sessão","3 refeições por dia, de segunda a domingo","Transfer do aeroporto na chegada e na saída","Seguro-saúde local para estudantes internacionais","Monitores de vida estudantil 24 horas","Cartão de recreação UBC (piscina e esportes)","Atividades noturnas e de fim de semana","Suporte EXP Tour: aplicação, visto, passagem, carta de custódia e acompanhamento"]',
     '["Custodianship (responsável legal no Canadá), se exigido","Passagem aérea (cotamos e emitimos)","Taxas consulares do visto e biometria","Seguro-viagem complementar","Lanches, compras e despesas pessoais","Passeios de fim de semana com custo","GST de 5% sobre os valores da UBC e sobre a taxa de serviço EXP Tour"]'),
    ('e3000000-0000-0000-0000-000000000101', 'pt-BR',
     '<p>Sessão 1, de 5 a 16 de julho de 2027. Curso regular. Sugestão: Introduction to Entrepreneurship and E-Commerce (negócios e empreendedorismo). Curso a confirmar pela UBC.</p>', null, null, null),
    ('e3000000-0000-0000-0000-000000000102', 'pt-BR',
     '<p>Sessão 2, de 19 a 30 de julho de 2027. Mini school (aulas de manhã e tarde). Sugestão: Psychology of Memory and Learning Mini School (neurociência e comportamento). Curso a confirmar pela UBC.</p>', null, null, null),
    ('e3000000-0000-0000-0000-000000000103', 'pt-BR',
     '<p>Sessão 3, de 2 a 13 de agosto de 2027. Mini school (aulas de manhã e tarde). Sugestão: Urban Studies Mini School: Shaping Future Cities (arquitetura e cidades). Curso a confirmar pela UBC.</p>', null, null, null),
    ('e3000000-0000-0000-0000-000000000111', 'pt-BR',
     '<p>Quarto individual mobiliado em residência do campus, com 3 refeições por dia, transfer e seguro-saúde local. A residência é contratada por sessão: chegada no domingo anterior e saída no sábado após o término.</p>', null, null, null),
    ('e3000000-0000-0000-0000-000000000201', 'pt-BR',
     '<p>Grupo FISK, a partir de 13 anos: 3 semanas de inglês intensivo na VanWest College (25 aulas por semana), com acomodação homestay em Vancouver, e uma etapa em Orlando com ingressos dos parques. Líder brasileiro durante toda a viagem.</p>',
     '["13+ anos","3 semanas de inglês intensivo, 25 aulas por semana","Excursões a Grouse Mountain e Whistler","Orlando: Universal Studios Florida, Islands of Adventure, Disney Magic Kingdom e Universal Epic Universe","Líder brasileiro durante toda a viagem"]',
     '["Curso de inglês de 3 semanas, com materiais, matrícula e certificado","Homestay credenciado com café da manhã e jantar, suporte 24 horas","Traslados de chegada e saída em Vancouver e Compass Card","Atividades diárias após as aulas e duas excursões de fim de semana","Orlando: hotel em quartos quádruplos, com café da manhã, ingressos dos 4 parques e transporte para parques e outlet","Camiseta e moletom, carta de custódia e seguro saúde"]',
     '["Passagem aérea (preço a confirmar)","Passaporte e visto americano B1/B2","eTA (Canadá)","Almoços em Vancouver (cerca de CAD 16 por dia)","Dinheiro de bolso: sugestão CAD 250 a 350 por semana e US$ 300 a 500 em Orlando"]'),
    ('e3000000-0000-0000-0000-000000000321', 'pt-BR',
     '<p>Grupo de 15 participantes na Easy School of Languages, em Valletta, Malta, em setembro de 2028 (datas a confirmar). A escola funciona em um prédio histórico restaurado no centro de Valletta, com turmas de no máximo 12 alunos, e é acreditada pela FELTOM e pela IALC.</p>',
     '["2 semanas de General English, 20 aulas por semana","Escola no centro de Valletta, com vista para o Grand Harbour","Turmas de no máximo 12 alunos","Níveis A1 a C1, com teste de nivelamento online antes da chegada"]',
     '["2 semanas de General English, 20 aulas por semana","Teste de nivelamento e certificado de conclusão (80% de presença)","Taxa de matrícula, welcome pack e student card","2 semanas em quarto compartilhado, apartamento self-catering, com eco tax","Água, eletricidade, limpeza semanal, roupa de cama e toalhas, lavanderia e Wi-Fi","Traslado de grupo"]',
     '["Passagem aérea e seguro viagem","Autorização de viagem ou taxas de entrada, quando exigidas","Refeições (apartamento self-catering)","Material didático opcional (EUR 61 por aluno)","Atividades e excursões do programa social","Despesas pessoais e transporte local","Alta temporada: EUR 74 por pessoa por semana, de 4 de julho a 28 de agosto de 2028 (não se aplica a setembro)","Caução de EUR 100 por pessoa, reembolsável, paga na recepção no primeiro dia"]')
  on conflict (product_id, locale) do nothing;
end
$$;

-- (commit do seed removido: o commit esta no fim deste arquivo)

-- Conferencia (rodar depois):
-- select p.internal_code, p.kind, p.visibility, p.status, t.currency, tr.unit_price
--   from product p
--   left join price_template_product ptp on ptp.product_id = p.id
--   left join price_template t on t.id = ptp.price_template_id
--   left join price_tier tr on tr.price_template_id = t.id
--  where p.tenant_id = (select id from tenant where slug='exp-tour')
--    and p.internal_code ~ '^(ubc-fgl-2027|fisk-van-orl|easy-mt)'
--  order by p.internal_code;
-- Totais esperados UBC: cursos 8.580 + residencia 8.190 = 16.770; com taxa 700 = 17.470 CAD (sem GST).

-- (4) Conferencia: deve listar 3 pacotes com preco e entrada
select p.internal_code as slug, p.name, p.visibility, p.status,
       p.attributes->'payment_terms'->>'moeda' as moeda,
       coalesce(p.attributes->'payment_terms'->'entrada'->>'valor',
                p.attributes->'payment_terms'->'cronograma'->0->>'valor') as entrada
from product p join tenant t on t.id = p.tenant_id
where t.slug = 'exp-tour' and p.kind = 'package' order by p.internal_code;

commit;

-- ============================================================================
-- DEPOIS (rodar SEPARADO, so quando aprovar cada programa para venda online):
--   update product set visibility = 'sellable'
--   where internal_code = 'fisk-van-orl-2028'
--     and tenant_id = (select id from tenant where slug = 'exp-tour');
-- Tambem e preciso ter cotacao do dia em cotacoes_cambio para CAD e EUR.
-- ============================================================================
