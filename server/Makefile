# Alpha Cloud server - run `make` for the list of commands.
# All logic lives in scripts/alpha.sh; every run is logged to logs/.

SHELL := /bin/bash
ALPHA := bash scripts/alpha.sh
.DEFAULT_GOAL := help
.PHONY: help install preflight deps tailscale storage firewall env models validate \
        deploy serve cron update rollback backup restore status logs doctor admin users \
        reset-pin qb-password qb-webui hot-space quickstart funnel funnel-off ctl qb-on qb-off qb-status disk-health \
        start stop restart check test

## Alpha Cloud server - make commands
##
##   make quickstart     Any machine with Docker: core only, on 127.0.0.1, dev mode
##   make install        Linux home server, full setup (safe to re-run; skips finished steps)
##   make update         Back up, pull new code, rebuild; auto-rollback if unhealthy
##   make status         Containers, health and tailscale serve status
##   make doctor         Check everything, list host extras as available or not (and why)
##   make logs           Follow the backend log (Ctrl+C to stop)
##   make backup         Back up the database now
##   make restore FILE=database_YYYYMMDD_HHMMSS.db.gz  Put a database backup back (asks first)
##   make rollback       Go back to the previous working version
##   make start | stop | restart
##
##   make admin EMAIL=you@example.com       Make a user admin
##   make users                             List users
##   make reset-pin EMAIL=them@example.com  Clear a forgotten PIN
##   make qb-password                       Show the qBittorrent login
##   make qb-webui                          Repair qBittorrent login / "Unauthorized" page
##   make qb-on | qb-off | qb-status        Turn qBittorrent on/off (off by default; the app has a switch too)
##   make ctl                               (Re)install the Linux host helpers (qBittorrent switch, plug-in disks)
##   make disk-health                       SMART health of the disks behind storage
##   make hot-space                         Move hot storage to a big unused /home partition (one time)
##   make funnel                            Turn on public share links (Tailscale Funnel, port 10000)
##   make funnel-off                        Turn public share links off again
##
##   Individual install steps (install runs them in this order):
##   make preflight deps tailscale storage firewall env models validate deploy serve cron
##
##   Storage folders (saved to .env for later runs). One path is enough;
##   STORAGE_COLD adds a second disk for files older than ARCHIVE_AFTER_DAYS:
##   make install STORAGE_HOT=/data/hot STORAGE_COLD=/data/cold ALPHA_DATA=/data/app
##
##   Developers: make check  (syntax, dependency check and tests)

help:
	@sed -n 's/^## \{0,1\}//p' Makefile

install preflight deps tailscale storage firewall env models validate deploy serve cron \
update rollback backup status doctor users qb-password qb-webui hot-space quickstart funnel funnel-off \
ctl qb-on qb-off qb-status disk-health:
	@$(ALPHA) $@

admin reset-pin:
	@EMAIL="$(EMAIL)" $(ALPHA) $@

restore:
	@FILE="$(FILE)" $(ALPHA) $@

logs:
	@docker logs -f --tail 100 alpha-cloud-backend

# Core file plus the Linux host extras once `make ctl` saved ALPHA_CTL_GID.
COMPOSE_FILES := -f docker-compose.yml $(if $(shell grep -s '^ALPHA_CTL_GID=.' .env),-f docker-compose.extras.yml)
COMPOSE := $(shell docker compose version >/dev/null 2>&1 && echo docker compose || echo docker-compose) $(COMPOSE_FILES)

start:
	@$(ALPHA) validate && $(COMPOSE) up -d

stop:
	@$(COMPOSE) down

restart:
	@$(COMPOSE) restart

check test:
	@cd backend && node scripts/check-syntax.js && npm test --silent
	@python3 -I -m unittest discover -s scripts/tests -q

# Pass custom paths through to the script.
export STORAGE_HOT STORAGE_COLD ALPHA_DATA HEALTH_TIMEOUT
