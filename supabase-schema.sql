-- Schema public — Suporte (sb-suporte)
-- Schema only (sem dados). Gerado via introspecção pg_catalog (Management API).
-- Não existe projeto Supabase separado "sb-suporte": compartilha o banco da escola. Recorte: tabelas support_*/whatsapp_* + profiles (compartilhada) e funções support/whatsapp.

-- Extensões
CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";

-- Tabelas
CREATE TABLE public."profiles" (
  "id" uuid NOT NULL,
  "display_name" text NOT NULL,
  "institutional_email" text NOT NULL,
  "photo_path" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "theme" text DEFAULT 'violeta'::text,
  "personal_email" text
);
CREATE TABLE public."support_conversation_meta" (
  "contact" text NOT NULL,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "protocol_code" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" text
);
CREATE TABLE public."support_media" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "whatsapp_message_id" text,
  "meta_media_id" text,
  "media_type" text NOT NULL,
  "mime_type" text,
  "filename" text,
  "size_bytes" bigint,
  "data_base64" text,
  "transcript" text,
  "transcript_status" text DEFAULT 'pendente'::text NOT NULL,
  "has_data" boolean GENERATED ALWAYS AS ((data_base64 IS NOT NULL)) STORED
);
CREATE TABLE public."support_settings" (
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" text
);
CREATE TABLE public."support_tickets" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "name" text,
  "contact" text,
  "role" text,
  "category" text,
  "message" text,
  "status" text DEFAULT 'novo'::text,
  "assignee" text,
  "whatsapp_message_id" text,
  "direction" text DEFAULT 'in'::text NOT NULL,
  "rating" smallint,
  "audited" boolean DEFAULT false NOT NULL,
  "awaiting_rating" boolean DEFAULT false NOT NULL,
  "bot_handled" boolean DEFAULT false NOT NULL,
  "event_type" text,
  "quoted_text" text,
  "quoted_whatsapp_message_id" text,
  "media_id" uuid,
  "media_type" text,
  "media_filename" text,
  "media_mime" text,
  "delivery_status" text,
  "delivery_status_at" timestamp with time zone,
  "delivery_error_code" integer,
  "delivery_error_title" text
);
CREATE TABLE public."whatsapp_bot_state" (
  "contact" text NOT NULL,
  "name" text,
  "step" text DEFAULT 'menu'::text NOT NULL,
  "topic" text,
  "summary" text,
  "paused" boolean DEFAULT false NOT NULL,
  "last_message_id" text,
  "expires_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public."whatsapp_delivery_events" (
  "whatsapp_message_id" text NOT NULL,
  "delivery_status" text NOT NULL,
  "status_at" timestamp with time zone NOT NULL,
  "recipient_id" text,
  "error_code" integer,
  "error_title" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- Constraints (PK/FK/unique/check)
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);
ALTER TABLE public."profiles" ADD CONSTRAINT "profiles_institutional_email_key" UNIQUE (institutional_email);
ALTER TABLE public."support_conversation_meta" ADD CONSTRAINT "support_conversation_meta_contact_check" CHECK ((contact ~ '^[0-9]{8,15}$'::text));
ALTER TABLE public."support_conversation_meta" ADD CONSTRAINT "support_conversation_meta_notes_check" CHECK ((jsonb_typeof(notes) = 'array'::text));
ALTER TABLE public."support_conversation_meta" ADD CONSTRAINT "support_conversation_meta_pkey" PRIMARY KEY (contact);
ALTER TABLE public."support_conversation_meta" ADD CONSTRAINT "support_conversation_meta_protocol_code_key" UNIQUE (protocol_code);
ALTER TABLE public."support_media" ADD CONSTRAINT "support_media_media_type_check" CHECK ((media_type = ANY (ARRAY['image'::text, 'audio'::text, 'video'::text, 'document'::text, 'sticker'::text])));
ALTER TABLE public."support_media" ADD CONSTRAINT "support_media_transcript_status_check" CHECK ((transcript_status = ANY (ARRAY['pendente'::text, 'pronta'::text, 'indisponivel'::text, 'nao_aplica'::text])));
ALTER TABLE public."support_media" ADD CONSTRAINT "support_media_pkey" PRIMARY KEY (id);
ALTER TABLE public."support_media" ADD CONSTRAINT "support_media_whatsapp_message_id_key" UNIQUE (whatsapp_message_id);
ALTER TABLE public."support_settings" ADD CONSTRAINT "support_settings_pkey" PRIMARY KEY (key);
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_delivery_status_check" CHECK (((delivery_status IS NULL) OR (delivery_status = ANY (ARRAY['sent'::text, 'delivered'::text, 'read'::text, 'failed'::text]))));
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_direction_check" CHECK ((direction = ANY (ARRAY['in'::text, 'out'::text, 'system'::text])));
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_rating_check" CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5))));
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_media_id_fkey" FOREIGN KEY (media_id) REFERENCES support_media(id) ON DELETE SET NULL;
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_pkey" PRIMARY KEY (id);
ALTER TABLE public."support_tickets" ADD CONSTRAINT "support_tickets_whatsapp_message_id_key" UNIQUE (whatsapp_message_id);
ALTER TABLE public."whatsapp_bot_state" ADD CONSTRAINT "whatsapp_bot_state_pkey" PRIMARY KEY (contact);
ALTER TABLE public."whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_delivery_events_delivery_status_check" CHECK ((delivery_status = ANY (ARRAY['sent'::text, 'delivered'::text, 'read'::text, 'failed'::text])));
ALTER TABLE public."whatsapp_delivery_events" ADD CONSTRAINT "whatsapp_delivery_events_pkey" PRIMARY KEY (whatsapp_message_id, delivery_status, status_at);

