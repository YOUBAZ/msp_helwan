"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Mail, RefreshCw, Send, Users } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorText,
  inputCls,
  labelCls,
  PageTitle,
} from "@/components/dashboard/ui";
import { useAuth } from "@/lib/auth";
import type { AdminEvent } from "@/lib/types";

type AudienceType = "event" | "subscribers" | "members" | "custom";

type PreviewResult = {
  totalCount: number;
  sample: { email: string; name: string }[];
  mailEnabled: boolean;
};

type CampaignSummary = {
  id: string;
  subject: string;
  heading: string;
  audienceType: AudienceType;
  eventId: string | null;
  includeTicketQr: boolean;
  status: "queued" | "sending" | "completed" | "partial";
  totalCount: number;
  sentCount: number;
  failedCount: number;
  pendingCount?: number;
  createdAt: string;
  completedAt: string | null;
  createdByName?: string | null;
};

type CampaignDetail = CampaignSummary & {
  deliveries: {
    id: string;
    email: string;
    name: string;
    status: "pending" | "sent" | "failed";
    error: string | null;
    sentAt: string | null;
  }[];
};

function parseCustomRecipients(raw: string): { email: string; name?: string }[] {
  const tokens = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return tokens.map((token) => {
    const m = /^(.+?)\s*<([^>]+)>$/.exec(token);
    if (m) return { name: m[1].trim(), email: m[2].trim() };
    return { email: token };
  });
}

const COMMON_VARS = ["{{firstName}}", "{{name}}"];
const EVENT_VARS = [
  "{{eventTitle}}",
  "{{venue}}",
  "{{venueMapUrl}}",
  "{{interviewTime}}",
  "{{ticketLink}}",
];

