--
-- PostgreSQL database dump
--


-- Dumped from database version 17.9
-- Dumped by pg_dump version 17.9

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: anexo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.anexo (
    id integer NOT NULL,
    usuario_id integer NOT NULL,
    scope character varying(20) NOT NULL,
    scope_id integer NOT NULL,
    file_path character varying(500) NOT NULL,
    file_name character varying(255) NOT NULL,
    mime character varying(255) NOT NULL,
    file_size bigint NOT NULL,
    sha256 character(64) NOT NULL,
    descripcion character varying(1500),
    created_at timestamp without time zone DEFAULT '2026-12-01 13:17:29.136767'::timestamp without time zone NOT NULL
);


--
-- Name: anexo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.anexo_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: anexo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.anexo_id_seq OWNED BY public.anexo.id;


--
-- Name: diligent_account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_account (
    id integer NOT NULL,
    plan_id integer NOT NULL,
    usuario_id integer NOT NULL,
    codigo character varying(100) NOT NULL,
    nombre character varying(255) NOT NULL,
    tipo character varying(20) NOT NULL,
    moneda character varying(3) NOT NULL,
    es_personalizada boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    updated_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_account_moneda_check CHECK (((moneda)::text = ANY ((ARRAY['SLE'::character varying, 'USD'::character varying, 'EUR'::character varying, 'COP'::character varying])::text[]))),
    CONSTRAINT diligent_account_tipo_check CHECK (((tipo)::text = ANY ((ARRAY['asset'::character varying, 'liability'::character varying, 'equity'::character varying, 'revenue'::character varying, 'expense'::character varying])::text[])))
);


--
-- Name: diligent_account_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_account_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_account_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_account_id_seq OWNED BY public.diligent_account.id;


--
-- Name: diligent_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_audit (
    id integer NOT NULL,
    usuario_id integer NOT NULL,
    plan_id integer,
    accion character varying(20) NOT NULL,
    entidad character varying(20) NOT NULL,
    entidad_id integer,
    datos jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-12-02 18:07:55.389353'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_audit_accion_check CHECK (((accion)::text = ANY ((ARRAY['created'::character varying, 'updated'::character varying, 'deleted'::character varying, 'frame'::character varying])::text[]))),
    CONSTRAINT diligent_audit_entidad_check CHECK (((entidad)::text = ANY ((ARRAY['transaction'::character varying, 'plan'::character varying, 'account'::character varying, 'budget'::character varying, 'frame'::character varying])::text[])))
);


--
-- Name: diligent_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_audit_id_seq OWNED BY public.diligent_audit.id;


--
-- Name: diligent_budget; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_budget (
    id integer NOT NULL,
    plan_id integer NOT NULL,
    usuario_id integer NOT NULL,
    nombre character varying(255) NOT NULL,
    periodo character varying(20) NOT NULL,
    fecha_inicio date NOT NULL,
    fecha_fin date NOT NULL,
    moneda character varying(3) NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    updated_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_budget_moneda_check CHECK (((moneda)::text = ANY ((ARRAY['SLE'::character varying, 'USD'::character varying, 'EUR'::character varying, 'COP'::character varying])::text[]))),
    CONSTRAINT diligent_budget_periodo_check CHECK (((periodo)::text = ANY ((ARRAY['mensual'::character varying, 'trimestral'::character varying, 'anual'::character varying, 'unico'::character varying])::text[])))
);


--
-- Name: diligent_budget_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_budget_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_budget_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_budget_id_seq OWNED BY public.diligent_budget.id;


--
-- Name: diligent_budget_line; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_budget_line (
    id integer NOT NULL,
    budget_id integer NOT NULL,
    account_id integer NOT NULL,
    monto_presupuestado numeric(14,2) NOT NULL,
    moneda character varying(3) NOT NULL,
    CONSTRAINT diligent_budget_line_moneda_check CHECK (((moneda)::text = ANY ((ARRAY['SLE'::character varying, 'USD'::character varying, 'EUR'::character varying, 'COP'::character varying])::text[])))
);


