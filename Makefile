.PHONY: help status flux-status hr-status events nodes pods
.PHONY: reconcile reconcile-all deploy-blog deploy-mmcal deploy-ericaknight deploy-lofi deploy-neoburglish deploy-itvp deploy-retirement deploy-rangoon-mapper deploy-docs deploy-static-sites
.PHONY: image-repos image-policies image-updates
.PHONY: talos-dashboard logs
.PHONY: validate check-capacity check-git-capacity validate-kustomize validate-all check-docs check-node check-shell check-rust build-exposure-cli test-python test-comicarr
.PHONY: diagrams check-diagrams badges docs-dev docs-build

# Use this cluster's credentials when available; preserve explicit overrides and
# kubectl's normal fallback on machines without the ignored local kubeconfig.
ifneq ($(wildcard $(CURDIR)/kubeconfig),)
export KUBECONFIG ?= $(CURDIR)/kubeconfig
endif

# CI passes its own interpreter, which already has PyYAML.
PYTHON ?= uv run --no-project --with PyYAML==6.0.3 python

CLUSTER_SETTINGS_FILE ?= flux/cluster-settings.yaml
PRIMARY_NODE := $(shell awk '/^  PRIMARY_NODE_IP:/ { print $$2 }' $(CLUSTER_SETTINGS_FILE))
PI_NODE := $(shell awk '/^  UTILITY_NODE_IP:/ { print $$2 }' $(CLUSTER_SETTINGS_FILE))

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2}'

# --- Status ---

status: ## Flux overall health
	flux get kustomizations

hr-status: ## All HelmReleases
	flux get hr -A

events: ## Recent cluster events
	kubectl get events -A --sort-by=.lastTimestamp | tail -40

nodes: ## Node status and resources
	kubectl get nodes -o wide
	@echo ""
	kubectl top nodes

pods: ## All pods sorted by namespace
	kubectl get pods -A --sort-by=.metadata.namespace

pods-flux: ## Flux system pods
	kubectl get pods -n flux-system

# --- Reconciliation ---

reconcile: ## Reconcile a kustomization (usage: make reconcile NAME=blog)
	flux reconcile kustomization $(NAME) --with-source

reconcile-all: ## Force reconcile all kustomizations from git source
	flux reconcile source git flux-system
	flux reconcile kustomization flux-system --with-source

# --- Image Automation ---

image-repos: ## Show image repository scan status
	flux get image repository -A

image-policies: ## Show resolved image tags
	flux get image policy -A

image-updates: ## Show image update automation status
	flux get image update -A

deploy-blog: ## Force deploy latest blog image now
	flux reconcile image repository blog -n flux-system
	@sleep 2
	flux reconcile image policy blog -n flux-system
	flux reconcile image update blog -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization blog -n flux-system --with-source

deploy-mmcal: ## Force deploy latest mmcal image now
	flux reconcile image repository mmcal -n flux-system
	@sleep 2
	flux reconcile image policy mmcal -n flux-system
	flux reconcile image update mmcal -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization mmcal -n flux-system --with-source

deploy-ericaknight: ## Force deploy latest Erica Knight portfolio image now
	flux reconcile image repository ericaknight -n flux-system
	@sleep 2
	flux reconcile image policy ericaknight -n flux-system
	flux reconcile image update ericaknight -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization ericaknight -n flux-system --with-source

deploy-lofi: ## Force deploy latest lofi radio image now
	flux reconcile image repository lofi -n flux-system
	@sleep 2
	flux reconcile image policy lofi -n flux-system
	flux reconcile image update lofi -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization lofi -n flux-system --with-source

deploy-neoburglish: ## Force deploy latest neoburglish image now
	flux reconcile image repository neoburglish -n flux-system
	@sleep 2
	flux reconcile image policy neoburglish -n flux-system
	flux reconcile image update neoburglish -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization neoburglish -n flux-system --with-source

deploy-itvp: ## Force deploy latest Interview Prep image now
	flux reconcile image repository interview-prep -n flux-system
	@sleep 2
	flux reconcile image policy interview-prep -n flux-system
	flux reconcile image update interview-prep -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization interview-prep -n flux-system --with-source

deploy-retirement: ## Force deploy latest Retirement image now
	flux reconcile image repository retirement -n flux-system
	@sleep 2
	flux reconcile image policy retirement -n flux-system
	flux reconcile image update retirement -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization retirement -n flux-system --with-source

deploy-rangoon-mapper: ## Force deploy latest Rangoon Mapper image now
	flux reconcile image repository rangoon-mapper -n flux-system
	@sleep 2
	flux reconcile image policy rangoon-mapper -n flux-system
	flux reconcile image update rangoon-mapper -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization rangoon-mapper -n flux-system --with-source

deploy-docs: ## Force deploy latest docs site image now
	flux reconcile image repository docs -n flux-system
	@sleep 2
	flux reconcile image policy docs -n flux-system
	flux reconcile image update docs -n flux-system
	flux reconcile source git flux-system -n flux-system
	flux reconcile kustomization docs -n flux-system --with-source

