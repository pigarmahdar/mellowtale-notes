// Renders the ASCII SG/ID Mental Health Weather Report under Graph View.
// Safe DOM rendering (textContent only) and SPA-aware via Quartz's "nav" event.
(() => {
  const GLYPHS = {
    rain: "///",
    cloud: "(~)",
    sun: "*o*",
  }

  const CLOUD_TOP = [
    "     .--.    ",
    "  .-(    ).  ",
    " (___.__)__) ",
  ].join("\n")

  const RAIN_FRAMES = [
    "  '  /  '  / ",
    " /  '  /  '  ",
    "  ,  '  ,  ' ",
    " '  ,  '  ,  ",
  ]

  let cachedData = null
  let activeRegion = "ALL"
  let rainTimer = null
  let frameIdx = 0

  function getBasePath() {
    const bp = document.body?.dataset?.basepath || ""
    return bp.replace(/\/$/, "")
  }

  async function loadData() {
    if (cachedData) return cachedData
    const res = await fetch(`${getBasePath()}/static/weather-report.json`)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    cachedData = await res.json()
    return cachedData
  }

  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function renderWidget(container, data) {
    container.textContent = ""

    const header = el("div", "mt-weather-header")
    const art = el("pre", "mt-weather-art", `${CLOUD_TOP}\n${RAIN_FRAMES[frameIdx]}`)
    art.setAttribute("aria-hidden", "true")

    if (rainTimer) {
      clearInterval(rainTimer)
      rainTimer = null
    }
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (!reducedMotion) {
      rainTimer = setInterval(() => {
        if (!document.body.contains(art)) {
          clearInterval(rainTimer)
          rainTimer = null
          return
        }
        frameIdx = (frameIdx + 1) % RAIN_FRAMES.length
        art.textContent = `${CLOUD_TOP}\n${RAIN_FRAMES[frameIdx]}`
      }, 420)
    }

    const meta = el("div", "mt-weather-meta")
    meta.appendChild(el("div", "mt-weather-title", "WEATHER REPORT"))
    meta.appendChild(el("div", "mt-weather-sub", "SG / ID MENTAL HEALTH"))
    meta.appendChild(el("div", "mt-weather-date", `UPD: ${data.updatedLabel || "WEEKLY"}`))

    header.appendChild(art)
    header.appendChild(meta)
    container.appendChild(header)

    const ruleTop = el("div", "mt-weather-rule", "------------------------------")
    ruleTop.setAttribute("aria-hidden", "true")
    container.appendChild(ruleTop)

    const filters = el("div", "mt-weather-filters")
    filters.setAttribute("role", "group")
    filters.setAttribute("aria-label", "Filter news by region")

    for (const region of ["ALL", "SG", "ID"]) {
      const btn = el("button", "mt-weather-pill", `[${region}]`)
      btn.type = "button"
      if (activeRegion === region) btn.classList.add("is-active")
      btn.addEventListener("click", () => {
        activeRegion = region
        renderWidget(container, data)
      })
      filters.appendChild(btn)
    }
    container.appendChild(filters)

    const list = el("ul", "mt-weather-list")
    const filtered = (data.items || [])
      .filter((item) => activeRegion === "ALL" || item.region === activeRegion)
      .slice(0, 3)

    if (filtered.length === 0) {
      list.appendChild(el("li", "mt-weather-empty", "> clear skies (no items yet)"))
    } else {
      for (const item of filtered) {
        const li = el("li", "mt-weather-item")

        const row = el("div", "mt-weather-row")
        const badge = el("span", "mt-weather-badge", `[${item.region}]`)
        const glyph = el("span", `mt-weather-glyph is-${item.weather || "cloud"}`, GLYPHS[item.weather] || "(~)")
        glyph.setAttribute("title", item.weather || "cloud")

        const link = el("a", "mt-weather-link", item.title)
        link.href = item.url
        link.target = "_blank"
        link.rel = "noopener noreferrer"

        row.appendChild(badge)
        row.appendChild(glyph)
        row.appendChild(link)

        const byline = el(
          "div",
          "mt-weather-byline",
          `  +-- ${item.source}${item.dateLabel ? " · " + item.dateLabel : ""}`,
        )

        li.appendChild(row)
        li.appendChild(byline)
        list.appendChild(li)
      }
    }
    container.appendChild(list)

    const footer = el("div", "mt-weather-footer", "> auto-syncs every Mon 09:00 SGT")
    container.appendChild(footer)
  }

  async function mount() {
    const rightSidebar = document.querySelector(".right.sidebar")
    if (!rightSidebar) return

    let box = rightSidebar.querySelector("#mt-weather-report")
    if (!box) {
      box = el("section", "mt-weather")
      box.id = "mt-weather-report"
      box.setAttribute("aria-label", "Singapore and Indonesia Mental Health Weather Report")

      const graph = rightSidebar.querySelector(".graph")
      if (graph && graph.parentNode === rightSidebar) {
        graph.insertAdjacentElement("beforebegin", box)
      } else {
        rightSidebar.prepend(box)
      }
    }

    try {
      const data = await loadData()
      renderWidget(box, data)
    } catch {
      box.textContent = ""
      box.appendChild(el("div", "mt-weather-empty", "> weather radar offline"))
    }
  }

  document.addEventListener("nav", mount)
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount)
  } else {
    mount()
  }
})()
