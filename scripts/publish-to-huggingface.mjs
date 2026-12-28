#!/usr/bin/env node
/**
 * One-command publisher for HuggingFace Hub (Dataset + Static HTML Space)
 * using the official HuggingFace Hub HTTP NDJSON Commit API (zero extra dependencies).
 *
 * Usage:
 *   HF_TOKEN=hf_xxx node scripts/publish-to-huggingface.mjs
 *
 * Optional env vars:
 *   HF_NAMESPACE            Target user or organization namespace (defaults to whoami-v2 username)
 *   HF_DATASET_NAME         Defaults to "cliprelay-ai-media-pricing-benchmark"
 *   HF_SPACE_NAME           Defaults to "ai-video-image-api-cost-calculator"
 *   HF_SPACE_DIR            Path to static Space files (defaults to ../huggingface-space-calculator)
 *
 * Dry-run (no token needed):
 *   node scripts/publish-to-huggingface.mjs --dry-run
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const HF_API = "https://huggingface.co/api";
const DATASET_NAME = process.env.HF_DATASET_NAME || "cliprelay-ai-media-pricing-benchmark";
const SPACE_NAME = process.env.HF_SPACE_NAME || "ai-video-image-api-cost-calculator";
const DRY_RUN = process.argv.includes("--dry-run");

function resolveSpaceDir() {
  const candidates = [
    process.env.HF_SPACE_DIR,
    path.resolve(REPO_ROOT, "..", "huggingface-space-calculator"),
    "e:/AAA.cliprelayai.com/marketing-assets/ready-to-post-batch-4/huggingface-space",
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "index.html"))) return dir;
  }
  throw new Error(`Could not locate static Space index.html in: ${candidates.join(", ")}`);
}

function collectDatasetFiles() {
  const files = [];
  for (const rootFile of ["README.md", "LICENSE"]) {
    const abs = path.join(REPO_ROOT, rootFile);
    if (fs.existsSync(abs)) {
      files.push({ repoPath: rootFile, absPath: abs });
    }
  }
  const dataDir = path.join(REPO_ROOT, "data");
  const jsonlNames = fs
    .readdirSync(dataDir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  if (jsonlNames.length !== 11) {
    throw new Error(`Expected 11 .jsonl files in ${dataDir}, found ${jsonlNames.length}`);
  }
  for (const name of jsonlNames) {
    files.push({ repoPath: `data/${name}`, absPath: path.join(dataDir, name) });
  }
  return files;
}

function collectSpaceFiles(spaceDir) {
  const files = [];
  const indexHtml = path.join(spaceDir, "index.html");
  if (!fs.existsSync(indexHtml)) {
    throw new Error(`Missing index.html in ${spaceDir}`);
  }
  files.push({ repoPath: "index.html", absPath: indexHtml });

  const spaceReadme = path.join(spaceDir, "README.md");
  if (fs.existsSync(spaceReadme)) {
    files.push({ repoPath: "README.md", absPath: spaceReadme });
  } else {
    const fallbackReadme = [
      "---",
      "title: AI Video & Commercial Image Pay-As-You-Go Cost Calculator",
      "emoji: 🎬",
      "colorFrom: indigo",
      "colorTo: emerald",
      "sdk: static",
      "app_file: index.html",
      "pinned: false",
      "license: mit",
      "short_description: Compare per-second AI video & 4K image API costs vs monthly plans",
      "---",
      "",
      "# AI Video & Commercial Image Pay-As-You-Go Cost Calculator",
      "",
      "Interactive four-decimal USD cost calculator powered by ClipRelay AI live rates: https://cliprelayai.com/pricing",
      "",
    ].join("\n");
    files.push({ repoPath: "README.md", rawContent: Buffer.from(fallbackReadme, "utf8") });
  }

  const licensePath = path.join(spaceDir, "LICENSE");
  if (fs.existsSync(licensePath)) {
    files.push({ repoPath: "LICENSE", absPath: licensePath });
  }
  return files;
}

function buildNdjsonCommitBody(summary, description, fileSpecs) {
  const lines = [
    JSON.stringify({
      key: "header",
      value: { summary, description },
    }),
  ];
  let totalBytes = 0;
  for (const item of fileSpecs) {
    const buf = item.rawContent ? item.rawContent : fs.readFileSync(item.absPath);
    totalBytes += buf.length;
    lines.push(
      JSON.stringify({
        key: "file",
        value: {
          content: buf.toString("base64"),
          path: item.repoPath,
          encoding: "base64",
        },
      })
    );
  }
  return { ndjson: lines.join("\n") + "\n", totalBytes };
}

async function hfJson(url, token, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function ensureRepo({ token, type, name, namespace, whoamiName, sdk }) {
  const payload = {
    type,
    name,
    private: false,
  };
  if (namespace && namespace !== whoamiName) {
    payload.organization = namespace;
  }
  if (sdk) {
    payload.sdk = sdk;
  }
  const res = await hfJson(`${HF_API}/repos/create`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.ok || res.status === 409) {
    return { created: res.ok, existed: res.status === 409 };
  }
  throw new Error(`Failed to create ${type} repo ${namespace}/${name}: HTTP ${res.status} ${res.text}`);
}

async function commitFiles({ token, repoTypePlural, repoId, summary, description, files }) {
  const { ndjson, totalBytes } = buildNdjsonCommitBody(summary, description, files);
  const url = `${HF_API}/${repoTypePlural}/${repoId}/commit/main`;
  const res = await hfJson(url, token, {
    method: "POST",
    headers: { "Content-Type": "application/x-ndjson" },
    body: ndjson,
  });
  if (!res.ok) {
    throw new Error(`Failed to commit to ${repoTypePlural}/${repoId}: HTTP ${res.status} ${res.text}`);
  }
  return { commitOid: res.json?.commitOid || res.json?.commitUrl || "ok", totalBytes };
}

async function main() {
  const spaceDir = resolveSpaceDir();
  const datasetFiles = collectDatasetFiles();
  const spaceFiles = collectSpaceFiles(spaceDir);

  if (DRY_RUN) {
    const ns = process.env.HF_NAMESPACE || "<your-hf-username>";
    const dsCommit = buildNdjsonCommitBody(
      "Sync ClipRelay AI media pricing & visual API knowledge base",
      "Dry-run verification",
      datasetFiles
    );
    const spCommit = buildNdjsonCommitBody(
      "Deploy ClipRelay AI static media cost calculator Space",
      "Dry-run verification",
      spaceFiles
    );
    console.log("[DRY-RUN] Verified HuggingFace publish payloads:");
    console.log(
      `  1. Dataset: https://huggingface.co/datasets/${ns}/${DATASET_NAME} (${datasetFiles.length} files, ${dsCommit.totalBytes.toLocaleString()} bytes)`
    );
    console.log(
      `  2. Space:   https://huggingface.co/spaces/${ns}/${SPACE_NAME} (${spaceFiles.length} files from ${spaceDir}, ${spCommit.totalBytes.toLocaleString()} bytes)`
    );
    console.log("Run with HF_TOKEN=hf_xxx node scripts/publish-to-huggingface.mjs to publish live.");
    return;
  }

  const token = String(process.env.HF_TOKEN || "").trim();
  if (!token) {
    console.error("ERROR: HF_TOKEN environment variable is required.");
    console.error("Usage: HF_TOKEN=hf_xxx node scripts/publish-to-huggingface.mjs");
    console.error("Or run --dry-run to validate payloads offline without uploading.");
    process.exit(1);
  }

  const whoami = await hfJson(`${HF_API}/whoami-v2`, token);
  if (!whoami.ok || !whoami.json?.name) {
    throw new Error(`HuggingFace authentication failed (HTTP ${whoami.status}): ${whoami.text}`);
  }
  const whoamiName = String(whoami.json.name);
  const namespace = String(process.env.HF_NAMESPACE || whoamiName).trim();

  const datasetRepoId = `${namespace}/${DATASET_NAME}`;
  const spaceRepoId = `${namespace}/${SPACE_NAME}`;

  console.log(`Authenticated as HuggingFace user: ${whoamiName} (target namespace: ${namespace})`);

  console.log(`1/2 Ensuring Dataset repo: ${datasetRepoId} ...`);
  await ensureRepo({ token, type: "dataset", name: DATASET_NAME, namespace, whoamiName });
  const dsRes = await commitFiles({
    token,
    repoTypePlural: "datasets",
    repoId: datasetRepoId,
    summary: "Sync ClipRelay AI visual media pricing & RAG JSONL dataset",
    description: "Automated upload of 11 schema-validated JSONL files and Dataset Card from cliprelay-ai/brand-knowledge-base.",
    files: datasetFiles,
  });
  console.log(
    `    Published Dataset (${datasetFiles.length} files, ${dsRes.totalBytes.toLocaleString()} bytes): https://huggingface.co/datasets/${datasetRepoId}`
  );

  console.log(`2/2 Ensuring Static Space repo: ${spaceRepoId} ...`);
  await ensureRepo({ token, type: "space", name: SPACE_NAME, namespace, whoamiName, sdk: "static" });
  const spRes = await commitFiles({
    token,
    repoTypePlural: "spaces",
    repoId: spaceRepoId,
    summary: "Deploy ClipRelay AI static pay-as-you-go visual API cost calculator",
    description: "Automated upload of zero-dependency index.html and Space Card.",
    files: spaceFiles,
  });
  console.log(
    `    Published Space (${spaceFiles.length} files, ${spRes.totalBytes.toLocaleString()} bytes): https://huggingface.co/spaces/${spaceRepoId}`
  );
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
