"use client";
import { requestSupplierStatus } from "@/components/admin/supplierRequest";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Activity, ArrowRight, CircleAlert, DollarSign, Gamepad2, Gift, Package,
  RefreshCw, ShoppingCart, TrendingUp
} from "lucide-react";
import {
  Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

interface OverviewData {
  success: boolean;
  dbConnected: boolean;
  stats: {
    totalRevenue: number; totalProfit: number; profitToday?: number; profit7d?: number; profit30d?: number;
    robuxRevenueToday?: number; robuxProfitToday?: number; robuxOrdersToday?: number;
    luckyDrawRevenueToday?: number; luckyDrawProfitToday?: number; luckyDrawOrdersToday?: number; luckyDrawPaidOrdersToday?: number;
    totalOrders: number;
    pendingOrders: number; completedOrders: number; failedOrders: number;
    activeGames: number; totalGames: number; activePackages: number; totalPackages: number;
  };
  recentOrders: Array<{
    id: string; orderNumber: string; gameName: string; packageName: string;
    playerId: string; amount: number; supplier: string; paymentStatus: string;
    fulfillmentStatus: string; createdAt: string;
  }>;
  salesChart: Array<{ date: string; revenue: number; orders: number }>;
  suppliers: {
    webbuilder?: { configured: boolean };
    vngzz2?: { configured: boolean };
  };
}

interface SupplierCheck {
  timestamp: string;
  webbuilder?: {
    status: string; apiKeyConfigured: boolean; error: string | null;
    reseller: { balance?: number | string; username?: string } | null;
  };
  vngzz2?: {
    status: string; apiKeyConfigured: boolean; error: string | null;
    reseller: { balance?: number | string; username?: string } | null;
  };
}

const money = (amount: number) => new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 2,
}).format(amount);
const compact = (value: number) => new Intl.NumberFormat("en-US").format(value);

