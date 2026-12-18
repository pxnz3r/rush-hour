.PHONY: check lint test dev bridge web evidence report

check:
	uv run python scripts/check.py

lint:
	uv run ruff check .
	npm --prefix web run lint

test:
	uv run pytest -q

bridge:
	uv run python -m rushhour.serve --fast

web:
	npm --prefix web run dev

dev:
	@echo "Start bridge and web in separate terminals:"
	@echo "  uv run python -m rushhour.serve --fast"
	@echo "  npm --prefix web run dev"

evidence:
	uv run python -m rushhour.scenarios all --evidence-dir docs/evidence
	uv run python -m rushhour.scenarios t12 --evidence-dir docs/evidence

report:
	uv run python scripts/build_report.py
