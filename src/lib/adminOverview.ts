export const OVERVIEW_TIME_ZONE = "Asia/Phnom_Penh";

export const OVERVIEW_RANGES = {
  all: { label: "All time", days: null },
  today: { label: "Today", days: 1 },
  "7d": { label: "Last 7 days", days: 7 },
  "30d": { label: "Last 30 days", days: 30 },
  "90d": { label: "Last 90 days", days: 90 },
} as const;

export type OverviewRange = keyof typeof OVERVIEW_RANGES;

export const FULFILLMENT_STATUSES = [
  { id: "delivered", label: "Delivered", color: "#ff8d38" },
  { id: "inProgress", label: "In progress", color: "#ffc078" },
  { id: "awaitingPayment", label: "Awaiting payment", color: "#bd6339" },
  { id: "needsReview", label: "Needs review", color: "#ffe0ae" },
  { id: "failed", label: "Failed", color: "#a35242" },
] as const;

export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number]["id"];
export type FulfillmentCounts = Record<FulfillmentStatus, number>;

export interface DailyActivity {
  date: string;
  orders: number;
  successfulOrders: number;
  revenue: number;
  profit: number;
}

export interface OverviewOrder {
  id: string;
  orderNumber: string;
  gameName: string;
  packageName: string;
  amount: number;
  currency: string;
  paidBoxesRemaining?: number;
  status: FulfillmentStatus;
  createdAt: string;
}

export interface WebBuilderWalletOverview {
  configured: boolean;
  enabled: boolean;
  available: number | null;
  reserved: number | null;
  currency: string;
  status: "live" | "disabled" | "unconfigured" | "unavailable";
  error?: string;
}

export interface AdminOverview {
  updatedAt: string;
  revenue: number;
  profit: number;
  webBuilder: WebBuilderWalletOverview;
  activity: DailyActivity[];
  fulfillment: { date: string; counts: FulfillmentCounts };
  recentOrders: OverviewOrder[];
}
