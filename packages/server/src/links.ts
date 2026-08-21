import type { ParsedRound } from "@pokerface/shared";

const URL_RE = /https?:\/\/[^\s<>"')\]]+/i;

/** Derive a short, human label for a task URL. */
function labelForUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw;
  }
  const path = decodeURIComponent(url.pathname);

  // Jira / Linear issue keys like PROJ-123, ENG-45.
  const key = path.match(/([A-Z][A-Z0-9]{1,9}-\d+)/);
  if (key) return key[1];

  // GitHub / GitLab issues & PRs: owner/repo#123
  const gh = path.match(/\/([^/]+)\/([^/]+)\/(?:issues|pull|-\/merge_requests)\/(\d+)/);
  if (gh) return `${gh[2]}#${gh[3]}`;

  // Otherwise, the last meaningful path segment, else the host.
  const seg = path.split("/").filter(Boolean).pop();
  if (seg) return seg.replace(/[-_]+/g, " ").slice(0, 80);
  return url.hostname;
}

/**
 * Turn a pasted blob into an ordered list of rounds. Each non-empty line
 * becomes a round: a line containing a URL yields a linked round (with a
 * derived title); any other non-empty line becomes a manual round titled by
 * its text. Duplicate URLs are skipped.
 */
export function parseRounds(text: string): ParsedRound[] {
  const rounds: ParsedRound[] = [];
  const seenUrls = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const match = trimmed.match(URL_RE);
    if (match) {
      const url = match[0];
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      // If the line has text beyond the URL, prefer it as the title.
      const rest = trimmed.replace(url, "").trim().replace(/^[-–—:]\s*/, "");
      rounds.push({ title: rest || labelForUrl(url), url });
    } else {
      rounds.push({ title: trimmed.slice(0, 200), url: null });
    }
  }
  return rounds;
}
