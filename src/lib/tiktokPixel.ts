"use client";

type TikTokBrowserProperties = {
  order_id?: string;
  num_items?: number;
  currency?: string;
  value?: number;
  search_string?: string;
  content_type: "product" | "product_group";
  contents: Array<{
    content_id: string;
    content_name: string;
    price?: number;
    quantity?: number;
  }>;
};

declare global {
  interface Window {
    ttq?: {
      page: () => void;
      track: (event: string, properties: TikTokBrowserProperties, options: { event_id: string }) => void;
    };
  }
}

export function trackTikTokEvent(
  event: "ViewContent" | "Search" | "InitiateCheckout" | "Purchase",
  properties: TikTokBrowserProperties,
  eventId = crypto.randomUUID(),
) {
  if (typeof window === "undefined") return eventId;

  window.ttq?.track(event, properties, { event_id: eventId });

  if (event !== "Purchase") {
    const pagePath = `${window.location.pathname}`;
    void fetch("/api/analytics/tiktok", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event,
        event_id: eventId,
        page_path: pagePath,
        content_id: properties.contents?.[0]?.content_id,
        content_name: properties.contents?.[0]?.content_name,
        content_type: properties.content_type,
        search_string: properties.search_string,
        value: properties.value,
        currency: properties.currency,
        quantity: properties.contents?.[0]?.quantity,
      }),
    }).catch(() => {});
  }

  return eventId;
}
