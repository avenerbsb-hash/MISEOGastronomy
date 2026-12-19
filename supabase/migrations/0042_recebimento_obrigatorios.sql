-- =====================================================================
-- 0042 — Recebimento: dados cruciais obrigatórios
-- Sem leitura automática das fotos: o estoquista fotografa e digita.
-- Por isso fornecedor, lote e validade do fabricante passam a ser
-- obrigatórios (as fotos da nota, da etiqueta e da balança são exigidas
-- pelo app antes de salvar). Vale só para registros novos: o que já foi
-- recebido não muda. Pode rodar de novo.
-- =====================================================================

create or replace function calc.tg_recebimento_obrigatorios() returns trigger
language plpgsql set search_path = public, calc as $$
begin
  if tg_table_name = 'recebimentos_proteina' then
    if nullif(btrim(coalesce(new.fornecedor, '')), '') is null then
      raise exception 'Informe o fornecedor' using errcode = 'check_violation';
    end if;
  else
    if nullif(btrim(coalesce(new.lote_fabricante, '')), '') is null then
      raise exception 'Caixa %: informe o lote da etiqueta', new.numero using errcode = 'check_violation';
    end if;
    if new.validade_fabricante is null then
      raise exception 'Caixa %: informe a validade da etiqueta', new.numero using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists obrigatorios on recebimentos_proteina;
create trigger obrigatorios before insert on recebimentos_proteina
  for each row execute function calc.tg_recebimento_obrigatorios();
drop trigger if exists obrigatorios on caixas_recebidas;
create trigger obrigatorios before insert on caixas_recebidas
  for each row execute function calc.tg_recebimento_obrigatorios();

revoke all on function calc.tg_recebimento_obrigatorios() from public;
