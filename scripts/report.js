#!/usr/bin/env node
// No dependencies on purpose — Node 20's built-in fetch is enough to talk to the
// GitHub REST API, so this action never needs an `npm install` step.

const fs = require("fs");

const RESULTS_PATH = process.env.RESULTS_PATH;
const FAIL_ON = (process.env.FAIL_ON || "critical").toLowerCase();
const COMMENT_ON_PR = (process.env.COMMENT_ON_PR || "true").toLowerCase() === "true";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_API_URL = process.env.GITHUB_API_URL || "https://api.github.com";
const GITHUB_REPOSITORY = process.env.GITHUB_REPOSITORY;
const GITHUB_EVENT_PATH = process.env.GITHUB_EVENT_PATH;
const GITHUB_EVENT_NAME = process.env.GITHUB_EVENT_NAME;
const GITHUB_OUTPUT = process.env.GITHUB_OUTPUT;

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const SEVERITY_ICON = { critical: "🔴", high: "🟠", medium: "🟡", low: "⚪" };
const COMMENT_MARKER = "<!-- vibe-check-report -->";

function fail(message) {
  console.error(`Vibe Check error: ${message}`);
  process.exit(2);
}

function writeOutput(name, value) {
  if (!GITHUB_OUTPUT) return;
  fs.appendFileSync(GITHUB_OUTPUT, `${name}=${value}\n`);
}

function emitAnnotations(results) {
  for (const r of results) {
    if (r.status === "pass") continue;
    const command = r.status === "fail" ? "error" : "warning";
    const loc = r.locations && r.locations.length ? ` file=${r.locations[0]}` : "";
    const message = `[${r.severity.toUpperCase()}] ${r.label} — ${r.message}`;
    console.log(`::${command}${loc}::${message.replace(/\n/g, " ")}`);
  }
}

function buildCommentBody(data) {
  const { score, summary, results } = data;
  const issues = results
    .filter((r) => r.status !== "pass")
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const scoreLabel =
    score >= 90 ? "Looks good" :
    score >= 70 ? "Needs some fixes before launch" :
    score >= 40 ? "Needs rescue before launch" :
    "Critical issues — do not launch until these are fixed";

  let body = `${COMMENT_MARKER}\n## 🔧 Vibe Check — ${score}/100\n\n${scoreLabel}. `;
  body += `**${summary.failing} failing** · ${summary.warnings} warning${summary.warnings === 1 ? "" : "s"} · ${summary.passing} passing\n\n`;

  if (issues.length === 0) {
    body += "No issues found — clean scan. ✅\n\n";
  } else {
    for (const r of issues) {
      const icon = SEVERITY_ICON[r.severity] || "⚪";
      body += `${icon} **${r.label}** _(${r.severity})_\n`;
      body += `${r.message}\n`;
      if (r.detail) body += `> Fix: ${r.detail}\n`;
      if (r.locations && r.locations.length) {
        body += r.locations.map((l) => `> \`${l}\``).join("\n") + "\n";
      }
      if (r.guide) body += `[Guide →](https://aismiths.cloud/guides/${r.guide})\n`;
      body += "\n";
    }
  }

  body += "---\n";
  body += `Scanned with [\`npx smith-check\`](https://github.com/aismiths/smith-check) via [Vibe Check](https://github.com/aismiths/vibe-check).`;
  return body;
}

async function githubRequest(path, options = {}) {
  const res = await fetch(`${GITHUB_API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GitHub API ${options.method || "GET"} ${path} failed: ${res.status} ${text}`);
  }
  return res.status === 204 ? null : res.json();
}

async function postOrUpdatePrComment(body) {
  if (!GITHUB_TOKEN) {
    console.log("Vibe Check: no github_token available, skipping PR comment.");
    return;
  }
  if (GITHUB_EVENT_NAME !== "pull_request" && GITHUB_EVENT_NAME !== "pull_request_target") {
    console.log(`Vibe Check: event "${GITHUB_EVENT_NAME}" isn't a pull request, skipping PR comment.`);
    return;
  }
  if (!GITHUB_EVENT_PATH || !fs.existsSync(GITHUB_EVENT_PATH)) {
    console.log("Vibe Check: no event payload found, skipping PR comment.");
    return;
  }

  const event = JSON.parse(fs.readFileSync(GITHUB_EVENT_PATH, "utf8"));
  const prNumber = event.pull_request && event.pull_request.number;
  if (!prNumber) {
    console.log("Vibe Check: couldn't determine PR number, skipping PR comment.");
    return;
  }

  const [owner, repo] = GITHUB_REPOSITORY.split("/");
  const existing = await githubRequest(`/repos/${owner}/${repo}/issues/${prNumber}/comments?per_page=100`);
  const previous = (existing || []).find((c) => c.body && c.body.includes(COMMENT_MARKER));

  if (previous) {
    await githubRequest(`/repos/${owner}/${repo}/issues/comments/${previous.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    });
    console.log(`Vibe Check: updated existing PR comment (#${previous.id}).`);
  } else {
    await githubRequest(`/repos/${owner}/${repo}/issues/${prNumber}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    console.log("Vibe Check: posted new PR comment.");
  }
}

async function main() {
  if (!RESULTS_PATH || !fs.existsSync(RESULTS_PATH)) {
    fail(`results file not found at ${RESULTS_PATH}`);
  }
  if (FAIL_ON !== "none" && !(FAIL_ON in SEVERITY_RANK)) {
    fail(`fail_on must be one of critical, high, medium, low, none (got "${FAIL_ON}")`);
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(RESULTS_PATH, "utf8"));
  } catch (err) {
    fail(`could not parse smith-check output as JSON: ${err.message}`);
  }

  const { score, summary, results } = data;
  console.log(`Vibe Check: score ${score}/100 — ${summary.failing} failing, ${summary.warnings} warnings, ${summary.passing} passing.`);

  emitAnnotations(results);
  writeOutput("score", score);
  writeOutput("failing", summary.failing);
  writeOutput("warnings", summary.warnings);

  if (COMMENT_ON_PR) {
    try {
      await postOrUpdatePrComment(buildCommentBody(data));
    } catch (err) {
      // A comment failure shouldn't fail CI on its own — the fail_on check below
      // is the actual gate. Just surface it as a warning.
      console.log(`::warning::Vibe Check couldn't post a PR comment: ${err.message}`);
    }
  }

  const threshold = FAIL_ON === "none" ? -1 : SEVERITY_RANK[FAIL_ON];
  const shouldFail =
    threshold >= 0 &&
    results.some((r) => r.status === "fail" && SEVERITY_RANK[r.severity] <= threshold);

  if (shouldFail) {
    console.log(`::error::Vibe Check failed — findings at or above "${FAIL_ON}" severity.`);
    process.exit(1);
  }
}

main().catch((err) => fail(err.message));
