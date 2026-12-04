#!/usr/bin/env bash
# The flow test needs '@devvit/web/server' replaced by the in-memory fake.
cd "$(dirname "$0")/.." && exec npx tsx --import ./test/fake/loader.mjs --test test/flow.test.ts
