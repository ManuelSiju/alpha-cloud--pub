# Alpha Cloud monorepo: pass-through to server/ and app/.
#   make server-<target>   runs `make <target>` in server/  (e.g. make server-doctor)
#   make app-<target>      runs `make <target>` in app/     (e.g. make app-release)
#   make server-check      backend syntax + tests, host helper tests
#   make app-check         app typecheck, lint, tests

.DEFAULT_GOAL := help
.PHONY: help server-check app-check check

help:
	@sed -n 's/^#   //p' Makefile | sed -n '1,4p'
	@echo
	@echo "Server targets:"; $(MAKE) --no-print-directory -C server help | sed -n 's/^  make /  make server-/p'
	@echo
	@echo "App targets:";    $(MAKE) --no-print-directory -C app help | sed -n 's/^  make /  make app-/p'

server-check:
	@$(MAKE) --no-print-directory -C server check

app-check:
	@cd app && npm run --silent check

check: server-check app-check

server-%:
	@$(MAKE) --no-print-directory -C server $*

app-%:
	@$(MAKE) --no-print-directory -C app $*