-- Índices

-- RLS
ALTER TABLE public."profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_conversation_meta" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_media" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."support_tickets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_bot_state" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."whatsapp_delivery_events" ENABLE ROW LEVEL SECURITY;

-- Policies
CREATE POLICY "profiles_insert" ON public."profiles" FOR INSERT TO "authenticated" WITH CHECK ((id = auth.uid()));
CREATE POLICY "profiles_select" ON public."profiles" FOR SELECT TO "authenticated" USING (((id = auth.uid()) OR (EXISTS ( SELECT 1
   FROM (class_members a
     JOIN class_members b ON ((a.class_id = b.class_id)))
  WHERE ((a.user_id = auth.uid()) AND (b.user_id = profiles.id))))));
CREATE POLICY "profiles_select_suporte" ON public."profiles" FOR SELECT TO "authenticated" USING ((is_support_caller() AND (institutional_email ~ '^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$'::text)));
CREATE POLICY "profiles_update" ON public."profiles" FOR UPDATE TO "authenticated" USING ((id = auth.uid()));
CREATE POLICY "support insert conversation meta" ON public."support_conversation_meta" FOR INSERT TO PUBLIC WITH CHECK (is_support_caller());
CREATE POLICY "support read conversation meta" ON public."support_conversation_meta" FOR SELECT TO PUBLIC USING (is_support_caller());
CREATE POLICY "support update conversation meta" ON public."support_conversation_meta" FOR UPDATE TO PUBLIC USING (is_support_caller()) WITH CHECK (is_support_caller());
CREATE POLICY "support insert media" ON public."support_media" FOR INSERT TO "authenticated" WITH CHECK ((is_support_caller() AND (media_type = ANY (ARRAY['image'::text, 'video'::text, 'document'::text])) AND (COALESCE(size_bytes, (0)::bigint) <= 16777216) AND (length(COALESCE(data_base64, ''::text)) <= 24000000)));
CREATE POLICY "support read media" ON public."support_media" FOR SELECT TO "authenticated" USING (is_support_caller());
CREATE POLICY "support update media" ON public."support_media" FOR UPDATE TO "authenticated" USING (is_support_caller()) WITH CHECK (is_support_caller());
CREATE POLICY "support insert settings" ON public."support_settings" FOR INSERT TO PUBLIC WITH CHECK (is_support_caller());
CREATE POLICY "support read settings" ON public."support_settings" FOR SELECT TO PUBLIC USING (is_support_caller());
CREATE POLICY "support update settings" ON public."support_settings" FOR UPDATE TO PUBLIC USING (is_support_caller()) WITH CHECK (is_support_caller());
CREATE POLICY "admin read tickets" ON public."support_tickets" FOR SELECT TO PUBLIC USING (is_support_caller());
CREATE POLICY "admin update tickets" ON public."support_tickets" FOR UPDATE TO PUBLIC USING (is_support_caller());
CREATE POLICY "support read bot state" ON public."whatsapp_bot_state" FOR SELECT TO PUBLIC USING (is_support_caller());
CREATE POLICY "support update bot state" ON public."whatsapp_bot_state" FOR UPDATE TO PUBLIC USING (is_support_caller());