--
-- Name: diligent_budget_line_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_budget_line_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_budget_line_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_budget_line_id_seq OWNED BY public.diligent_budget_line.id;


--
-- Name: diligent_export; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_export (
    id integer NOT NULL,
    usuario_id integer NOT NULL,
    plan_id integer,
    entity character varying(20) NOT NULL,
    entity_id integer,
    format character varying(10) NOT NULL,
    date_from date,
    date_to date,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_export_entity_check CHECK (((entity)::text = ANY ((ARRAY['entries'::character varying, 'budget'::character varying, 'plan'::character varying])::text[]))),
    CONSTRAINT diligent_export_format_check CHECK (((format)::text = ANY ((ARRAY['csv'::character varying, 'json'::character varying, 'pdf'::character varying, 'zip'::character varying])::text[])))
);


--
-- Name: diligent_export_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_export_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_export_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_export_id_seq OWNED BY public.diligent_export.id;


--
-- Name: diligent_plan; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_plan (
    id integer NOT NULL,
    usuario_id integer NOT NULL,
    nombre character varying(255) NOT NULL,
    tipo character varying(20) DEFAULT 'business'::character varying NOT NULL,
    fecha_inicio date NOT NULL,
    fecha_fin date,
    pais character(2) NOT NULL,
    proposito text,
    mision text,
    metas jsonb,
    proyecciones jsonb,
    moneda_principal character varying(3) DEFAULT 'SLE'::character varying NOT NULL,
    estado character varying(20) DEFAULT 'planificado'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    updated_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_plan_estado_check CHECK (((estado)::text = ANY ((ARRAY['planificado'::character varying, 'en_curso'::character varying, 'cerrado'::character varying])::text[]))),
    CONSTRAINT diligent_plan_moneda_check CHECK (((moneda_principal)::text = ANY ((ARRAY['SLE'::character varying, 'USD'::character varying, 'EUR'::character varying, 'COP'::character varying])::text[]))),
    CONSTRAINT diligent_plan_tipo_check CHECK (((tipo)::text = ANY ((ARRAY['business'::character varying, 'ministry'::character varying, 'personal'::character varying])::text[])))
);


--
-- Name: diligent_plan_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_plan_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_plan_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_plan_id_seq OWNED BY public.diligent_plan.id;


--
-- Name: diligent_transaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_transaction (
    id integer NOT NULL,
    usuario_id integer NOT NULL,
    transaction_id uuid NOT NULL,
    plan_id integer NOT NULL,
    budget_id integer,
    fecha date NOT NULL,
    descripcion character varying(255),
    tipo character varying(20) NOT NULL,
    source character varying(10) DEFAULT 'online'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    updated_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    receipt_id integer,
    CONSTRAINT diligent_transaction_source_check CHECK (((source)::text = ANY ((ARRAY['online'::character varying, 'offline'::character varying])::text[]))),
    CONSTRAINT diligent_transaction_tipo_check CHECK (((tipo)::text = ANY ((ARRAY['income'::character varying, 'expense'::character varying, 'transfer'::character varying, 'loan'::character varying, 'repayment'::character varying])::text[])))
);


--
-- Name: diligent_transaction_entry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.diligent_transaction_entry (
    id integer NOT NULL,
    transaction_id integer NOT NULL,
    account_id integer NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency character varying(3) NOT NULL,
    created_at timestamp without time zone DEFAULT '2026-11-30 11:51:11.844891'::timestamp without time zone NOT NULL,
    CONSTRAINT diligent_transaction_entry_currency_check CHECK (((currency)::text = ANY ((ARRAY['SLE'::character varying, 'USD'::character varying, 'EUR'::character varying, 'COP'::character varying])::text[])))
);


--
-- Name: diligent_transaction_entry_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_transaction_entry_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_transaction_entry_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_transaction_entry_id_seq OWNED BY public.diligent_transaction_entry.id;


