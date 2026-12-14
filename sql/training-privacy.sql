-- Retire the old application corpus on existing installations.
begin;
drop table if exists public.training_corpus;
drop function if exists private.sync_corpus_date();
update public.system_config set data = data - 'autoThreatTelemetry'
where id = 'global_settings' and data ? 'autoThreatTelemetry';
commit;
