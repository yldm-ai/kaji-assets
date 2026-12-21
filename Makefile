.PHONY: dev build preview check test verify rebuild

dev:
	pnpm dev

build:
	pnpm build

preview:
	pnpm preview

check:
	pnpm check
	python3 studio/rebuild.py --sources-only

test:
	pnpm test

verify:
	python3 studio/rebuild.py --sources-only

rebuild:
	python3 studio/rebuild.py
