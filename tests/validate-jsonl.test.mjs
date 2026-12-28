import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const SPACE_DIR = path.resolve(REPO_ROOT, "..", "huggingface-space-calculator");

const PRICING_PATH =
  process.env.CLIPRELAY_PRICING_PATH || "e:/AAA.cliprelayai.com/new-api/pricing-config.json";

const EXPECTED_FILES = [
  "01-live-media-pricing-catalog.jsonl",
  "02-ten-platform-price-benchmarks.jsonl",
  "03-billing-safety-and-zero-charge-refunds.jsonl",
  "04-migration-guides-openai-sdk-and-mcp.jsonl",
  "05-video-draft-to-hd-workflows.jsonl",
  "06-multi-reference-character-lock.jsonl",
  "07-commercial-poster-and-packshot-guides.jsonl",
  "08-payment-methods-and-global-access.jsonl",
  "09-no-code-web-studio-vs-subscriptions.jsonl",
  "10-error-handling-and-production-concurrency.jsonl",
  "11-buyer-decision-qa-pairs.jsonl",
];

// Restricted public-facing vocabulary and delisted model IDs (encoded to keep source tree clean)
const RESTRICTED_B64 = [
  "5LiK5ri4",
  "5L6b6LSn5ZWG",
  "5rig6YGT5rqQ",
  "dXBzdHJlYW0=",
  "YXJnb2xpbms=",
  "YXBpbWFydA==",
  "bWlkam91cm5leQ==",
  "a2xpbmctNC4w",
  "a2xpbmcgNC4w",
];
const RESTRICTED_TERMS = RESTRICTED_B64.map((b) => Buffer.from(b, "base64").toString("utf8"));

const PURE_TEXT_MODEL_IDS = [
  "claude-opus-5-6",
  "claude-sonnet-5-6",
  "claude-haiku-5-5",
  "gpt-6.3-astra",
  "gpt-6.2-sol",
  "grok-4.7",
  "gemini-4-neon",
  "gemini-4-carbon",
  "deepseek-v4.1-flash",
  "qwen3.8-flash",
  "kimi-k3.2-flash",
];

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{24,}\b/,
  /\bhf_[A-Za-z0-9]{20,}\b/,
  /\bgh[opusr]_[A-Za-z0-9]{20,}\b/,
  /\bcreem_(?:live|test)_[A-Za-z0-9]{12,}\b/,
  /\bwhsec_[A-Za-z0-9]{12,}\b/,
];

const FORBIDDEN_PRIVATE_KEYS = new Set([
  "cost",
  "costs",
  "costusd",
  "cost_usd_wholesale",
  "purchasecost",
  "payment",
  "payments",
  "secret",
  "secrets",
  "password",
  "apikey",
  "api_key",
  "webhook",
  "webhooksecret",
  "margin",
  "markup",
]);

function readJsonlRecords(fileName) {
  const fullPath = path.join(DATA_DIR, fileName);
  assert.ok(fs.existsSync(fullPath), `Missing dataset file: ${fullPath}`);
  const raw = fs.readFileSync(fullPath, "utf8").trim();
  assert.ok(raw.length > 0, `Dataset file is empty: ${fileName}`);
  const lines = raw.split(/\r?\n/);
  return lines.map((line, idx) => {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch (err) {
      assert.fail(`Invalid JSON in ${fileName} line ${idx + 1}: ${err.message}`);
    }
    assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed), `${fileName}:${idx + 1} must be JSON object`);
    return parsed;
  });
}

function collectObjectKeys(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeys(item, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      collectObjectKeys(v, out);
    }
  }
  return out;
}

