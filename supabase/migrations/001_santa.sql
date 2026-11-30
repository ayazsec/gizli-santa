-- Gizli Santa: sxem. Cədvəllərə birbaşa giriş yoxdur; hər şey security definer RPC-lərlə.
create extension if not exists pgcrypto with schema extensions;

create table public.game (
  id          int primary key default 1 check (id = 1),
  phase       text not null default 'qeydiyyat' check (phase in ('qeydiyyat', 'bitdi')),
  draw_count  int not null default 0,
  drawn_at    timestamptz,
  admin_hash  text not null
);

create table public.participants (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique check (length(trim(name)) between 1 and 40),
  pubkey       jsonb,          -- RSA-OAEP açıq açar (JWK)
  wrapped      jsonb,          -- PIN ilə bükülmüş gizli açar {v,salt,iv,ct}
  pin_hash     text,           -- bcrypt(PIN)
  failed       int not null default 0,
  locked_until timestamptz,
  claimed_at   timestamptz,
  created_at   timestamptz not null default now()
);

create table public.assignments (
  giver_id    uuid primary key references public.participants(id) on delete cascade,
  ciphertext  text not null    -- alıcının adı, verənin açıq açarı ilə şifrəli
);

alter table public.game         enable row level security;
alter table public.participants enable row level security;
alter table public.assignments  enable row level security;
revoke all on public.game, public.participants, public.assignments from anon, authenticated;

-- ---------- köməkçi ----------
create or replace function public._santa_admin_ok(p_key text)
returns boolean language sql stable security definer
set search_path = public, extensions as $$
  -- admin açarı 144 bit təsadüfidir, ona görə bcrypt lazım deyil: sha256 hex müqayisəsi
  select exists (select 1 from game where id = 1
                 and admin_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex'));
$$;
revoke all on function public._santa_admin_ok(text) from public, anon, authenticated;

-- ---------- hamı üçün ----------
create or replace function public.santa_state()
returns jsonb language sql stable security definer
set search_path = public, extensions as $$
  select jsonb_build_object(
    'phase', g.phase,
    'draw_count', g.draw_count,
    'drawn_at', g.drawn_at,
    'people', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'claimed', p.pin_hash is not null)
                       order by p.name collate "C")
      from participants p), '[]'::jsonb)
  )
  from game g where g.id = 1;
$$;

create or replace function public.santa_claim(p_id uuid, p_pin text, p_pubkey jsonb, p_wrapped jsonb)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare v_phase text;
begin
  select phase into v_phase from game where id = 1;
  if v_phase is distinct from 'qeydiyyat' then
    return jsonb_build_object('ok', false, 'reason', 'qeydiyyat_bagli');
  end if;
  if p_pin !~ '^[0-9]{6}$' then
    return jsonb_build_object('ok', false, 'reason', 'pin_format');
  end if;
  if p_pubkey is null or p_pubkey->>'kty' <> 'RSA' or p_wrapped is null or p_wrapped->>'ct' is null then
    return jsonb_build_object('ok', false, 'reason', 'acar');
  end if;
  update participants
     set pin_hash = crypt(p_pin, gen_salt('bf', 10)),
         pubkey = p_pubkey, wrapped = p_wrapped,
         claimed_at = now(), failed = 0, locked_until = null
   where id = p_id and pin_hash is null;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'tutulub');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- PIN düzdürsə şifrəli nəticəni və bükülmüş açarı qaytarır. 5 səhvdən sonra 15 dəq kilid.
create or replace function public.santa_open(p_id uuid, p_pin text)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare r participants%rowtype; v_ct text; v_phase text;
begin
  select phase into v_phase from game where id = 1;
  select * into r from participants where id = p_id for update;
  if not found or r.pin_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'yoxdur');
  end if;
  if r.locked_until is not null and r.locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'kilid',
      'until', r.locked_until);
  end if;
  if r.pin_hash <> crypt(coalesce(p_pin, ''), r.pin_hash) then
    if r.failed + 1 >= 5 then
      update participants set failed = 0, locked_until = now() + interval '15 minutes' where id = p_id;
      return jsonb_build_object('ok', false, 'reason', 'kilid', 'until', now() + interval '15 minutes');
    end if;
    update participants set failed = r.failed + 1 where id = p_id;
    return jsonb_build_object('ok', false, 'reason', 'pin', 'left', 5 - (r.failed + 1));
  end if;
  update participants set failed = 0, locked_until = null where id = p_id;
  if v_phase <> 'bitdi' then
    return jsonb_build_object('ok', true, 'phase', v_phase);
  end if;
  select ciphertext into v_ct from assignments where giver_id = p_id;
  return jsonb_build_object('ok', true, 'phase', v_phase, 'ciphertext', v_ct, 'wrapped', r.wrapped);
end $$;

