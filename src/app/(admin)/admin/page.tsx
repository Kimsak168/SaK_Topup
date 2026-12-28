"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Download, RefreshCw } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import {
  FULFILLMENT_STATUSES, OVERVIEW_RANGES, OVERVIEW_TIME_ZONE,
  type AdminOverview, type OverviewRange,
} from "@/lib/adminOverview";

const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: OVERVIEW_TIME_ZONE });
const updatedLabel = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: OVERVIEW_TIME_ZONE });
const clockLabel = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: OVERVIEW_TIME_ZONE });
const count = new Intl.NumberFormat("en-US");
const chartSeries = [
  { key: "orders", label: "Orders", color: "var(--overview-orders)" },
  { key: "successfulOrders", label: "Successful orders", color: "var(--overview-successful)", dash: "6 5" },
] as const;

const money = (amount: number, currency = "USD") => new Intl.NumberFormat("en-US", {
  style: "currency", currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD",
}).format(amount);
const shortDay = (date: string) => dateLabel.format(new Date(date + "T12:00:00+07:00"));

async function dashboardRead(url: string, signal: AbortSignal) {
  const read = () => fetch(url, { cache: "no-store", signal });
  const response = await read();
  if (![502, 503, 504].includes(response.status)) return response;
  await new Promise(resolve => setTimeout(resolve, 500));
  signal.throwIfAborted();
  return read();
}