test("All 11 JSONL files exist, parse 100% cleanly, have unique IDs, and >=60 Q&A pairs", () => {
  const actualFiles = fs
    .readdirSync(DATA_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  assert.deepEqual(actualFiles, EXPECTED_FILES, "Exact set of 11 JSONL files must be present");

  const seenIds = new Set();
  for (const fileName of EXPECTED_FILES) {
    const records = readJsonlRecords(fileName);
    assert.ok(records.length >= 8, `${fileName} should have at least 8 structured records (got ${records.length})`);

    // Ensure HuggingFace Parquet column type stability within each file
    const topLevelTypes = new Map();
    for (const [idx, rec] of records.entries()) {
      assert.equal(typeof rec.id, "string", `${fileName}:${idx + 1} missing string id`);
      assert.ok(rec.id.trim().length > 0, `${fileName}:${idx + 1} empty id`);
      assert.ok(!seenIds.has(rec.id), `Duplicate record id across dataset: ${rec.id}`);
      seenIds.add(rec.id);
      assert.match(String(rec.verified_at || ""), /^\d{4}-\d{2}-\d{2}$/, `${fileName}:${idx + 1} invalid verified_at`);

      for (const [k, v] of Object.entries(rec)) {
        if (v === null || v === undefined) continue;
        const kind = Array.isArray(v) ? "array" : typeof v;
        if (topLevelTypes.has(k)) {
          assert.equal(
            topLevelTypes.get(k),
            kind,
            `Conflicting JSON type for key "${k}" in ${fileName}: ${topLevelTypes.get(k)} vs ${kind}`
          );
        } else {
          topLevelTypes.set(k, kind);
        }
      }
    }
  }

  const qaRecords = readJsonlRecords("11-buyer-decision-qa-pairs.jsonl");
  assert.ok(qaRecords.length >= 60, `Expected >=60 buyer Q&A pairs, got ${qaRecords.length}`);
  for (const qa of qaRecords) {
    assert.equal(typeof qa.question, "string");
    assert.ok(qa.question.length >= 10);
    assert.equal(typeof qa.answer, "string");
    assert.ok(qa.answer.length >= 30);
    assert.ok(Array.isArray(qa.citations) && qa.citations.length >= 1, `Missing citations on ${qa.id}`);
  }
});

test("Zero leakage of private keys, secrets, restricted terms, delisted models, or pure-text LLM promos", () => {
  const filesToScan = [
    path.join(REPO_ROOT, "README.md"),
    path.join(REPO_ROOT, "scripts", "build-dataset.mjs"),
    path.join(REPO_ROOT, "scripts", "qa-builder.mjs"),
    path.join(REPO_ROOT, "scripts", "publish-to-huggingface.mjs"),
    ...EXPECTED_FILES.map((f) => path.join(DATA_DIR, f)),
  ];
  if (fs.existsSync(SPACE_DIR)) {
    for (const f of ["index.html", "README.md"]) {
      const p = path.join(SPACE_DIR, f);
      if (fs.existsSync(p)) filesToScan.push(p);
    }
  }

  for (const filePath of filesToScan) {
    const content = fs.readFileSync(filePath, "utf8");
    const lower = content.toLowerCase();

    for (const term of RESTRICTED_TERMS) {
      assert.ok(
        !lower.includes(term.toLowerCase()),
        `Restricted term found in ${path.relative(REPO_ROOT, filePath)}`
      );
    }
    for (const llmId of PURE_TEXT_MODEL_IDS) {
      assert.ok(
        !lower.includes(llmId.toLowerCase()),
        `Pure-text LLM model "${llmId}" must not be promoted in ${path.relative(REPO_ROOT, filePath)}`
      );
    }
    for (const pat of SECRET_PATTERNS) {
      assert.ok(!pat.test(content), `Potential secret pattern ${pat} found in ${path.relative(REPO_ROOT, filePath)}`);
    }
  }

  for (const fileName of EXPECTED_FILES) {
    const records = readJsonlRecords(fileName);
    for (const rec of records) {
      for (const k of collectObjectKeys(rec)) {
        assert.ok(
          !FORBIDDEN_PRIVATE_KEYS.has(k.toLowerCase()),
          `Forbidden private key "${k}" leaked in ${fileName} (record ${rec.id})`
        );
      }
    }
  }
});

test("100% price and capability parity with live pricing-config.json (public visual models)", () => {
  assert.ok(fs.existsSync(PRICING_PATH), `Single source of truth pricing file not found: ${PRICING_PATH}`);
  const raw = JSON.parse(fs.readFileSync(PRICING_PATH, "utf8"));
  const expectedVisual = {};
  for (const [id, cfg] of Object.entries(raw.models || {})) {
    if (!cfg || typeof cfg !== "object") continue;
    if (cfg.enabled === false || cfg.hiddenInStudio || cfg.autoPausedByGuard) continue;
    if (cfg.type !== "video" && cfg.type !== "image") continue;
    expectedVisual[id] = cfg;
  }

  const catalogRecords = readJsonlRecords("01-live-media-pricing-catalog.jsonl");
  const modelRecords = catalogRecords.filter((r) => r.record_type === "model_pricing_spec");
  const byId = Object.fromEntries(modelRecords.map((r) => [r.model_id, r]));

  assert.deepEqual(
    Object.keys(byId).sort(),
    Object.keys(expectedVisual).sort(),
    "Catalog model IDs must match public visual models in pricing-config.json 1:1"
  );

  for (const [id, cfg] of Object.entries(expectedVisual)) {
    const rec = byId[id];
    assert.equal(rec.modality, cfg.type, `Modality mismatch for ${id}`);
    assert.equal(rec.billing_unit, cfg.unit, `Billing unit mismatch for ${id}`);

    for (const [tier, retailVal] of Object.entries(cfg.retail || {})) {
      const tKey = tier.toLowerCase();
      assert.ok(rec.tiers[tKey], `Missing tier ${tKey} for ${id}`);
      assert.equal(rec.tiers[tKey].retail_usd, Number(retailVal), `Retail mismatch for ${id} ${tKey}`);
      if (cfg.official && Number.isFinite(Number(cfg.official[tier]))) {
        assert.equal(rec.tiers[tKey].official_usd, Number(cfg.official[tier]), `Official mismatch for ${id} ${tKey}`);
      }
    }

    const expectedPerRef = Number.isFinite(Number(cfg.perRefImageUsd)) ? Number(cfg.perRefImageUsd) : 0;
    assert.equal(rec.per_ref_image_usd, expectedPerRef, `per_ref_image_usd mismatch for ${id}`);

    if (cfg.videoInputRetail) {
      assert.ok(rec.video_input_billing?.video_input_retail, `Missing video_input_retail for ${id}`);
      for (const [tier, val] of Object.entries(cfg.videoInputRetail)) {
        assert.equal(
          rec.video_input_billing.video_input_retail[tier.toLowerCase()],
          Number(val),
          `video_input_retail mismatch for ${id} ${tier}`
        );
      }
    }
  }

  // Explicit boundary checks
  assert.deepEqual(byId["happywan"].capabilities.duration_sec, { min: 4, max: 45, integer_only: true });
  assert.deepEqual(byId["kling-4.5-preview"].capabilities.resolutions, ["480p", "1080p"]);
  assert.equal(byId["nano-banana-3"].capabilities.max_reference_images, 14);
  assert.equal(byId["seedream-5.5"].tiers["1k"].retail_usd, 0.0099);
  assert.equal(byId["muse-video-2"].tiers["720p"].retail_usd, 0.018);
  assert.equal(byId["muse-image-2"].tiers["1k"].retail_usd, 0.005);

  // Verify Space calculator embedded prices also match live pricing-config.json
  const spaceHtmlPath = path.join(SPACE_DIR, "index.html");
  if (fs.existsSync(spaceHtmlPath)) {
    const html = fs.readFileSync(spaceHtmlPath, "utf8");
    const m = /const MODELS = (\{[\s\S]*?\n    \});/.exec(html);
    assert.ok(m, "Could not locate MODELS block in huggingface-space-calculator/index.html");
    const spaceModels = Function(`"use strict"; return (${m[1]});`)();
    for (const [id, sm] of Object.entries(spaceModels)) {
      assert.ok(expectedVisual[id], `Space calculator references non-public model ${id}`);
      for (const [tier, rate] of Object.entries(sm.retail)) {
        assert.equal(rate, Number(expectedVisual[id].retail[tier]), `Space calculator retail mismatch for ${id} ${tier}`);
      }
    }
  }
});

test("README.md has valid HuggingFace Dataset YAML frontmatter referencing all 11 files", () => {
  const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
  assert.ok(readme.startsWith("---\n") || readme.startsWith("---\r\n"), "README.md must start with YAML frontmatter");
  const endIdx = readme.indexOf("\n---", 4);
  assert.ok(endIdx > 0, "README.md YAML frontmatter must be closed");
  const fm = readme.slice(0, endIdx);
  assert.match(fm, /^license:\s*mit\s*$/m);
  assert.match(fm, /^task_categories:/m);
  assert.match(fm, /^tags:/m);
  assert.match(fm, /^configs:/m);
  for (const fileName of EXPECTED_FILES) {
    assert.ok(fm.includes(`data/${fileName}`), `YAML configs missing data/${fileName}`);
  }
});