--
-- Name: diligent_transaction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.diligent_transaction_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: diligent_transaction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.diligent_transaction_id_seq OWNED BY public.diligent_transaction.id;


--
-- Name: anexo id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anexo ALTER COLUMN id SET DEFAULT nextval('public.anexo_id_seq'::regclass);


--
-- Name: diligent_account id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_account ALTER COLUMN id SET DEFAULT nextval('public.diligent_account_id_seq'::regclass);


--
-- Name: diligent_audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_audit ALTER COLUMN id SET DEFAULT nextval('public.diligent_audit_id_seq'::regclass);


--
-- Name: diligent_budget id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget ALTER COLUMN id SET DEFAULT nextval('public.diligent_budget_id_seq'::regclass);


--
-- Name: diligent_budget_line id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget_line ALTER COLUMN id SET DEFAULT nextval('public.diligent_budget_line_id_seq'::regclass);


--
-- Name: diligent_export id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_export ALTER COLUMN id SET DEFAULT nextval('public.diligent_export_id_seq'::regclass);


--
-- Name: diligent_plan id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_plan ALTER COLUMN id SET DEFAULT nextval('public.diligent_plan_id_seq'::regclass);


--
-- Name: diligent_transaction id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction ALTER COLUMN id SET DEFAULT nextval('public.diligent_transaction_id_seq'::regclass);


--
-- Name: diligent_transaction_entry id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction_entry ALTER COLUMN id SET DEFAULT nextval('public.diligent_transaction_entry_id_seq'::regclass);


--
-- Name: anexo anexo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anexo
    ADD CONSTRAINT anexo_pkey PRIMARY KEY (id);


--
-- Name: anexo anexo_usuario_scope_sha256_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anexo
    ADD CONSTRAINT anexo_usuario_scope_sha256_key UNIQUE (usuario_id, scope, scope_id, sha256);


--
-- Name: diligent_account diligent_account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_account
    ADD CONSTRAINT diligent_account_pkey PRIMARY KEY (id);


--
-- Name: diligent_account diligent_account_plan_codigo_moneda_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_account
    ADD CONSTRAINT diligent_account_plan_codigo_moneda_key UNIQUE (plan_id, codigo, moneda);


--
-- Name: diligent_audit diligent_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_audit
    ADD CONSTRAINT diligent_audit_pkey PRIMARY KEY (id);


--
-- Name: diligent_budget_line diligent_budget_line_budget_account_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget_line
    ADD CONSTRAINT diligent_budget_line_budget_account_key UNIQUE (budget_id, account_id);


--
-- Name: diligent_budget_line diligent_budget_line_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget_line
    ADD CONSTRAINT diligent_budget_line_pkey PRIMARY KEY (id);


--
-- Name: diligent_budget diligent_budget_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget
    ADD CONSTRAINT diligent_budget_pkey PRIMARY KEY (id);


--
-- Name: diligent_export diligent_export_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_export
    ADD CONSTRAINT diligent_export_pkey PRIMARY KEY (id);


--
-- Name: diligent_plan diligent_plan_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_plan
    ADD CONSTRAINT diligent_plan_pkey PRIMARY KEY (id);


--
-- Name: diligent_transaction_entry diligent_transaction_entry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction_entry
    ADD CONSTRAINT diligent_transaction_entry_pkey PRIMARY KEY (id);


--
-- Name: diligent_transaction diligent_transaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_pkey PRIMARY KEY (id);


--
-- Name: diligent_transaction diligent_transaction_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_transaction_id_key UNIQUE (transaction_id);


--
-- Name: anexo_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX anexo_scope_idx ON public.anexo USING btree (scope, scope_id);


--
-- Name: anexo_usuario_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX anexo_usuario_idx ON public.anexo USING btree (usuario_id);


--
-- Name: diligent_account_plan_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_account_plan_idx ON public.diligent_account USING btree (plan_id);


--
-- Name: diligent_audit_plan_fecha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_audit_plan_fecha_idx ON public.diligent_audit USING btree (plan_id, created_at);


