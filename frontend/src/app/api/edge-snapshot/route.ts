import { NextResponse } from "next/server";

const BACKEND_ORIGIN = (
  process.env.BACKEND_API_ORIGIN || "https://tw-market-intelligence-api.onrender.com"
).replace(/\/+$/, "");

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      next: { revalidate: 120 },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  // Fire a non-blocking wake probe first in case Render Free Tier is scaling up from idle
  const [overview, chart0050, replays, buildVersion] = await Promise.all([
    fetchJsonWithTimeout<Record<string, unknown>>(
      `${BACKEND_ORIGIN}/api/v1/market/overview`,
      4500
    ),
    fetchJsonWithTimeout<Record<string, unknown>>(
      `${BACKEND_ORIGIN}/api/v1/market/chart/0050?timeframe=6M&lite=1`,
      4500
    ),
    fetchJsonWithTimeout<Record<string, unknown>>(
      `${BACKEND_ORIGIN}/api/v1/predictions/featured-replays`,
      4500
    ),
    fetchJsonWithTimeout<Record<string, unknown>>(
      `${BACKEND_ORIGIN}/api/v1/system/version`,
      2500
    ),
  ]);

  const hasValidPayload =
    Boolean(overview) &&
    Boolean(chart0050) &&
    Array.isArray((chart0050 as { forecasts?: unknown[] })?.forecasts) &&
    ((chart0050 as { forecasts?: unknown[] }).forecasts?.length ?? 0) > 0;

  if (!hasValidPayload) {
    // Trigger background wake-up without caching an incomplete cold-boot response at the CDN edge
    fetch(`${BACKEND_ORIGIN}/api/v1/health`, { cache: "no-store" }).catch(() => null);
    return NextResponse.json(
      { status: "waking", snapshot_at_iso: new Date().toISOString() },
      {
        status: 202,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  }

  return NextResponse.json(
    {
      status: "ok",
      snapshot_at_iso: new Date().toISOString(),
      build_version: buildVersion,
      overview,
      chart0050,
      replays,
    },
    {
      status: 200,
      headers: {
        // Serve instantaneously (<150ms) from Vercel Edge for up to 7 days while revalidating in background
        "Cache-Control": "public, s-maxage=120, stale-while-revalidate=604800",
      },
    }
  );
}
