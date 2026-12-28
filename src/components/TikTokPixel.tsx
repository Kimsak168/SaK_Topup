"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function TikTokPixel({ pixelId }: { pixelId: string }) {
  const pathname = usePathname() || "/";
  const [ready, setReady] = useState(false);
  const lastPathname = useRef<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    const hasSensitiveQuery = /[?&](playerId|playerName|serverId|userId|username)=/i.test(window.location.search);
    if (lastPathname.current === null) {
      lastPathname.current = pathname;
      return;
    }
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    if (!hasSensitiveQuery) window.ttq?.page();
  }, [pathname, ready]);

  return (
    <Script id="tiktok-pixel" strategy="afterInteractive" onReady={() => setReady(true)}>
      {`!function (w, d, t) {
        w.TiktokAnalyticsObject = t;
        var ttq = w[t] = w[t] || [];
        ttq.methods = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie", "holdConsent", "revokeConsent", "grantConsent"];
        ttq.setAndDefer = function (t, e) {
          t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); };
        };
        for (var i = 0; i < ttq.methods.length; i++) ttq.setAndDefer(ttq, ttq.methods[i]);
        ttq.instance = function (t) {
          for (var e = ttq._i[t] || [], n = 0; n < ttq.methods.length; n++) ttq.setAndDefer(e, ttq.methods[n]);
          return e;
        };
        ttq.load = function (e, n) {
          var r = "https://analytics.tiktok.com/i18n/pixel/events.js";
          ttq._i = ttq._i || {};
          ttq._i[e] = [];
          ttq._i[e]._u = r;
          ttq._t = ttq._t || {};
          ttq._t[e] = +new Date;
          ttq._o = ttq._o || {};
          ttq._o[e] = n || {};
          n = d.createElement("script");
          n.type = "text/javascript";
          n.async = !0;
          n.src = r + "?sdkid=" + e + "&lib=" + t;
          e = d.getElementsByTagName("script")[0];
          e.parentNode.insertBefore(n, e);
        };
        ttq.load(${JSON.stringify(pixelId)});
        if (!/[?&](playerId|playerName|serverId|userId|username)=/i.test(w.location.search)) ttq.page();
      }(window, document, 'ttq');`}
    </Script>
  );
}