function ActivityChart({ data, loading }: { data?: AdminOverview; loading: boolean }) {
  return (
    <section className="overview-panel overview-activity" aria-labelledby="overview-activity-title">
      <h2 id="overview-activity-title">Daily activity</h2>
      <p>Last 7 days · Cambodia time</p>
      {data && <p className="overview-activity-update">Updated {clockLabel.format(new Date(data.updatedAt))}</p>}
      <ul className="overview-chart-legend" aria-label="Chart series">
        {chartSeries.map(series => (
          <li key={series.key}>
            <span data-dashed={"dash" in series} style={{ borderColor: series.color }} aria-hidden="true" />
            {series.label}
          </li>
        ))}
      </ul>
      <div className="overview-chart-units" aria-hidden="true"><span>Count</span></div>
      <div className="overview-chart">
        {data ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <LineChart data={data.activity} margin={{ top: 12, right: 0, bottom: 0, left: 0 }}
              aria-label="Orders and successful orders over the last 7 days">
              <CartesianGrid stroke="var(--overview-grid)" />
              <XAxis dataKey="date" tickFormatter={shortDay} tick={{ fill: "var(--overview-chart-muted)", fontSize: 12 }}
                tickLine={false} axisLine={false} tickMargin={10} padding={{ left: 12, right: 12 }} minTickGap={12} />
              <YAxis yAxisId="orders" stroke="var(--overview-chart-muted)" fontSize={12} allowDecimals={false}
                tickLine={false} axisLine={false} width={38} tickCount={4} />
              <Tooltip labelFormatter={value => shortDay(String(value))}
                formatter={value => count.format(Number(value))}
                contentStyle={{ background: "var(--workspace-panel)", borderColor: "var(--workspace-border)", borderRadius: 10 }}
                labelStyle={{ color: "var(--workspace-text)" }} />
              {chartSeries.map(series => (
                <Line key={series.key} name={series.label} dataKey={series.key} type="linear" yAxisId="orders"
                  stroke={series.color} strokeDasharray={"dash" in series ? series.dash : undefined} strokeWidth={2.75} dot={false}
                  activeDot={{ r: 4 }} isAnimationActive={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : loading ? <div className="admin-skeleton overview-chart-placeholder" /> : <p className="overview-empty">Activity data is unavailable.</p>}
      </div>
    </section>
  );
}

function Fulfillment({ data, loading }: { data?: AdminOverview["fulfillment"]; loading: boolean }) {
  const total = data ? Object.values(data.counts).reduce((sum, value) => sum + value, 0) : 0;
  let offset = 0;
  const segments: string[] = [];
  for (const status of FULFILLMENT_STATUSES) {
    const value = data?.counts[status.id] ?? 0;
    if (!value) continue;
    const start = offset;
    offset += value;
    segments.push(`${status.color} ${start / total * 100}% ${offset / total * 100}%`);
  }

  return (
    <section className="overview-panel overview-fulfillment" aria-labelledby="overview-fulfillment-title">
      <h2 id="overview-fulfillment-title">Fulfillment</h2>
      <p>{data ? `Orders placed on ${shortDay(data.date)}` : "Orders placed today"}</p>
      <div className="overview-fulfillment-body">
        <div className="overview-ring" style={{ "--overview-donut": segments.length ? `conic-gradient(${segments.join(", ")})` : undefined } as CSSProperties}>
          <div>
            <strong>{data ? count.format(total) : "—"}</strong>
            <span>Orders</span>
          </div>
        </div>
        <ul className="overview-statuses" aria-label="Order fulfillment status">
          {FULFILLMENT_STATUSES.map(({ id, label, color }) => {
            const value = data?.counts[id];
            const percent = total && value ? Math.round(value / total * 100) : 0;
            return (
              <li key={id}>
                <span className="overview-status-dot" style={{ backgroundColor: color }} aria-hidden="true" />
                <span>{label}</span>
                <strong>{value === undefined ? "—" : <>{count.format(value)} <small>({percent}%)</small></>}</strong>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="overview-panel-footer">
        <Link href="/admin/orders">View orders <ArrowRight size={15} aria-hidden="true" /></Link>
        {!data && !loading && <span>Fulfillment data is unavailable.</span>}
      </div>
    </section>
  );
}

function RecentOrders({ orders, loading }: { orders?: AdminOverview["recentOrders"]; loading: boolean }) {
  return (
    <section className="overview-panel overview-recent" aria-labelledby="overview-recent-title">
      <div className="overview-recent-header">
        <h2 id="overview-recent-title">Recent orders</h2>
        <Link href="/admin/orders">All orders <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
      {orders?.length ? (
        <div className="overview-table-scroll">
          <table>
            <thead><tr><th scope="col">Order</th><th scope="col">Game / package</th><th scope="col">Status</th><th scope="col">Placed (ICT)</th><th scope="col">Amount</th></tr></thead>
            <tbody>
              {orders.map(order => {
                const unopened = order.paidBoxesRemaining ?? 0;
                const status = FULFILLMENT_STATUSES.find(item => item.id === order.status)!;
                const placed = new Date(order.createdAt);
                return (
                  <tr key={order.id}>
                    <td><strong>{order.orderNumber}</strong></td>
                    <td>{order.gameName}<span className="overview-order-package">{order.packageName}</span></td>
                    <td><span className="overview-order-status"><i style={{ backgroundColor: status.color }} />{unopened > 0 ? `Paid - ${unopened} unopened` : order.paidBoxesRemaining === 0 && order.status === "inProgress" ? "Paid - delivering" : status.label}</span></td>
                    <td><time dateTime={order.createdAt}>{dateLabel.format(placed)}, {updatedLabel.format(placed)}</time></td>
                    <td>{money(order.amount, order.currency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="overview-empty">{loading ? "Loading orders…" : orders ? "No orders yet." : "Recent orders are unavailable."}</p>}
    </section>
  );
}

function ProfitSparkline({ activity }: { activity?: AdminOverview["activity"] }) {
  if (!activity?.length) return null;
  const values = activity.map(day => Math.max(0, day.profit));
  const max = Math.max(...values, 1);
  const width = 128;
  const height = 28;
  const points = values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : (index / (values.length - 1)) * width;
    const y = height - 3 - (value / max) * (height - 7);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${points.join(" L ")}`;
  const area = `${line} L ${width},${height} L 0,${height} Z`;
  return (
    <svg className="overview-kpi-spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" preserveAspectRatio="none">
      <path d={area} fill="rgba(251, 191, 36, 0.18)" />
      <path d={line} fill="none" stroke="rgba(251, 191, 36, 0.85)" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function OverviewCards({ data, loading }: { data?: AdminOverview; loading: boolean }) {
  const wb = data?.webBuilder;
  const wbStatusText = !wb
    ? "Checking supplier…"
    : wb.status === "live"
      ? "Live WebBuilder wallet"
      : wb.status === "disabled"
        ? "Supplier disabled"
        : wb.status === "unconfigured"
          ? "API key not configured"
          : "Live balance unavailable";

  const cardChip = <span className="overview-kpi-chip" aria-hidden="true" />;
  const cardMark = <span className="overview-kpi-mark" aria-hidden="true"><i /><i /></span>;

  return (
    <section className="overview-kpi-grid" aria-label="Financial and supplier summary">
      <article className="overview-kpi-card overview-kpi-teal">
        <div className="overview-kpi-top">{cardChip}</div>
        <div className="overview-kpi-body">
          <h2>WebBuilder balance</h2>
          <strong>{loading && !data ? "…" : wb?.available !== null && wb?.available !== undefined ? money(wb.available, wb.currency) : "—"}</strong>
          <p>{wbStatusText}</p>
        </div>
        <div className="overview-kpi-footer">
          <Link href="/admin/suppliers">Manage WebBuilder <ArrowRight size={13} aria-hidden="true" /></Link>
          {cardMark}
        </div>
      </article>

      <article className="overview-kpi-card overview-kpi-navy">
        <div className="overview-kpi-top">{cardChip}</div>
        <div className="overview-kpi-body">
          <h2>WebBuilder reserved</h2>
          <strong>{loading && !data ? "…" : wb?.reserved !== null && wb?.reserved !== undefined ? money(wb.reserved, wb.currency) : "—"}</strong>
          <p>Funds reserved for supplier orders</p>
        </div>
        <div className="overview-kpi-footer">
          <span />
          {cardMark}
        </div>
      </article>

      <article className="overview-kpi-card overview-kpi-bronze">
        <div className="overview-kpi-top">{cardChip}</div>
        <div className="overview-kpi-body">
          <h2>Gross profit</h2>
          <strong>{loading && !data ? "…" : data ? money(data.profit) : "—"}</strong>
          <p>Revenue after supplier costs</p>
        </div>
        <div className="overview-kpi-footer">
          <ProfitSparkline activity={data?.activity} />
          {cardMark}
        </div>
      </article>

      <article className="overview-kpi-card overview-kpi-emerald">
        <div className="overview-kpi-top">{cardChip}</div>
        <div className="overview-kpi-body">
          <h2>Total Revenue</h2>
          <strong>{loading && !data ? "…" : data ? money(data.revenue) : "—"}</strong>
          <p>Delivered orders only</p>
        </div>
        <div className="overview-kpi-footer">
          <span />
          {cardMark}
        </div>
      </article>
    </section>
  );
}

export default function AdminOverviewPage() {
  const [range, setRange] = useState<OverviewRange>("all");
  const [data, setData] = useState<AdminOverview>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const manualRequest = useRef<AbortController | null>(null);

  const loadOverview = useCallback(async (signal: AbortSignal, selectedRange: OverviewRange, mode: "initial" | "silent" | "manual" = "initial") => {
    const silent = mode === "silent";
    if (!silent) { setError(""); setLoading(true); }
    try {
      const response = await dashboardRead(`/api/admin/overview?range=${selectedRange}${mode === "manual" ? "&fresh=1" : ""}`, signal);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Dashboard data is unavailable.");
      if (!signal.aborted) { setError(""); setData(body); }
      return true;
    } catch (cause) {
      if (!silent && !signal.aborted) setError(cause instanceof Error ? cause.message : "Dashboard data is unavailable.");
      return false;
    } finally {
      if (!silent && !signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void loadOverview(request.signal, range);
    return () => {
      request.abort();
      manualRequest.current?.abort();
    };
  }, [loadOverview, range]);

  useEffect(() => {
    if (loading || refreshing || !data?.recentOrders.some(order =>
      order.status === "inProgress" || order.status === "awaitingPayment" || order.paidBoxesRemaining)) return;
    const request = new AbortController();
    let busy = false;
    const update = async () => {
      if (document.hidden || busy) return;
      busy = true;
      await loadOverview(request.signal, range, "silent");
      busy = false;
    };
    const timer = setInterval(update, 30000);
    document.addEventListener("visibilitychange", update);
    return () => {
      request.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [loading, refreshing, data, loadOverview, range]);

  async function refresh() {
    const request = new AbortController();
    manualRequest.current = request;
    setRefreshing(true);
    const overviewOk = await loadOverview(request.signal, range, "manual");
    if (!request.signal.aborted) {
      setRefreshing(false);
      if (overviewOk) toast.success("Dashboard data refreshed.");
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const response = await fetch(`/api/admin/overview?range=${range}&format=csv`, { cache: "no-store" });
      if (!response.ok) throw new Error("Export failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `riel-overview-${range}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("Could not export dashboard data. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="overview-dashboard">
      <div className="overview-heading">
        <div>
          <h1>Overview</h1>
          <p>Track orders and deliveries.</p>
        </div>
        <div className="overview-toolbar">
          <div className="overview-controls">
            <label className="overview-range">
              <span className="sr-only">CSV export date range</span>
              <select value={range} disabled={exporting} onChange={event => setRange(event.target.value as OverviewRange)}>
                {Object.entries(OVERVIEW_RANGES).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
              </select>
              <ChevronDown size={16} aria-hidden="true" />
            </label>
            <button type="button" className="overview-button" onClick={exportCsv} disabled={exporting}>
              <Download size={17} aria-hidden="true" />{exporting ? "Exporting…" : "Export CSV"}
            </button>
            <button type="button" className="overview-button overview-button-primary" onClick={refresh} disabled={loading || refreshing}>
              <RefreshCw size={17} className={refreshing ? "overview-spinning" : undefined} aria-hidden="true" />
              {refreshing ? "Refreshing…" : "Refresh data"}
            </button>
          </div>
          <p className="overview-updated" role="status">
            {loading ? "Loading dashboard data…" : data ? <>Updated <time dateTime={data.updatedAt}>{updatedLabel.format(new Date(data.updatedAt))}</time> ICT</> : null}
          </p>
        </div>
      </div>
      {error && <div className="overview-notice" role="alert">{error}</div>}
      <OverviewCards data={data} loading={loading} />
      <div className="overview-analytics">
        <ActivityChart data={data} loading={loading} />
        <Fulfillment data={data?.fulfillment} loading={loading} />
      </div>
      <RecentOrders orders={data?.recentOrders} loading={loading} />
    </div>
  );
}
