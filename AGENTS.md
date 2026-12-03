# Rush Hour

CSC-320 OS Assignment 3 (CCP): a multithreaded online order processing system for a supermarket, with a cinematic Three.js 3D view that makes the threads, locks and semaphores visible; for the course instructor and the 3-member group

## Stack

- python

## Layout

- TODO: one line per top-level folder once it exists.

## Run

- Install: `uv sync`
- Dev: `uv run python -m <package>`

## Checks per kind of change

- Any code change: `uv run ruff check . && uv run pytest -q`
- Docs only: none.

## Conventions

- State lives in `CONTINUITY.md` (now, decisions, open problems), the roadmap in `PLANS.md`, history in `docs/history/`.
- Look and feel: `DESIGN.md` holds the taste rules; read it before any UI change.
- Follow the global CLAUDE.md; this file adds only what is specific to this repo.
