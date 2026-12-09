# Runpod Bug Catcher

Runs as a Runpod CPU pod. It reads the public GraphQL catalog and the REST v2 API, then reports data that contradicts itself.

## Run on Runpod

1. Create a CPU pod with image `node:22-bookworm-slim`, port `3000/http`, env `PORT=3000` and `RUNPOD_API_KEY`.
2. Set entrypoint to `node -e "<inline bootstrap>"`, or clone this repo and run `node bootstrap.js`.
3. Open the pod proxy URL on port 3000.

## Checks

- `PHANTOM_PRICE_GQL` / `PHANTOM_PRICE_V2`: a price exists for a cloud tier that the same record marks unavailable.
- `APIS_DISAGREE_ON_PRICE` / `APIS_DISAGREE_ON_TIER`: GraphQL and REST v2 disagree on the same GPU.
- `NO_CAPACITY_BUT_LISTED`: availability `NONE` with max counts above zero.
- `RUNNING_WITHOUT_RUNTIME`: pod billed as RUNNING but has no runtime address.
