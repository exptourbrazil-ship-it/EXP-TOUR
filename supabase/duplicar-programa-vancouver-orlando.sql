-- Segundo card do grupo Vancouver e Orlando (jan/2028), sem a marca FISK, para
-- vender tambem a quem nao e aluno FISK. Copia o programa atual (que NAO muda de
-- nome) e deixa os dois com total CAD 7.400 (200 de inscricao + 7.200).
-- Rodar no SQL Editor do projeto Supabase do portal. Pode rodar mais de uma vez.
begin;

do $$
declare
  t      uuid := (select id from tenant where slug = 'exp-tour');
  origem product%rowtype;
  novo   uuid := 'e3000000-0000-0000-0000-000000000202';
  tpl    uuid;
begin
  select * into origem from product where tenant_id = t and internal_code = 'fisk-van-orl-2028';
  if not found then raise exception 'Programa de origem nao encontrado: nada foi alterado.'; end if;

  -- Plano confirmado pelo Rodrigo em 23/12/2026: 200 + 12 x 600 = CAD 7.400.
  update product set updated_at = now(), attributes =
    jsonb_set(
      (attributes - 'preco_derivado' - 'preco_derivado_nota') #- '{payment_terms,conferir}',
      '{payment_terms}',
      ((attributes->'payment_terms') - 'conferir') || jsonb_build_object(
        'metodo_saldo', 'pix',
        'parcelas', jsonb_build_object('quantidade', 12, 'valor', 600, 'inicio', '2027-01', 'fim', '2027-12')))
   where id = origem.id;
  select * into origem from product where id = origem.id;

  -- Preco: ativa a tabela que o programa ja tem (estava em rascunho com 6.850).
  select pt.id into tpl
    from price_template_product ptp join price_template pt on pt.id = ptp.price_template_id
   where ptp.product_id = origem.id and pt.tenant_id = t and pt.archived_at is null
   limit 1;
  if tpl is null then raise exception 'Tabela de preco nao encontrada: nada foi alterado.'; end if;
  update price_template set status = 'active', valid_until = null,
         name = 'Vancouver e Orlando jan/2028: parte terrestre por aluno'
   where id = tpl;
  update price_tier set unit_price = 7400 where price_template_id = tpl and min_quantity = 1;

  insert into product
  select (jsonb_populate_record(null::product, to_jsonb(origem) || jsonb_build_object(
      'id', novo,
      'name', 'Vancouver e Orlando: grupo, janeiro de 2028',
      'internal_code', 'vancouver-orlando-2028',
      'created_at', now(), 'updated_at', null))).*
  where not exists (select 1 from product where tenant_id = t and internal_code = 'vancouver-orlando-2028');

  select id into novo from product where tenant_id = t and internal_code = 'vancouver-orlando-2028';

  insert into package (product_id, valid_from, valid_until, pricing_mode)
  select novo, valid_from, valid_until, pricing_mode from package where product_id = origem.id
  on conflict (product_id) do nothing;

  insert into product_content (product_id, locale, description_html, highlights, inclusions, exclusions)
  select novo, locale, replace(description_html, 'Grupo FISK', 'Grupo'), highlights, inclusions, exclusions
    from product_content where product_id = origem.id
  on conflict (product_id, locale) do nothing;

  insert into package_item (package_product_id, item_product_id, quantity, unit, is_optional, sort)
  select novo, item_product_id, quantity, unit, is_optional, sort from package_item
   where package_product_id = origem.id
     and not exists (select 1 from package_item where package_product_id = novo);

  insert into fee_product (fee_id, product_id)
  select fee_id, novo from fee_product where product_id = origem.id
  on conflict do nothing;

  insert into price_template_product (price_template_id, product_id) values (tpl, novo)
  on conflict do nothing;
end
$$;

commit;

-- Conferencia: devem aparecer as duas linhas, com CAD 7400.
select p.internal_code, p.name, p.status, p.visibility, t.currency, tr.unit_price, t.valid_from, t.valid_until
  from product p
  left join price_template_product ptp on ptp.product_id = p.id
  left join price_template t on t.id = ptp.price_template_id
  left join price_tier tr on tr.price_template_id = t.id
 where p.tenant_id = (select id from tenant where slug = 'exp-tour')
   and p.internal_code in ('fisk-van-orl-2028', 'vancouver-orlando-2028');
