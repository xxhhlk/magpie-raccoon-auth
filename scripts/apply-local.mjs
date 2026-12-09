#!/usr/bin/env node
// Reapply this fork's local changes on top of a freshly synced upstream.
// The sync workflow copies the upstream files verbatim, then runs this.
// Each anchor must be found exactly once; a missing anchor means upstream
// changed that region, and the sync must stop for a human (the workflow
// opens an issue), never guess.
import fs from "node:fs"

const edits = [
  {
    label: "reward grant dated by created_at + 365d",
    from: [
      '    const expStr = typeof item?.expire_at === "string" ? item.expire_at : ""',
      "    const expMs = expStr ? Date.parse(expStr) : 0",
    ].join("\n"),
    to: [
      '    const expStr = typeof item?.expire_at === "string" ? item.expire_at : ""',
      "    let expMs = expStr ? Date.parse(expStr) : 0",
      "    // A reward grant often carries no expire_at at all; the vendor's rule is",
      "    // one year from the day it was handed out. Date it that way so the",
      "    // long-lived pool keeps a lapse instead of turning invisible to routing",
      "    // (an undated grant is skipped by nextToRunOut).",
      '    if (!(expMs > 0) && String(item?.biz_type ?? "") === "reward_grant") {',
      '      const created = typeof item?.created_at === "string" ? Date.parse(item.created_at) : 0',
      "      if (created > 0) expMs = created + 365 * 86_400_000",
      "    }",
    ].join("\n"),
  },
  {
    label: "Credits dated by long-lived grants only",
    from: [
      "  const held = dailyKnown",
      "    ? [",
      "        ...heldByGrants(live.filter((g) => g.daily), pool.daily),",
      "        ...heldByGrants(live.filter((g) => !g.daily), Math.max(0, avail - pool.daily)),",
      "      ]",
      "    : heldByGrants(live, avail)",
      "  const next = nextToRunOut(held)",
    ].join("\n"),
    to: [
      "  // The aggregate Credits window dates the account by its long-lived credits.",
      "  // A daily grant lapsing within the week belongs to the Daily pool window",
      "  // below, not here: otherwise its 300 points would date the whole balance",
      "  // and push this account ahead of channels whose credits truly lapse first.",
      "  const heldLong = dailyKnown",
      "    ? heldByGrants(live.filter((g) => !g.daily), Math.max(0, avail - pool.daily))",
      "    : heldByGrants(live, avail)",
      "  const next = nextToRunOut(heldLong)",
    ].join("\n"),
  },
  {
    label: "Daily pool as a wallet that resets at midnight",
    from: [
      '  const dailyRemain = typeof pool.daily === "number" && pool.daily > 0 ? Math.floor(pool.daily) : null',
      "  if (dailyRemain !== null) {",
      "    // The limit is what the unexpired daily grants add up to, so what is used",
      "    // is those grants less what the vendor says is left (dailyPoolLimit).",
      "    const limit = dailyPoolLimit(bills, dailyRemain, dailyUnexpired)",
      "    const usedPts = Math.max(0, limit - dailyRemain)",
      "    const dailyNext = nextToRunOut(heldByGrants(live.filter((g) => g.daily), dailyRemain))",
      "    windows.push({",
      '      name: "Daily pool",',
      "      used: limit > 0 ? (100 * usedPts) / limit : 0,",
      "      display: `${usedPts} / ${limit}`,",
      "      amount: usedPts,",
      "      limit,",
      '      unit: "credits",',
      "      aside: true,",
      "      ...(dailyNext ? { runsOutAt: new Date(dailyNext.at).toISOString(), runsOut: dailyNext.left } : {}),",
      "    })",
      "  }",
    ].join("\n"),
    to: [
      '  const dailyRemain = typeof pool.daily === "number" && pool.daily > 0 ? Math.floor(pool.daily) : null',
      "  if (dailyRemain !== null) {",
      "    // Daily credits are spent before the long-lived pool, so this window is a",
      "    // wallet with the day's balance that resets at the next Beijing midnight.",
      "    // It is a balance (used 0), not a spent share, so a nearly-drained daily",
      "    // pool never reads the whole account as spent (plugins #2152). It is not",
      "    // `aside`: routing should spend the daily pool first, then fall back to",
      "    // Credits (whose runsOutAt is the long-lived lapse).",
      "    const dailyNext = nextToRunOut(heldByGrants(live.filter((g) => g.daily), dailyRemain))",
      "    const resetsAt = nextBeijingMidnight()",
      "    windows.push({",
      '      name: "Daily pool",',
      "      balance: dailyRemain,",
      "      used: 0,",
      '      unit: "credits",',
      "      resetsAt,",
      "      display: `${dailyRemain} credits · resets ${resetsAt}`,",
      "      ...(dailyNext ? { runsOutAt: new Date(dailyNext.at).toISOString(), runsOut: dailyNext.left } : {}),",
      "    })",
      "  }",
    ].join("\n"),
  },
  {
    label: "nextBeijingMidnight helper",
    from: [
      "function beijingTodayKey(nowMs = Date.now()) {",
      "  return new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10)",
      "}",
    ].join("\n"),
    to: [
      "function beijingTodayKey(nowMs = Date.now()) {",
      "  return new Date(nowMs + 8 * 3600_000).toISOString().slice(0, 10)",
      "}",
      "",
      "// The next Beijing midnight, as an ISO string — when the daily pool resets.",
      "function nextBeijingMidnight(nowMs = Date.now()) {",
      "  const offset = 8 * 3600_000",
      "  const bj = new Date(nowMs + offset)",
      "  const midnight = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() + 1)",
      "  return new Date(midnight - offset).toISOString()",
      "}",
    ].join("\n"),
  },
]

let ok = true
for (const e of edits) {
  const s = fs.readFileSync("index.mjs", "utf8")
  if (s.includes(e.to)) { console.log("already applied:", e.label); continue }
  if (!s.includes(e.from)) { console.error("MISSING anchor:", e.label); ok = false; continue }
  fs.writeFileSync("index.mjs", s.replace(e.from, e.to))
  console.log("applied:", e.label)
}

// package.json: our name, and a +fork build tag so the version never claims to
// be the upstream release it came from.
const pkgPath = "package.json"
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"))
pkg.name = "magpie-raccoon-auth"
if (!String(pkg.version).includes("+fork")) pkg.version = String(pkg.version) + "+fork"
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n")

process.exit(ok ? 0 : 1)
