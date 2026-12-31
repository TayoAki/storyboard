-- When only admins may send, a rule that sends by itself is theirs to make too:
-- otherwise a member could have a rule send what they may not send by hand.
-- As with locked rules, code that does not say who is asking is refused.
create function rule_sends_alone(r rules) returns boolean language sql stable as $$
  select r.enabled and r.trust_level = 'auto_all' and exists (select 1 from jsonb_array_elements(r.actions) a where a->>'type' in ('reply', 'forward', 'send_lead_email'));
$$;

create function team_rule_send_guard() returns trigger language plpgsql as $$
begin
  if not rule_sends_alone(new)
     or rule_setting('app.team_role') in ('owner', 'admin')
     or rule_setting('app.rule_reason') is not null                           -- a renamed or merged category, carried through
     or not exists (select 1 from team_settings where mail_account_id = new.mail_account_id and send_by = 'admin')
     or (tg_op = 'UPDATE' and to_jsonb(new) - 'position' = to_jsonb(old) - 'position') then
    return new;
  end if;
  raise exception 'In this team only the owner and admins can send email, so only they can make or change a rule that sends by itself. Choose “ask me first” for sending, or ask an admin.' using errcode = 'IBL02';
end $$;
create trigger rules_team_send before insert or update on rules for each row execute function team_rule_send_guard();
