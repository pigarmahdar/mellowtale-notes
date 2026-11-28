#!/usr/bin/env node
// Fetches recent SG & ID mental health / wellbeing / tech news from the curated
// outlets in sea-mental-health-tech-digest via Google News RSS (zero external deps).
// Preserves existing quartz/static/weather-report.json if offline or feeds fail.

import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const OUT_PATH = path.resolve("quartz/static/weather-report.json")
const MAX_PER_REGION = 4
const WINDOW_DAYS = 14

const SG_SITES = [
  "straitstimes.com",
  "channelnewsasia.com",
  "todayonline.com",
  "mothership.sg",
  "ricemedia.co",
  "techinasia.com",
  "e27.co",
  "moh.gov.sg",
  "imh.com.sg",
  "msf.gov.sg",
  "moe.gov.sg",
  "imda.gov.sg",
]

const ID_SITES = [
  "kompas.com",
  "antaranews.com",
  "tempo.co",
  "thejakartapost.com",
  "detik.com",
  "kumparan.com",
  "magdalene.co",
  "narasi.tv",
  "katadata.co.id",
  "kemkes.go.id",
]

function buildGoogleNewsUrl(query, sites, hl, gl, ceid, days = WINDOW_DAYS) {
  const siteFilter = `(${sites.map((s) => `site:${s}`).join(" OR ")})`
  const fullQuery = `(${query}) ${siteFilter} when:${days}d`
  return `https://news.google.com/rss/search?q=${encodeURIComponent(fullQuery)}&hl=${hl}&gl=${gl}&ceid=${ceid}`
}

const FEEDS = [
  {
    region: "SG",
    hl: "en-SG",
    gl: "SG",
    ceid: "SG:en",
    sites: SG_SITES,
    query:
      '"mental health" OR "youth wellbeing" OR "burnout" OR "AI therapy" OR "online safety" OR "mindline" OR "IMH" OR "social service"',
  },
  {
    region: "ID",
    hl: "en-ID",
    gl: "ID",
    ceid: "ID:en",
    sites: ID_SITES,
    query:
      '"mental health" OR "youth mental health" OR "burnout" OR "online safety" OR "telepsychiatry" OR "psychosocial"',
  },
  {
    region: "ID",
    hl: "id",
    gl: "ID",
    ceid: "ID:id",
    sites: ID_SITES,
    query:
      '"kesehatan mental" OR "kesehatan jiwa" OR "stres kerja" OR "burnout" OR "perlindungan anak" OR "generasi sandwich"',
  },
]

// Safe-reporting filter: keep sensational suicide/self-harm headlines out of the public sidebar ticker
const EXCLUDE_REGEX = /\b(suicide|bunuh diri|self-harm|lukai diri)\b/i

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
  if (
    /(launch|grant|support|free|expand|recovery|boost|hope|helpline|initiative|toolkit|care|breakthrough|luncur|dukung|layanan|gratis|perlindungan)/.test(
      t,
    )
  ) {
    return "sun"
  }
  if (
    /(crisis|burnout|stress|stres|lonely|loneliness|depression|depresi|anxiety|cemas|toll|struggle|rise|surge|burden|strain|tekanan|phk|pinjol)/.test(
      t,
    )
  ) {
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
    if (EXCLUDE_REGEX.test(title)) continue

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

async function fetchFeed(feed, days = WINDOW_DAYS) {
  const url = buildGoogleNewsUrl(feed.query, feed.sites, feed.hl, feed.gl, feed.ceid, days)
  const res = await fetch(url, {
    headers: { "User-Agent": "MellowAndTaleNotes/1.0 (+https://notes.mellowandtale.com)" },
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${feed.region} (${feed.hl})`)
  const xml = await res.text()
  return parseRssItems(xml, feed.region)
}

async function main() {
  const results = await Promise.allSettled(FEEDS.map((f) => fetchFeed(f, WINDOW_DAYS)))
  const byRegion = { SG: [], ID: [] }
  const seen = new Set()

  for (const res of results) {
    if (res.status === "fulfilled") {
      for (const item of res.value) {
        const key = item.title.toLowerCase()
        if (!seen.has(key)) {
          seen.add(key)
          byRegion[item.region].push(item)
        }
      }
    } else {
      console.warn(`[weather-report] Feed warning: ${res.reason?.message ?? res.reason}`)
    }
  }

  // If either region had a quiet 14-day window (< 2 items), widen that region to 30 days
  for (const region of ["SG", "ID"]) {
    if (byRegion[region].length < 2) {
      const fallbackFeeds = FEEDS.filter((f) => f.region === region)
      const fallbackResults = await Promise.allSettled(fallbackFeeds.map((f) => fetchFeed(f, 30)))
      for (const res of fallbackResults) {
        if (res.status === "fulfilled") {
          for (const item of res.value) {
            const key = item.title.toLowerCase()
            if (!seen.has(key)) {
              seen.add(key)
              byRegion[region].push(item)
            }
          }
        }
      }
    }
  }

  const items = [
    ...byRegion.SG
      .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
      .slice(0, MAX_PER_REGION),
    ...byRegion.ID
      .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
      .slice(0, MAX_PER_REGION),
  ].sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))

  if (items.length === 0 && fs.existsSync(OUT_PATH)) {
    console.warn("[weather-report] No fresh items fetched; keeping existing weather-report.json.")
    return
  }

  const now = new Date()
  const payload = {
    updatedAt: now.toISOString(),
    updatedLabel: now
      .toLocaleDateString("en-SG", {
        weekday: "short",
        day: "numeric",
        month: "short",
      })
      .toUpperCase(),
    items,
  }

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true })
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8")
  console.log(
    `[weather-report] Wrote ${items.length} items (SG: ${byRegion.SG.slice(0, MAX_PER_REGION).length}, ID: ${byRegion.ID.slice(0, MAX_PER_REGION).length}) to ${OUT_PATH}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.warn(`[weather-report] Unexpected error: ${err.message}`)
    process.exitCode = 0 // Never fail the site build if upstream RSS is unreachable
  })
}
