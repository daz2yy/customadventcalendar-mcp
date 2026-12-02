import { PublicCardSummary } from "../domain/calendarService.js";
import { THEME_PALETTES } from "../types.js";
import { applyStandardHeaders } from "./headers.js";

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generates a 1200x630 festive SVG Open Graph preview card for a Calendar.
 * Strictly sanitized (ADR-0006): NEVER includes any Gift Door message text.
 */
export function renderOgCardSvg(summary: PublicCardSummary): string {
  const palette = THEME_PALETTES[summary.theme];
  const isDarkBg = summary.theme === "royal-starlight";
  const wrappedSet = new Set(summary.wrappedDays);
  const progressPct = Math.round((summary.wrappedCount / 24) * 100);
  const progressBarWidth = Math.round((summary.wrappedCount / 24) * 480);

  const modeSubtitle =
    summary.mode === "friends"
      ? "Friends Fill • 24-Day Digital Advent Calendar"
      : summary.creatorName
        ? `Made by ${summary.creatorName} • 24-Day Advent Calendar`
        : "Make For Someone • 24-Day Advent Calendar";

  const frameStroke = summary.isGolden ? palette.gold : palette.primary;
  const frameStrokeWidth = summary.isGolden ? 8 : 4;

  // Render 6x4 mini Gift Door grid (days 1-24) on right side
  const doorCells: string[] = [];
  const startX = 685;
  const startY = 148;
  const cellW = 68;
  const cellH = 68;
  const gap = 10;

  for (let i = 0; i < 24; i++) {
    const day = i + 1;
    const col = i % 6;
    const row = Math.floor(i / 6);
    const x = startX + col * (cellW + gap);
    const y = startY + row * (cellH + gap);
    const isWrapped = wrappedSet.has(day);

    const fill = isWrapped
      ? summary.isGolden
        ? palette.gold
        : palette.primary
      : isDarkBg
        ? "#2a2342"
        : "#ffffff";

    const stroke = isWrapped
      ? summary.isGolden
        ? "#fff4cf"
        : palette.gold
      : isDarkBg
        ? "#4a3f6b"
        : "#d9cfc1";

    const numFill = isWrapped
      ? summary.isGolden
        ? "#2a1608"
        : "#ffffff"
      : palette.muted;

    doorCells.push(
      `<g>
        <rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="2" />
        ${isWrapped ? `<line x1="${x + cellW / 2}" y1="${y + 4}" x2="${x + cellW / 2}" y2="${y + cellH - 4}" stroke="${summary.isGolden ? "#fff8dc" : palette.gold}" stroke-opacity="0.45" stroke-width="3" />` : ""}
        <text x="${x + cellW / 2}" y="${y + 42}" text-anchor="middle" font-family="Georgia, serif" font-size="22" font-weight="700" fill="${numFill}">${day}</text>
      </g>`,
    );
  }

  const badges: string[] = [];
  let badgeX = 76;

  if (summary.isGolden) {
    badges.push(
      `<g>
        <rect x="${badgeX}" y="96" width="196" height="38" rx="19" fill="${palette.gold}" />
        <text x="${badgeX + 98}" y="121" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#2a1608">★ GOLDEN EDITION</text>
      </g>`,
    );
    badgeX += 210;
  }

  if (summary.isDemo) {
    badges.push(
      `<g>
        <rect x="${badgeX}" y="96" width="170" height="38" rx="19" fill="${palette.accent}" />
        <text x="${badgeX + 85}" y="121" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="#ffffff">DEMO CALENDAR</text>
      </g>`,
    );
    badgeX += 184;
  }

  badges.push(
    `<g>
      <rect x="${badgeX}" y="96" width="168" height="38" rx="19" fill="${isDarkBg ? "#30274c" : "#e8ddd0"}" />
      <text x="${badgeX + 84}" y="121" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="600" fill="${palette.text}">${escapeXml(palette.fullName)}</text>
    </g>`,
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${escapeXml(`${summary.recipientName}'s Advent Calendar (${summary.wrappedCount}/24 Wrapped)`)}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${palette.bg}" />
      <stop offset="100%" stop-color="${isDarkBg ? palette.dark : palette.bg}" />
    </linearGradient>
    <linearGradient id="barGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${summary.isGolden ? palette.gold : palette.primary}" />
      <stop offset="100%" stop-color="${palette.gold}" />
    </linearGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#bgGrad)" />
  <rect x="28" y="28" width="1144" height="574" rx="28" fill="none" stroke="${frameStroke}" stroke-width="${frameStrokeWidth}" stroke-opacity="0.85" />

  <!-- Subtle snow / star accents -->
  <circle cx="110" cy="66" r="5" fill="${palette.gold}" opacity="0.65" />
  <circle cx="580" cy="74" r="4" fill="${palette.gold}" opacity="0.5" />
  <circle cx="1115" cy="86" r="6" fill="${palette.gold}" opacity="0.65" />
  <circle cx="620" cy="548" r="5" fill="${palette.gold}" opacity="0.5" />

  <!-- Top badges -->
  ${badges.join("\n  ")}

  <!-- Left column typography -->
  <text x="76" y="218" font-family="Georgia, 'Times New Roman', serif" font-size="56" font-weight="700" fill="${palette.text}">${escapeXml(summary.recipientName)}&apos;s</text>
  <text x="76" y="282" font-family="Georgia, 'Times New Roman', serif" font-size="50" font-weight="700" fill="${summary.isGolden ? palette.gold : palette.primary}">Advent Calendar</text>

  <text x="76" y="334" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="500" fill="${palette.muted}">${escapeXml(modeSubtitle)}</text>

  <!-- Wrapped progress bar -->
  <text x="76" y="408" font-family="system-ui, -apple-system, sans-serif" font-size="28" font-weight="700" fill="${palette.text}">${summary.wrappedCount} / 24 Wrapped</text>
  <text x="556" y="408" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="600" fill="${palette.muted}">${progressPct}%</text>

  <rect x="76" y="426" width="480" height="20" rx="10" fill="${isDarkBg ? "#30274c" : "#dfd3c4"}" />
  ${progressBarWidth > 0 ? `<rect x="76" y="426" width="${Math.max(20, progressBarWidth)}" height="20" rx="10" fill="url(#barGrad)" />` : ""}

  <!-- Brand footer -->
  <text x="76" y="520" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" fill="${palette.text}">Dec 1 – Dec 24 • Unwrap Daily Surprises</text>
  <text x="76" y="556" font-family="system-ui, -apple-system, sans-serif" font-size="20" font-weight="600" fill="${palette.muted}">customadventcalendar.app  •  Code: ${escapeXml(summary.calendarCode)}</text>

  <!-- Right 24-door preview grid -->
  <rect x="665" y="128" width="490" height="350" rx="22" fill="${isDarkBg ? "#231c38" : "#fdfaf4"}" stroke="${isDarkBg ? "#403563" : "#e3d6c5"}" stroke-width="2" />
  ${doorCells.join("\n  ")}
  <text x="910" y="516" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="600" fill="${palette.muted}">Zero sign-up • Server-gated daily surprises</text>
</svg>`;
}

export function renderOgCardResponse(summary: PublicCardSummary): Response {
  const svg = renderOgCardSvg(summary);
  const headers = new Headers({
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Cache-Control": summary.isDemo
      ? "public, max-age=3600, s-maxage=86400"
      : "public, max-age=300, s-maxage=600",
  });
  applyStandardHeaders(headers, { cors: true, noindex: true });
  return new Response(svg, { status: 200, headers });
}
