#!/usr/bin/env node
// Fetches recent SG & ID mental health news via Google News RSS into quartz/static/weather-report.json.
// Zero external dependencies; preserves existing JSON if offline or feeds fail.

import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const OUT_PATH = path.resolve("quartz/static/weather-report.json")
const MAX_PER_REGION = 4

const FEEDS = [
  {
    region: "SG",
    url: "https://news.google.com/rss/search?q=(%22mental+health%22+OR+%22wellbeing%22+OR+%22burnout%22)+Singapore&hl=en-SG&gl=SG&ceid=SG:en",
  },
  {
    region: "ID",
    url: "https://news.google.com/rss/search?q=(%22mental+health%22+OR+%22kesehatan+mental%22+OR+%22wellbeing%22)+Indonesia&hl=en-ID&gl=ID&ceid=ID:en",
  },
]

export function decodeEntities(str) {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .trim()
}

export function classifyWeather(title) {
  const t = title.toLowerCase()
  if (/(launch|grant|support|free|expand|recovery|boost|hope|helpline|initiative|toolkit|care|breakthrough)/.test(t)) {
    return "sun"
  }
  if (/(crisis|burnout|stress|lonely|loneliness|depression|anxiety|suicide|toll|struggle|rise|surge|burden|strain)/.test(t)) {
    return "rain"
  }
  return "cloud"
}

export function parseRssItems(xml, region) {
  const items = []
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi
  let match
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1]
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? ""
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? ""
    const rawDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? ""
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? ""

    const source = decodeEntities(rawSource)
    let title = decodeEntities(rawTitle)
    // Google News appends " - Publisher" to titles; strip duplicate suffix
    if (source && title.endsWith(` - ${source}`)) {
      title = title.slice(0, -(source.length + 3)).trim()
    }
    const url = decodeEntities(rawLink)
    if (!title || !url || !/^https?:\/\//.test(url)) continue

    const parsedDate = rawDate ? new Date(rawDate) : null
    const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null

    items.push({
      region,
      weather: classifyWeather(title),
      title,
      source: source || "News",
      publishedAt: validDate ? validDate.toISOString() : "",
      dateLabel: validDate
        ? validDate.toLocaleDateString("en-SG", { month: "short", day: "numeric" })
        : "",
      url,
    })
  }
  return items
}

async function fetchFeed({ region, url }) {
  const res = await fetch(url, {
    headers: { "User-Agent": "MellowAndTaleNotes/1.0 (+https://notes.mellowandtale.com)" },
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${region}`)
  const xml = await res.text()
  return parseRssItems(xml, region)
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
    .slice(0, MAX_PER_REGION)
}

async function main() {
  const results = await Promise.allSettled(FEEDS.map(fetchFeed))
  const seen = new Set()
  const items = []

  for (const res of results) {
    if (res.status === "fulfilled") {
      for (const item of res.value) {
        const key = item.title.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          items.push(item)
        }
      }
    } else {
      console.warn(`[weather-report] Feed warning: ${res.reason?.message ?? res.reason}`)
    }
  }

  // Sort combined list newest-first
  items.sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))

  if (items.length === 0) {
    if (fs.existsSync(OUT_PATH)) {
      console.warn("[weather-report] No fresh items fetched; keeping existing weather-report.json.")
      return
    }
  }

  const now = new Date()
  const payload = {
    updatedAt: now.toISOString(),
    updatedLabel: now.toLocaleDateString("en-SG", {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).toUpperCase(),
    items,
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8")
  console.log(`[weather-report] Wrote ${items.length} items to ${OUT_PATH}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.warn(`[weather-report] Unexpected error: ${err.message}`)
    process.exitCode = 0 // Never fail the site build if upstream RSS is unreachable
  })
}
