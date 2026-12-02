begin;

create table public.ticket_message_read_receipts (
  message_id uuid primary key references public.ticket_messages(id) on delete cascade,
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  seen_at timestamptz not null default now()
);
create index ticket_message_read_receipts_ticket_idx
  on public.ticket_message_read_receipts (ticket_id, message_id);

alter table public.ticket_message_read_receipts enable row level security;
revoke all on public.ticket_message_read_receipts from public, anon, authenticated;
grant select, insert (message_id, ticket_id) on public.ticket_message_read_receipts to authenticated;

-- Reuse the message read policy to restrict receipt visibility to participants.
create policy ticket_read_receipts_select_visible_message
  on public.ticket_message_read_receipts
  for select to authenticated
  using (
    exists (
      select 1 from public.ticket_messages as message
      where message.id = message_id
        and message.ticket_id = ticket_message_read_receipts.ticket_id
        and message.is_internal is false
    )
  );

create policy ticket_read_receipts_insert_as_recipient
  on public.ticket_message_read_receipts
  for insert to authenticated
  with check (
    exists (
      select 1
      from public.ticket_messages as message
      join public.support_tickets as ticket on ticket.id = message.ticket_id
      where message.id = message_id
        and message.ticket_id = ticket_message_read_receipts.ticket_id
        and message.is_internal is false
        and message.sender_id <> (select auth.uid())
        and (
          (ticket.client_id = (select auth.uid()) and message.sender_id <> ticket.client_id)
          or (message.sender_id = ticket.client_id and (select public.is_admin()))
        )
    )
  );

alter publication supabase_realtime add table public.ticket_message_read_receipts;

commit;