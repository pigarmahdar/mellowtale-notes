#!/usr/bin/env node
// Fetches recent SG & ID mental health / wellbeing / tech news via Google News RSS,
// then filters locally to the curated outlets and themes from sea-mental-health-tech-digest.
// Zero external dependencies; preserves existing JSON if offline or feeds fail.

import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const OUT_PATH = path.resolve("quartz/static/weather-report.json")
const MAX_PER_REGION = 4
const WINDOW_DAYS = 14

// Curated outlets & institutions from sea-mental-health-tech-digest
const TRUSTED_SOURCES = {
  SG: [
    /straits times/i,
    /\bcna\b|channel news\s?asia/i,
    /\btoday\b|todayonline/i,
    /mothership/i,
    /rice media/i,
    /tech in asia/i,
    /\be27\b/i,
    /ministry of health|\bmoh\b/i,
    /institute of mental health|\bimh\b/i,
    /ministry of education|\bmoe\b/i,
    /ministry of social|\bmsf\b/i,
    /\bimda\b/i,
    /mindline/i,
    /nus|ips commons/i,
    /business times/i,
    /beritaharian|zaobao/i,
  ],
  ID: [
    /kompas/i,
    /antara/i,
    /tempo/i,
    /jakarta post/i,
    /detik/i,
    /kumparan/i,
    /magdalene/i,
    /narasi/i,
    /katadata/i,
    /kemkes|kemenkes/i,
    /komdigi/i,
    /kemenpppa/i,
    /cnn indonesia/i,
    /cnbc indonesia/i,
    /tirto/i,
    /jakarta globe/i,
  ],
}

// Headline must match at least one relevant theme (EN or Bahasa Indonesia)
const TOPIC_REGEX =
  /(mental health|kesehatan mental|kesehatan jiwa|well-?being|burnout|stress|stres|anxiety|cemas|depression|depresi|psychiatr|psikiater|psycholog|psikolog|counsell|konseling|therapy|terapi|mindline|imh|lonely|loneliness|kesepian|online safety|perlindungan anak|pola asuh|generasi sandwich|sandwich generation|psychosocial|psikososial|youth|remaja|caregiver|helper|workplace)/i

// Exclude luxury/spa fluff and sensational suicide/self-harm headlines
const EXCLUDE_REGEX =
  /\b(suicide|bunuh diri|self-harm|lukai diri|hotel|resort|spa|aman group|luxury|skincare|horoscope|zodiac)\b/i

function buildGoogleNewsUrl(query, hl, gl, ceid, days = WINDOW_DAYS) {
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:${days}d`)}&hl=${hl}&gl=${gl}&ceid=${ceid}`
}

const FEEDS = [
  {
    region: "SG",
    hl: "en-SG",
    gl: "SG",
    ceid: "SG:en",
    query: '("mental health" OR burnout OR "youth wellbeing" OR "online safety" OR mindline) Singapore',
  },
  {
    region: "ID",
    hl: "en-ID",
    gl: "ID",
    ceid: "ID:en",
    query: '("mental health" OR burnout OR psychosocial OR "online safety") Indonesia',
  },
  {
    region: "ID",
    hl: "id",
    gl: "ID",
    ceid: "ID:id",
    query: '("kesehatan mental" OR "kesehatan jiwa" OR "stres kerja" OR burnout OR "generasi sandwich")',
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

export function isTrustedSource(source, region) {
  const list = TRUSTED_SOURCES[region] ?? []
  return list.some((rx) => rx.test(source))
}

export function classifyWeather(title) {
  const t = title.toLowerCase()
  if (
    /(launch|grant|support|free|expand|recovery|boost|hope|helpline|initiative|toolkit|care|breakthrough|luncur|dukung|layanan|gratis|perlindungan|perkuat)/.test(
      t,
    )
  ) {
    return "sun"
  }
  if (
    /(crisis|burnout|stress|stres|lonely|loneliness|kesepian|depression|depresi|anxiety|cemas|toll|struggle|rise|surge|burden|strain|tekanan|phk|pinjol)/.test(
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
    if (EXCLUDE_REGEX.test(title) || !TOPIC_REGEX.test(title)) continue

    const parsedDate = rawDate ? new Date(rawDate) : null
    const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null

    items.push({
      region,
      trusted: isTrustedSource(source, region),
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
  const url = buildGoogleNewsUrl(feed.query, feed.hl, feed.gl, feed.ceid, days)
  const res = await fetch(url, {
    headers: { "User-Agent": "MellowAndTaleNotes/1.0 (+https://notes.mellowandtale.com)" },
    signal: AbortSignal.timeout(12000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${feed.region} (${feed.hl})`)
  const xml = await res.text()
  return parseRssItems(xml, feed.region)
}

function selectTopForRegion(candidates) {
  // Prefer curated SEA outlets first; only fall back to other outlets if fewer than MAX_PER_REGION
  const trusted = candidates
    .filter((i) => i.trusted)
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))
  const others = candidates
    .filter((i) => !i.trusted)
    .sort((a, b) => (b.publishedAt || "").localeCompare(a.publishedAt || ""))

  return [...trusted, ...others].slice(0, MAX_PER_REGION).map(({ trusted: _t, ...rest }) => rest)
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

  // If either region has fewer than 2 trusted items in 14d, widen to 30d
  for (const region of ["SG", "ID"]) {
    if (byRegion[region].filter((i) => i.trusted).length < 2) {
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

  const sgItems = selectTopForRegion(byRegion.SG)
  const idItems = selectTopForRegion(byRegion.ID)
  const items = [...sgItems, ...idItems].sort((a, b) =>
    (b.publishedAt || "").localeCompare(a.publishedAt || ""),
  )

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
    `[weather-report] Wrote ${items.length} items (SG: ${sgItems.length}, ID: ${idItems.length}) to ${OUT_PATH}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.warn(`[weather-report] Unexpected error: ${err.message}`)
    process.exitCode = 0 // Never fail the site build if upstream RSS is unreachable
  })
}
