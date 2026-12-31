"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { issueBoxRecovery } from "./recovery";
import { toast } from "sonner";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  ShoppingCart,
  Search,
  RefreshCw,
  Eye,
  Download,
  Save,
  X,
  ShieldCheck,
} from "lucide-react";

interface AdminOrder {
  id: string;
  orderNumber: string;
  gameSlug: string;
  gameName: string;
  packageName: string;
  supplier: "webbuilder" | "g2bulk" | "vngzz2" | string;
  supplierProductCode: string;
  playerId: string;
  serverId: string | null;
  playerName: string | null;
  amount: number;
  buyingPrice: number;
  profit: number;
  currency: string;
  paymentMethod: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  remainingBoxes?: number;
  transactionId?: string | null;
  paidAt?: string | null;
  fulfilledAt?: string | null;
  supplierOrderId: string | null;
  customerContact: string | null;
  adminNotes: string;
  errorLog: string;
  createdAt: string;
  updatedAt: string;
}

interface KPIStats {
  totalOrders: number;
  completedCount: number;
  pendingCount: number;
  failedCount: number;
  totalRevenue: number;
  profitToday?: number;
  robuxProfitToday?: number;
  luckyDrawTotalToday?: number;
  luckyDrawProfitToday?: number;
  luckyDrawCountToday?: number;
}

const formatSignedProfit = (value: number) =>
  value >= 0 ? `+$${value.toFixed(2)}` : `-$${Math.abs(value).toFixed(2)}`;

function fulfillmentLabel(order: AdminOrder) {
  if (order.fulfillmentStatus.toLowerCase() === "pending" &&
      order.paymentStatus.toUpperCase() === "PAID" &&
      order.gameSlug.endsWith("-lucky-box")) return "Awaiting box opening";
  return order.fulfillmentStatus;
}

