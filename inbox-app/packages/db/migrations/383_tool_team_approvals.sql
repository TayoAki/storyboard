/*
 * In a team, one person's approval may be written down while a second is still
 * needed. For a tool call that first approval counts only when it was given on
 * the screen that shows exactly what would be sent, like the last one.
 */
create function tool_call_team_approval() returns trigger language plpgsql as $$
begin
  if exists (select 1 from actions_log a where a.id = new.action_id and a.type = 'call_tool')
     and not exists (select 1 from tool_calls c where c.action_id = new.action_id and c.status = 'approved' and c.approved_digest = c.digest) then
    raise exception 'Open Connected tools, Waiting to approve this. It shows exactly what would be sent, and to whom.';
  end if;
  return new;
end $$;
create trigger tool_call_team_approval before insert or update of decision on team_approvals for each row
  when (new.decision = 'approve') execute function tool_call_team_approval();