--
-- Name: diligent_audit_usuario_fecha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_audit_usuario_fecha_idx ON public.diligent_audit USING btree (usuario_id, created_at);


--
-- Name: diligent_budget_plan_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_budget_plan_idx ON public.diligent_budget USING btree (plan_id);


--
-- Name: diligent_plan_usuario_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_plan_usuario_idx ON public.diligent_plan USING btree (usuario_id);


--
-- Name: diligent_transaction_entry_account_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_transaction_entry_account_idx ON public.diligent_transaction_entry USING btree (account_id);


--
-- Name: diligent_transaction_entry_transaction_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_transaction_entry_transaction_idx ON public.diligent_transaction_entry USING btree (transaction_id);


--
-- Name: diligent_transaction_plan_fecha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_transaction_plan_fecha_idx ON public.diligent_transaction USING btree (plan_id, fecha);


--
-- Name: diligent_transaction_usuario_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX diligent_transaction_usuario_idx ON public.diligent_transaction USING btree (usuario_id);


--
-- Name: diligent_audit diligent_audit_no_update_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER diligent_audit_no_update_delete BEFORE DELETE OR UPDATE ON public.diligent_audit FOR EACH ROW EXECUTE FUNCTION public.diligent_audit_inmutable();


--
-- Name: anexo anexo_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.anexo
    ADD CONSTRAINT anexo_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_account diligent_account_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_account
    ADD CONSTRAINT diligent_account_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.diligent_plan(id) ON DELETE CASCADE;


--
-- Name: diligent_account diligent_account_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_account
    ADD CONSTRAINT diligent_account_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_audit diligent_audit_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_audit
    ADD CONSTRAINT diligent_audit_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.diligent_plan(id) ON DELETE SET NULL;


--
-- Name: diligent_audit diligent_audit_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_audit
    ADD CONSTRAINT diligent_audit_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_budget_line diligent_budget_line_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget_line
    ADD CONSTRAINT diligent_budget_line_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.diligent_account(id) ON DELETE CASCADE;


--
-- Name: diligent_budget_line diligent_budget_line_budget_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget_line
    ADD CONSTRAINT diligent_budget_line_budget_id_fkey FOREIGN KEY (budget_id) REFERENCES public.diligent_budget(id) ON DELETE CASCADE;


--
-- Name: diligent_budget diligent_budget_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget
    ADD CONSTRAINT diligent_budget_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.diligent_plan(id) ON DELETE CASCADE;


--
-- Name: diligent_budget diligent_budget_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_budget
    ADD CONSTRAINT diligent_budget_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_export diligent_export_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_export
    ADD CONSTRAINT diligent_export_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.diligent_plan(id) ON DELETE SET NULL;


--
-- Name: diligent_export diligent_export_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_export
    ADD CONSTRAINT diligent_export_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_plan diligent_plan_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_plan
    ADD CONSTRAINT diligent_plan_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- Name: diligent_transaction diligent_transaction_budget_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_budget_id_fkey FOREIGN KEY (budget_id) REFERENCES public.diligent_budget(id) ON DELETE SET NULL;


--
-- Name: diligent_transaction_entry diligent_transaction_entry_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction_entry
    ADD CONSTRAINT diligent_transaction_entry_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.diligent_account(id) ON DELETE RESTRICT;


--
-- Name: diligent_transaction_entry diligent_transaction_entry_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction_entry
    ADD CONSTRAINT diligent_transaction_entry_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.diligent_transaction(id) ON DELETE CASCADE;


--
-- Name: diligent_transaction diligent_transaction_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.diligent_plan(id) ON DELETE CASCADE;


--
-- Name: diligent_transaction diligent_transaction_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.anexo(id) ON DELETE SET NULL;


--
-- Name: diligent_transaction diligent_transaction_usuario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.diligent_transaction
    ADD CONSTRAINT diligent_transaction_usuario_id_fkey FOREIGN KEY (usuario_id) REFERENCES public.usuario(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--