function OrderStatus({ value }: { value: string }) {
  const status = value.toLowerCase().replaceAll("_", " ");
  const color = ["paid", "completed", "delivered"].includes(status) ? "#10b981"
    : ["failed", "cancelled", "expired"].includes(status) ? "#f43f5e" : "#f59e0b";
  return (
    <span className="overview-order-status">
      <i aria-hidden="true" style={{ backgroundColor: color }} />
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}

function BoxRecoveryLink({ order }: { order: AdminOrder }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  if (!/^(?:RIEL-(?:FF|VIP|LITE)-|FFBOX-|VIPBOX-)/i.test(order.orderNumber) || order.paymentStatus.toUpperCase() !== "PAID") return null;
  async function createLink() {
    setBusy(true);
    try {
      const path = await issueBoxRecovery(order.orderNumber);
      if (path) setLink(new URL(path, window.location.origin).href);
      else toast.error("Recovery is available for paid guest boxes only.");
    } catch { toast.error("Could not create the recovery link. Try again."); }
    finally { setBusy(false); }
  }
  return <div className="mt-3 grid gap-2">
    {link ? <label className="grid gap-1 text-sm">Private customer link · valid for 24 hours
      <input aria-label="Private customer recovery link" className="rounded border p-2" value={link} readOnly onFocus={event => event.target.select()} />
    </label> : <button className="overview-button" type="button" disabled={busy} onClick={createLink}>
      {busy ? "Creating link…" : "Create customer recovery link"}
    </button>}
  </div>;
}

function OrderSummary({ kpi }: { kpi: KPIStats }) {
  const usd = (amount: number) => amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const metrics = [
    { label: "Total orders", value: kpi.totalOrders.toLocaleString(), theme: "teal" },
    { label: "Completed", value: kpi.completedCount.toLocaleString(), theme: "emerald" },
    { label: "Pending", value: kpi.pendingCount.toLocaleString(), theme: "bronze" },
    { label: "Failed", value: kpi.failedCount.toLocaleString(), theme: "navy" },
    { label: "Revenue from completed orders", value: usd(kpi.totalRevenue), theme: "emerald" },
    { label: "Today's profit", value: usd(kpi.profitToday ?? 0), theme: "bronze" },
    { label: "Robux profit today", value: usd(kpi.robuxProfitToday ?? 0), theme: "teal" },
    { label: "Lucky Draw revenue today", value: usd(kpi.luckyDrawTotalToday ?? 0), theme: "navy",
      detail: (kpi.luckyDrawCountToday ?? 0) + " paid · " + usd(kpi.luckyDrawProfitToday ?? 0) + " profit" },
  ];
  return (
    <section className="overview-kpi-grid orders-summary" aria-label="Order summary">
      {metrics.map(metric => (
        <article key={metric.label} className={"overview-kpi-card overview-kpi-" + metric.theme}>
          <div className="overview-kpi-top" aria-hidden="true">
            <span className="overview-kpi-chip" />
            <span className="overview-kpi-mark"><i /><i /></span>
          </div>
          <div className="overview-kpi-body">
            <h2>{metric.label}</h2>
            <strong>{metric.value}</strong>
            {metric.detail && <p>{metric.detail}</p>}
          </div>
        </article>
      ))}
    </section>
  );
}

export default function AdminOrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [hasTotals, setHasTotals] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const [kpi, setKpi] = useState<KPIStats>({
    totalOrders: 0,
    completedCount: 0,
    pendingCount: 0,
    failedCount: 0,
    totalRevenue: 0,
    profitToday: 0,
    robuxProfitToday: 0,
    luckyDrawTotalToday: 0,
    luckyDrawProfitToday: 0,
    luckyDrawCountToday: 0,
  });

  // Filter state
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [statusFilter, setStatusFilter] = useState("all");
  const [supplierFilter, setSupplierFilter] = useState("all");
  const [page, setPage] = useState(1);
  const queryKey = JSON.stringify([page, statusFilter, supplierFilter, debouncedSearch]);
  const [loadedQuery, setLoadedQuery] = useState("");
  const [totalPages, setTotalPages] = useState(1);

  // Selected Order for detail modal
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const [editFulfillment, setEditFulfillment] = useState<string>("pending");
  const [editPayment, setEditPayment] = useState<string>("pending");
  const [editNotes, setEditNotes] = useState<string>("");
  const [deliveryVerified, setDeliveryVerified] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedOrder) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = detailRef.current;
    dialog?.querySelector<HTMLElement>("button")?.focus();
    const handleDialogKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedOrder(null);
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const controls = dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'
      );
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleDialogKey);
    return () => {
      document.removeEventListener("keydown", handleDialogKey);
      previousFocus?.focus();
    };
  }, [selectedOrder]);

  const handleReconcileOrder = async (order: AdminOrder) => {
    try {
      setReconcilingId(order.id);
      const res = await fetch("/api/admin/orders/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          orderNumber: order.orderNumber,
          transactionId: order.transactionId,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        toast.success(data.message || "Reconciliation finished");
        if (data.order) {
          setOrders((prev) =>
            prev.map((o) => (o.id === order.id ? { ...o, ...data.order } : o))
          );
          if (selectedOrder && selectedOrder.id === order.id) {
            setSelectedOrder((prev) => (prev ? { ...prev, ...data.order } : null));
          }
        }
      } else {
        toast.error(data.error || "Reconciliation failed");
      }
    } catch {
      toast.error("Network error during reconciliation");
    } finally {
      setReconcilingId(null);
    }
  };

  const fetchOrders = useCallback(async (background = false) => {
    if (background && activeRequest.current) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      if (!background) setLoading(true);
      setLoadError("");
      const params = new URLSearchParams({
        page: String(page),
        limit: "25",
        status: statusFilter,
        supplier: supplierFilter,
        search: debouncedSearch,
      });

      const res = await fetch(`/api/admin/orders?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.status === 401) {
        router.replace("/admin/login?from=%2Fadmin%2Forders");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      const data = await res.json();
      if (activeRequest.current !== controller) return;
      if (data.success && data.kpi && data.pagination && Array.isArray(data.orders)) {
        setUpdatedAt(new Date());
        setOrders(data.orders);
        setLoadedQuery(queryKey);
        setTotalPages(data.pagination.totalPages);
        setKpi(data.kpi);
        setHasTotals(true);
      } else throw new Error("Incomplete orders response");
    } catch (err) {
      if (activeRequest.current !== controller) return;
      if (background) return;
      console.error("Failed to load orders:", err);
      setLoadedQuery("");
      setLoadError(controller.signal.aborted ? "The orders request timed out." : "Could not load customer orders.");
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  }, [page, statusFilter, supplierFilter, debouncedSearch, router, queryKey]);

  useEffect(() => {
    if (search === debouncedSearch) void fetchOrders();
    return () => {
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [search, debouncedSearch, fetchOrders]);

  useEffect(() => {
    if (selectedOrder || reconcilingId || search !== debouncedSearch || loadedQuery !== queryKey) return;
    const refresh = () => {
      if (!document.hidden) void fetchOrders(true);
    };
    const timer = window.setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [fetchOrders, selectedOrder, reconcilingId, search, debouncedSearch, loadedQuery, queryKey]);

  const [openingOrder, setOpeningOrder] = useState<string | null>(null);

  const handleOpenBox = async (order: AdminOrder, remainingBoxes: number) => {
    if (!window.confirm(`Open one box from ${order.orderNumber} for player ${order.playerId} and submit the reward for delivery?`)) return;
    setOpeningOrder(order.id);
    try {
      const response = await fetch("/api/admin/orders/open-box", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: order.orderNumber, remainingBoxes }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to open the box.");
      toast.success(`Opened ${result.reward}. Delivery: ${result.deliveryStatus}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not confirm the opening.");
    } finally {
      await fetchOrders(true);
      setOpeningOrder(null);
    }
  };

  const openBoxButton = (order: AdminOrder) => {
    const remaining = order.remainingBoxes ?? (order.fulfillmentStatus === "pending" ? 1 : 0);
    if (!/^free-fire(?:-lite|-vip)?-lucky-box$/.test(order.gameSlug) ||
        order.paymentStatus.toUpperCase() !== "PAID" || remaining < 1) return null;
    return <button type="button" className="overview-button" disabled={openingOrder !== null}
      onClick={() => void handleOpenBox(order, remaining)}>
      {openingOrder === order.id ? "Opening…" : "Open for client"}
    </button>;
  };

  const handleOpenDetail = (order: AdminOrder) => {
    setSelectedOrder(order);
    setEditFulfillment(order.fulfillmentStatus === "NOT_STARTED" ? "NOT_STARTED" : order.fulfillmentStatus.toLowerCase());
    setEditPayment(order.paymentStatus.toLowerCase() === "refunded" ? "refunded" : order.paymentStatus.toUpperCase());
    setEditNotes(order.adminNotes || "");
    setDeliveryVerified(false);
  };

  const handleSaveOrder = async () => {
    if (!selectedOrder) return;
    try {
      setIsUpdating(true);
      const res = await fetch("/api/admin/orders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: selectedOrder.id,
          fulfillmentStatus: editFulfillment,
          paymentStatus: editPayment.toUpperCase() === selectedOrder.paymentStatus.toUpperCase() ? undefined : editPayment,
          adminNotes: editNotes,
          deliveryVerified,
        }),
      });

      const data = await res.json();
      if (data.success) {
        toast.success("Order status updated successfully");
        // Update local list
        setOrders((prev) =>
          prev.map((o) =>
            o.id === selectedOrder.id
              ? {
                  ...o,
                  fulfillmentStatus: editFulfillment as AdminOrder["fulfillmentStatus"],
                  paymentStatus: editPayment as AdminOrder["paymentStatus"],
                  adminNotes: editNotes,
                }
              : o
          )
        );
        setSelectedOrder(null);
      } else {
        toast.error(data.error || "Update failed");
      }
    } catch {
      toast.error("Network error while updating order");
    } finally {
      setIsUpdating(false);
    }
  };

  const handleExportCSV = () => {
    if (orders.length === 0) {
      toast.error("No orders to export");
      return;
    }

    const headers = [
      "Order Number",
      "Date",
      "Game",
      "Package",
      "Supplier",
      "Player ID",
      "Server ID",
      "Player Name",
      "Amount USD",
      "Wholesale Cost USD",
      "Net Profit USD",
      "Payment Method",
      "Payment Status",
      "Fulfillment Status",
      "Supplier Ref",
    ];

    const rows = orders.map((o) => [
      o.orderNumber,
      new Date(o.createdAt).toISOString(),
      `"${o.gameName}"`,
      `"${o.packageName}"`,
      o.supplier,
      `"${o.playerId}"`,
      `"${o.serverId || ""}"`,
      `"${o.playerName || ""}"`,
      o.amount,
      o.buyingPrice,
      o.profit,
      o.paymentMethod,
      o.paymentStatus,
      o.fulfillmentStatus,
      `"${o.supplierOrderId || ""}"`,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `saksuuu_orders_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Exported orders CSV successfully");
  };

  return (
    <div className="admin-page overview-dashboard animate-in fade-in duration-300">
      {/* Top Title & Header */}
      <div className="overview-heading">
        <div>
          <h1>Orders</h1>
          <p>Track payments, check delivery status and review customer orders.</p>
        </div>

        <div className="overview-toolbar">
          <div className="overview-controls">
            <button
              type="button"
              onClick={handleExportCSV}
              className="overview-button"
            >
              <Download size={16} aria-hidden="true" />
              <span>Export CSV</span>
            </button>

            <button
              type="button"
              onClick={() => fetchOrders()}
              disabled={loading}
              className="overview-button overview-button-primary"
            >
              <RefreshCw size={16} className={loading ? "overview-spinning" : undefined} aria-hidden="true" />
              <span>{loading && hasTotals ? "Refreshing…" : "Refresh"}</span>
            </button>
          </div>
        </div>
      </div>

      {hasTotals && !loadError && <OrderSummary kpi={kpi} />}

      <div className="overview-panel overview-recent orders-panel">
        <div className="overview-recent-header">
          <h2>Order history</h2>
          {updatedAt && <span className="orders-refresh-note">Updated {updatedAt.toLocaleTimeString("en-GB")}</span>}
        </div>
        <div className="orders-filters">
          <div className="relative flex-1 w-full">
            <Search className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              aria-label="Search orders" placeholder="Order, player ID, game or name"
              className="w-full pl-10 pr-4"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto">
            {/* Status Filter */}
            <select
              aria-label="Order status" value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3"
            >
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
            </select>

            {/* Supplier Filter */}
            <select
              aria-label="Supplier" value={supplierFilter}
              onChange={(e) => {
                setSupplierFilter(e.target.value);
                setPage(1);
              }}
              className="px-3"
            >
              <option value="all">All suppliers</option>
              <option value="webbuilder">WebBuilder</option>
              <option value="vngzz2">VNGZZ2</option>
            </select>
          </div>
        </div>

      {/* Orders Table */}
        {loading && loadedQuery !== queryKey ? (
          <div className="p-16 flex flex-col items-center justify-center gap-3 text-[var(--workspace-muted)]">
            <RefreshCw className="h-6 w-6 animate-spin text-[#22C55E]" />
            <span className="text-xs text-[#94A3B8]">Loading customer orders...</span>
          </div>
        ) : loadError ? (
          <div role="alert" className="p-12 text-center">
            <p>{loadError}</p>
            <button type="button" className="mt-3 underline" onClick={() => void fetchOrders()}>Try again</button>
          </div>
        ) : orders.length === 0 ? (
          <div className="p-16 text-center text-[var(--workspace-muted)]">
            <ShoppingCart className="h-10 w-10 text-slate-600 mx-auto mb-2" />
            <p className="text-sm font-bold text-[var(--workspace-text)]">No orders found</p>
            <p className="text-xs text-slate-500 mt-1">
              Try a different search or change the filters.
            </p>
          </div>
        ) : (
          <div className="overview-table-scroll">
            <table className="hidden md:table w-full text-xs text-left">
              <thead>
                <tr>
                  <th className="py-2.5 px-3.5">Order number</th>
                  <th className="py-2.5 px-3.5">Game and package</th>
                  <th className="py-2.5 px-3.5">Player</th>
                  <th className="py-2.5 px-3.5">Amount</th>
                  <th className="py-2.5 px-3.5">Transaction ID</th>
                  <th className="py-2.5 px-3.5">Payment</th>
                  <th className="py-2.5 px-3.5">Delivery</th>
                  <th className="py-2.5 px-3.5">Order date</th>
                  <th className="py-2.5 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--workspace-border)]">
                {orders.map((order) => {
                  const isReconciling = reconcilingId === order.id;

                  return (
                    <tr key={order.id} className="hover:bg-[#151F31]/50 transition-colors">
                      <td className="py-2.5 px-3.5 font-mono text-[var(--workspace-text)] font-medium">
                        {order.orderNumber}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-[var(--workspace-text)]">{order.gameName}</div>
                        <div className="text-[var(--workspace-muted)] text-[11px] truncate max-w-xs">
                          {order.packageName}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--workspace-text)]">
                        <div>ID: {order.playerId}</div>
                        {order.serverId && (
                          <div className="text-[10px] text-slate-500">
                            Server: {order.serverId}
                          </div>
                        )}
                        {order.playerName && (
                          <div className="text-[10px] text-emerald-400 font-sans">
                            IGN: {order.playerName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-[var(--workspace-text)]">
                          ${order.amount.toFixed(2)} {order.currency || "USD"}
                        </div>
                        <div className={`text-[10px] ${order.profit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {formatSignedProfit(order.profit)} net
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px]">
                        {order.transactionId ? (
                          <span className="text-[var(--workspace-text)] bg-white/5 px-2 py-0.5 rounded border border-white/10 select-all" title={order.transactionId}>
                            {order.transactionId.length > 16
                              ? `${order.transactionId.slice(0, 10)}...${order.transactionId.slice(-4)}`
                              : order.transactionId}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <OrderStatus value={order.paymentStatus} />
                      </td>
                      <td className="py-3 px-4">
                        <OrderStatus value={fulfillmentLabel(order)} />
                      </td>
                      <td className="py-3 px-4 text-[var(--workspace-muted)] text-[11px] font-mono leading-tight space-y-0.5">
                        <div>{new Date(order.createdAt).toLocaleDateString()}</div>
                        {order.paidAt && (
                          <div className="text-emerald-400/90 text-[10px]">
                            Paid at {new Date(order.paidAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                        {openBoxButton(order)}
                        <button
                          type="button"
                          onClick={() => handleReconcileOrder(order)}
                          disabled={isReconciling}
                          className="admin-table-action cursor-pointer"
                          title="Check payment and delivery"
                        >
                          <ShieldCheck className={`h-3.5 w-3.5 ${isReconciling ? "animate-spin" : ""}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenDetail(order)}
                          className="admin-table-action cursor-pointer"
                          title="View details"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Mobile Cards View (< 768px): Clean, touch-friendly order tracking & reconciliation */}
            <div className="block md:hidden divide-y divide-[var(--workspace-border)]/60">
              {orders.map((order) => {
                const isReconciling = reconcilingId === order.id;

                return (
                  <div key={order.id} className="p-3.5 space-y-3 bg-[var(--workspace-panel)]">
                    {/* Top Header: Order # + Date */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-black text-[var(--workspace-text)]">
                        {order.orderNumber}
                      </span>
                      <span className="text-[10px] text-[var(--workspace-muted)] font-mono">
                        {new Date(order.createdAt).toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>

                    {/* Game and package */}
                    <div>
                      <div className="font-bold text-[var(--workspace-text)] text-xs">{order.gameName}</div>
                      <div className="text-[var(--workspace-muted)] text-xs mt-0.5">{order.packageName}</div>
                    </div>

                    {/* Player Details & Amount */}
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#243047]/40 text-xs">
                      <div className="font-mono text-[var(--workspace-text)]">
                        <div>UID: {order.playerId}</div>
                        {order.playerName && (
                          <div className="text-[10px] text-emerald-400 font-sans">IGN: {order.playerName}</div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="font-mono font-bold text-[var(--workspace-text)]">
                          ${order.amount.toFixed(2)} {order.currency || "USD"}
                        </div>
                        <div className={`text-[10px] ${order.profit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          {formatSignedProfit(order.profit)} net
                        </div>
                      </div>
                    </div>

                    {/* Status Badges Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#243047]/40">
                      <span className="text-[10px] text-[var(--workspace-muted)]">Payment:</span>
                      <OrderStatus value={order.paymentStatus} />

                      <span className="text-[10px] text-[var(--workspace-muted)] ml-1">Delivery:</span>
                      <OrderStatus value={fulfillmentLabel(order)} />
                    </div>

                    {/* Action Buttons Row */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {openBoxButton(order)}
                      <button
                        type="button"
                        onClick={() => handleReconcileOrder(order)}
                        disabled={isReconciling}
                        className="overview-button"
                      >
                        <ShieldCheck className={`h-3.5 w-3.5 ${isReconciling ? "animate-spin" : ""}`} />
                        <span>{isReconciling ? "Checking..." : "Check status"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenDetail(order)}
                        className="overview-button"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Details</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="pt-4 flex flex-wrap gap-2 items-center justify-between text-xs text-[var(--workspace-muted)]">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="overview-button"
              >
                Previous
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="overview-button"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Order Detail Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in">
          <div ref={detailRef} role="dialog" aria-modal="true" aria-label="Order details"
            className="overview-panel orders-detail w-full max-w-2xl space-y-5 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-[var(--workspace-border)] pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-bold tracking-tight">
                    {selectedOrder.orderNumber}
                  </h3>
                  <span className="orders-supplier">
                    {selectedOrder.supplier}
                  </span>
                </div>
                <p className="text-xs text-[var(--workspace-muted)] mt-1">
                  Placed on {new Date(selectedOrder.createdAt).toLocaleString()}
                </p>
                <div className="mt-2 flex flex-wrap gap-4 text-xs">
                  <span>Payment <OrderStatus value={selectedOrder.paymentStatus} /></span>
                  <span>Delivery <OrderStatus value={fulfillmentLabel(selectedOrder)} /></span>
                </div>
                <BoxRecoveryLink key={selectedOrder.orderNumber} order={selectedOrder} />
              </div>
              <button
                onClick={() => setSelectedOrder(null)}
                aria-label="Close order details"
                className="p-1 rounded-lg text-[var(--workspace-muted)] hover:text-[var(--workspace-text)] hover:bg-[var(--workspace-raised)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Content Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-lg bg-[var(--workspace-raised)] border border-[var(--workspace-border)] space-y-2">
                <span className="text-sm font-semibold text-[var(--workspace-text)]">
                  Game and package
                </span>
                <p className="font-bold text-[var(--workspace-text)] text-sm">
                  {selectedOrder.gameName}
                </p>
                <p className="text-[var(--workspace-muted)]">{selectedOrder.packageName}</p>
                <p className="font-mono text-[11px] text-[var(--workspace-muted)]">
                  Code: {selectedOrder.supplierProductCode}
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-[var(--workspace-raised)] border border-[var(--workspace-border)] space-y-2">
                <span className="text-sm font-semibold text-[var(--workspace-text)]">
                  Player account
                </span>
                <p className="font-mono font-bold text-[var(--workspace-text)]">
                  Player ID: {selectedOrder.playerId}
                </p>
                {selectedOrder.serverId && (
                  <p className="font-mono text-[var(--workspace-muted)]">
                    Server or zone {selectedOrder.serverId}
                  </p>
                )}
                {selectedOrder.playerName && (
                  <p className="text-[var(--workspace-accent-text)] font-semibold">
                    Player name {selectedOrder.playerName}
                  </p>
                )}
              </div>

              <div className="p-3.5 rounded-lg bg-[var(--workspace-raised)] border border-[var(--workspace-border)] space-y-2">
                <span className="text-sm font-semibold text-[var(--workspace-text)]">
                  Payment and profit
                </span>
                <div className="flex justify-between">
                  <span className="text-[var(--workspace-muted)]">Order amount</span>
                  <span className="font-bold text-[var(--workspace-text)]">
                    ${selectedOrder.amount.toFixed(2)} USD
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--workspace-muted)]">Supplier cost</span>
                  <span className="font-mono text-[var(--workspace-muted)]">
                    ${selectedOrder.buyingPrice.toFixed(2)} USD
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-[var(--workspace-border)]">
                  <span className="text-[var(--workspace-muted)]">Gross profit</span>
                  <span className={`font-bold ${selectedOrder.profit >= 0 ? "text-[var(--workspace-accent-text)]" : "text-rose-400"}`}>
                    {formatSignedProfit(selectedOrder.profit)} USD
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-[var(--workspace-raised)] border border-[var(--workspace-border)] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[var(--workspace-text)]">
                    Payment provider
                  </span>
                  <button
                    type="button"
                    onClick={() => handleReconcileOrder(selectedOrder)}
                    disabled={reconcilingId === selectedOrder.id}
                    className="overview-button"
                  >
                    <ShieldCheck className={`h-3 w-3 ${reconcilingId === selectedOrder.id ? "animate-spin" : ""}`} />
                    <span>Check status</span>
                  </button>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--workspace-muted)]">Method:</span>
                  <span className="font-bold text-[var(--workspace-text)] uppercase">
                    {selectedOrder.paymentMethod}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-[var(--workspace-muted)]">Transaction ID</span>
                  <span className="font-mono text-[var(--workspace-accent-text)] truncate max-w-[160px] select-all">
                    {selectedOrder.transactionId || "—"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--workspace-muted)]">Supplier order ID</span>
                  <span className="font-mono text-[var(--workspace-text)] truncate max-w-[150px]">
                    {selectedOrder.supplierOrderId || "Direct API"}
                  </span>
                </div>
                {selectedOrder.paidAt && (
                  <div className="flex justify-between text-[11px] text-emerald-400">
                    <span>Paid at</span>
                    <span>{new Date(selectedOrder.paidAt).toLocaleString()}</span>
                  </div>
                )}
                {selectedOrder.fulfilledAt && (
                  <div className="flex justify-between text-[11px] text-emerald-400">
                    <span>Delivered at</span>
                    <span>{new Date(selectedOrder.fulfilledAt).toLocaleString()}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Editable Status Form */}
            <div className="space-y-4 pt-2 border-t border-white/10">
              <h4 className="text-base font-semibold text-[var(--workspace-text)]">
                Order status and notes
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="editFulfillment" className="text-xs font-semibold text-[var(--workspace-muted)]">
                    Delivery status
                  </label>
                  <select
                    id="editFulfillment" value={editFulfillment}
                    onChange={(e) => setEditFulfillment(e.target.value)}
                    className="w-full rounded-lg border border-[var(--workspace-border)] bg-[var(--workspace-raised)] px-3 py-2 text-xs text-[var(--workspace-text)] focus:border-[var(--workspace-accent-text)] focus:outline-none"
                  >
                    <option value="NOT_STARTED">Not Started</option>
                    <option value="pending">Pending</option>
                    <option value="processing">Processing</option>
                    <option value="completed">Completed</option>
                    <option value="failed">Failed</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="editPayment" className="text-xs font-semibold text-[var(--workspace-muted)]">
                      Payment status
                    </label>
                    <span className="text-[10px] text-[var(--workspace-muted)]">
                      Provider verified only
                    </span>
                  </div>
                  <select
                    id="editPayment" value={editPayment}
                    onChange={(e) => setEditPayment(e.target.value)}
                    className="w-full rounded-lg border border-[var(--workspace-border)] bg-[var(--workspace-raised)] px-3 py-2 text-xs text-[var(--workspace-text)] focus:border-[var(--workspace-accent-text)] focus:outline-none"
                  >
                    <option value={selectedOrder.paymentStatus.toLowerCase() === "refunded" ? "refunded" : selectedOrder.paymentStatus.toUpperCase()}>{selectedOrder.paymentStatus.toUpperCase()}</option>
                    {selectedOrder.paymentStatus.toUpperCase() === "PENDING" && <option value="CANCELLED">CANCELLED</option>}
                  </select>
                  <p className="text-[10px] text-[var(--workspace-muted)]">
                    Use &ldquo;Check status&rdquo; to verify payment with the configured provider.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="editNotes" className="text-xs font-semibold text-[var(--workspace-muted)]">
                  Internal notes
                </label>
                <textarea
                  rows={3}
                  id="editNotes" value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Audit notes or transaction references..."
                  className="w-full rounded-lg border border-[var(--workspace-border)] bg-[var(--workspace-raised)] p-3 text-xs text-[var(--workspace-text)] placeholder-[var(--workspace-muted)] focus:border-[var(--workspace-accent-text)] focus:outline-none"
                />
              </div>
              {["completed", "delivered", "failed"].includes(editFulfillment.toLowerCase()) && editFulfillment.toLowerCase() !== selectedOrder.fulfillmentStatus.toLowerCase() && (
                <label className="flex items-start gap-2 text-xs text-[var(--workspace-text)]">
                  <input type="checkbox" checked={deliveryVerified} onChange={(event) => setDeliveryVerified(event.target.checked)} />
                  I verified this delivery outcome with the supplier. My notes record the evidence or failure reason.
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedOrder(null)}
                  className="overview-button"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveOrder}
                  disabled={isUpdating}
                  className="overview-button overview-button-primary"
                >
                  {isUpdating ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  <span>Save changes</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