-- Funções/RPCs
CREATE OR REPLACE FUNCTION public.apply_whatsapp_delivery_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare e record; old_rank int; new_rank int;
begin
 if new.whatsapp_message_id is null or new.direction<>'out' then return new; end if;
 select * into e from public.whatsapp_delivery_events where whatsapp_message_id=new.whatsapp_message_id
 order by case delivery_status when 'failed' then 4 when 'read' then 3 when 'delivered' then 2 else 1 end desc,status_at desc limit 1;
 if found then
  old_rank:=case new.delivery_status when 'failed' then 4 when 'read' then 3 when 'delivered' then 2 when 'sent' then 1 else 0 end;
  new_rank:=case e.delivery_status when 'failed' then 4 when 'read' then 3 when 'delivered' then 2 else 1 end;
  if new_rank>=old_rank then
   new.delivery_status:=e.delivery_status; new.delivery_status_at:=e.status_at;
   new.delivery_error_code:=e.error_code; new.delivery_error_title:=e.error_title;
  end if;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.attach_whatsapp_media_v2(p_secret text, p_whatsapp_message_id text, p_meta_media_id text, p_media_type text, p_mime_type text, p_filename text, p_size_bytes bigint, p_data_base64 text, p_transcript text, p_transcript_status text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v_id uuid;
begin
 if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if;
 if p_media_type not in ('image','audio','video','document','sticker') then raise exception 'invalid media type'; end if;
 if length(coalesce(p_data_base64,''))>24000000 then raise exception 'media too large'; end if;
 insert into public.support_media(whatsapp_message_id,meta_media_id,media_type,mime_type,filename,size_bytes,data_base64,transcript,transcript_status)
 values(p_whatsapp_message_id,p_meta_media_id,p_media_type,left(p_mime_type,120),left(p_filename,255),p_size_bytes,p_data_base64,left(p_transcript,20000),coalesce(p_transcript_status,'pendente'))
 on conflict (whatsapp_message_id) do update set meta_media_id=excluded.meta_media_id,media_type=excluded.media_type,mime_type=excluded.mime_type,filename=excluded.filename,size_bytes=excluded.size_bytes,data_base64=coalesce(excluded.data_base64,public.support_media.data_base64),transcript=coalesce(excluded.transcript,public.support_media.transcript),transcript_status=excluded.transcript_status
 returning id into v_id;
 update public.support_tickets set media_id=v_id,media_type=p_media_type,media_filename=left(p_filename,255),media_mime=left(p_mime_type,120)
  where whatsapp_message_id=p_whatsapp_message_id;
 return v_id;
end $function$;

CREATE OR REPLACE FUNCTION public.create_support_account(p_name text)
 RETURNS TABLE(institutional_email text, temp_password text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
declare
  v_name text := trim(coalesce(p_name,''));
  v_base text; v_email text; v_pass text; v_id uuid := gen_random_uuid(); n int := 1;
begin
  if lower(coalesce(auth.jwt()->>'email','')) <> 'dominic.suporte@sbidiomas.edu.br' then
    raise exception 'sem acesso: somente o dono pode criar contas de suporte';
  end if;
  if length(v_name) < 2 then raise exception 'nome curto'; end if;
  v_base := lower(regexp_replace(split_part(v_name,' ',1), '[^a-zA-Z0-9]', '', 'g'));
  v_base := translate(v_base, 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn');
  if v_base = '' then raise exception 'nome invalido'; end if;
  v_email := v_base || '.suporte@sbidiomas.edu.br';
  while exists(select 1 from auth.users where email=v_email) loop
    n := n + 1;
    v_email := v_base || n || '.suporte@sbidiomas.edu.br';
  end loop;
  v_pass := 'Sb!' || substr(replace(gen_random_uuid()::text,'-',''),1,10) || '7';
  insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,
    raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,
    email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
  values ('00000000-0000-0000-0000-000000000000',v_id,'authenticated','authenticated',v_email,
    crypt(v_pass, gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('display_name',v_name),now(),now(),'','','','','','','','');
  insert into auth.identities (id,user_id,provider_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
  values (gen_random_uuid(),v_id,v_id::text,jsonb_build_object('sub',v_id::text,'email',v_email,'email_verified',true),'email',null,now(),now());
  insert into public.profiles (id,display_name,institutional_email) values (v_id,v_name,v_email)
  on conflict (id) do nothing;
  return query select v_email, v_pass;
end $function$;

CREATE OR REPLACE FUNCTION public.get_support_media_v2(p_secret text, p_media_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v jsonb;
begin
 if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if;
 select to_jsonb(m) into v from public.support_media m where m.id=p_media_id;
 return v;
end $function$;

CREATE OR REPLACE FUNCTION public.insert_whatsapp_outgoing(p_name text, p_contact text, p_message text, p_whatsapp_message_id text, p_assignee text, p_status text DEFAULT 'em_atendimento'::text, p_quoted_text text DEFAULT NULL::text, p_quoted_whatsapp_message_id text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
  v_status text := case when p_status = 'resolvido' then 'resolvido' else 'em_atendimento' end;
begin
  if not (v_email ~ '^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$'
          or v_email in ('joao.prof@sbidiomas.edu.br','deborah.prof@sbidiomas.edu.br','dominic.suporte@sbidiomas.edu.br')) then
    raise exception 'sem permissão para gravar mensagem de saída';
  end if;
  insert into public.support_tickets
    (name, contact, role, category, message, status, assignee, whatsapp_message_id, direction, awaiting_rating, quoted_text, quoted_whatsapp_message_id)
  values (p_name, p_contact, 'WhatsApp', 'whatsapp', p_message, v_status, p_assignee,
          p_whatsapp_message_id, 'out', v_status = 'resolvido', p_quoted_text, p_quoted_whatsapp_message_id)
  on conflict (whatsapp_message_id) do nothing;
  if v_status = 'resolvido' then
    update public.support_tickets set awaiting_rating = true
     where contact = p_contact and category = 'whatsapp' and direction <> 'system';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.insert_whatsapp_ticket(p_name text, p_contact text, p_message text, p_whatsapp_message_id text, p_quoted_whatsapp_message_id text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_text text := btrim(coalesce(p_message,''));
  v_norm text;
  v_rating smallint := null;
  v_awaiting boolean := false;
  v_was_finished boolean := false;
  v_has_open boolean := false;
  v_label text;
begin
  if p_whatsapp_message_id is not null and exists (
    select 1 from public.support_tickets where whatsapp_message_id = p_whatsapp_message_id
  ) then return; end if;

  v_norm := regexp_replace(
    translate(lower(v_text), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'),
    '[^a-z0-9 ]', ' ', 'g');
  v_norm := btrim(regexp_replace(v_norm, '\s+', ' ', 'g'));
  v_norm := regexp_replace(v_norm, '^nota ', '');
  v_rating := case v_norm
    when '1' then 1 when 'pessimo' then 1 when '1 pessimo' then 1 when 'pessimo 1' then 1
    when '2' then 2 when 'ruim' then 2 when '2 ruim' then 2 when 'ruim 2' then 2
    when '3' then 3 when 'regular' then 3 when '3 regular' then 3 when 'regular 3' then 3
    when '4' then 4 when 'bom' then 4 when '4 bom' then 4 when 'bom 4' then 4
    when '5' then 5 when 'otimo' then 5 when '5 otimo' then 5 when 'otimo 5' then 5
    else null end;

  if v_rating is not null then
    select exists (
      select 1 from public.support_tickets
      where contact = p_contact and category = 'whatsapp' and awaiting_rating
        and direction <> 'system'
    ) into v_awaiting;
  end if;

  if v_rating is not null and v_awaiting then
    insert into public.support_tickets
      (name, contact, role, category, message, status, whatsapp_message_id, direction, rating, audited, awaiting_rating, bot_handled, quoted_whatsapp_message_id)
    values (p_name, p_contact, 'WhatsApp', 'whatsapp', p_message, 'resolvido',
            p_whatsapp_message_id, 'in', v_rating, true, false, false, p_quoted_whatsapp_message_id)
    on conflict (whatsapp_message_id) do nothing;
    update public.support_tickets
       set rating = v_rating, awaiting_rating = false
     where contact = p_contact and category = 'whatsapp' and direction <> 'system';
    v_label := case v_rating when 1 then 'Péssimo' when 2 then 'Ruim' when 3 then 'Regular'
                             when 4 then 'Bom' else 'Ótimo' end;
    insert into public.support_tickets
      (name, contact, role, category, message, status, direction, event_type, audited, bot_handled, created_at)
    values (p_name, p_contact, 'WhatsApp', 'whatsapp',
            'Pesquisa de satisfação respondida: ' || v_label || ' (' || v_rating || '/5)',
            'resolvido', 'system', 'rating_answered', true, true, clock_timestamp());
  else
    select exists (
      select 1 from public.support_tickets
      where contact = p_contact and category = 'whatsapp' and direction <> 'system'
        and (status = 'resolvido' or audited or rating is not null)
    ) into v_was_finished;
    select exists (
      select 1 from public.support_tickets
      where contact = p_contact and category = 'whatsapp' and direction <> 'system'
        and status in ('novo','em_atendimento') and not audited
    ) into v_has_open;
    insert into public.support_tickets
      (name, contact, role, category, message, status, whatsapp_message_id, direction, audited, awaiting_rating, bot_handled, quoted_whatsapp_message_id)
    values (p_name, p_contact, 'WhatsApp', 'whatsapp', p_message, 'novo',
            p_whatsapp_message_id, 'in', false, false, false, p_quoted_whatsapp_message_id)
    on conflict (whatsapp_message_id) do nothing;
    update public.support_tickets
       set awaiting_rating = false
     where contact = p_contact and category = 'whatsapp' and awaiting_rating and direction <> 'system';
    if v_was_finished and not v_has_open then
      insert into public.support_tickets
        (name, contact, role, category, message, status, direction, event_type, audited, bot_handled, created_at)
      values (p_name, p_contact, 'WhatsApp', 'whatsapp',
              'Conversa reaberta: o cliente voltou a escrever depois de finalizada',
              'resolvido', 'system', 'reopened', true, true, clock_timestamp());
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.insert_whatsapp_ticket_v2(p_secret text, p_name text, p_contact text, p_message text, p_whatsapp_message_id text, p_quoted_whatsapp_message_id text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$ begin if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if; if p_contact !~ '^[0-9]{10,15}$' or char_length(coalesce(p_message,''))>4096 or char_length(coalesce(p_name,''))>120 then raise exception 'invalid'; end if; perform public.insert_whatsapp_ticket(p_name,p_contact,p_message,p_whatsapp_message_id,p_quoted_whatsapp_message_id); end $function$;

CREATE OR REPLACE FUNCTION public.is_support_caller()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ select coalesce((auth.jwt()->>'email') ~ '^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$' or (auth.jwt()->>'email') in ('joao.prof@sbidiomas.edu.br','deborah.prof@sbidiomas.edu.br'), false) $function$;

CREATE OR REPLACE FUNCTION public.list_support_team()
 RETURNS TABLE(display_name text, institutional_email text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
begin
  if not public.is_support_caller() then raise exception 'sem acesso'; end if;
  return query
    select coalesce(nullif(u.raw_user_meta_data->>'display_name',''), initcap(split_part(u.email,'.',1))),
           u.email, u.created_at, u.last_sign_in_at
    from auth.users u
    where u.email ~ '^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$'
    order by u.created_at;
end $function$;

CREATE OR REPLACE FUNCTION public.log_support_event(p_contact text, p_name text, p_event_type text, p_message text, p_assignee text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
begin
  if not (v_email ~ '^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$'
          or v_email in ('joao.prof@sbidiomas.edu.br','deborah.prof@sbidiomas.edu.br','dominic.suporte@sbidiomas.edu.br')) then
    raise exception 'sem permissão para gravar evento';
  end if;
  insert into public.support_tickets
    (name, contact, role, category, message, status, assignee, direction, event_type, audited, bot_handled, created_at)
  values (p_name, p_contact, 'WhatsApp', 'whatsapp', p_message, 'resolvido', p_assignee,
          'system', p_event_type, true, true, clock_timestamp());
end $function$;

CREATE OR REPLACE FUNCTION public.update_whatsapp_delivery_status_v2(p_secret text, p_whatsapp_message_id text, p_status text, p_status_at timestamp with time zone, p_recipient_id text DEFAULT NULL::text, p_error_code integer DEFAULT NULL::integer, p_error_title text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare n int;
begin
 if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if;
 if p_status not in ('sent','delivered','read','failed') or coalesce(p_whatsapp_message_id,'')='' or char_length(p_whatsapp_message_id)>200 then raise exception 'invalid'; end if;
 insert into public.whatsapp_delivery_events(whatsapp_message_id,delivery_status,status_at,recipient_id,error_code,error_title)
 values(p_whatsapp_message_id,p_status,coalesce(p_status_at,now()),left(p_recipient_id,20),p_error_code,left(p_error_title,300))
 on conflict do nothing;
 update public.support_tickets set
  delivery_status=p_status,delivery_status_at=coalesce(p_status_at,now()),
  delivery_error_code=p_error_code,delivery_error_title=left(p_error_title,300)
 where whatsapp_message_id=p_whatsapp_message_id and direction='out'
 and (case p_status when 'failed' then 4 when 'read' then 3 when 'delivered' then 2 else 1 end)
     >= (case delivery_status when 'failed' then 4 when 'read' then 3 when 'delivered' then 2 when 'sent' then 1 else 0 end);
 get diagnostics n=row_count;
 return n>0;
end $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_bot_context(p_contact text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_state public.whatsapp_bot_state%rowtype;
  v_found boolean;
  v_enabled boolean;
  v_latest_resolved_assignee text;
  v_latest_resolved_at timestamptz;
begin
  select * into v_state from public.whatsapp_bot_state where contact = p_contact;
  v_found := found;
  select coalesce((value)::boolean,false) into v_enabled
    from public.support_settings where key='whatsapp_bot_enabled';
  select assignee, created_at into v_latest_resolved_assignee, v_latest_resolved_at
    from public.support_tickets
   where contact=p_contact and category='whatsapp' and status='resolvido' and direction <> 'system'
   order by created_at desc
   limit 1;
  return jsonb_build_object(
    'bot_enabled', coalesce(v_enabled,false),
    'has_state', v_found,
    'step', case when v_found then v_state.step else null end,
    'topic', case when v_found then v_state.topic else null end,
    'summary', case when v_found then v_state.summary else null end,
    'paused', case when v_found then v_state.paused else false end,
    'expired', case when v_found then (v_state.expires_at is not null and v_state.expires_at < now()) else false end,
    'last_message_id', case when v_found then v_state.last_message_id else null end,
    'state_updated_at', case when v_found then v_state.updated_at else null end,
    'awaiting_rating', exists(select 1 from public.support_tickets where contact=p_contact and category='whatsapp' and awaiting_rating and direction <> 'system'),
    'has_human_open', exists(select 1 from public.support_tickets where contact=p_contact and category='whatsapp' and status='em_atendimento' and direction <> 'system' and assignee is not null and assignee <> 'Robô SB'),
    'has_new', exists(select 1 from public.support_tickets where contact=p_contact and category='whatsapp' and direction='in' and status='novo' and not audited),
    'was_finished', exists(select 1 from public.support_tickets where contact=p_contact and category='whatsapp' and direction <> 'system' and (status='resolvido' or audited or rating is not null)),
    'latest_resolved_assignee', v_latest_resolved_assignee,
    'latest_resolved_at', v_latest_resolved_at,
    'finished_after_state', case when v_found then exists(
      select 1 from public.support_tickets where contact=p_contact and category='whatsapp' and direction <> 'system'
        and (status='resolvido' or audited) and created_at > v_state.updated_at) else false end
  );
end $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_bot_context_v2(p_secret text, p_contact text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$ begin if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if; return public.whatsapp_bot_context(p_contact); end $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_bot_save(p_contact text, p_name text, p_step text, p_topic text, p_summary text, p_paused boolean, p_last_message_id text, p_bot_message text, p_bot_wa_id text, p_transfer boolean, p_resolve boolean, p_summary_row text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.whatsapp_bot_state(contact,name,step,topic,summary,paused,last_message_id,expires_at,updated_at)
  values(p_contact,p_name,p_step,p_topic,p_summary,coalesce(p_paused,false),p_last_message_id,now()+interval '12 hours',now())
  on conflict (contact) do update set name=excluded.name, step=excluded.step, topic=excluded.topic,
    summary=excluded.summary, paused=excluded.paused, last_message_id=excluded.last_message_id,
    expires_at=excluded.expires_at, updated_at=now();
  if p_transfer then
    update public.support_tickets set bot_handled=false, status='novo', audited=false
     where contact=p_contact and category='whatsapp' and direction='in' and status in ('novo','em_atendimento');
    insert into public.support_tickets(name,contact,role,category,message,status,assignee,direction,event_type,audited,bot_handled,created_at)
    values(p_name,p_contact,'WhatsApp','whatsapp','Transferido pelo Robô SB para atendente humano','resolvido','Robô SB','system','bot_transfer',true,true,clock_timestamp());
  elsif p_resolve then
    update public.support_tickets set bot_handled=true, status='resolvido'
     where contact=p_contact and category='whatsapp' and direction <> 'system' and status in ('novo','em_atendimento');
    insert into public.support_tickets(name,contact,role,category,message,status,assignee,direction,event_type,audited,bot_handled,created_at)
    values(p_name,p_contact,'WhatsApp','whatsapp','Finalizado pelo Robô SB','resolvido','Robô SB','system','bot_resolved',true,true,clock_timestamp());
  else
    update public.support_tickets set bot_handled=true
     where contact=p_contact and category='whatsapp' and direction='in' and status='novo';
  end if;
  if p_summary_row is not null and btrim(p_summary_row) <> '' then
    insert into public.support_tickets(name,contact,role,category,message,status,assignee,direction,bot_handled,created_at)
    values(p_name,p_contact,'WhatsApp','whatsapp',p_summary_row,'novo','Robô SB','out',true,clock_timestamp());
  end if;
  if p_bot_message is not null and btrim(p_bot_message) <> '' then
    insert into public.support_tickets(name,contact,role,category,message,status,assignee,whatsapp_message_id,direction,bot_handled,created_at)
    values(p_name,p_contact,'WhatsApp','whatsapp',p_bot_message,
      case when p_transfer then 'novo' when p_resolve then 'resolvido' else 'em_atendimento' end,
      'Robô SB', p_bot_wa_id, 'out', true, clock_timestamp())
    on conflict (whatsapp_message_id) do nothing;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.whatsapp_bot_save_v2(p_secret text, p_contact text, p_name text, p_step text, p_topic text, p_summary text, p_paused boolean, p_last_message_id text, p_bot_message text, p_bot_wa_id text, p_transfer boolean, p_resolve boolean, p_summary_row text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$ begin if not private.check_worker_secret(p_secret) then raise exception 'forbidden'; end if; perform public.whatsapp_bot_save(p_contact,p_name,p_step,p_topic,p_summary,p_paused,p_last_message_id,p_bot_message,p_bot_wa_id,p_transfer,p_resolve,p_summary_row); end $function$;

-- Triggers
CREATE TRIGGER guard_profile_email BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION guard_profile_email();
CREATE TRIGGER support_tickets_apply_delivery BEFORE INSERT OR UPDATE OF whatsapp_message_id, direction ON public.support_tickets FOR EACH ROW EXECUTE FUNCTION apply_whatsapp_delivery_event();

-- Grants (tabelas)
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."profiles" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."profiles" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_conversation_meta" TO "authenticated";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_conversation_meta" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_conversation_meta" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_media" TO "anon";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_media" TO "authenticated";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_media" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_media" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_settings" TO "anon";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_settings" TO "authenticated";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_settings" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_settings" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_tickets" TO "anon";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_tickets" TO "authenticated";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_tickets" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."support_tickets" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_bot_state" TO "anon";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_bot_state" TO "authenticated";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_bot_state" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_bot_state" TO "service_role";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_delivery_events" TO "postgres";
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE public."whatsapp_delivery_events" TO "service_role";
