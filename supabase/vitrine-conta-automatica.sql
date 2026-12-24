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


-- UBC FGL 2027: taxa de servico total de CAD 700 (350 na entrada), GST incluido no
-- total, parcelas mensais quitando ate 1o de maio de 2027.
update product
   set attributes = jsonb_set(attributes, '{payment_terms}', (attributes->'payment_terms')
         || '{"taxa_servico_total": 700, "quitacao_ate": "2027-05-01", "parcelamento_mensal": true}'::jsonb)
 where internal_code like 'ubc-fgl-2027-%' and attributes ? 'payment_terms';
