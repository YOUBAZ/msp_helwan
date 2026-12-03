"use client";

import { useCallback, useEffect, useState } from "react";
import BoardCalendar, {
  type CalendarView,
  type EventPayload,
} from "@/components/dashboard/BoardCalendar";
import { Empty, ErrorText, PageTitle } from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";
import type { CalendarResponse } from "@/lib/calendar";

export default function CalendarPage() {
  const { call } = useAuth();
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [error, setError] = useState("");
  const [view, setView] = useState<CalendarView>("month");
  const [anchor, setAnchor] = useState<Date>(() => new Date());

  const load = useCallback(async () => {
    setError("");
    try {
      setData(await call<CalendarResponse>("/admin/calendar"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [call]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (payload: EventPayload) => {
    await call("/admin/calendar", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    await load();
  };

  const handleUpdate = async (id: string, payload: EventPayload) => {
    await call(`/admin/calendar/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    await load();
  };

  const handleDelete = async (id: string) => {
    await call(`/admin/calendar/${id}`, { method: "DELETE" });
    await load();
  };

  return (
    <div className="space-y-8">
      <PageTitle eyebrow="Leadership" title="Board Calendar" />
      <ErrorText error={error} />
      {!data && !error && (
        <Empty text="Loading calendar..." />
      )}
      {data && (
        <BoardCalendar
          events={data.events}
          canManage={data.canManage}
          allowedAudiences={data.audiences}
          view={view}
          anchor={anchor}
          onViewChange={setView}
          onAnchorChange={setAnchor}
          onCreate={handleCreate}
          onUpdate={handleUpdate}
          onDelete={handleDelete}
        />
      )}
    </div>
  );
}
