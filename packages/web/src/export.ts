import type { RecordedVote, Round } from "@pokerface/shared";

/** Wrap a CSV field, escaping quotes and forcing quotes when needed. */
function csvField(value: string): string {
  const v = value ?? "";
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * Build a CSV of a session's finished rounds. One row per recorded vote, with
 * the round/estimate repeated; rounds with no visible votes still get a row so
 * the estimate is captured.
 */
export function roundsToCsv(rounds: Round[], history: Record<string, RecordedVote[]>): string {
  const header = ["Round", "Task", "Link", "Estimate", "Voter", "Vote"];
  const rows: string[][] = [header];
  const finished = rounds.filter((r) => r.status === "finished");
  finished.forEach((r, i) => {
    const votes = history[r.id] ?? [];
    const base = [String(i + 1), r.title, r.url ?? "", r.estimate ?? ""];
    if (votes.length === 0) {
      rows.push([...base, "", ""]);
    } else {
      for (const v of votes) rows.push([...base, v.name, v.value]);
    }
  });
  return rows.map((row) => row.map(csvField).join(",")).join("\n");
}

/** Build a plain-text summary of a session's finished rounds. */
export function roundsToText(rounds: Round[], history: Record<string, RecordedVote[]>): string {
  const finished = rounds.filter((r) => r.status === "finished");
  const lines: string[] = [];
  finished.forEach((r, i) => {
    lines.push(`${i + 1}. ${r.title}${r.estimate != null ? `  —  ${r.estimate}` : ""}`);
    if (r.url) lines.push(`   ${r.url}`);
    const votes = history[r.id] ?? [];
    for (const v of votes) lines.push(`   • ${v.name}: ${v.value}`);
    lines.push("");
  });
  return lines.join("\n").trim();
}

/** A filename-safe slug of the session name. */
export function slugify(name: string): string {
  return (name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "session").slice(0, 60);
}

/** Trigger a browser download of text content. */
export function downloadText(filename: string, content: string, mime = "text/plain"): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
