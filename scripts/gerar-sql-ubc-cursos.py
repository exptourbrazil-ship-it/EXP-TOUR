#!/usr/bin/env python3
"""Gera supabase/aplicar-ubc-cursos-on-campus.sql a partir da pagina oficial da
UBC (Future Global Leaders on-campus). Um produto por CURSO, com as sessoes em
attributes. Uso: python3 -I scripts/gerar-sql-ubc-cursos.py [arquivo.html]
(sem argumento, baixa a pagina). O SQL e idempotente: reexecutar ATUALIZA nome,
datas, sessoes, acomodacao, curso_nome, payment_terms (entrada e cronograma) e precos
da tabela, mas PRESERVA o que a equipe edita (reserva_ate, textos, status,
arquivamento, visibilidade).
Unica excecao: o pacote antigo `ubc-fgl-2027-pkg` volta a ser escondido."""
import html, json, re, sys, urllib.request

URL = "https://extendedlearning.ubc.ca/programs-high-school-students/ubc-future-global-leaders/on-campus"
SESSOES = {  # codigo -> datas (conferir com a pagina ao reexecutar)
    "s1": ("Sessão 1", "2027-07-05", "2027-07-16", "2027-07-04", "2027-07-17"),
    "s2": ("Sessão 2", "2027-07-19", "2027-07-30", "2027-07-18", "2027-07-31"),
    "s3": ("Sessão 3", "2027-08-02", "2027-08-13", "2027-08-01", "2027-08-14"),
}
CURSO_FEE, MINI_FEE, RESIDENCIA = 2700, 2940, 2730  # CAD, estudante internacional 2027
TAXA_SERVICO = 350  # CAD, 1a parcela da taxa de servico EXP Tour, cobrada UMA vez por reserva
DEPOSITO_UBC = 500  # CAD, deposito da UBC, cobrado POR CURSO reservado
ENTRADA = TAXA_SERVICO + DEPOSITO_UBC  # 850 com 1 curso; 350 + 500 x n com n cursos
RESERVA_ATE = "2027-01-31"

def baixar():
    if len(sys.argv) > 1:
        return open(sys.argv[1], errors="ignore").read()
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "ignore")

def cursos_por_sessao(pagina):
    t = re.sub(r"<(script|style)[\s\S]*?</\1>", "", pagina)
    t = re.sub(r"<[^>]+>", "\n", t)
    t = re.sub(r"\n\s*\n+", "\n", html.unescape(t))
    marcas = [(m.start(), m.group(1)) for m in re.finditer(r"Session (\d): ", t)]
    resultado = {}
    for i, (ini, n) in enumerate(marcas):
        if "Course name" not in t[ini:ini + 120]:
            continue
        fim = marcas[i + 1][0] if i + 1 < len(marcas) else len(t)
        bloco = t[ini:fim].split("*Academic courses")[0]
        linhas = [l.strip() for l in bloco.split("\n")]
        nomes = []
        for j, l in enumerate(linhas):
            if l == "Details" and j >= 2 and linhas[j - 1].startswith("Opens") or (l == "Details" and j >= 2 and linhas[j - 1] in ("Open", "Full", "Waitlist")):
                nomes.append(linhas[j - 2])
        resultado["s" + n] = nomes
    return resultado

def slug(nome):
    s = re.sub(r"[^a-z0-9]+", "-", nome.lower().replace("&", "and")).strip("-")
    return s[:60].rstrip("-")

def q(v):
    return "'" + str(v).replace("'", "''") + "'"