function getStatusBadge(status: string) {
  const norm = (status || "").toUpperCase();
  if (norm === "PAID" || norm === "COMPLETED" || norm === "SUCCESS" || norm === "CONNECTED") {
    return (
      <span className="admin-status admin-status-connected">
        <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
        {status.toLowerCase()}
      </span>
    );
  }
  if (norm === "PENDING" || norm === "PROCESSING" || norm === "CONFIGURED") {
    return (
      <span className="admin-status admin-status-pending">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
        {status.toLowerCase()}
      </span>
    );
  }
  if (norm === "DISABLED") {
    return (
      <span className="admin-status bg-slate-500/10 text-slate-400 border border-slate-500/20 px-2 py-0.5 rounded-full text-[11px] inline-flex items-center gap-1.5 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-[#64748B]" />
        disabled
      </span>
    );
  }
  return (
    <span className="admin-status admin-status-failed">
      <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
      {status.toLowerCase() || "Failed"}
    </span>
  );
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [days, setDays] = useState(14);
  const [supplierCheck, setSupplierCheck] = useState<SupplierCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [runningCron, setRunningCron] = useState(false);
  const lastRequestedDays = useRef<number | null>(null);
  const activeRequest = useRef(0);

  const fetchOverview = useCallback(async (manual = false) => {
    const requestId = ++activeRequest.current;
    if (manual) setRefreshing(true);
    else setRangeLoading(true);
    try {
      const response = await fetch(`/api/admin/overview?days=${days}${manual ? "&refresh=1" : ""}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json();
      if (!response.ok || !body.success) throw new Error(body.error || `HTTP ${response.status}`);
      if (requestId !== activeRequest.current) return;
      setData(body);
      setError("");
      if (manual) toast.success("Dashboard statistics updated");
    } catch (cause) {
      if (requestId !== activeRequest.current) return;
      console.error("Failed to load admin overview:", cause);
      setError(cause instanceof Error ? cause.message : "Dashboard data is unavailable");
      if (manual) toast.error("Could not refresh dashboard statistics");
    } finally {
      if (requestId === activeRequest.current) {
        setLoading(false);
        setRefreshing(false);
        setRangeLoading(false);
      }
    }
  }, [days]);

  useEffect(() => {
    if (lastRequestedDays.current === days) return;
    lastRequestedDays.current = days;
    void fetchOverview();
  }, [days, fetchOverview]);

  const verifySuppliers = useCallback(async (showToast = true) => {
    setChecking(true);
    try {
      const initialRes = await requestSupplierStatus();
      const initialBody = await initialRes.json();
      if (!initialRes.ok || !initialBody.success) throw new Error(initialBody.error || `HTTP ${initialRes.status}`);

      const initialAccounts = Array.isArray(initialBody.accounts) ? initialBody.accounts : [];
      const toVerify = initialAccounts.filter(
        (a: Record<string, unknown>) => a.configured && a.enabled !== false && (a.id === "vngzz2" || a.id === "webbuilder")
      );

      if (showToast && toVerify.length > 0) {
        await Promise.allSettled(
          toVerify.flatMap((a: Record<string, unknown>) => [
            fetch(`/api/admin/suppliers/${String(a.id)}/test-connection`, { method: "POST" }),
            fetch(`/api/admin/suppliers/${String(a.id)}/sync-balance`, { method: "POST" }),
          ])
        );
      }

      const response = showToast && toVerify.length > 0
        ? await fetch("/api/admin/suppliers", { cache: "no-store" })
        : null;
      const body = response ? await response.json() : initialBody;
      const accounts = Array.isArray(body?.accounts) ? body.accounts : initialAccounts;

      const vngzz = accounts.find((a: Record<string, unknown>) => a.id === "vngzz2") as Record<string, unknown> | undefined;
      const wb = accounts.find((a: Record<string, unknown>) => a.id === "webbuilder") as Record<string, unknown> | undefined;

      const vngzzBalances = Array.isArray(vngzz?.balances) ? vngzz.balances : [];
      const wbBalances = Array.isArray(wb?.balances) ? wb.balances : [];

      const checkData: SupplierCheck = {
        timestamp: new Date().toISOString(),
        vngzz2: {
          status: vngzz?.enabled === false ? "disabled" : String(vngzz?.status || (vngzz?.configured ? "configured" : "unavailable")),
          apiKeyConfigured: Boolean(vngzz?.configured),
          error: vngzz?.enabled === false ? "Disabled by administrator" : ((vngzz?.lastError as string) || null),
          reseller: {
            balance: vngzzBalances.find((b: { walletId: string }) => b.walletId === "game" || b.walletId === "smm")?.amount ?? (vngzz?.status === "connected" ? 0 : undefined),
            username: "sok_koemsak (reseller)",
          },
        },
        webbuilder: {
          status: wb?.enabled === false ? "disabled" : String(wb?.status || (wb?.configured ? "configured" : "unavailable")),
          apiKeyConfigured: Boolean(wb?.configured),
          error: wb?.enabled === false ? "Disabled by administrator" : ((wb?.lastError as string) || null),
          reseller: wbBalances.length ? {
            balance: wbBalances.find((b: { walletId: string }) => b.walletId === "available")?.amount ?? 0,
            username: "WebBuilder",
          } : null,
        },
      };

      setSupplierCheck(checkData);
      sessionStorage.setItem("saksuuu_supplier_check", JSON.stringify(checkData));
      window.dispatchEvent(new Event("saksuuu:supplier-status"));
      if (showToast) toast.success("Supplier verification completed");
    } catch (cause) {
      console.error("Supplier verification failed:", cause);
      if (showToast) toast.error("Could not verify supplier connections");
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("saksuuu_supplier_check");
      if (saved) {
        const check = JSON.parse(saved) as SupplierCheck;
        const checkedAt = Date.parse(check.timestamp);
        if (Number.isFinite(checkedAt) && Date.now() - checkedAt <= 10 * 60_000 && check.vngzz2?.reseller) {
          setSupplierCheck(check);
          return;
        }
      }
    } catch (cause) {
      console.error("Could not restore supplier verification:", cause);
    }
    void verifySuppliers(false);
  }, [verifySuppliers]);

  const statCards = data ? [
    {
      label: "Total revenue",
      value: money(data.stats.totalRevenue),
      note: `${money(data.stats.totalProfit)} recorded profit`,
      icon: DollarSign,
    },
    {
      label: "Total orders",
      value: compact(data.stats.totalOrders),
      note: `${compact(data.stats.completedOrders)} completed · ${compact(data.stats.pendingOrders)} pending`,
      icon: ShoppingCart,
    },
    {
      label: "Active games",
      value: compact(data.stats.activeGames),
      note: `${compact(data.stats.totalGames)} in catalogue`,
      icon: Gamepad2,
    },
    {
      label: "Active packages",
      value: compact(data.stats.activePackages),
      note: `${compact(data.stats.totalPackages)} configured`,
      icon: Package,
    },
  ] : [];

  return (
    <div className="admin-page admin-overview">
      {/* 5. PAGE HEADER */}
      <div className="admin-page-heading">
        <div>
          <p className="admin-eyebrow">Workspace overview</p>
          <h1>Your store, at a glance.</h1>
          <p className="admin-page-description">
            Review revenue, orders, and your catalogue in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-center">
          <div
            className={`inline-flex items-center gap-2 text-[12px] leading-5 font-medium ${
              error
                ? "text-[#EF4444]"
                : data
                ? "text-[#94A3B8]"
                : "text-[#94A3B8]"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                error
                  ? "bg-[#EF4444]"
                  : data
                  ? "bg-[#22C55E]"
                  : "bg-[#64748B]"
              }`}
            />
            <span>{error ? "Data Unavailable" : data ? "Store data connected" : "Checking..."}</span>
          </div>

          <button
            type="button"
            onClick={() => void fetchOverview(true)}
            disabled={refreshing}
            className="admin-button admin-button-secondary cursor-pointer"
          >
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
            <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              setRunningCron(true);
              try {
                const res = await fetch("/api/cron/all");
                const json = await res.json();
                if (json.success) {
                  toast.success("Cron completed successfully", {
                    description: `Payments: ${json.payments?.checked || 0} checked (${json.payments?.paid || 0} paid). Supplier: ${json.supplierOrders?.checked || 0} checked.`,
                  });
                  void fetchOverview(true);
                } else {
                  toast.error("Cron run failed", { description: json.error || "Unknown error" });
                }
              } catch (err) {
                toast.error("Failed to run cron", { description: err instanceof Error ? err.message : "Network error" });
              } finally {
                setRunningCron(false);
              }
            }}
            disabled={runningCron}
            className="admin-button admin-button-secondary cursor-pointer"
            title="Trigger reconciliation sweep for pending payments and supplier orders"
          >
            <RefreshCw size={13} className={runningCron ? "animate-spin" : ""} />
            <span>{runningCron ? "Running Cron..." : "Run Cron"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 text-xs text-[#EF4444]"
        >
          <div className="flex items-center gap-2">
            <CircleAlert size={16} className="shrink-0" />
            <span>{error}{data ? " Showing the last loaded figures." : ""}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchOverview(true)}
            className="px-2.5 py-1 rounded-md bg-[#EF4444] text-white font-semibold hover:bg-[#DC2626] transition-colors"
          >
            Try Again
          </button>
        </div>
      )}

      {/* 6. STAT CARDS */}
      {loading && !data ? (
          <div className="admin-stats-grid" aria-label="Loading statistics">
          {[1, 2, 3, 4].map((item) => (
              <div key={item} className="admin-skeleton min-h-28 rounded-xl" />
          ))}
        </div>
      ) : data ? (
        <>
          <div className="admin-stats-grid">
            {statCards.map(({ label, value, note, icon: Icon }) => (
              <div
                key={label}
                className="admin-stat"
              >
                <div className="admin-stat-top">
                  <span>
                    {label}
                  </span>
                  <div className="admin-stat-icon" aria-hidden="true">
                    <Icon size={16} strokeWidth={1.75} />
                  </div>
                </div>
                <div>
                  <div className="admin-metric">
                    {value}
                  </div>
                  <div className="mt-1 text-[11px] leading-[18px] text-[#94A3B8]">
                    {note}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 my-4">
            {[
              { label: "Today Profit", value: money(data.stats.profitToday ?? 0) },
              { label: "7 Days Profit", value: money(data.stats.profit7d ?? 0) },
              { label: "1 Month Profit", value: money(data.stats.profit30d ?? 0) },
              { label: "All Time Profit", value: money(data.stats.totalProfit ?? 0) },
            ].map((item) => (
              <div
                key={item.label}
                className="admin-summary-card px-4 py-3 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-[11px] font-medium text-[#94A3B8]">{item.label}</div>
                  <div className="mt-0.5 text-base font-bold text-[#22C55E]">{item.value}</div>
                </div>
                <TrendingUp size={15} className="text-[#22C55E]/70 shrink-0" aria-hidden="true" />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            <div className="admin-summary-card px-4 py-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium text-[#94A3B8]">Robux Profit Today (Direct + Lucky Box)</div>
                <div className={`mt-0.5 text-lg font-bold ${(data.stats.robuxProfitToday ?? 0) >= 0 ? "text-[#22C55E]" : "text-rose-400"}`}>
                  {money(data.stats.robuxProfitToday ?? 0)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Today sales: {money(data.stats.robuxRevenueToday ?? 0)} · {compact(data.stats.robuxOrdersToday ?? 0)} paid orders
                </div>
              </div>
              <TrendingUp size={18} className="text-[#22C55E]/70 shrink-0" aria-hidden="true" />
            </div>

            <div className="admin-summary-card px-4 py-3.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-medium text-[#94A3B8]">Lucky Draw Today (FF · MLBB · Robux)</div>
                <div className="mt-0.5 text-lg font-bold text-[#FDE047]">
                  {money(data.stats.luckyDrawRevenueToday ?? 0)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Today profit: <span className={(data.stats.luckyDrawProfitToday ?? 0) >= 0 ? "text-[#22C55E] font-semibold" : "text-rose-400 font-semibold"}>{money(data.stats.luckyDrawProfitToday ?? 0)}</span> · {compact(data.stats.luckyDrawPaidOrdersToday ?? 0)} paid / {compact(data.stats.luckyDrawOrdersToday ?? 0)} boxes
                </div>
              </div>
              <Gift size={18} className="text-[#FDE047]/80 shrink-0" aria-hidden="true" />
            </div>
          </div>

          <div className="admin-overview-grid">
          {/* 9. PERFORMANCE / SALES SECTION */}
          <section className="admin-panel admin-panel-stack">
            <div className="admin-section-heading">
              <div>
                <h2>Revenue & orders</h2>
                <p className="admin-page-description">Paid revenue and order volume</p>
              </div>

              <div className="inline-flex items-center rounded-lg border border-[#243047] bg-[#151F31] p-0.5">
                {[7, 14, 30, 90].map((range) => (
                  <button
                    key={range}
                    type="button"
                    aria-pressed={days === range}
                    onClick={() => setDays(range)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                      days === range
                        ? "bg-[rgba(34,197,94,0.15)] text-[#22C55E] underline underline-offset-2"
                        : "text-[#94A3B8] hover:text-[#F8FAFC]"
                    }`}
                  >
                    <span>{range}d</span>
                  </button>
                ))}
              </div>
            </div>

            {rangeLoading ? (
              <div className="h-[280px] rounded-xl bg-[#151F31] animate-pulse" aria-label="Updating chart" />
            ) : data.salesChart.length && data.salesChart.some((d) => d.revenue > 0 || d.orders > 0) ? (
              <div className="h-[280px] w-full min-w-0" role="img" aria-label="Daily paid revenue chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.salesChart} margin={{ top: 10, right: 15, left: -15, bottom: 0 }}>
                    <defs>
                      <linearGradient id="adminRevenueFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--admin-accent)" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="var(--admin-accent)" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="var(--admin-border)" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(val: string) => val.slice(5)}
                      stroke="#64748B"
                      tickLine={false}
                      axisLine={false}
                      fontSize={11}
                      minTickGap={20}
                    />
                    <YAxis
                      yAxisId="revenue"
                      stroke="#64748B"
                      tickLine={false}
                      axisLine={false}
                      fontSize={11}
                      width={48}
                      tickFormatter={(val: number) => `$${val}`}
                    />
                    <YAxis
                      yAxisId="orders"
                      orientation="right"
                      stroke="#64748B"
                      tickLine={false}
                      axisLine={false}
                      fontSize={11}
                      width={28}
                      allowDecimals={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--admin-surface)",
                        borderColor: "var(--admin-border)",
                        borderRadius: "8px",
                        color: "var(--admin-primary)",
                        fontSize: "12px",
                      }}
                      formatter={(val, name) => [
                        name === "revenue" ? money(Number(val)) : val,
                        name === "revenue" ? "Paid Revenue" : "Orders",
                      ]}
                    />
                    <Area
                      name="revenue"
                      yAxisId="revenue"
                      type="monotone"
                      dataKey="revenue"
                      stroke="var(--admin-accent)"
                      strokeWidth={2}
                      fill="url(#adminRevenueFill)"
                    />
                    <Line
                      name="orders"
                      yAxisId="orders"
                      type="monotone"
                      dataKey="orders"
                      stroke="#94A3B8"
                      strokeWidth={1.5}
                      strokeDasharray="5 4"
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-12 text-center text-[#94A3B8]">
                <Activity size={28} className="text-[#64748B] mb-2" />
                <strong className="text-sm font-semibold text-[#F8FAFC]">No sales activity in this range</strong>
                <p className="text-xs text-[#64748B] mt-0.5">Orders will display here once recorded.</p>
              </div>
            )}

            {!rangeLoading && (
              <div className="admin-chart-legend">
                <span className="flex items-center gap-1.5">
                  <span className="admin-legend-dot" />
                  <span>Paid Revenue</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#94A3B8]" />
                  <span>Orders</span>
                </span>
                <span className="w-full text-[#64748B] sm:ml-auto sm:w-auto">
                  {days} days · {data.salesChart.reduce((sum, d) => sum + d.orders, 0)} total orders
                </span>
              </div>
            )}
          </section>

          <div className="admin-overview-rail">
            <section className="admin-panel admin-quick-actions flex flex-col justify-between h-full">
              <div>
                <h2>Quick actions</h2>
                <p className="admin-page-description">Keep your store moving.</p>
                <div className="mt-3">
                  <Link href="/admin/orders" className="flex items-center gap-2.5 py-3 border-b border-[#243047]">
                    <span className="admin-quick-icon"><ShoppingCart size={17} /></span>
                    <span className="flex-1 min-w-0">
                      <strong>Review orders</strong>
                      <small>{compact(data.stats.pendingOrders)} pending orders</small>
                    </span>
                    <ArrowRight size={15} />
                  </Link>
                  <Link href="/admin/packages" className="flex items-center gap-2.5 py-3 border-b border-[#243047]">
                    <span className="admin-quick-icon"><Package size={17} /></span>
                    <span className="flex-1 min-w-0">
                      <strong>Manage catalogue</strong>
                      <small>{compact(data.stats.activePackages)} active packages</small>
                    </span>
                    <ArrowRight size={15} />
                  </Link>
                  <Link href="/admin/finance" className="flex items-center gap-2.5 py-3">
                    <span className="admin-quick-icon"><DollarSign size={17} /></span>
                    <span className="flex-1 min-w-0">
                      <strong>View finances</strong>
                      <small>Revenue and transactions</small>
                    </span>
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-[#243047] bg-[#151F31]/60 p-3 text-xs text-[#94A3B8] flex items-center justify-between gap-2">
                <span>Fulfillment failure count</span>
                <strong className={data.stats.failedOrders > 0 ? "text-[#F59E0B] font-semibold" : "text-[#22C55E] font-semibold"}>
                  {compact(data.stats.failedOrders)}
                </strong>
              </div>
            </section>
          </div>
          </div>

          {/* 8. SUPPLIER SECTION (Full-width symmetrical 2-column grid) */}
          <section className="admin-panel admin-panel-stack">
            <div className="admin-section-heading">
              <div>
                <h2>Supplier connection</h2>
                <p className="admin-page-description">Fulfillment providers and account status</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void verifySuppliers(true)}
                  disabled={checking}
                  className="admin-button admin-button-secondary cursor-pointer"
                >
                  <RefreshCw size={12} className={checking ? "animate-spin" : ""} />
                  <span>{checking ? "Verifying..." : "Verify"}</span>
                </button>
                <Link
                  href="/admin/suppliers"
                  className="admin-button admin-button-secondary"
                >
                  <span>Details</span>
                  <ArrowRight size={12} />
                </Link>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {(["vngzz2", "webbuilder"] as const).map((key) => {
                const isVngzz = key === "vngzz2";
                const displayName = isVngzz ? "VngZz 2 Game" : "WebBuilder";
                const configured = data.suppliers[key]?.configured ?? false;
                const verified = supplierCheck?.[key];
                const isDisabled = verified?.status === "disabled";
                const description = isVngzz
                  ? "Fulfillment & ABA PayWay V2 gateway"
                  : isDisabled
                  ? "Secondary supplier (Disabled)"
                  : "Game top-up fulfillment API";
                const status = isDisabled
                  ? "Disabled"
                  : !configured
                  ? "Unavailable"
                  : !verified || verified.status === "configured"
                  ? "Configured"
                  : verified.status === "connected"
                  ? "Connected"
                  : "Failed";
                const balance = verified?.reseller?.balance != null && (verified.status === "connected" || verified.status === "configured")
                  ? money(Number(verified.reseller.balance))
                  : status === "Disabled" ? "Disabled" : "—";
                return (
                  <div
                    key={key}
                    className="min-w-0 admin-summary-card p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-[#F8FAFC] font-semibold">{displayName}</h3>
                          {configured && !isDisabled ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/30">
                              Active
                            </span>
                          ) : (
                            <span className="text-[10px] px-1.5 py-0.5 rounded font-medium bg-slate-500/20 text-slate-400 border border-slate-500/30">
                              {isDisabled ? "Disabled" : "Unconfigured"}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#94A3B8] mt-0.5">
                          {description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="sr-only">Status:</span>
                        {getStatusBadge(status)}
                      </div>
                    </div>

                    <dl className="grid min-w-0 grid-cols-3 gap-x-3 gap-y-2 border-t border-[#243047]/80 pt-3">
                      <div className="min-w-0">
                        <dt className="text-[11px] leading-4 text-[#94A3B8]">Wallet Balance</dt>
                        <dd className="mt-1 text-[15px] leading-5 font-semibold tabular-nums text-[#F8FAFC]">{balance}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[11px] leading-4 text-[#94A3B8]">Account</dt>
                        <dd className="mt-1 truncate text-[13px] leading-5 text-[#F8FAFC]">
                          {verified?.reseller?.username || (isVngzz ? "sok_koemsak" : configured ? "WebBuilder" : "—")}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] leading-4 text-[#94A3B8]">Last Checked</dt>
                        <dd className="mt-1 text-[12px] leading-5 text-[#F8FAFC]">
                          {supplierCheck && verified ? new Date(supplierCheck.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "Ready"}
                        </dd>
                      </div>
                    </dl>

                    {verified?.error && !isDisabled && (
                      <p className="text-[11px] text-[#EF4444] bg-[#EF4444]/10 p-2 rounded-lg border border-[#EF4444]/20">
                        {verified.error}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          {/* 10. RECENT ORDERS */}
          <section className="admin-panel admin-panel-stack">
            <div className="admin-section-heading">
              <div>
                <h2>Recent Orders</h2>
                <p className="admin-page-description">Latest customer transactions</p>
              </div>
              <Link
                href="/admin/orders"
                className="admin-button admin-button-secondary"
              >
                <span>All Orders</span>
                <ArrowRight size={13} />
              </Link>
            </div>

            {data.recentOrders.length ? (
              <div className="admin-table-scroll rounded-lg">
                <table className="hidden sm:table admin-table text-left">
                  <thead>
                    <tr>
                      <th className="py-2 px-3">Order</th>
                      <th className="py-2 px-3">Game</th>
                      <th className="py-2 px-3">Amount</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#243047]">
                    {data.recentOrders.map((order) => (
                      <tr key={order.id} className="hover:bg-[#151F31]/50 transition-colors">
                        <td className="py-2 px-3 text-[#F8FAFC] font-medium whitespace-nowrap">
                          {order.orderNumber}
                        </td>
                        <td className="py-2 px-3">
                          <strong className="block text-[#F8FAFC]">{order.gameName}</strong>
                          <span className="text-[11px] text-[#64748B]">{order.packageName}</span>
                        </td>
                        <td className="py-2 px-3 font-semibold text-[#F8FAFC]">
                          {money(order.amount)}
                        </td>
                        <td className="py-2 px-3">
                          {getStatusBadge(order.paymentStatus)}
                        </td>
                        <td className="py-2 px-3 text-[#64748B]">
                          {new Date(order.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Mobile View (< 640px) */}
                <div className="block sm:hidden divide-y divide-[#243047]">
                  {data.recentOrders.map((order) => (
                    <div key={order.id} className="p-3 space-y-1.5 bg-[#0C1322]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-white">{order.orderNumber}</span>
                        <span className="text-[10px] text-[#64748B]">{new Date(order.createdAt).toLocaleDateString()}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <strong className="block text-xs font-semibold text-[#F8FAFC] truncate">{order.gameName}</strong>
                          <span className="text-[11px] text-[#94A3B8] truncate block">{order.packageName}</span>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-bold text-white">{money(order.amount)}</div>
                          <div className="mt-0.5">{getStatusBadge(order.paymentStatus)}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-10 text-center text-[#94A3B8]">
                <ShoppingCart size={24} className="text-[#64748B] mb-2" />
                <strong className="text-sm font-semibold text-[#F8FAFC]">No orders recorded yet</strong>
                <p className="text-xs text-[#64748B] mt-0.5">Customer purchases will show up here.</p>
              </div>
            )}
          </section>
        </>
      ) : null}

      <div className="admin-helper flex items-start gap-2">
        <TrendingUp size={13} className="mt-0.5 shrink-0" />
        <span>Live store figures. Supplier balances update when you verify connections.</span>
      </div>
    </div>
  );
}