deploy-static-sites: ## Force deploy all static-site images now
	$(MAKE) deploy-blog
	$(MAKE) deploy-mmcal
	$(MAKE) deploy-ericaknight
	$(MAKE) deploy-lofi
	$(MAKE) deploy-neoburglish
	$(MAKE) deploy-itvp
	$(MAKE) deploy-retirement
	$(MAKE) deploy-rangoon-mapper
	$(MAKE) deploy-docs

# --- Logs ---

logs: ## Tail logs for an app (usage: make logs NAME=blog)
	kubectl logs -l app.kubernetes.io/name=$(NAME) -f --tail=50

logs-flux: ## Tail Flux kustomize-controller logs
	kubectl logs -n flux-system deploy/kustomize-controller -f --tail=50

logs-image: ## Tail image-automation-controller logs
	kubectl logs -n flux-system deploy/image-automation-controller -f --tail=50

# --- Talos ---

talos-dashboard: ## Open Talos dashboard for primary node
	talosctl -n $(PRIMARY_NODE) dashboard

talos-dashboard-pi: ## Open Talos dashboard for Pi node
	talosctl -n $(PI_NODE) dashboard

# --- Validation ---

validate: ## Dry-run validate a manifest (usage: make validate FILE=apps/blog/helmrelease.yaml)
	kubectl apply --dry-run=client -f $(FILE)

check-capacity: ## Check live CPU headroom for rendered workloads (usage: make check-capacity FILE=rendered.yaml)
	uv run --no-project python scripts/check_capacity.py --file $(FILE)

check-git-capacity: ## Check changed Git workloads (usage: make check-git-capacity BASE=origin/master)
	$(PYTHON) scripts/check_git_capacity.py --base $(BASE)

validate-kustomize: ## Render the Flux entrypoint with Kustomize
	kubectl kustomize flux >/tmp/rangoonpulse-flux-rendered.yaml

check-docs: ## Validate docs and skill structure
	python3 -m unittest discover -s scripts/tests -p 'test_check_docs.py'
	python3 scripts/check_docs.py

diagrams: ## Render docs/diagrams/*.d2 to PNG (needs Docker and network access)
	scripts/render-diagrams.sh

check-diagrams: ## Fail when a diagram source changed without a render
	scripts/render-diagrams.sh --check

badges: ## Render the README tags in .github/badges (needs network access)
	python3 scripts/render_badges.py

docs-dev: ## Run the Starlight docs site locally with live sync from docs/
	cd docs-site && npm run dev

docs-build: ## Sync docs/ and build the static Starlight docs site
	cd docs-site && npm run build

build-exposure-cli: ## Build the native exposure CLI used by integration tests
	cd apps/exposure-control/cli && cargo build --locked

check-rust: ## Format, lint, and test the native exposure CLI
	cd apps/exposure-control/cli && cargo fmt --all -- --check
	cd apps/exposure-control/cli && cargo clippy --locked --all-targets -- -D warnings
	cd apps/exposure-control/cli && cargo test --locked

check-node: ## Check exposure-control JavaScript and API integration
	npm run check --silent

check-shell: ## Syntax-check shell scripts
	bash -n scripts/storage-sunset-cleanup.sh
	bash -n scripts/render-diagrams.sh
	sh -n apps/media-postgres/power-ledger/collect.sh
	sh -n apps/media-postgres/timescaledb-health/check.sh
	sh -n apps/media-postgres/timescaledb-update/update.sh
	bash -n apps/exposure-control/secret-commit-job.sh

test-python: ## Run Python unit tests
	$(PYTHON) -m unittest scripts/tests/test_adguard_filters.py scripts/tests/test_adguard_dns.py
	$(PYTHON) -m unittest scripts/tests/test_docs_access.py
	$(PYTHON) -m unittest discover -s infrastructure/resource-advisor/tests -p 'test_*.py'
	$(PYTHON) -m unittest scripts/tests/test_flux_controllers.py
	$(PYTHON) -m unittest scripts/tests/test_check_git_capacity.py
	$(PYTHON) -m unittest scripts/tests/test_tailscale_capacity.py
	$(PYTHON) -m unittest scripts/tests/test_agent_access_policy.py
	$(PYTHON) -m unittest discover -s scripts/tests -p 'test_power_tariff*.py'
	$(PYTHON) -m unittest discover -s scripts/tests -p 'test_truenas*.py'
	$(PYTHON) scripts/update_power_tariff.py --check

test-comicarr: ## Run the Comicarr page optimizer tests in the image the cluster runs (needs Docker and yq)
	image="$$(yq '.spec.values.controllers.main.containers.main.image | .repository + ":" + .tag' apps/comicarr/helmrelease.yaml)" && \
	echo "Testing in $$image" && \
	docker run --rm --network none --volume "$(CURDIR)/apps/comicarr:/comicarr:ro" \
		--entrypoint /opt/comicarr/.venv/bin/python3 "$$image" \
		-B -m unittest discover -s /comicarr/tests -p 'test_*.py'

validate-all: check-docs check-diagrams test-python check-rust check-node check-shell validate-kustomize ## Run all repository checks safe for local/CI use
