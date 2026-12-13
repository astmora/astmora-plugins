import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { resolveApiUrl } from "@/lib/apiClient";
import type { StudioChangeEvent } from "@/types";

function scopedQueryKeysForEvent(ev: StudioChangeEvent): (readonly unknown[])[] {
  const pid = ev.projectId;
  const et = (ev.entityType || "").toLowerCase();

  if (!pid) {
    return [["projects"], ["myWork"], ["notifications"]];
  }

  switch (et) {
    case "screen":
    case "edge":
    case "prd_block":
    case "pin":
    case "epic":
    case "snapshot":
      return [["workspace", pid]];
    case "work_item":
      return [["workItems", pid], ["myWork"]];
    case "intake":
      return [["intake", pid]];
    case "cycle":
      return [["cycles", pid]];
    case "module":
      return [["modules", pid]];
    case "comment":
      return [["comments", pid]];
    case "qa":
    case "test_case":
    case "test_run":
    case "test_plan":
    case "test_suite":
      return [["qa", pid]];
    case "api_collection":
    case "api_request":
    case "api_environment":
      return [["apifox", pid]];
    case "test_scenario":
    case "automation_run":
      return [["automation", pid], ["qa", pid]];
    case "project":
      return [["projects"], ["workspace", pid]];
    default:
      return [["projects"], ["workspace", pid]];
  }
}

export function useSseSync(onEvent?: (ev: StudioChangeEvent) => void) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    let closed = false;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const pendingKeys = new Map<string, readonly unknown[]>();

    const enqueueInvalidations = (keys: (readonly unknown[])[]) => {
      for (const key of keys) {
        pendingKeys.set(JSON.stringify(key), key);
      }
      if (!flushTimer) {
        flushTimer = setTimeout(() => {
          flushTimer = null;
          if (closed) return;
          const batch = Array.from(pendingKeys.values());
          pendingKeys.clear();
          for (const queryKey of batch) {
            void qc.invalidateQueries({ queryKey });
          }
        }, 150);
      }
    };

    const connect = () => {
      if (closed) return;
      const url = resolveApiUrl("/api/events");

      es = new EventSource(url);
      es.addEventListener("connected", () => {
        if (!closed) setConnected(true);
      });
      es.addEventListener("studio_change", (raw) => {
        try {
          const ev = JSON.parse((raw as MessageEvent).data) as StudioChangeEvent;
          onEventRef.current?.(ev);
          enqueueInvalidations(scopedQueryKeysForEvent(ev));
        } catch {
          // ignore malformed event frames
        }
      });
      es.onerror = () => {
        if (!closed) {
          setConnected(false);
          es?.close();
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      setConnected(false);
      es?.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (flushTimer) clearTimeout(flushTimer);
    };
  }, [qc]);

  return { connected };
}