export default function MailCampaignsPage() {
  const { call, can } = useAuth();
  const [events, setEvents] = useState<AdminEvent[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [selected, setSelected] = useState<CampaignDetail | null>(null);

  const [audienceType, setAudienceType] = useState<AudienceType>("event");
  const [eventId, setEventId] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "confirmed" | "waitlisted" | "cancelled" | "all"
  >("confirmed");
  const [interviewFilter, setInterviewFilter] = useState<
    "all" | "booked" | "not_booked" | "checked_in"
  >("all");
  const [includeTicketQr, setIncludeTicketQr] = useState(false);
  const [customRaw, setCustomRaw] = useState("");

  const [subject, setSubject] = useState("");
  const [heading, setHeading] = useState("");
  const [body, setBody] = useState("");
  const [buttonLabel, setButtonLabel] = useState("");
  const [buttonUrl, setButtonUrl] = useState("");

  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [evList, campList] = await Promise.all([
        can("events.manage") || can("events.checkin")
          ? call<AdminEvent[]>("/admin/events")
          : Promise.resolve([]),
        call<CampaignSummary[]>("/admin/mail/campaigns"),
      ]);
      setEvents(evList);
      setEventId((id) => id || evList[0]?.id || "");
      setCampaigns(campList);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [call, can]);

  useEffect(() => {
    if (can("mail.send")) void load();
  }, [can, load]);

  const audiencePayload = useMemo(() => {
    return {
      audienceType,
      eventId: audienceType === "event" && eventId ? eventId : undefined,
      includeTicketQr: audienceType === "event" ? includeTicketQr : false,
      eventFilter:
        audienceType === "event"
          ? { status: statusFilter, interviewFilter }
          : undefined,
      customRecipients:
        audienceType === "custom" ? parseCustomRecipients(customRaw) : undefined,
    };
  }, [
    audienceType,
    eventId,
    includeTicketQr,
    statusFilter,
    interviewFilter,
    customRaw,
  ]);

  if (!can("mail.send")) {
    return <Empty text="You don't have permission to send custom emails." />;
  }

  const insertPlaceholder = (token: string) => {
    setBody((b) => (b ? `${b}${b.endsWith(" ") || b.endsWith("\n") ? "" : " "}${token}` : token));
  };

  const runPreview = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<PreviewResult>("/admin/mail/preview", {
        method: "POST",
        body: JSON.stringify(audiencePayload),
      });
      setPreview(res);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<{ sent: boolean; to: string; mailEnabled: boolean }>(
        "/admin/mail/test",
        {
          method: "POST",
          body: JSON.stringify({
            subject,
            heading,
            body,
            buttonLabel: buttonLabel.trim() || null,
            buttonUrl: buttonUrl.trim() || null,
            eventId: audienceType === "event" && eventId ? eventId : undefined,
            includeTicketQr: audienceType === "event" ? includeTicketQr : false,
          }),
        },
      );
      setNotice(
        res.sent
          ? `Test email sent to ${res.to}.`
          : res.mailEnabled
            ? `Failed to send test email to ${res.to}.`
            : "SMTP_HOST is not configured on the server; email sending is disabled.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendCampaign = async () => {
    const countLabel = preview ? `${preview.totalCount} recipients` : "the selected audience";
    if (!confirm(`Send "${subject}" to ${countLabel}?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<CampaignSummary>("/admin/mail/campaigns", {
        method: "POST",
        body: JSON.stringify({
          ...audiencePayload,
          subject,
          heading,
          body,
          buttonLabel: buttonLabel.trim() || null,
          buttonUrl: buttonUrl.trim() || null,
        }),
      });
      setNotice(
        `Campaign processed: ${res.sentCount} sent, ${res.failedCount} failed` +
          (res.pendingCount ? `, ${res.pendingCount} remaining.` : "."),
      );
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const continueCampaign = async (id: string, action: "process" | "retry") => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await call<CampaignSummary>(`/admin/mail/campaigns/${id}/${action}`, {
        method: "POST",
      });
      setNotice(
        `Updated: ${res.sentCount} sent, ${res.failedCount} failed` +
          (res.pendingCount ? `, ${res.pendingCount} remaining.` : "."),
      );
      await load();
      if (selected?.id === id) {
        setSelected(await call<CampaignDetail>(`/admin/mail/campaigns/${id}`));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openDetail = async (id: string) => {
    setError("");
    try {
      setSelected(await call<CampaignDetail>(`/admin/mail/campaigns/${id}`));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <PageTitle eyebrow="Communications" title="Custom Mail" />
      <ErrorText error={error} />
      {notice && (
        <div
          role="status"
          className="mb-6 rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-bold text-blue-900"
        >
          {notice}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <Card className="p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Mail size={18} className="text-orange-600" />
            <h2 className="text-lg font-black text-blue-900">Compose Email</h2>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 sm:col-span-2">
              <span className={labelCls}>Audience</span>
              <select
                value={audienceType}
                onChange={(e) => {
                  setAudienceType(e.target.value as AudienceType);
                  setPreview(null);
                }}
                className={inputCls}
              >
                <option value="event">Event applicants / registrants</option>
                <option value="subscribers">Newsletter subscribers</option>
                <option value="members">Club members (dashboard users)</option>
                <option value="custom">Custom email list</option>
              </select>
            </label>

            {audienceType === "event" && (
              <>
                <label className="space-y-1.5 sm:col-span-2">
                  <span className={labelCls}>Event</span>
                  <select
                    value={eventId}
                    onChange={(e) => {
                      setEventId(e.target.value);
                      setPreview(null);
                    }}
                    className={inputCls}
                  >
                    {events.length === 0 && <option value="">No events found</option>}
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className={labelCls}>Registration status</span>
                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value as typeof statusFilter);
                      setPreview(null);
                    }}
                    className={inputCls}
                  >
                    <option value="confirmed">Confirmed</option>
                    <option value="waitlisted">Waitlisted</option>
                    <option value="cancelled">Cancelled</option>
                    <option value="all">All statuses</option>
                  </select>
                </label>

                <label className="space-y-1.5">
                  <span className={labelCls}>Interview / Check-in filter</span>
                  <select
                    value={interviewFilter}
                    onChange={(e) => {
                      setInterviewFilter(e.target.value as typeof interviewFilter);
                      setPreview(null);
                    }}
                    className={inputCls}
                  >
                    <option value="all">Everyone</option>
                    <option value="booked">Booked interview</option>
                    <option value="not_booked">Not booked yet</option>
                    <option value="checked_in">Checked in</option>
                  </select>
                </label>

                <label className="flex items-center gap-2.5 sm:col-span-2 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={includeTicketQr}
                    onChange={(e) => setIncludeTicketQr(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-orange-600"
                  />
                  <span className="text-sm font-semibold text-slate-700">
                    Attach each applicant&apos;s entrance QR code
                  </span>
                </label>
              </>
            )}

            {audienceType === "custom" && (
              <label className="space-y-1.5 sm:col-span-2">
                <span className={labelCls}>
                  Recipients (one per line or comma-separated; supports Name &lt;email&gt;)
                </span>
                <textarea
                  rows={4}
                  value={customRaw}
                  onChange={(e) => {
                    setCustomRaw(e.target.value);
                    setPreview(null);
                  }}
                  placeholder={"ahmed@example.com\nSara Ali <sara@example.com>"}
                  className={inputCls}
                />
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" disabled={busy} onClick={() => void runPreview()}>
              <Users size={16} /> Preview recipients
            </Button>
            {preview && (
              <span className="text-sm font-bold text-slate-700">
                {preview.totalCount} recipient{preview.totalCount === 1 ? "" : "s"}
                {!preview.mailEnabled && " (SMTP disabled on server)"}
              </span>
            )}
          </div>

          {preview && preview.sample.length > 0 && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">
              <p className="font-black uppercase tracking-widest text-slate-500 mb-1">
                Sample ({Math.min(preview.sample.length, 10)} of {preview.totalCount})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {preview.sample.map((r) => (
                  <span
                    key={r.email}
                    className="rounded-lg bg-white px-2 py-1 border border-slate-200 font-medium"
                  >
                    {r.name && r.name !== "there" ? `${r.name} <${r.email}>` : r.email}
                  </span>
                ))}
              </div>
            </div>
          )}

          <hr className="border-slate-200" />

          <div className="space-y-4">
            <label className="block space-y-1.5">
              <span className={labelCls}>Email subject</span>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                maxLength={160}
                placeholder="Important update from MSP Tech Club"
                className={inputCls}
              />
            </label>

            <label className="block space-y-1.5">
              <span className={labelCls}>Email heading</span>
              <input
                value={heading}
                onChange={(e) => setHeading(e.target.value)}
                maxLength={160}
                placeholder="Hello {{firstName}}!"
                className={inputCls}
              />
            </label>

            <div className="space-y-1.5">
              <span className={labelCls}>Message body</span>
              <textarea
                rows={7}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={10000}
                placeholder="Write your message here. Separate paragraphs with a blank line."
                className={inputCls}
              />
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[11px] font-bold text-slate-500 mr-1">
                  Insert variable:
                </span>
                {[...COMMON_VARS, ...(audienceType === "event" ? EVENT_VARS : [])].map(
                  (v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => insertPlaceholder(v)}
                      className="rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-0.5 text-xs font-mono text-blue-900"
                    >
                      {v}
                    </button>
                  ),
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <label className="space-y-1.5">
                <span className={labelCls}>Button label (optional)</span>
                <input
                  value={buttonLabel}
                  onChange={(e) => setButtonLabel(e.target.value)}
                  maxLength={60}
                  placeholder="Open my ticket"
                  className={inputCls}
                />
              </label>
              <label className="space-y-1.5">
                <span className={labelCls}>Button URL (optional)</span>
                <input
                  value={buttonUrl}
                  onChange={(e) => setButtonUrl(e.target.value)}
                  maxLength={500}
                  placeholder="https://... or {{ticketLink}}"
                  className={inputCls}
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <Button
              variant="ghost"
              disabled={busy || !subject.trim() || !heading.trim() || !body.trim()}
              onClick={() => void sendTest()}
            >
              Send test to me
            </Button>
            <Button
              disabled={busy || !subject.trim() || !heading.trim() || !body.trim()}
              onClick={() => void sendCampaign()}
            >
              <Send size={16} /> Send campaign
            </Button>
          </div>
        </Card>

        <div className="space-y-6">
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-black text-blue-900">Recent Campaigns</h2>
              <Button variant="ghost" disabled={busy} onClick={() => void load()}>
                <RefreshCw size={14} /> Refresh
              </Button>
            </div>

            {campaigns.length === 0 ? (
              <p className="text-sm text-slate-500">No custom campaigns sent yet.</p>
            ) : (
              <div className="space-y-3">
                {campaigns.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-slate-200 p-3.5 space-y-2 hover:border-slate-300"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetail(c.id)}
                        className="text-left font-bold text-blue-900 hover:underline"
                      >
                        {c.subject}
                      </button>
                      <Badge tone={c.status === "completed" ? "green" : "orange"}>
                        {c.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-500">
                      Audience: <span className="font-semibold">{c.audienceType}</span> · Sent{" "}
                      {c.sentCount}/{c.totalCount}
                      {c.failedCount > 0 && ` · ${c.failedCount} failed`}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {c.sentCount + c.failedCount < c.totalCount && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void continueCampaign(c.id, "process")}
                        >
                          Continue sending
                        </Button>
                      )}
                      {c.failedCount > 0 && (
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void continueCampaign(c.id, "retry")}
                        >
                          Retry failed
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {selected && (
            <Card className="p-6 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-black text-blue-900 truncate">{selected.subject}</h3>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                  Close
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                {selected.deliveries.map((d) => (
                  <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 truncate">{d.email}</p>
                      {d.error && <p className="text-red-600 truncate">{d.error}</p>}
                    </div>
                    <Badge
                      tone={
                        d.status === "sent"
                          ? "green"
                          : d.status === "failed"
                            ? "red"
                            : "slate"
                      }
                    >
                      {d.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