-- ---------- admin ----------
create or replace function public.santa_admin(p_key text, p_action text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare v_phase text; v_name text; n int;
begin
  if not _santa_admin_ok(p_key) then
    return jsonb_build_object('ok', false, 'reason', 'acar');
  end if;
  select phase into v_phase from game where id = 1;

  if p_action = 'check' then
    return jsonb_build_object('ok', true);

  elsif p_action = 'add' then
    if v_phase <> 'qeydiyyat' then return jsonb_build_object('ok', false, 'reason', 'qeydiyyat_bagli'); end if;
    for v_name in select distinct trim(x) from jsonb_array_elements_text(p_arg->'names') x where length(trim(x)) between 1 and 40 loop
      insert into participants(name) values (v_name) on conflict (name) do nothing;
    end loop;
    return jsonb_build_object('ok', true);

  elsif p_action = 'remove' then
    if v_phase <> 'qeydiyyat' then return jsonb_build_object('ok', false, 'reason', 'qeydiyyat_bagli'); end if;
    delete from participants where id = (p_arg->>'id')::uuid;
    return jsonb_build_object('ok', true);

  elsif p_action = 'unclaim' then
    if v_phase <> 'qeydiyyat' then return jsonb_build_object('ok', false, 'reason', 'qeydiyyat_bagli'); end if;
    update participants set pin_hash = null, pubkey = null, wrapped = null, claimed_at = null,
           failed = 0, locked_until = null
     where id = (p_arg->>'id')::uuid;
    return jsonb_build_object('ok', true);

  elsif p_action = 'unlock' then
    update participants set failed = 0, locked_until = null where id = (p_arg->>'id')::uuid;
    return jsonb_build_object('ok', true);

  elsif p_action = 'reset' then
    -- püşkü ləğv edir; draw_count azalmır, növbəti püşk hamıya "#2" kimi görünür
    delete from assignments where true;  -- safeupdate WHERE tələb edir
    update game set phase = 'qeydiyyat', drawn_at = null where id = 1;
    return jsonb_build_object('ok', true);

  elsif p_action = 'status' then
    select count(*) into n from participants;
    return jsonb_build_object('ok', true, 'phase', v_phase, 'total', n,
      'people', coalesce((select jsonb_agg(jsonb_build_object(
          'id', id, 'name', name, 'claimed', pin_hash is not null,
          'locked', locked_until is not null and locked_until > now()) order by name collate "C")
        from participants), '[]'::jsonb));
  end if;
  return jsonb_build_object('ok', false, 'reason', 'emr');
end $$;

-- Draw edge function-ı (service_role) çağırır. Xəritə bura yalnız şifrəli gəlir.
create or replace function public.santa_store_draw(p_key text, p_rows jsonb)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare v_phase text; n_people int; n_claimed int; n_rows int;
begin
  if not _santa_admin_ok(p_key) then return jsonb_build_object('ok', false, 'reason', 'acar'); end if;
  select phase into v_phase from game where id = 1 for update;
  if v_phase <> 'qeydiyyat' then return jsonb_build_object('ok', false, 'reason', 'artiq_atilib'); end if;
  select count(*), count(pin_hash) into n_people, n_claimed from participants;
  n_rows := jsonb_array_length(p_rows);
  if n_people < 3 or n_claimed <> n_people or n_rows <> n_people then
    return jsonb_build_object('ok', false, 'reason', 'hami_qosulmayib');
  end if;
  if (select count(distinct (x->>'giver')) from jsonb_array_elements(p_rows) x
       where (x->>'giver')::uuid in (select id from participants)) <> n_people then
    return jsonb_build_object('ok', false, 'reason', 'setir');
  end if;
  delete from assignments where true;  -- safeupdate WHERE tələb edir
  insert into assignments(giver_id, ciphertext)
    select (x->>'giver')::uuid, x->>'ct' from jsonb_array_elements(p_rows) x;
  update game set phase = 'bitdi', draw_count = draw_count + 1, drawn_at = now() where id = 1;
  return jsonb_build_object('ok', true);
end $$;

-- Draw üçün açıq açarlar (yalnız service_role)
create or replace function public.santa_pubkeys(p_key text)
returns jsonb language plpgsql stable security definer
set search_path = public, extensions as $$
begin
  if not _santa_admin_ok(p_key) then return jsonb_build_object('ok', false, 'reason', 'acar'); end if;
  return jsonb_build_object('ok', true, 'people',
    coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'pubkey', pubkey, 'claimed', pin_hash is not null))
              from participants), '[]'::jsonb));
end $$;

revoke all on function public.santa_store_draw(text, jsonb) from public, anon, authenticated;
revoke all on function public.santa_pubkeys(text) from public, anon, authenticated;
grant execute on function public.santa_store_draw(text, jsonb) to service_role;
grant execute on function public.santa_pubkeys(text) to service_role;

revoke all on function public.santa_state() from public;
revoke all on function public.santa_claim(uuid, text, jsonb, jsonb) from public;
revoke all on function public.santa_open(uuid, text) from public;
revoke all on function public.santa_admin(text, text, jsonb) from public;
grant execute on function public.santa_state() to anon, authenticated;
grant execute on function public.santa_claim(uuid, text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.santa_open(uuid, text) to anon, authenticated;
grant execute on function public.santa_admin(text, text, jsonb) to anon, authenticated;
