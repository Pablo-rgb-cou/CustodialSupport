begin;

-- Limit edits to the message body. Ownership, ticket, and visibility cannot be changed.
revoke update on table public.ticket_messages from authenticated;
grant update (message), delete on table public.ticket_messages to authenticated;

create policy ticket_messages_admin_update_own_reply
  on public.ticket_messages
  for update
  to authenticated
  using (
    sender_id = (select auth.uid()) and is_internal is false
    and exists (
      select 1 from public.profiles
      where id = (select auth.uid()) and role = 'admin'
    )
  )
  with check (
    sender_id = (select auth.uid()) and is_internal is false
    and exists (
      select 1 from public.profiles
      where id = (select auth.uid()) and role = 'admin'
    )
  );

create policy ticket_messages_admin_delete_own_reply
  on public.ticket_messages
  for delete
  to authenticated
  using (
    sender_id = (select auth.uid()) and is_internal is false
    and exists (
      select 1 from public.profiles
      where id = (select auth.uid()) and role = 'admin'
    )
  );

-- Keep the original body in the request payload even for long replies.
create function public.manage_own_ticket_reply(
  reply_id uuid,
  reply_ticket_id uuid,
  original_message text,
  replacement_message text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  changed_id uuid;
begin
  if replacement_message is null then
    delete from public.ticket_messages
    where id = reply_id and ticket_id = reply_ticket_id
      and sender_id = (select auth.uid()) and message = original_message
    returning id into changed_id;
  else
    update public.ticket_messages
    set message = replacement_message
    where id = reply_id and ticket_id = reply_ticket_id
      and sender_id = (select auth.uid()) and message = original_message
    returning id into changed_id;
  end if;
  return changed_id;
end;
$$;

revoke execute on function public.manage_own_ticket_reply(uuid, uuid, text, text) from public, anon;
grant execute on function public.manage_own_ticket_reply(uuid, uuid, text, text) to authenticated;

commit;
