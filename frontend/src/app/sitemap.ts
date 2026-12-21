import type { MetadataRoute } from "next";
import { CORE_TW_SEO_TICKERS, SITE_URL } from "@/lib/seoCatalog";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  const staticRoutes: Array<{ path: string; priority: number; freq: "hourly" | "daily" }> = [
    { path: "", priority: 1.0, freq: "hourly" },
    { path: "/radar", priority: 0.9, freq: "hourly" },
    { path: "/forecast", priority: 0.9, freq: "hourly" },
    { path: "/dividend", priority: 0.9, freq: "daily" },
    { path: "/etf", priority: 0.9, freq: "daily" },
    { path: "/workspace", priority: 0.85, freq: "daily" },
    { path: "/about", priority: 0.75, freq: "daily" },
    { path: "/compare", priority: 0.9, freq: "daily" },
    { path: "/compare?a=0050&b=006208", priority: 0.85, freq: "daily" },
    { path: "/compare?a=0056&b=00878", priority: 0.85, freq: "daily" },
    { path: "/compare?a=2330&b=2317", priority: 0.85, freq: "daily" },
    { path: "/verification", priority: 0.9, freq: "daily" },
    { path: "/intelligence", priority: 0.85, freq: "hourly" },
    { path: "/factors", priority: 0.85, freq: "daily" },
    { path: "/global", priority: 0.8, freq: "hourly" },
    { path: "/models", priority: 0.8, freq: "daily" },
    { path: "/status", priority: 0.8, freq: "hourly" },
    { path: "/methodology", priority: 0.85, freq: "daily" },
    { path: "/settings", priority: 0.6, freq: "daily" },
    { path: "/snapshot/replay-0050-5d-oos", priority: 0.75, freq: "daily" },
    { path: "/snapshot/replay-0050-5d-miss", priority: 0.75, freq: "daily" },
  ];

  const entries: MetadataRoute.Sitemap = staticRoutes.map((r) => ({
    url: `${SITE_URL}${r.path}`,
    lastModified: now,
    changeFrequency: r.freq,
    priority: r.priority,
  }));

  for (const ticker of CORE_TW_SEO_TICKERS) {
    entries.push({
      url: `${SITE_URL}/stock/${encodeURIComponent(ticker.symbol)}`,
      lastModified: now,
      changeFrequency: "hourly",
      priority: ticker.symbol === "0050" || ticker.symbol === "2330" ? 0.95 : 0.85,
    });
  }

  return entries;
}