def main():
    por_sessao = cursos_por_sessao(baixar())
    cursos = {}
    for cod, nomes in por_sessao.items():
        for nome in nomes:
            nome = nome.strip()
            c = cursos.setdefault(nome, [])
            if cod not in c:
                c.append(cod)
    slugs = [slug(n) for n in cursos]
    assert len(set(slugs)) == len(slugs), "slug repetido: dois cursos gerariam o mesmo produto"
    out = []
    w = out.append
    w("-- ============================================================================")
    w("-- UBC Future Global Leaders 2027: um programa por CURSO on-campus (gerado por")
    w("-- scripts/gerar-sql-ubc-cursos.py a partir da pagina da UBC). Idempotente.")
    w("-- Reexecutar atualiza nome, datas, sessoes, acomodacao e precos; preserva reserva_ate,")
    w("-- payment_terms, textos, status e visibilidade editados pela equipe. Exceto: o pacote")
    w("-- antigo ubc-fgl-2027-pkg volta a ser escondido.")
    w("-- Rode no SQL Editor do Supabase (mesmo projeto do restante do catalogo).")
    w("-- ============================================================================")
    w("begin;")
    w("")
    w("-- Pedido da vitrine com varios cursos: chave de reaproveitamento do Pix + tabela de itens.")
    w("alter table pedido_vitrine add column if not exists chave_itens text;")
    w("create index if not exists idx_pedido_vitrine_chave on pedido_vitrine(tenant_id, chave_itens);")
    w("create table if not exists pedido_vitrine_item (")
    w("  id uuid primary key default gen_random_uuid(),")
    w("  pedido_id uuid not null references pedido_vitrine(id) on delete cascade,")
    w("  tenant_id uuid not null references tenant(id),")
    w("  ordem int not null default 0,")
    w("  produto_id uuid not null,            -- product (package) do curso; sem FK de proposito")
    w("  produto_nome text not null,          -- snapshot do nome")
    w("  sessao_codigo text, sessao_rotulo text, sessao_inicio date, sessao_fim date,")
    w("  acomodacao text check (acomodacao in ('residencia','sem_residencia')),")
    w("  valor_curso_moeda numeric(12,2),")
    w("  valor_acomodacao_moeda numeric(12,2),")
    w("  created_at timestamptz not null default now(),")
    w("  unique (pedido_id, produto_id),")
    w("  unique (pedido_id, ordem)")
    w(");")
    w("create index if not exists idx_pedido_vitrine_item_tenant on pedido_vitrine_item(tenant_id);")
    w("-- Backfill: pedidos feitos com o modelo antigo (1 curso, colunas sessao_* no proprio pedido).")
    w("do $bf$ begin")
    w("  if exists (select 1 from information_schema.columns where table_name='pedido_vitrine' and column_name='sessao_codigo') then")
    w("    insert into pedido_vitrine_item (pedido_id, tenant_id, ordem, produto_id, produto_nome, sessao_codigo, sessao_rotulo, sessao_inicio, sessao_fim, acomodacao, valor_curso_moeda, valor_acomodacao_moeda)")
    w("    select p.id, p.tenant_id, 0, p.produto_id, p.produto_nome, p.sessao_codigo, p.sessao_rotulo, p.sessao_inicio, p.sessao_fim, p.acomodacao, p.valor_total_moeda - coalesce(p.valor_acomodacao_moeda, 0), p.valor_acomodacao_moeda")
    w("    from pedido_vitrine p where p.sessao_codigo is not null and not exists (select 1 from pedido_vitrine_item i where i.pedido_id = p.id);")
    w("  end if;")
    w("end $bf$;")
    w("create index if not exists idx_pedido_vitrine_item_pedido on pedido_vitrine_item(pedido_id, ordem);")
    w("alter table pedido_vitrine_item enable row level security;")
    w("")
    w("do $$")
    w("declare")
    w("  t uuid := (select id from tenant where slug = 'exp-tour');")
    w("  campus_ubc uuid := 'e2000000-0000-0000-0000-000000000001';")
    w("begin")
    w("  if t is null then raise exception 'Tenant exp-tour nao encontrado: abortando.'; end if;")
    w("  if not exists (select 1 from campus where id = campus_ubc) then raise exception 'Campus da UBC nao encontrado: rode antes o SQL do catalogo da vitrine.'; end if;")
    w("")
    w("  -- Precos UBC 2027 (estudante internacional): curso regular e mini school.")
    w("  insert into price_template (id, tenant_id, campus_id, name, price_basis, duration_type, unit, currency, min_quantity, max_quantity, valid_from, valid_until, status) values")
    w(f"    ('e4000000-0000-0000-0000-0000000000a1', t, campus_ubc, 'UBC FGL 2027: curso regular (por sessão)', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active'),")
    w(f"    ('e4000000-0000-0000-0000-0000000000a2', t, campus_ubc, 'UBC FGL 2027: mini school (por sessão)', 'fixed', 'fixed_sessions', 'unit', 'CAD', 1, 1, '2026-11-25', '2027-12-31', 'active')")
    w("  on conflict (id) do nothing;")
    w("  insert into price_tier (id, price_template_id, min_quantity, unit_price, sort) values")
    w(f"    ('e4100000-0000-0000-0000-0000000000a1', 'e4000000-0000-0000-0000-0000000000a1', 1, {CURSO_FEE}.00, 0),")
    w(f"    ('e4100000-0000-0000-0000-0000000000a2', 'e4000000-0000-0000-0000-0000000000a2', 1, {MINI_FEE}.00, 0)")
    w("  on conflict (id) do update set unit_price = excluded.unit_price;")
    w("")
    for nome in sorted(cursos):
        codigos = sorted(cursos[nome])
        mini = "mini school" in nome.lower()
        cod = slug(nome)
        interno = f"ubc-fgl-2027-{cod}"
        pid = f"md5('ubc-fgl-2027:{cod}')::uuid"
        sess = [
            {"codigo": c, "rotulo": SESSOES[c][0], "inicio": SESSOES[c][1], "fim": SESSOES[c][2],
             "residencia_inicio": SESSOES[c][3], "residencia_fim": SESSOES[c][4]}
            for c in codigos
        ]
        inicio = min(s["residencia_inicio"] for s in sess)
        fim = max(s["residencia_fim"] for s in sess)
        attrs = {
            "idade_min": 15, "idade_max": 18,
            "colecao_titulo": "UBC Future Global Leaders 2027: escolha o seu curso",
            "colecao_descricao": "Programa de verão da University of British Columbia para estudantes de 15 a 18 anos. Cada curso tem um tema; você escolhe a sessão e se quer a residência no campus.",
            "formato_curso": "mini school" if mini else "curso regular",
            "curso_nome": nome,
            "reserva_ate": RESERVA_ATE,
            "sessoes": sess,
            "acomodacao": {
                "sem_residencia": {"rotulo": "Sem residência", "detalhe": "Vai e volta todos os dias ao campus. Inclui almoço nos dias de aula e o cartão de recreação da UBC."},
                "residencia": {"rotulo": "Residência no campus (quarto individual)", "valor": RESIDENCIA, "moeda": "CAD",
                               "detalhe": "Café da manhã, almoço e jantar todos os dias, atividades à noite e no fim de semana, transfer do aeroporto e seguro-saúde local. Chegada no domingo anterior e saída no sábado após a sessão."},
            },
            "payment_terms": {
                "origem": "UBC Extended Learning, programa FGL 2027 on-campus",
                "moeda": "CAD", "gst_pct": 5, "gst_incide_sobre": "valores da UBC e taxa de servico EXP Tour",
                # Entrada: taxa EXP Tour (uma vez) + deposito UBC (por curso). Com n cursos
                # o servidor cobra TAXA + DEPOSITO x n (src/lib/pedido-vitrine.ts: calcularEntrada).
                "entrada": {"valor": ENTRADA, "taxa_servico": TAXA_SERVICO, "deposito_por_curso": DEPOSITO_UBC},
                "cronograma": [
                    {"quando": "2027-02-02", "o_que": "Na abertura das matrículas da UBC: restante da taxa de serviço EXP Tour (valor confirmado pela equipe)"},
                    {"quando": "2027-05-01", "o_que": "Saldo à UBC (curso e residência), já descontado o depósito. Matrículas feitas depois dessa data são pagas na hora"},
                ],
            },
            "cancelamento": [
                "Residência: reembolso, menos o depósito não reembolsável de CAD 500, se o aviso for até 6 semanas antes do início",
                "Negativa de visto ou motivo médico: reembolso menos CAD 100 de taxa administrativa, com documentação",
                "Curso cancelado pela UBC: reembolso integral",
            ],
        }
        nome_prod = f"UBC Future Global Leaders 2027: {nome}"
        w(f"  -- {nome} ({', '.join(codigos)})")
        w("  insert into product (id, tenant_id, campus_id, kind, name, internal_code, visibility, status, default_unit, available_from, available_until, attributes) values")
        w(f"    ({pid}, t, campus_ubc, 'package', {q(nome_prod)}, {q(interno)}, 'sellable', 'active', 'unit', {q(inicio)}, {q(fim)}, {q(json.dumps(attrs, ensure_ascii=False))}::jsonb)")
        w("  on conflict (id) do update set name = excluded.name, available_from = excluded.available_from, available_until = excluded.available_until, attributes = product.attributes || jsonb_build_object('sessoes', excluded.attributes->'sessoes', 'acomodacao', excluded.attributes->'acomodacao', 'curso_nome', excluded.attributes->'curso_nome', 'payment_terms', excluded.attributes->'payment_terms');")
        w(f"  insert into package (product_id, valid_from, valid_until, pricing_mode) values ({pid}, '2026-11-25', '2027-12-31', 'fixed_price') on conflict (product_id) do nothing;")
        tpl = "e4000000-0000-0000-0000-0000000000a2" if mini else "e4000000-0000-0000-0000-0000000000a1"
        w(f"  insert into price_template_product (price_template_id, product_id) values ('{tpl}', {pid}) on conflict do nothing;")
        desc = (f"<p>{nome}: curso do UBC Future Global Leaders 2027, para estudantes de 15 a 18 anos, com aulas de nível de primeiro ano universitário e sem provas. "
                f"{'Mini school: aulas de manhã e à tarde.' if mini else 'Aulas de manhã e, à tarde, workshops de preparação para a universidade.'} "
                "As vagas são confirmadas na abertura das matrículas da UBC, em 2 de fevereiro de 2027.</p>")
        w("  insert into product_content (product_id, locale, description_html, highlights, inclusions, exclusions) values")
        w(f"    ({pid}, 'pt-BR', {q(desc)}, '[\"15 a 18 anos\",\"2 semanas por sessão\",\"Nível universitário, sem provas\"]'::jsonb, '[\"Curso e atividades de vida estudantil\",\"Orientação e acompanhamento da EXP Tour na reserva\"]'::jsonb, '[\"Taxa de serviço da EXP Tour (entrada paga na reserva)\",\"Residência, se não for escolhida\",\"Passagem aérea, visto e seguro-viagem\",\"Imposto GST de 5% sobre os valores da UBC\"]'::jsonb)")
        w("  on conflict (product_id, locale) do update set description_html = excluded.description_html;")
        w("")
    w("end $$;")
    w("")
    w("-- O pacote antigo (3 sessões juntas) sai da vitrine: os cursos agora são individuais.")
    w("update product set visibility = 'hidden' where internal_code = 'ubc-fgl-2027-pkg' and tenant_id = (select id from tenant where slug = 'exp-tour');")
    w("")
    w("-- Conferencia: deve listar os cursos como sellable, com 1 a 3 sessões.")
    w("select internal_code, visibility, jsonb_array_length(attributes->'sessoes') as sessoes from product")
    w(" where tenant_id = (select id from tenant where slug = 'exp-tour') and internal_code like 'ubc-fgl-2027-%' order by internal_code;")
    w("commit;")
    open("supabase/aplicar-ubc-cursos-on-campus.sql", "w").write("\n".join(out) + "\n")
    print(len(cursos), "cursos;", {k: len(v) for k, v in por_sessao.items()})

main()
