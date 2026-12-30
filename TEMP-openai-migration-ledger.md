# Public Astra rollout

The public final answer uses `official-astra-63-low-fast`. Set
`PUBLIC_RULING_MODEL_PROFILE=official-astra-low` to return to the previous
official profile. Both use the existing final-answer credential. Changing the
profile leaves the daily ledger and past cycle totals intact.

## Scope and decisions

| Area | Decision and evidence |
| --- | --- |
| Model and reasoning | The approved change is limited to the public final answer. GPT-6.3 Astra uses low effort and Fast processing. Evidence planning, selection, auxiliary models, admin experiments and other providers keep their routes. |
| Transport and streaming | Keep the existing single-turn Chat Completions SSE client, usage trailer, timeout, text and JSON modes and 4096 completion-token ceiling. No new SDK, WebSocket connection or Responses state is needed for this change. |
| Privacy and caching | Keep the existing endpoint, credentials and explicit cache mode without breakpoints. No new storage of prompts, cache keys, retention or regional settings. Organization retention and data-sharing eligibility are external settings. |
| Other API features | No changes to instruction files, prompt, verbosity or output contract. There is no tool dispatch, multi-turn state, phase handling, compaction, persistent reasoning, summary or encrypted-item replay in this call. |
| Accounting | Apply the approved site limits in `vercel.json`. The Redis reservation for Fast counts against both the official daily limit and the monthly Fast limit. Settle using returned usage, including reasoning only once. A reported Standard downgrade uses Standard pricing. If tier information is missing, retain Fast pricing. |
| Fallback | Only a refused reservation permits a new reservation at the previous model's rate. A transport failure, missing usage or uncertain settlement retains the hold. A rejected legacy reservation follows the existing daily-limit handling. |

## Operations

The UTC reset uses `DDTHH:mm:ssZ` with a day from 01 to 28. The cycle key is
determined at reservation time. Changing the anchor or budget namespace can
start a separate ledger, so keep them stable during a cycle. The public
`final_ruling:openai` budget bucket reports `fastCycle`. Its amounts include
pending reservations at list prices. Other projects, grants, discounts and
purchased balances are outside this ledger.

## Verification

- `node --test tests/public-fast-astra.test.mjs` verifies the deployed profile, original prompt, Fast and Standard settlement, uncertain outcomes and the legacy receipt.
- With `CLOUD_BUDGET_LUA_PYTHON` pointing to a Python interpreter with Lupa, `node --test tests/cloud-final-budget.test.mjs` exercises the production Lua scripts, concurrent holds, cycle rollover and both limits.
- A small fixed-evidence check verified streaming and the returned model on the official endpoint. It cannot establish overall accuracy or end-to-end latency.

See [model support](https://developers.openai.com/api/docs/models/gpt-6.3-astra),
[Fast processing](https://developers.openai.com/api/docs/guides/fast-mode)
and [token rates](https://developers.openai.com/api/docs/pricing).
