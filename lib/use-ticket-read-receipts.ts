"use client";

import { useEffect, useState, type RefObject } from "react";
import { supabase } from "./supabase";

const emptyReceipts: ReadonlySet<string> = new Set();
const pageSize = 250;

export function useTicketReadReceipts(
  viewerId: string,
  ticketId: string | null,
  panelRef: RefObject<HTMLDivElement | null>,
  canMarkSeen: boolean,
) {
  const key = viewerId && ticketId ? viewerId + ":" + ticketId : "";
  const [snapshot, setSnapshot] = useState<{ key: string; ids: ReadonlySet<string> }>();

  useEffect(() => {
    if (!key || !ticketId) return;
    let active = true;
    let fetching = false;
    let saving = false;
    const known = new Set<string>();
    const pending = new Set<string>();
    const abort = new AbortController();

    const add = (ids: string[]) => {
      if (!active) return;
      let changed = false;
      for (const id of ids) {
        if (!known.has(id)) {
          known.add(id);
          changed = true;
        }
        pending.delete(id);
      }
      if (changed) setSnapshot({ key, ids: new Set(known) });
    };

    const refresh = async () => {
      if (fetching || !active || document.visibilityState !== "visible") return;
      fetching = true;
      try {
        let cursor: string | undefined;
        while (active) {
          let query = supabase.from("ticket_message_read_receipts").select("message_id")
            .eq("ticket_id", ticketId).order("message_id").limit(pageSize).abortSignal(abort.signal);
          if (cursor) query = query.gt("message_id", cursor);
          const { data, error } = await query;
          if (error || !data?.length) break;
          add(data.map((row) => row.message_id));
          if (data.length < pageSize) break;
          cursor = data[data.length - 1].message_id;
        }
      } finally {
        fetching = false;
      }
    };

    const flush = async () => {
      if (!active || saving || pending.size === 0) return;
      saving = true;
      try {
        while (active && pending.size > 0) {
          const batch = [...pending].slice(0, pageSize);
          const { error } = await supabase.from("ticket_message_read_receipts").upsert(
            batch.map((message_id) => ({ message_id, ticket_id: ticketId })),
            { onConflict: "message_id", ignoreDuplicates: true },
          );
          if (error) {
            // A reply may have just been deleted while its receipt was queued.
            if (error.code === "23503" || error.code === "42501") batch.forEach((id) => pending.delete(id));
            break;
          }
          add(batch);
        }
      } finally {
        saving = false;
      }
    };

    const visible = new Set<Element>();
    const observed = new Set<Element>();
    let panel: HTMLDivElement | null = null;
    let queuedFlush: number | undefined;
    const markVisible = () => {
      if (!active || document.visibilityState !== "visible") return;
      for (const node of visible) {
        const id = node.getAttribute("data-ticket-receipt-id");
        if (id && panel?.contains(node) && !known.has(id)) pending.add(id);
      }
      if (pending.size && queuedFlush === undefined) {
        queuedFlush = window.setTimeout(() => { queuedFlush = undefined; void flush(); }, 100);
      }
    };
    const intersection = canMarkSeen ? new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      markVisible();
    }) : null;
    const syncMarkers = () => {
      panel = panelRef.current;
      const markers = new Set(panel?.querySelectorAll("[data-ticket-receipt-id]"));
      for (const node of observed) {
        if (markers.has(node)) continue;
        intersection?.unobserve(node);
        observed.delete(node);
        visible.delete(node);
      }
      for (const node of markers) {
        if (observed.has(node)) continue;
        observed.add(node);
        intersection?.observe(node);
      }
    };
    const mutations = intersection ? new MutationObserver(syncMarkers) : null;
    if (mutations) {
      if (panelRef.current) mutations.observe(panelRef.current, { childList: true, subtree: true });
      syncMarkers();
    }

    const channel = supabase.channel("ticket-receipts:" + ticketId + ":" + crypto.randomUUID())
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "ticket_message_read_receipts", filter: "ticket_id=eq." + ticketId,
      }, ({ new: row }) => {
        if (typeof row.message_id === "string") add([row.message_id]);
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") void refresh();
      });
    const sync = () => {
      if (document.visibilityState !== "visible") return;
      markVisible();
      void refresh();
      void flush();
    };
    void refresh();
    const retry = window.setInterval(sync, 30000);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      active = false;
      abort.abort();
      window.clearInterval(retry);
      window.clearTimeout(queuedFlush);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
      intersection?.disconnect();
      mutations?.disconnect();
      void supabase.removeChannel(channel);
    };
  }, [key, ticketId, panelRef, canMarkSeen]);

  return snapshot?.key === key ? snapshot.ids : emptyReceipts;
}