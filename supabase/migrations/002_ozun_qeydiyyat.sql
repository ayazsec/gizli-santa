-- 002 (2026-11-30, Ayaz): admin ad əlavə etmir; hər kəs adını özü yazır və parol qoyur.
-- PIN əvəzinə parol (6–64 simvol). Ad böyük-kiçik hərfdən asılı olmayaraq unikaldır.
create unique index if not exists participants_name_ci on public.participants (lower(name));

create or replace function public._santa_norm(p text)
returns text language sql immutable as $$
  select regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g');
$$;

create or replace function public.santa_register(p_name text, p_pass text, p_pubkey jsonb, p_wrapped jsonb)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare v_phase text; v_name text := _santa_norm(p_name); v_id uuid;
begin
  select phase into v_phase from game where id = 1;
  if v_phase is distinct from 'qeydiyyat' then
    return jsonb_build_object('ok', false, 'reason', 'qeydiyyat_bagli');
  end if;
  if length(v_name) not between 2 and 40 then
    return jsonb_build_object('ok', false, 'reason', 'ad_format');
  end if;
  if length(coalesce(p_pass, '')) not between 6 and 64 then
    return jsonb_build_object('ok', false, 'reason', 'parol_format');
  end if;
  if p_pubkey is null or p_pubkey->>'kty' <> 'RSA' or p_wrapped is null or p_wrapped->>'ct' is null then
    return jsonb_build_object('ok', false, 'reason', 'acar');
  end if;
  if (select count(*) from participants) >= 60 then
    return jsonb_build_object('ok', false, 'reason', 'dolu');
  end if;
  insert into participants(name, pin_hash, pubkey, wrapped, claimed_at)
  values (v_name, crypt(p_pass, gen_salt('bf', 10)), p_pubkey, p_wrapped, now())
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'name', v_name);
exception when unique_violation then
  return jsonb_build_object('ok', false, 'reason', 'ad_tutulub');
end $$;

-- Ad + parol ilə giriş; parol yoxlaması, kilid və nəticə santa_open-dadır.
create or replace function public.santa_login(p_name text, p_pass text)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare v_id uuid; v_name text;
begin
  select id, name into v_id, v_name from participants where lower(name) = lower(_santa_norm(p_name));
  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'yoxdur');
  end if;
  return santa_open(v_id, p_pass) || jsonb_build_object('id', v_id, 'name', v_name);
end $$;

revoke all on function public._santa_norm(text) from public, anon, authenticated;
revoke all on function public.santa_register(text, text, jsonb, jsonb) from public;
revoke all on function public.santa_login(text, text) from public;
grant execute on function public.santa_register(text, text, jsonb, jsonb) to anon, authenticated;
grant execute on function public.santa_login(text, text) to anon, authenticated;
-- köhnə yollar: admin ad əlavə etmir, ID ilə birbaşa giriş yoxdur
revoke execute on function public.santa_claim(uuid, text, jsonb, jsonb) from anon, authenticated;
revoke execute on function public.santa_open(uuid, text) from anon, authenticated;
