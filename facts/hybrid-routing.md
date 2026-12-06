# Hybrid routing with ClipRelay AI

Keep your free tier, prepaid capacity and direct vendor clients. Add a separate server-side client for selected paid requests. This routing policy runs in your application.

1. Keep a request on its existing route if free capacity covers it or if a contract, data policy or required feature mandates that route.
2. Match the exact [model ID](../data/catalog-public.json), resolution and billing unit. Compare your effective direct price with [ClipRelay pricing](https://cliprelayai.com/pricing). Route only approved, cheaper combinations.
3. Use `https://cliprelayai.com/v1` as the OpenAI-compatible base URL. For Anthropic Messages, send to `POST /v1/messages` on the same host. Keep credentials separate by host and load them from a secret store.
4. For video, submit once to `POST /v1/video/generations`. Persist the returned task ID and poll `GET /v1/video/generations/{task_id}`. If submission status is unclear, reconcile before retrying to avoid paying for duplicate jobs.

## Example allowlist

Against [published benchmarks](pricing-summary.md) on 2026-12-06, the following workloads clear a 50% savings threshold.

| Request | Retail USD | Reference USD | Savings |
|---|---:|---:|---:|
| Wan 3.0, 5 seconds at 480p | 0.115 | 0.25 | 54% |
| Nano Banana Pro, 100 images at 4K | 3.40 | 24.00 | 85.83% |
| Claude Sonnet 5.5, 1M uncached input + 1M output tokens | 4.20 | 12.00 | 65% |

Wan 3.0 at 1080p saves 45% against its benchmark, so it falls outside this example policy. Portfolio savings depend on traffic mix and existing discounts. Start with a small batch and check billed amounts, latency and output quality.

[API schemas](https://cliprelayai.com/openapi.json) · [Status](https://cliprelayai.com/status) · [Calculator](https://cliprelayai.com/calculator)
