# Alpha Cloud app - run `make` for the list of commands.
# All logic lives in scripts/build.sh; every run is logged to logs/.

SHELL := /bin/bash
BUILD := bash scripts/build.sh
.DEFAULT_GOAL := help
.PHONY: help release doctor deps check apk verify dist keystore bump phone smoke clean

## Alpha Cloud app - make commands
##
##   make release     Everything in one go: set up tools, install, check, build,
##                    verify and copy the APK to dist/ (safe to re-run)
##   make keystore    Create your own signing key once (recommended before sharing)
##   make bump        Raise versionCode before sharing an update (VERSION=1.1 also sets the name)
##   make phone       Install the built APK on a USB-connected phone
##   make smoke       Install on the phone, launch it and check it does not crash
##
##   Individual stages (release runs them in this order):
##   make doctor deps check apk verify dist
##
##   make clean       Remove Android build folders (fixes most odd Gradle errors)

help:
	@sed -n 's/^## \{0,1\}//p' Makefile

release doctor deps check apk verify dist keystore phone smoke clean:
	@$(BUILD) $@

bump:
	@VERSION="$(VERSION)" $(BUILD) bump

export SERIAL KEYSTORE ALPHA_TOOLS
