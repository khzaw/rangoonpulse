      const fx = window.Fx;
      const loadStateEl = document.getElementById('loadState');
      const overviewDigestEl = document.getElementById('overviewDigest');
      const travelEl = document.getElementById('travel');
      const travelBundlesEl = document.getElementById('travelBundles');
      const tuningView = window.Tuning.createView(document.getElementById('tuning'));
      const exposureClient = window.ExposureClient.createExposureClient({ request });
      const jobsSummaryEl = document.getElementById('jobsSummary');
      const jobsDialEl = document.getElementById('jobsDial');
      const jobsRefreshBtn = document.getElementById('jobsRefreshBtn');
      const jobsListEl = document.getElementById('jobsList');
      const siteDeploySummaryEl = document.getElementById('siteDeploySummary');
      const siteDeployRefreshBtn = document.getElementById('siteDeployRefreshBtn');
      const siteDeployAllBtn = document.getElementById('siteDeployAllBtn');
      const siteDeployListEl = document.getElementById('siteDeployList');
      const siteDeployMsgEl = document.getElementById('siteDeployMsg');
      const siteDeploySignEl = document.getElementById('siteDeploySign');
      const exposureMetaEl = document.getElementById('exposureMeta');
      const auditMetaEl = document.getElementById('auditMeta');
      const rowsEl = document.getElementById('rows');
      const agentAccessEl = document.getElementById('agentAccess');
      const auditRowsEl = document.getElementById('auditRows');
      const updatesBodyEl = document.getElementById('updatesBody');
      const updatesCountsEl = document.getElementById('updatesCounts');
      const updatesIndexEl = document.getElementById('updatesIndex');
      const updatesSearchInputEl = document.getElementById('updatesSearchInput');
      const updatesKindButtons = Array.from(document.querySelectorAll('[data-updates-kind]'));
      const renovateStripEl = document.getElementById('renovateStrip');
      const vpnMetaEl = document.getElementById('vpnMeta');
      const transmissionPanelEl = document.getElementById('transmissionPanel');
      const auditEl = document.getElementById('auditDisclosure');
      const accessFootEl = document.getElementById('accessFoot');
      const updatesMetaEl = document.getElementById('updatesMeta');
      const refreshAllBtn = document.getElementById('refreshAllBtn');
      const emergencyBtn = document.getElementById('emergencyBtn');
      const controlActivityEl = document.getElementById('controlActivity');
      const controlActivityLabelEl = document.getElementById('controlActivityLabel');
      const themeBtn = document.getElementById('themeBtn');
      const looks = window.Looks;
      const vpnSwitch = document.getElementById('vpnSwitch');
      const travelDirectBtn = document.getElementById('travelDirectBtn');
      const travelVpnBtn = document.getElementById('travelVpnBtn');
      const travelDisableSharesBtn = document.getElementById('travelDisablePublicBtn');
      const travelExposureLink = document.getElementById('travelExposureLink');
      const renovateRunBtn = document.getElementById('renovateRunBtn');
      const updatesRefreshBtn = document.getElementById('updatesRefreshBtn');
      const secretsSummaryEl = document.getElementById('secretsSummary');
      const secretsSearchInputEl = document.getElementById('secretsSearchInput');
      const secretsRefreshBtn = document.getElementById('secretsRefreshBtn');
      const secretsListEl = document.getElementById('secretsList');
      const secretPanelEl = document.getElementById('secretPanel');
      const newSecretNameEl = document.getElementById('newSecretName');
      const newSecretNamespaceEl = document.getElementById('newSecretNamespace');
      const newSecretBtn = document.getElementById('newSecretBtn');
      const secretEditorTitleEl = document.getElementById('secretEditorTitle');
      const secretEditorMetaEl = document.getElementById('secretEditorMeta');
      const secretAddKeyBtn = document.getElementById('secretAddKeyBtn');
      const secretSaveBtn = document.getElementById('secretSaveBtn');
      const secretDeleteBtn = document.getElementById('secretDeleteBtn');
      const secretCloseBtn = document.getElementById('secretCloseBtn');
      const secretKeyRowsEl = document.getElementById('secretKeyRows');
      const feedHeadlineEl = document.getElementById('feedHeadline');
      const feedStateEl = document.getElementById('feedState');
      const feedAreasEl = document.getElementById('feedAreas');
      const feedCountersEl = document.getElementById('feedCounters');
      const feedFiltersEl = document.getElementById('feedFilters');
      const feedStatusEl = document.getElementById('feedStatus');
      const feedRefreshBtn = document.getElementById('feedRefreshBtn');
      const feedListEl = document.getElementById('feedList');
      const pageSections = Array.from(document.querySelectorAll('[data-page-section]'));
      const pageLinks = Array.from(document.querySelectorAll('[data-page-link]'));
      const navTabs = document.getElementById('navTabs');

      // Keyboard navigation is immediate, including commands that trigger clicks.
      document.addEventListener('keydown', () => document.documentElement.classList.add('keyboard'), true);
      document.addEventListener('pointerdown', () => document.documentElement.classList.remove('keyboard'), true);


      document.querySelector('.skip-link').onclick = (event) => {
        event.preventDefault();
        document.getElementById('mainContent').focus();
      };

      let mutationInFlight = 0;
      let pendingExpiryRefresh = false;
      let transmissionVpnState = null;
      let activitySequence = 0;
      const requestActivities = new Map();
      const siteDeployOperations = new Map();
      // Filter and disclosure state outlive a repaint of the Updates page.
      const updatesUi = { query: '', kind: 'image', painted: {} };
      let dashboardState = {
        services: [],
        audit: null,
        vpn: null,
        renovate: null,
        updates: null,
        helmUpdates: null,
        activity: null,
        travel: null,
        dns: null,
        tuning: null,
        jobs: null,
        siteDeployments: null,
        secrets: null,
        selectedSecret: null,
        metrics: {},
        restarts: null,
      };
      let activePage = normalizePage(window.location.hash || '#overview');
      let hasLoadedDashboard = false;
      const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

      function storedThemeMode() {
        const mode = localStorage.getItem('rp-theme-mode') || 'system';
        return mode === 'light' || mode === 'dark' ? mode : 'system';
      }

      function resolvedThemeMode(mode) {
        if (mode === 'dark' || mode === 'light') return mode;
        return themeMedia && themeMedia.matches ? 'dark' : 'light';
      }

      function applyThemeMode(mode) {
        const nextMode = mode === 'light' || mode === 'dark' ? mode : 'system';
        if (nextMode === 'system') {
          document.documentElement.removeAttribute('data-theme');
          localStorage.removeItem('rp-theme-mode');
        } else {
          document.documentElement.dataset.theme = nextMode;
          localStorage.setItem('rp-theme-mode', nextMode);
        }
        const name = { system: 'Auto', light: 'Light', dark: 'Dark' }[nextMode];
        themeBtn.textContent = name;
        themeBtn.setAttribute('aria-label', 'Theme: ' + name.toLowerCase());
        fx.tint();
      }

      // Only a mode that changes the colours of the page is worth a transition.
      function switchTheme(mode) {
        if (resolvedThemeMode(mode) === resolvedThemeMode(storedThemeMode())) applyThemeMode(mode);
        else fx.recolour(() => applyThemeMode(mode));
      }

      // Transient feedback is one toast per area, updated in place.
      function setMessage(scope, text, isError) {
        window.Fx.toast(scope, text || '', { error: Boolean(isError) });
      }

      function setLoadState(error) {
        loadStateEl.classList.toggle('is-error', Boolean(error));
        if (error) {
          loadStateEl.textContent = 'Retry';
          refreshAllBtn.title = error;
          setHeadline('Offline', 'warning');
        } else {
          paintAge();
        }
      }

      // The state stands beside a running clock, so it says how old it is once
      // that is more than a moment.
      let readAt = 0;
      function paintAge() {
        if (loadStateEl.classList.contains('is-error')) return;
        loadStateEl.textContent = readAt && Date.now() - readAt > 120000 ? fmtAgo(readAt) : '';
        refreshAllBtn.title = readAt ? 'Read ' + fmtTime(readAt).slice(0, 5) : 'Refresh';
      }

      function setMsg(text, isError) {
        setMessage('shares', text, isError);
      }

      function setVpnMsg(text, isError) {
        setMessage('route', text, isError);
      }

      function setRenovateMsg(text, isError) {
        setMessage('renovate', text, isError);
      }

      function setUpdatesMsg(text, isError) {
        setMessage('images', text, isError);
      }

      function setTravelMsg(text, isError) {
        setMessage('travel', text, isError);
      }

      function setHelmUpdatesMsg(text, isError) {
        setMessage('charts', text, isError);
      }

      function setSecretsMsg(text, isError) {
        setMessage('secrets', text, isError);
      }

      function setJobsMsg(text, isError) {
        setMessage('jobs', text, isError);
      }

      // Deploys keep an inline line: it carries the pending-reconcile beam.
      function setSiteDeployMsg(text, isError) {
        siteDeployMsgEl.textContent = text || '';
        siteDeployMsgEl.classList.toggle('is-error', Boolean(isError));
      }

      function normalizePage(value) {
        const candidate = String(value || '').replace(/^#/, '').trim().toLowerCase();
        if (candidate === 'audit' || candidate === 'transmission') return 'exposure';
        if (candidate === 'restarts') return 'pulse';
        const knownPages = new Set(['overview', 'pulse', 'activity', 'updates', 'deploy', 'travel', 'exposure', 'tuning', 'jobs', 'secrets']);
        if (knownPages.has(candidate)) return candidate;
        return 'overview';
      }

      // WebKit holds a page to the part its address names, and takes back the first scroll
      // that a script makes. A pixel down and up again is that scroll.
      function letGo() {
        if (window.scrollY) return;
        const { style } = document.documentElement;
        style.height = '200vh';
        window.scrollTo(0, 1);
        window.scrollTo(0, 0);
        style.height = '';
      }

      // Pulse's drawings above the restart list grow once their data arrives, so an
      // address that names the list lands on it again after the first paint.
      let restartsLanding = false;

      function setActivePage(page, options) {
        const requestedPage = String(page || '').replace(/^#/, '').trim().toLowerCase();
        const nextPage = normalizePage(page);
        const replace = Boolean(options && options.replace);
        const previousPage = activePage;
        activePage = nextPage;
        if (nextPage === 'overview') {
          loadVitals();
          if (previousPage !== nextPage || replace) openOverviewClock();
        }
        syncPlayback();
        if (previousPage === 'secrets' && nextPage !== 'secrets') hideSecretValues();
        if (nextPage === 'pulse' && previousPage !== 'pulse') loadPulse({ silent: true });
        if ((nextPage === 'activity' || nextPage === 'updates') && previousPage !== nextPage) loadActivity();
        document.documentElement.dataset.page = nextPage;
        pageSections.forEach((section) => {
          section.hidden = section.id !== nextPage;
          if (section.id === nextPage && (previousPage !== nextPage || replace)) fx.arrive(section);
        });
        pageLinks.forEach((link) => {
          if (normalizePage(link.getAttribute('href')) === nextPage) {
            link.setAttribute('aria-current', 'page');
            document.title = link.dataset.pageTitle + ' · rangoonpulse';
          } else {
            link.removeAttribute('aria-current');
          }
        });
        fx.tint();
        if (requestedPage === 'audit') auditEl.open = true;
        if (options?.focus) {
          const heading = document.getElementById(nextPage).querySelector('h1');
          heading?.setAttribute('tabindex', '-1');
          heading?.focus({ preventScroll: true });
        }
        const nextHash = '#' + nextPage;
        if (replace) {
          history.replaceState(null, '', nextHash);
        } else if (window.location.hash !== nextHash) {
          // Every page opens at its top, so going back to this one must not scroll by itself.
          history.scrollRestoration = 'manual';
          history.pushState(null, '', nextHash);
        }
        // Two older addresses, both for the line under the names, and Pulse's
        // list of what restarted.
        const landing = requestedPage === 'audit' || requestedPage === 'transmission' ? accessFootEl
          : requestedPage === 'restarts' ? document.getElementById('pulseRestarts') : null;
        restartsLanding = requestedPage === 'restarts';
        if (landing) {
          const land = () => landing.scrollIntoView({ block: 'start', behavior: 'auto' });
          land();
          // Once loaded, the browser goes to the address, which by now is the page's own.
          if (document.readyState !== 'complete') window.addEventListener('load', () => setTimeout(land), { once: true });
        } else {
          window.scrollTo({ top: 0, behavior: 'auto' });
          if (document.readyState !== 'complete') window.addEventListener('load', () => setTimeout(letGo), { once: true });
        }
        void loadInventory(nextPage);
      }

      // A direct link and a click during startup take the same path. Never
      // make an inventory wait for the slowest unrelated dashboard request.
      async function loadInventory(page, refresh = false) {
        const inventory = inventories[page];
        if (!inventory) return;
        const { key, list, summary, button, load } = inventory;
        if (list.getAttribute('aria-busy') === 'true') return;
        if (dashboardState[key]) {
          if (refresh) await load({ force: true });
          else if (page === 'deploy') await load();
          return;
        }
        list.setAttribute('aria-busy', 'true');
        button.disabled = true;
        summary.textContent = 'Loading…';
        list.innerHTML = inventorySkeleton(page);
        try {
          await load({ force: refresh });
          if (dashboardState[key]) {
            fx.replay(list, 'is-revealing');
            fx.arrive(list);
          }
        } finally {
          list.removeAttribute('aria-busy');
          button.disabled = false;
        }
      }

      const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
      const timeFormatter = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });

      function validDate(value) {
        if (!value) return null;
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date;
      }

      function fmtDateTime(value) {
        const date = validDate(value);
        return date ? dateTimeFormatter.format(date) : 'n/a';
      }

      function fmtTime(value) {
        const date = validDate(value);
        return date ? timeFormatter.format(date) : 'n/a';
      }

      function fmtAgo(value) {
        const date = validDate(value);
        if (!date) return 'n/a';
        const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
        if (seconds < 60) return 'now';
        if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
        if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
        return Math.floor(seconds / 86400) + 'd ago';
      }

      function fmtExpiry(value, enabled) {
        if (!value) return enabled
          ? { text: 'no expiry', short: 'no expiry', state: 'active' }
          : { text: '—', short: '', state: 'none' };
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) return { text: 'invalid', short: 'invalid', state: 'invalid' };
        const left = (short, state) => ({ text: short + ' left', short, state });
        const diff = d.getTime() - Date.now();
        if (diff <= 0) return { text: 'expired', short: 'expired', state: 'expired' };
        const totalSeconds = Math.ceil(diff / 1000);
        if (totalSeconds < 60) return left(totalSeconds + 's', 'urgent');
        const mins = Math.ceil(totalSeconds / 60);
        if (mins < 60) return left(mins + 'm', mins <= 10 ? 'urgent' : 'active');
        const hrs = Math.floor(mins / 60);
        const rm = mins % 60;
        return left(rm ? hrs + 'h ' + rm + 'm' : hrs + 'h', 'active');
      }

      function updateExpiryNode(node) {
        const next = fmtExpiry(
          node.dataset.expiresAt || '',
          node.dataset.enabled === '1',
        );
        if (node.textContent !== next.short) node.textContent = next.short;
        node.classList.toggle('urgent', next.state === 'urgent');
        node.classList.toggle('expired', next.state === 'expired');
        return next.state;
      }

      function tickExpiryCountdowns() {
        const expired = new Set();
        let reset = false;
        for (const svc of dashboardState.services || []) {
          if (!svc.enabled || !svc.expiresAt) continue;
          if (fmtExpiry(svc.expiresAt, true).state === 'expired') expired.add(svc.id);
          const row = shareRow(svc.id);
          if (!row) continue;
          const shown = row.querySelector('.wl-time').dataset.word;
          paintTerms(row, svc);
          reset ||= row.querySelector('.wl-time').dataset.word !== shown;
        }
        if (reset) layWall();
        agentAccessEl.querySelectorAll('.expiry[data-expires-at]').forEach(updateExpiryNode);
        if (expired.size && mutationInFlight === 0 && !pendingExpiryRefresh) {
          pendingExpiryRefresh = true;
          setTimeout(async () => {
            try {
              await refreshServicesOnly();
              const closed = (dashboardState.services || []).filter((svc) => expired.has(svc.id) && !svc.enabled);
              if (closed.length === 1) {
                window.Fx.toast('shares', (closed[0].name || closed[0].id) + ' expired', { tone: 'info', detail: closed[0].publicHost + ' is private' });
              } else if (closed.length) {
                window.Fx.toast('shares', closed.length + ' shares expired', { tone: 'info', detail: namesOf(closed) });
              }
            } finally {
              pendingExpiryRefresh = false;
            }
          }, 300);
        }
      }

      function describeRequestActivity(path, method) {
        const target = String(path || '');
        const readOnly = /^(GET|HEAD)$/.test(String(method || 'GET').toUpperCase());
        if (readOnly) {
          if (/image-updates|helm-updates|renovate/.test(target)) return 'Loading update report';
          if (/site-deployments/.test(target)) return 'Checking deploy targets';
          if (/secrets/.test(target)) return 'Loading secrets';
          if (/jobs/.test(target)) return 'Loading jobs';
          if (/tuning/.test(target)) return 'Reading resource advisor';
          if (/activity/.test(target)) return 'Reading activity';
          if (/travel/.test(target)) return 'Checking travel readiness';
          if (/restarts/.test(target)) return 'Reading restarts';
          return 'Syncing control plane';
        }
        if (/secrets/.test(target)) return 'Updating secrets';
        if (/renovate/.test(target)) return 'Requesting Renovate run';
        if (/site-deployments/.test(target)) return 'Reconciling deployment';
        if (/tuning/.test(target)) return 'Applying recommendation';
        if (/jobs/.test(target)) return 'Starting managed job';
        return 'Applying control-plane change';
      }

      function syncControlActivity() {
        if (!controlActivityEl || !controlActivityLabelEl) return;
        const activities = Array.from(requestActivities.values());
        const mutations = activities.filter((activity) => activity.mutation);
        // A background refresh must not replace the user's active operation.
        const candidates = (mutations.length ? mutations : activities).filter((activity) => activity.visible);
        const active = candidates[candidates.length - 1];
        controlActivityEl.hidden = !active;
        if (active) controlActivityLabelEl.textContent = active.label;
      }

      async function request(path, method, body) {
        const activityId = ++activitySequence;
        const activity = {
          label: describeRequestActivity(path, method),
          mutation: !/^(GET|HEAD)$/.test(String(method || 'GET').toUpperCase()),
          visible: false,
        };
        requestActivities.set(activityId, activity);
        const revealTimer = window.setTimeout(() => {
          activity.visible = true;
          syncControlActivity();
        }, 2000);
        syncControlActivity();
        try {
          const res = await fetch(path, {
            method,
            headers: { 'content-type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'request failed');
          return data;
        } finally {
          window.clearTimeout(revealTimer);
          requestActivities.delete(activityId);
          syncControlActivity();
        }
      }

      function escapeHtml(value) {
        return String(value || '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function attrText(value) {
        return escapeHtml(value).replace(/\n/g, '&#10;');
      }

      function setBtnLoading(btn, on) {
        if (!btn) return;
        btn.disabled = Boolean(on);
        btn.classList.toggle('is-loading', Boolean(on));
      }

      function skeletonLine(width, height) {
        return '<span class="skeleton-line" style="width:' + (width || '80%') + ';height:' + (height || '13px') + '"></span>';
      }

      const inventories = {
        jobs: { key: 'jobs', list: jobsListEl, summary: jobsSummaryEl, button: jobsRefreshBtn, load: loadJobs },
        deploy: { key: 'siteDeployments', list: siteDeployListEl, summary: siteDeploySummaryEl, button: siteDeployRefreshBtn, load: loadSiteDeployments },
        secrets: { key: 'secrets', list: secretsListEl, summary: secretsSummaryEl, button: secretsRefreshBtn, load: loadSecrets },
      };

      function inventorySkeleton(page) {
        // The wall of cipher is there before any name is.
        if (page === 'secrets') return '';
        return [57, 73, 46, 62].map((width) => {
          if (page === 'jobs') return '<div class="job-card" aria-hidden="true">' + skeletonLine(width / 2 + '%', '18px') + skeletonLine('24%') + '</div>';
          return '<div class="deploy-row" aria-hidden="true">' + skeletonLine(width + '%') + skeletonLine('44px') + '</div>';
        }).join('');
      }

      function skeletonTableRows(cols, count) {
        let html = '';
        for (let i = 0; i < (count || 4); i++) {
          const tds = [];
          for (let c = 0; c < cols; c++) {
            const w = c === 0 ? '70%' : (c % 2 === 0 ? '50%' : '60%');
            tds.push('<td>' + skeletonLine(w) + '</td>');
          }
          html += '<tr aria-hidden="true">' + tds.join('') + '</tr>';
        }
        return html;
      }

      function renderRenovateStatus(payload) {
        const renovate = payload || null;
        dashboardState.renovate = renovate;
        renovateRunBtn.disabled = !renovate || !renovate.configured || Boolean(renovate.activeRun);
        renderUpdatesPage();
      }

      // A failed read keeps the last PR list, which the page then dates.
      function renovateUnread(message) {
        const last = dashboardState.renovate;
        renderRenovateStatus({ ...(last && last.configured ? last : { configured: false }), error: message });
      }

      async function loadRenovateStatus(options) {
        const force = Boolean(options && options.force);
        try {
          const path = force ? '/api/renovate?force=1' : '/api/renovate';
          renderRenovateStatus(await request(path, 'GET'));
          if (force && dashboardState.renovate.error) setRenovateMsg(dashboardState.renovate.error, true);
          else if (force && dashboardState.renovate.activeRun) setRenovateMsg('Renovate running.');
        } catch (err) {
          renovateUnread(err.message);
          if (force) setRenovateMsg(err.message, true);
        }
      }

      async function runRenovate() {
        setBtnLoading(renovateRunBtn, true);
        setRenovateMsg('Starting Renovate…');
        try {
          const payload = await request('/api/renovate/run', 'POST', {});
          setRenovateMsg(payload.message || 'Renovate started.');
          await loadRenovateStatus({ force: true });
          setTimeout(() => {
            loadRenovateStatus({ force: true }).catch(() => {});
          }, 5000);
        } catch (err) {
          setRenovateMsg(err.message, true);
        } finally {
          renovateRunBtn.classList.remove('is-loading');
          renovateRunBtn.disabled = Boolean(dashboardState.renovate && dashboardState.renovate.activeRun);
        }
      }

      function travelTone(state) {
        const normalized = String(state || '').toLowerCase();
        if (normalized === 'ready') return 'status';
        if (normalized === 'degraded') return 'warning';
        if (normalized === 'blocked') return 'danger';
        return 'neutral';
      }

      function travelStateLabel(state) {
        const normalized = String(state || '').toLowerCase();
        if (!normalized) return 'unknown';
        return normalized;
      }

      // A telemetry refresh can arrive while someone is tabbing through
      // the links. Preserve focus even if the counts or order change.
      const linkMarkup = new WeakMap();
      function paintLinks(region, markup) {
        if (linkMarkup.get(region) === markup) return;
        const focused = region.contains(document.activeElement) ? document.activeElement : null;
        region.innerHTML = markup;
        linkMarkup.set(region, markup);
        if (focused) {
          const links = Array.from(region.querySelectorAll('a'));
          const match = links.find((link) => link.href === focused.href && link.className === focused.className);
          (match || links.find((link) => link.href === focused.href))?.focus({ preventScroll: true });
        }
      }

      // Updates, its nav count and the Overview digest all count the same thing.
      function updatesModel(options) {
        return window.UpdatesView.buildModel({
          images: dashboardState.updates,
          charts: dashboardState.helmUpdates,
          renovate: dashboardState.renovate,
          activity: dashboardState.activity,
          ...options,
        });
      }

      function renderOverviewDigest(services) {
        if (!overviewDigestEl) return;
        const activeServices = services.filter((svc) => svc.enabled && !isAgent(svc));
        const pending = updatesModel().rows.map((row) => {
          const change = window.UpdatesView.changeLabel({ currentVersion: row.from, latestVersion: row.to });
          return { name: row.name, title: row.to ? change + ' · ' + row.state.label : row.state.label, detail: row.to ? change.split(/ → | · /).pop() : 'PR #' + row.state.number };
        });
        const reportsAvailable = Boolean(dashboardState.updates && dashboardState.helmUpdates && !dashboardState.updates.error && !dashboardState.helmUpdates.error);
        const preview = tuningView.preview;
        const proposals = preview && Array.isArray(preview.selected) ? preview.selected : [];

        function list(items) {
          return !items.length ? '' : '<ul class="rows">' + items.map((item) =>
            '<li class="row" title="' + attrText(item.title || '') + '">' +
              (item.href ? '<a class="row-main" href="' + escapeHtml(item.href) + '" target="_blank" rel="noreferrer">' + escapeHtml(item.name) + '</a>' : '<span class="row-main">' + escapeHtml(item.name) + '</span>') +
              '<span class="row-sub">' + escapeHtml(item.detail) + '</span>' +
            '</li>'
          ).join('') + '</ul>';
        }

        // The line under a count appears only when the count cannot be trusted.
        function column(title, href, figure, caveat, body, more = 0) {
          return '<section class="digest-part">' +
            '<a class="digest-head" href="' + href + '"><span class="count" data-roll="' + attrText(figure) + '">' + figure + '</span><h2>' + title + '</h2></a>' +
            (caveat ? '<div class="digest-sub">' + caveat + '</div>' : '') + body +
            (more > 0 ? '<a class="digest-extra" href="' + href + '">+' + more + '</a>' : '') + '</section>';
        }

        paintLinks(overviewDigestEl,
          column(pending.length === 1 ? 'update' : 'updates', '#updates',
            reportsAvailable ? String(pending.length) : (pending.length ? pending.length + '+' : '—'),
            reportsAvailable ? '' : 'partial',
            list(pending.slice(0, 4)), pending.length - 4) +
          column('public', '#exposure', String(activeServices.length), '', list(activeServices.map((svc) => ({
            name: svc.name || svc.id,
            href: svc.publicUrl,
            title: svc.publicHost,
            detail: fmtExpiry(svc.expiresAt, svc.enabled).text,
          })))) +
          column('to tune', '#tuning',
            preview ? String(Number(preview.selectedCount ?? proposals.length)) : '—',
            preview && preview.hardFitOk === false ? 'does not fit' : '',
            list(proposals.slice(0, 4).map((row) => {
              const current = (row.current && row.current.requests) || {};
              const next = (row.recommended && row.recommended.requests) || {};
              if (current.memory === next.memory && current.cpu === next.cpu) {
                return { name: row.workload || row.release || 'workload', detail: 'limits only' };
              }
              const resource = current.memory !== next.memory ? 'memory' : 'cpu';
              return { name: row.workload || row.release || 'workload', title: (current[resource] || '?') + ' → ' + (next[resource] || '?'), detail: next[resource] || '?' };
            })), proposals.length - 4));
      }

      // Counts ride beside their own names, and trouble beside Overview's, so
      // both are visible from every page.
      function setNavCount(page, count) {
        const badge = document.querySelector('[data-nav-count="' + page + '"]');
        badge.hidden = !count;
        fx.swapText(badge, count ? String(count) : '', 'is-popping');
      }

      function setNavHealth(tone) {
        const flag = document.querySelector('[data-nav-health]');
        flag.hidden = tone !== 'warning' && tone !== 'danger';
        flag.dataset.tone = tone;
      }

      function playbackTime(seconds) {
        const pad = (n) => String(n).padStart(2, '0');
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor(seconds / 60) % 60;
        return (hours ? hours + ':' + pad(minutes) : minutes) + ':' + pad(seconds % 60);
      }

      function playbackRowHtml(session) {
        const { title, subtitle, episode, poster, viewer, client, method, paused, duration } = session;
        const detail = [client, method].filter(Boolean).join(' · ');
        const image = /^\/api\/jellyfin\/posters\/[a-f0-9]{32}$/i.test(poster)
          ? '<img src="' + poster + '" alt="" width="80" height="118">' : '';
        return '<li class="row stream" title="' + attrText(detail) + '">' +
          '<div class="stream-art">' + image + '</div>' +
          '<div class="stream-info">' +
            '<div class="stream-viewer"><i class="lamp ' + (paused ? 'off' : 'status') + '" aria-hidden="true"></i>' +
              (paused ? 'Paused · ' : '<span class="sr-only">Playing · </span>') + escapeHtml(viewer || client || 'Jellyfin') + '</div>' +
            '<h3>' + escapeHtml(title) + '</h3>' +
            '<div class="stream-detail"><span>' + escapeHtml(subtitle) + '</span><span>' + escapeHtml(episode) + '</span></div>' +
            '<div class="stream-track twin-bar" aria-hidden="true"><i class="twin-bar-fill"></i></div>' +
            '<div class="stream-times"><span></span><span>' + (duration ? playbackTime(duration) : '') + '</span></div>' +
          '</div></li>';
      }

      // Position updates reuse the same image, so a transient failure needs
      // its own retry. Discard retries when the card goes away.
      function retryPoster({ target: image }) {
        if (image.tagName !== 'IMG') return;
        image.hidden = true;
        const attempts = Number(image.dataset.attempts || 0);
        if (attempts >= 2) return;
        image.dataset.attempts = String(attempts + 1);
        setTimeout(() => {
          if (!image.isConnected) return;
          image.hidden = false;
          image.src = image.src;
        }, attempts ? 8000 : 2000);
      }
      document.getElementById('playbackList').addEventListener('error', retryPoster, true);

      let playbackSource, playbackTimer, playbackMarkup;
      let playbackSessions = [];
      let playbackAt = 0;

      function tickPlayback() {
        if (!playbackSessions.length) return;
        const elapsed = Math.floor((performance.now() - playbackAt) / 1000);
        if (elapsed > 12) return renderPlayback([], 'Jellyfin unavailable');
        const list = document.getElementById('playbackList');
        playbackSessions.forEach(({ position, duration, paused }, index) => {
          const card = list.children[index];
          const track = card.querySelector('.stream-track');
          const time = card.querySelector('.stream-times span');
          track.hidden = !Number.isFinite(position) || !duration;
          if (!Number.isFinite(position)) {
            time.textContent = '';
            return;
          }
          const current = Math.min(position + (paused ? 0 : elapsed), duration || Infinity);
          const stamp = playbackTime(current);
          if (time.textContent !== stamp) time.textContent = stamp;
          if (!track.hidden) track.firstChild.style.width = (100 * current / duration) + '%';
        });
      }

      function renderPlayback(sessions, message) {
        playbackSessions = sessions;
        playbackAt = performance.now();
        // Leave the poster and text in place when only the clock changes.
        const html = sessions.map(playbackRowHtml).join('');
        const summary = document.getElementById('playbackSummary');
        const label = message || (sessions.length ? 'Jellyfin' : 'No active streams');
        if (html !== playbackMarkup || summary.textContent !== label) {
          document.getElementById('playbackCount').textContent = message ? '—' : String(sessions.length);
          summary.textContent = label;
          summary.hidden = !message || message === 'Checking streams…';
          document.getElementById('playbackList').innerHTML = html;
          playbackMarkup = html;
        }
        tickPlayback();
      }

      function syncPlayback(force = false) {
        const visible = activePage === 'overview' && !document.hidden;
        if (!visible && !playbackSource) return;
        if (playbackSource && visible && !force) return;
        playbackSource?.close();
        playbackSource = null;
        clearInterval(playbackTimer);
        renderPlayback([], 'Checking streams…');
        if (!visible) return;
        const source = new EventSource('/api/jellyfin/now-playing/events');
        playbackSource = source;
        source.onmessage = ({ data }) => {
          if (source !== playbackSource) return;
          const sessions = JSON.parse(data)?.sessions;
          if (Array.isArray(sessions)) renderPlayback(sessions);
          else renderPlayback([], 'Jellyfin unavailable');
        };
        source.onerror = () => {
          if (source === playbackSource) renderPlayback([], 'Jellyfin unavailable');
        };
        playbackTimer = setInterval(tickPlayback, 1000);
      }

      // Overview and Pulse share a snapshot. Identify machines by role, never by
      // the order Prometheus happens to return the two series.
      function overviewNodes() {
        const P = window.Pulse;
        const primary = pulseMetric('node_role')?.series?.find((series) => series.labels.role === 'control-plane')?.labels.node;
        const byNode = (metric) => P.byLabel(pulseMetric(metric), 'node');
        const ready = byNode('node_ready');
        const cpu = byNode('node_cpu');
        const memory = byNode('node_mem');
        const other = [...ready.keys()].filter((name) => name && name !== primary);
        const read = (name) => name ? {
          name,
          ready: P.last(ready.get(name)),
          cpu: cpu.get(name),
          memory: memory.get(name),
        } : {};
        const core = read(primary);
        const edge = read(primary && other.length === 1 ? other[0] : undefined);
        const states = [...ready.values()].map(P.last);
        const online = states.filter((value) => value === 1).length;
        const incomplete = !P.numeric(core.ready) || !P.numeric(edge.ready);
        const nodeCount = incomplete ? (ready.size ? online + ' ready' : '—') : online + '/' + ready.size;
        const nodeTone = states.includes(0) ? 'danger' : incomplete ? 'warning' : 'status';
        return { core, edge, nodeCount, nodeTone, incomplete };
      }

      const overviewEl = document.getElementById('overview');
      const headlineEl = document.getElementById('overviewHeadline');
      function setHeadline(text, tone) {
        fx.swapText(headlineEl, text);
        overviewEl.dataset.tone = tone;
      }

      let vitalsAt = 0;
      let vitalsPending = null;

      function vitalSeries(nodes) {
        const P = window.Pulse;
        const core = nodes.core.ready === 1 ? nodes.core : {};
        return [
          ['CPU', core.cpu, P.fmt.pct, .7],
          ['Memory', core.memory, P.fmt.pct, .8],
          ['Power', pulseMetric('cluster_watts')?.series?.[0], P.fmt.watts, Infinity],
          ['Restarts', pulseMetric('restarts_1h')?.series?.[0], (value) => P.number(value, 0), 0],
        ];
      }

      const monthName = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });
      const sgtStamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

      // Overview leads Power with what the month has cost so far; the live draw
      // that is adding to it sits beside the figure, above the line's last point.
      function powerVital(series) {
        const P = window.Pulse;
        const cost = dashboardState.powerMonth;
        const live = cost?.state === 'live' && P.numeric(cost.costSgd);
        const [year, month] = (live ? cost.month : new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7)).split('-').map(Number);
        const partial = live && P.numeric(cost.coveragePercent) && cost.coveragePercent < 95;
        const caption = 'Power · ' + monthName.format(Date.UTC(year, month - 1, 1)).slice(0, 3) + (partial ? ' · partial' : '');
        const figure = live ? cost.costSgd.toFixed(2) : '—';
        const watts = P.last(series);
        const detail = live ? [
          'Month to date S$ ' + figure,
          cost.recordedThrough ? 'S$ ' + cost.recordedSgd.toFixed(2) + ' saved through ' + sgtStamp.format(new Date(cost.recordedThrough)) + ' SGT, S$ ' + cost.liveSgd.toFixed(2) + ' live since' : 'live samples only',
          P.numeric(cost.coveragePercent) ? P.number(cost.coveragePercent, 1) + '% coverage' : '',
        ].filter(Boolean).join(' · ') : 'Month to date unavailable';
        return {
          caption,
          label: caption + ', ' + (live ? 'S$ ' + figure + ' so far' : 'cost unavailable') + ', ' + P.fmt.watts(watts) + ' now · Pulse',
          title: detail + ' · ' + P.fmt.watts(watts) + ' now',
          value: '<span class="vital-value vital-money' + (live ? '' : ' is-empty') + '" data-roll="' + attrText(figure) + '">' + figure + '</span>' +
            (P.numeric(watts) ? '<span class="vital-aux"><i>now</i>' + P.number(watts) + '<span>W</span></span>' : ''),
        };
      }

      function renderVitals() {
        const P = window.Pulse;
        const nodes = overviewNodes();
        // Cost covers every monitored host, so its wattage must too (Pulse's strip keeps Kubernetes only).
        const cells = vitalSeries(nodes).map((cell) => cell[0] === 'Power' ? ['Power', pulseMetric('homelab_watts')?.series?.[0], P.fmt.watts, Infinity] : cell);
        const vitals = document.getElementById('overviewVitals');
        // The figure is the control plane's; the Raspberry Pi reads beside it.
        const second = (series) => nodes.edge.ready === 0 ? 'Pi down' : nodes.edge.ready === 1 && P.numeric(P.last(series)) ? 'Pi ' + percent(P.last(series)) : '';
        const beside = { CPU: second(nodes.edge.cpu), Memory: second(nodes.edge.memory) };
        cells.forEach(([label, series, format, threshold], index) => {
          const current = P.last(series);
          const value = format === P.fmt.pct && P.numeric(current) ? percent(current) : format(current);
          let link = vitals.children[index];
          if (!link) {
            link = document.createElement('a');
            link.className = 'vital';
            link.href = label === 'Restarts' ? '#restarts' : '#pulse';
            link.style.setProperty('--i', index);
            vitals.appendChild(link);
          }
          link.dataset.tone = current > threshold ? 'warning' : 'neutral';
          const power = label === 'Power' ? powerVital(series) : null;
          // The restart figure says what restarted, so a glance can be enough.
          const named = label === 'Restarts' && current > 0 ? recentRestarts() : [];
          const caption = power ? power.caption : named.length ? 'Restarts · ' + named[0] + (named.length > 1 ? ' +' + (named.length - 1) : '') : label;
          link.setAttribute('aria-label', power ? power.label : caption + ' ' + value + (beside[label] ? ', ' + beside[label] : '') + ' · Pulse');
          link.title = power ? power.title : label === 'Restarts' ? (named.length ? 'Last hour: ' + named.join(', ') : 'Last hour') : '';
          link.innerHTML = (power ? power.value : '<span class="vital-value" data-roll="' + attrText(value) + '">' + value + '</span>' +
              (beside[label] ? '<span class="vital-aux">' + beside[label] + '</span>' : '')) +
            '<span class="vital-label">' + escapeHtml(caption) + '</span>';
        });
        if (dashboardState.metrics['node_ready|24h']) enter(vitals);
      }
      const percent = (value) => window.Pulse.number(value * 100, 1) + '%';

      // The first data in a region moves in; later repaints stay still. Regions
      // filled off screen enter with their page instead.
      const entered = new WeakSet();
      function enter(region) {
        if (entered.has(region)) return;
        entered.add(region);
        if (region.getClientRects().length) fx.arrive(region);
      }

      // The two views share one in-flight request. A late response from
      // Overview must never overwrite a newer Pulse reading (or vice versa).
      async function loadMetrics(names, range) {
        let metrics;
        try {
          metrics = (await window.Pulse.fetch(names, range)).metrics;
        } catch {
          // A missed reading must not leave a green lamp or yesterday's values.
          metrics = {};
        }
        for (const name of names) {
          dashboardState.metrics[name + '|' + range] = metrics[name] || { state: 'degraded', series: [] };
        }
      }

      async function loadPowerMonth() {
        try {
          dashboardState.powerMonth = await request('/api/power-month-to-date', 'GET');
        } catch {
          // An old total is not this month's figure; show it as unavailable.
          dashboardState.powerMonth = { state: 'unavailable' };
        }
      }

      // What restarted: Overview names it and Pulse lists it.
      let restartsPending = null;
      function loadRestarts() {
        restartsPending ||= request('/api/restarts', 'GET')
          .catch(() => ({ state: 'unavailable', entries: [] }))
          .then((snapshot) => { dashboardState.restarts = snapshot; })
          .finally(() => { restartsPending = null; });
        return restartsPending;
      }
      const restartNodes = () => (pulseMetric('node_role')?.series || []).map((series) => series.labels.node);
      const restartName = (entry) => window.Pulse.workloadName(entry.workload || window.Pulse.podName(entry.pod, restartNodes()), restartNodes());
      const recentRestarts = () => [...new Set((dashboardState.restarts?.entries || []).filter((entry) => entry.restarts1h > 0).map(restartName))];

      function loadVitals(force) {
        if (vitalsPending) return vitalsPending;
        if (!['overview', 'pulse'].includes(activePage) || document.hidden || (!force && Date.now() - vitalsAt < 30000)) return;
        const names = ['node_cpu', 'node_mem', 'cluster_watts', 'homelab_watts', 'restarts_1h', 'node_role', 'node_ready'];
        vitalsPending = Promise.all([loadMetrics(names, '24h'), loadPowerMonth()]).then(() => {
          vitalsAt = pulseMetric('node_ready').state === 'live' ? Date.now() : 0;
          renderVitals();
          if (hasLoadedDashboard) renderOverview();
          if (window.Pulse.last(pulseMetric('restarts_1h')?.series?.[0]) > 0) void loadRestarts().then(renderVitals);
        }).finally(() => { vitalsPending = null; });
        return vitalsPending;
      }

      function renderOverview() {
        const services = dashboardState.services || [];
        const travel = dashboardState.travel || null;
        const tuning = dashboardState.tuning || null;
        const vpn = dashboardState.vpn || null;
        const activeExposures = services.filter((svc) => svc.enabled && !isAgent(svc)).length;
        const fetchState = tuning && tuning.fetch ? tuning.fetch.state : 'degraded';
        const fetchDetail = tuning && tuning.fetch ? tuning.fetch.detail : 'resource-advisor unavailable';
        const desiredMode = vpn && vpn.desiredMode ? vpn.desiredMode : 'unknown';
        const runningMode = vpn && vpn.effectiveMode ? vpn.effectiveMode : 'unknown';
        const travelState = travel && travel.summary ? travel.summary.state : 'unknown';
        const travelHeadline = travel && travel.summary ? travel.summary.headline : 'travel snapshot unavailable';

        const { nodeCount, nodeTone, incomplete } = overviewNodes();
        const travelChipTone = travelState === 'ready' ? 'status' : travelTone(travelState) === 'danger' ? 'danger' : 'warning';
        // A check appears only when it says more than "fine".
        function chip(label, value, href, tone, detail, external) {
          if (tone === 'status' && /^(ready|live)$/.test(value)) return '';
          return '<a class="chip" href="' + escapeHtml(href) + '"' + (external ? ' target="_blank" rel="noreferrer"' : '') + ' data-tone="' + tone + '" title="' + attrText(detail) + '">' + label +
            ' <strong>' + escapeHtml(value) + '</strong></a>';
        }
        // Cloudflare caps records per zone; amber from 80% of the quota, red from 95%.
        const dns = dashboardState.dns && dashboardState.dns.state !== 'unconfigured' ? dashboardState.dns : null;
        const dnsKnown = Boolean(dns && Number.isInteger(dns.records));
        const dnsShare = dnsKnown && dns.quota ? dns.records / dns.quota : 0;
        const dnsTone = dnsShare >= 0.95 ? 'danger' : !dnsKnown || dns.state === 'stale' || dnsShare >= 0.8 ? 'warning' : 'status';
        const dnsDetail = !dns ? '' : dnsKnown
          ? dns.zone + ' · ' + dns.records + ' of ' + (dns.quota || '?') + ' Cloudflare DNS records' + (dns.state === 'stale' ? ' · last refresh failed: ' + dns.detail : '')
          : 'DNS record usage unavailable: ' + (dns.detail || 'unknown');
        const checks = document.getElementById('overviewPosture');
        paintLinks(checks,
          chip('Nodes', nodeCount, '#pulse', nodeTone, incomplete ? 'Missing machine data' : 'Kubernetes nodes ready') +
          chip('Travel', travelState, '#travel', travelChipTone, travelHeadline) +
          chip('Route', { direct: 'Direct', vpn: 'VPN' }[runningMode] || runningMode, '#transmission', runningMode === 'unknown' ? 'warning' : 'status', 'Transmission · desired ' + desiredMode) +
          chip('Advisor', fetchState === 'live' ? 'live' : 'offline', '#tuning', fetchState === 'live' ? 'status' : 'warning', fetchDetail) +
          (dns ? chip('DNS', dnsKnown ? (dns.state === 'stale' ? 'stale' : dns.records + (dns.quota ? '/' + dns.quota : '')) : 'offline', dns.dashboardUrl || '#overview', dnsTone, dnsDetail, Boolean(dns.dashboardUrl)) : ''));

        // The headline counts states that need a look; the chips say which.
        const attention = checks.querySelectorAll('[data-tone="warning"], [data-tone="danger"]').length;
        const waiting = !pulseMetric('node_ready');
        const offline = loadStateEl.classList.contains('is-error');
        const tone = offline ? 'warning' : waiting ? 'neutral' : checks.querySelector('[data-tone="danger"]') ? 'danger' : attention ? 'warning' : 'status';
        setHeadline(offline ? 'Offline' : waiting ? 'Checking' : attention ? attention + ' to check' : 'All clear', tone);
        renderOverviewDigest(services);
        enter(overviewDigestEl);
        setNavCount('exposure', activeExposures);
        setNavHealth(tone);
        exposureMetaEl.textContent = activeExposures ? activeExposures + ' public' : 'All private';
        emergencyBtn.hidden = !activeExposures;
      }

      const CLOCK_ZONE = 'Asia/Singapore';

      // What is wrong or unusual about a job, or nothing. Its runs are cleaned up
      // after a while, so a start with no success after it also reads as failed.
      function jobState(job) {
        const status = job.status || {};
        const latest = (job.recentRuns || [])[0];
        if (!job.found) return 'missing';
        if (Number(status.activeCount) || latest && latest.status === 'running') return 'running';
        if (status.suspend) return 'suspended';
        const started = Date.parse(status.lastScheduleTime || '');
        const lost = started && !(Date.parse(status.lastSuccessfulTime || '') >= started);
        return (latest ? latest.status === 'failed' : lost) ? 'failed' : '';
      }

      function fmtSpan(seconds) {
        if (!Number.isFinite(seconds)) return '';
        return seconds < 60 ? Math.round(seconds) + 's' : seconds < 3600 ? Math.floor(seconds / 60) + 'm ' + Math.round(seconds % 60) + 's' : Math.floor(seconds / 3600) + 'h ' + Math.round(seconds % 3600 / 60) + 'm';
      }

      // "11:45" today, "Mon 04:40" this week, "21 Nov" before that, by the dial's clock.
      const runTime = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const runDay = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, weekday: 'short' });
      const runDate = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, day: 'numeric', month: 'short' });
      function fmtRun(value) {
        const at = Date.parse(value || '');
        if (!Number.isFinite(at)) return '';
        if (runDate.format(at) === runDate.format(Date.now())) return runTime.format(at);
        return Date.now() - at < 6 * 86400000 ? runDay.format(at) + ' ' + runTime.format(at) : runDate.format(at);
      }

      // The one fact beside a job: its trouble if it has any, else when it runs next.
      function jobOutlook(job, now) {
        const state = jobState(job);
        const status = job.status || {};
        if (state === 'failed') return 'Failed ' + fmtAgo((job.recentRuns || [])[0]?.startedAt || status.lastScheduleTime);
        if (state) return state[0].toUpperCase() + state.slice(1);
        const next = window.Looks.cronNext(status.schedule, status.timeZone, now);
        if (next === null) return '';
        const minutes = Math.ceil((next - now) / 60000);
        return 'in ' + (minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.round(minutes / 60) + 'h' : Math.round(minutes / 1440) + 'd');
      }

      // The dial follows the clock: the hand every minute, the marks as the day
      // ahead changes, and the countdowns with them.
      let dialMarkup = '';
      let openedJob = '';
      function paintDial() {
        const now = Math.floor(Date.now() / 60000) * 60000;
        const items = (dashboardState.jobs && dashboardState.jobs.items) || [];
        jobsDialEl.parentElement.style.setProperty('--now', window.Looks.turnOf(now, CLOCK_ZONE).toFixed(5));
        const markup = window.Looks.dial(items.map((job) => ({ id: job.id, schedule: job.status?.schedule, timeZone: job.status?.timeZone, suspended: Boolean(job.status?.suspend) || !job.found, state: jobState(job) })), { now, timeZone: CLOCK_ZONE });
        if (markup !== dialMarkup) {
          jobsDialEl.innerHTML = dialMarkup = markup;
          lightRing();
        }
        for (const job of items) {
          const outlook = jobsListEl.querySelector('[data-job-outlook="' + CSS.escape(job.id) + '"]');
          if (outlook) outlook.textContent = jobOutlook(job, now);
        }
      }

      // Pointing at a job, or opening it, lifts its ring out of the others.
      function lightRing(id) {
        const lit = id || openedJob;
        jobsDialEl.classList.toggle('has-lit', Boolean(lit));
        for (const node of document.querySelectorAll('#jobsDial [data-ring], #jobsList [data-job-card]')) node.classList.toggle('is-lit', Boolean(lit) && (node.dataset.ring || node.dataset.jobCard) === lit);
      }

      let jobsTimer = 0;
      function renderJobs(payload) {
        const data = payload || {};
        const now = Date.now();
        const span = now + 28 * 86400000;
        const busy = (job) => window.Looks.cronRuns(job.status?.schedule, job.status?.timeZone, now, span).length;
        // The busiest job has the outer ring and the first row.
        const items = (Array.isArray(data.items) ? data.items : []).map((job) => ({ job, often: busy(job) })).sort((a, b) => b.often - a.often).map(({ job }) => job);
        const first = !dashboardState.jobs;
        dashboardState.jobs = { ...data, items };
        const count = (state) => items.filter((job) => jobState(job) === state).length;
        jobsSummaryEl.innerHTML = '<span>' + items.length + (items.length === 1 ? ' job' : ' jobs') + '</span>' +
          ['failed', 'running', 'suspended', 'missing'].map((state) => count(state) ? '<span data-state="' + state + '">' + count(state) + ' ' + state + '</span>' : '').join('');

        // A refresh after Save or Run must not fold the row being worked on.
        const openJobs = new Set(Array.from(jobsListEl.querySelectorAll('.job-details[open]'), (node) => node.closest('[data-job-card]')?.dataset.jobCard));
        jobsListEl.innerHTML = items.map((job, index) => {
          const status = job.status || {};
          const runs = Array.isArray(job.recentRuns) ? job.recentRuns : [];
          const id = escapeHtml(job.id);
          const title = escapeHtml(job.title || job.id);
          const run = (state, at, seconds, log, name) => '<li data-status="' + escapeHtml(state) + '"' + (name ? ' title="' + attrText(name) + '"' : '') + '>' +
            '<time>' + escapeHtml(fmtRun(at)) + '</time><span>' + (state === 'succeeded' ? '' : escapeHtml(state[0].toUpperCase() + state.slice(1)) + ' ') + fmtSpan(seconds) + '</span>' +
            (log ? '<button type="button" data-job-log="' + id + '" data-job-run="' + escapeHtml(log) + '">Log</button>' : '') + '</li>';
          const history = runs.length
            ? runs.map((entry) => run(String(entry.status || 'unknown'), entry.startedAt, entry.durationSeconds ?? NaN, entry.name, entry.name)).join('')
            : status.lastScheduleTime ? run(jobState(job) === 'failed' ? 'failed' : 'succeeded', status.lastScheduleTime, jobState(job) === 'failed' ? NaN : (Date.parse(status.lastSuccessfulTime) - Date.parse(status.lastScheduleTime)) / 1000) : '';
          return (
            '<article class="job-card" data-job-card="' + id + '" data-state="' + jobState(job) + '" style="--i:' + index + '">' +
              '<details class="job-details"' + (openJobs.has(job.id) ? ' open' : '') + '><summary>' +
                '<span class="job-ring" aria-hidden="true">' + (index + 1) + '</span><h2>' + title + '</h2>' +
                '<span class="job-outlook" data-job-outlook="' + id + '"></span>' +
                '<span class="job-when" title="' + attrText([status.schedule, status.timeZone].filter(Boolean).join(' ')) + '">' + escapeHtml(window.Looks.cronWords(status.schedule)) + '</span></summary>' +
                '<div class="job-panel">' +
                  (job.description ? '<p>' + escapeHtml(job.description) + '</p>' : '') +
                  (history ? '<ol class="job-runs">' + history + '</ol>' : '') +
                  '<pre data-job-log-output="' + id + '" tabindex="0">' + escapeHtml((runs[0] && runs[0].logs || '').trim()) + '</pre>' +
                  (job.found ? '<div class="job-config">' +
                    '<label>Cron<input class="job-input" data-job-schedule="' + id + '" type="text" autocomplete="off" spellcheck="false" value="' + escapeHtml(status.schedule || '') + '" /></label>' +
                    '<label>Zone<input class="job-input" data-job-timezone="' + id + '" type="text" autocomplete="off" spellcheck="false" value="' + escapeHtml(status.timeZone || '') + '" /></label>' +
                    '<label class="check-chip"><input data-job-suspend="' + id + '" type="checkbox"' + (status.suspend ? ' checked' : '') + ' /><span>Suspend</span></label>' +
                    '<button type="button" data-job-save="' + id + '">Save</button>' +
                  '</div>' : '') +
                  '<small>' + escapeHtml(job.namespace || '') + '/' + escapeHtml(job.cronJob || '') + '</small>' +
                '</div>' +
              '</details>' +
              (job.found ? '<button type="button" data-job-run="' + id + '" aria-label="Run ' + attrText(job.title || job.id) + '">Run</button>' : '') +
            '</article>'
          );
        }).join('') || '<p class="empty-state">No jobs</p>';
        paintDial();
        if (first) fx.arrive(jobsDialEl);

        // While a job runs, look again until it is done, unless a row is in use.
        clearTimeout(jobsTimer);
        if (count('running')) jobsTimer = setTimeout(() => {
          if (activePage === 'jobs' && !document.hidden && !jobsListEl.contains(document.activeElement)) void loadJobs();
        }, 6000);
      }

      async function loadJobs(options) {
        const force = Boolean(options && options.force);
        if (force) setBtnLoading(jobsRefreshBtn, true);
        try {
          renderJobs(await request('/api/jobs', 'GET'));
        } catch (err) {
          if (!dashboardState.jobs) {
            jobsSummaryEl.textContent = 'Unavailable';
            jobsListEl.innerHTML = '';
          }
          setJobsMsg(err.message, true);
        } finally {
          if (force) setBtnLoading(jobsRefreshBtn, false);
        }
      }

      function conditionLabel(condition) {
        if (!condition) return 'unknown';
        if (condition.status === 'True') return 'ready';
        if (condition.status === 'False') return condition.reason || 'not ready';
        return condition.reason || 'unknown';
      }

      function shortHash(value) {
        const text = String(value || '');
        if (!text || text === 'n/a') return 'n/a';
        const hashTag = text.match(/^(.*?)([a-f0-9]{12,64})$/i);
        if (hashTag) return hashTag[1] + hashTag[2].slice(0, 7);
        return text.length <= 26 ? text : text.slice(0, 25) + '…';
      }

      const siteAddress = (item) => item.url ? item.url.replace(/^https?:\/\/|\/+$/g, '') : '';

      // One part of an address names the site: its path, else its subdomain,
      // else the domain itself. That part goes on the sign.
      function siteName(item) {
        if (!item.url) return item.title || item.id;
        const { host, pathname } = new URL(item.url);
        const labels = host.split('.');
        return pathname.replace(/^\/+|\/+$/g, '') || (labels.length > 2 ? labels.slice(0, -2).join('.') : host);
      }

      // Promoted tags read <build time in epoch seconds>-<commit>.
      function imageBuild(tag) {
        const match = String(tag || '').match(/^(\d{10})-([a-f0-9]{7,64})$/i);
        return match
          ? { id: match[2].slice(0, 7), builtAt: new Date(Number(match[1]) * 1000) }
          : { id: shortHash(tag), builtAt: null };
      }

      function buildMarkup(item) {
        const current = imageBuild(item.currentTag);
        const waiting = siteIsWaiting(item) ? imageBuild(item.latestTag) : null;
        const detail = (current.builtAt ? 'Built ' + fmtDateTime(current.builtAt) + '\n' : '') + (item.currentTag || 'No image') + (waiting ? '\nNext ' + item.latestTag : '');
        return '<p class="deploy-build" title="' + attrText(detail) + '">' + escapeHtml(current.id) +
          (waiting ? '<span class="deploy-next"> <span aria-hidden="true">→</span><span class="sr-only">, next</span> ' + escapeHtml(waiting.id) + '</span>'
            : current.builtAt ? ' / ' + escapeHtml(fmtAgo(current.builtAt).replace(' ago', '')) : '') + '</p>';
      }

      // The sign hangs eight names over seven rows and leaves the other cells
      // blank: [row, column, set to the right]. The newest build is in coral, and
      // a site that is not ready has its light out.
      const SIGN_SLOTS = [[0, 0], [1, 1], [2, 0], [2, 1, true], [4, 0], [4, 1], [5, 1, true], [6, 0]];
      function signMarkup(items) {
        const slot = (index) => {
          const [row, column, right] = SIGN_SLOTS[index % SIGN_SLOTS.length];
          return { cell: (row + 7 * Math.floor(index / SIGN_SLOTS.length)) * 2 + column, right };
        };
        const cells = new Array(items.length ? 2 * Math.ceil((slot(items.length - 1).cell + 1) / 2) : 14).fill('<span class="sign-cell"></span>');
        const built = items.map((item) => Number(imageBuild(item.currentTag).builtAt) || 0);
        const newest = built.indexOf(Math.max(1, ...built));
        items.forEach((item, index) => {
          const { cell, right } = slot(index);
          const out = !item.ready || item.errors?.length;
          const classes = 'sign-cell' + (right ? ' is-right' : '') + (out ? ' is-out' : index === newest ? ' is-new' : '');
          const name = '<b>' + escapeHtml(siteName(item)) + '</b>' + (out ? '<span class="sr-only"> not ready</span>' : '');
          cells[cell] = item.url
            ? '<a class="' + classes + '" data-sign-site="' + attrText(item.id) + '" href="' + attrText(item.url) + '" target="_blank" rel="noreferrer" title="' + attrText(siteAddress(item)) + '">' + name + '</a>'
            : '<span class="' + classes + '" data-sign-site="' + attrText(item.id) + '">' + name + '</span>';
        });
        return cells.join('');
      }

      function renderSign(items) {
        siteDeploySignEl.style.setProperty('--longest', Math.max(10, ...items.map((item) => siteName(item).length)));
        paintLinks(siteDeploySignEl, signMarkup(items));
      }

      function siteIsWaiting(item) {
        return Boolean(item.currentTag && item.latestTag && item.latestTag !== item.currentTag);
      }

      function siteProgress(condition) {
        return condition?.status !== 'True' && ['DependencyNotReady', 'Progressing'].includes(condition?.reason);
      }

      function rolloutLabel(item) {
        if (siteProgress(item.kustomizationReady)) return 'Waiting for Flux…';
        if (siteProgress(item.helmReleaseReady)) return 'Rolling out…';
        return '';
      }

      function siteIssues(item) {
        const states = item.ready ? [] : [['Flux', item.kustomizationReady], ['Helm', item.helmReleaseReady]]
          .filter(([, condition]) => condition?.status !== 'True' && !siteProgress(condition))
          .map(([name, condition]) => name + ' ' + conditionLabel(condition));
        return states.concat(item.errors || []).join(' · ');
      }

      // A handled annotation can mean Flux has queued a dependency retry.
      // Follow the selected image with one read timer shared across all cards.
      let siteRefreshTimer;
      let siteRead = 0;
      function followSiteDeployment(item, requested) {
        const label = rolloutLabel(item);
        if (!label && !(requested && siteIsWaiting(item))) return;
        if (siteIssues(item)) return;
        siteDeployOperations.set(item.id, {
          pending: true, target: requested ? item.latestTag : null, until: Date.now() + 300000,
          label: label || 'Waiting for Flux…',
        });
      }

      function updateSiteRollouts(items) {
        window.clearTimeout(siteRefreshTimer);
        // Opening the page mid-reconcile should also follow Flux to readiness.
        for (const item of items) {
          const previous = siteDeployOperations.get(item.id);
          if (!previous?.pending && !previous?.error && (!previous?.until || previous.complete)) {
            followSiteDeployment(item, false);
          }
        }
        let watching = false;
        for (const [id, operation] of siteDeployOperations) {
          if (!operation.until) continue;
          const item = items.find((entry) => entry.id === id);
          if (!item || siteIssues(item)) {
            siteDeployOperations.delete(id);
          } else if (item.ready && (!operation.target || item.currentTag === operation.target)) {
            if (!operation.target) siteDeployOperations.delete(id);
            else {
              operation.pending = false;
              operation.complete = true;
              operation.label = 'Ready';
            }
          } else if (operation.complete) {
            siteDeployOperations.delete(id);
          } else if (Date.now() >= operation.until) {
            operation.pending = false;
            operation.label = 'Still waiting · Refresh to check';
          } else {
            operation.pending = true;
            operation.label = rolloutLabel(item) || 'Waiting for Flux…';
            watching = true;
          }
        }
        if (watching) {
          siteRefreshTimer = window.setTimeout(() => {
            if (activePage === 'deploy' && !document.hidden) void loadSiteDeployments();
          }, 10000);
        }
      }

      function acknowledgment(steps) {
        const handled = steps.filter((step) => step.handled).length;
        return 'Requested' + (handled < steps.length ? ' · ' + handled + '/' + steps.length + ' controllers' : '');
      }

      function syncSiteDeploymentActivity() {
        const all = siteDeployOperations.get('*');
        const allPending = Boolean(all && all.pending);
        const pendingOperations = Array.from(siteDeployOperations.values()).filter((operation) => operation.pending);
        const beamOperation = allPending ? null : pendingOperations.filter((operation) => operation.beaming).at(-1);
        const anyPending = pendingOperations.length > 0;
        siteDeployAllBtn.disabled = anyPending;
        siteDeployMsgEl.classList.toggle('is-deploying', allPending);
        siteDeployMsgEl.classList.toggle('is-beaming', Boolean(allPending && all.beaming));
        siteDeployListEl.querySelectorAll('[data-site-id]').forEach((card) => {
          const operation = siteDeployOperations.get(card.dataset.siteId);
          const pending = Boolean(operation && operation.pending);
          card.classList.toggle('is-deploying', pending);
          card.classList.toggle('is-beaming', Boolean(pending && operation === beamOperation));
          const button = card.querySelector('[data-site-deploy-run]');
          button.disabled = pending || allPending;
          const progress = card.querySelector('.deploy-progress');
          progress.textContent = operation ? operation.label : '';
          progress.classList.toggle('is-error', Boolean(operation && operation.error));
        });
        siteDeploySignEl.querySelectorAll('[data-sign-site]').forEach((cell) => {
          cell.classList.toggle('is-deploying', Boolean(allPending || siteDeployOperations.get(cell.dataset.signSite)?.pending));
        });
      }

      function beginSiteDeployment(siteId) {
        const allPending = siteDeployOperations.get('*')?.pending;
        const samePending = siteDeployOperations.get(siteId)?.pending;
        const anyPending = Array.from(siteDeployOperations.values()).some((operation) => operation.pending);
        if (allPending || samePending || (siteId === '*' && anyPending)) return null;
        if (siteId === '*') siteDeployOperations.clear();
        const operation = { pending: true, beaming: false, label: 'Reconciling…' };
        // Keep insertion order aligned with request start, including retries.
        siteDeployOperations.delete(siteId);
        siteDeployOperations.set(siteId, operation);
        operation.timer = window.setTimeout(() => {
          operation.beaming = true;
          syncSiteDeploymentActivity();
        }, 3000);
        syncSiteDeploymentActivity();
        return operation;
      }

      function finishSiteDeployment(operation, error, label) {
        window.clearTimeout(operation.timer);
        operation.pending = false;
        operation.beaming = false;
        operation.error = Boolean(error);
        operation.label = label;
        syncSiteDeploymentActivity();
      }

      function renderSiteDeployments(payload) {
        const data = payload || { items: [] };
        const items = Array.isArray(data.items) ? data.items : [];
        const focusedSite = document.activeElement?.dataset.siteDeployRun;
        dashboardState.siteDeployments = data;
        updateSiteRollouts(items);
        const readyCount = items.filter((item) => item && item.ready).length;
        const errorCount = items.filter((item) => item && item.errors && item.errors.length).length;
        const waitingCount = items.filter((item) => item && siteIsWaiting(item)).length;
        siteDeploySummaryEl.title = 'Checked ' + fmtTime(data.checkedAt);
        siteDeploySummaryEl.innerHTML = '<span>' + (readyCount < items.length ? readyCount + '/' : '') + items.length + ' ready</span>' +
          (waitingCount ? '<span class="deploy-next">' + waitingCount + ' waiting</span>' : '') +
          (errorCount ? '<span class="is-error">' + errorCount + (errorCount === 1 ? ' error' : ' errors') + '</span>' : '');
        renderSign(items);

        if (!items.length) {
          siteDeployListEl.innerHTML = '<div class="empty-state">No sites.</div>';
          syncSiteDeploymentActivity();
          return;
        }
        // The sign links to each site; its card says what is running and deploys it.
        siteDeployListEl.innerHTML = items.map((item, index) => {
          const name = item.title || item.id;
          const issues = siteIssues(item);
          return (
            '<article class="deploy-row' + (siteIsWaiting(item) ? ' is-waiting' : '') + '" data-site-id="' + attrText(item.id) + '" style="--i:' + index + '">' +
              '<h3 class="deploy-site">' + escapeHtml(siteAddress(item) || name).replace('/', '/<wbr>') + '<span class="sr-only">' + (item.ready ? ' ready' : ' not ready') + '</span></h3>' +
              (issues ? '<p class="deploy-note">' + escapeHtml(issues) + '</p>' : '') +
              '<p class="deploy-note deploy-progress" role="status" aria-live="polite"></p>' +
              buildMarkup(item) +
              '<button type="button" data-site-deploy-run="' + attrText(item.id) + '" aria-label="Deploy ' + attrText(name) + '">Deploy</button>' +
            '</article>'
          );
        }).join('');
        syncSiteDeploymentActivity();
        if (focusedSite) {
          siteDeployListEl.querySelector('[data-site-deploy-run="' + CSS.escape(focusedSite) + '"]:not(:disabled)')?.focus({ preventScroll: true });
        }
      }

      async function loadSiteDeployments(options) {
        const force = Boolean(options && options.force);
        const read = ++siteRead;
        window.clearTimeout(siteRefreshTimer);
        const hasPendingOperation = () => Array.from(siteDeployOperations.values()).some((operation) => operation.pending);
        if (force) {
          setBtnLoading(siteDeployRefreshBtn, true);
          if (!hasPendingOperation()) setSiteDeployMsg('');
        }
        try {
          const payload = await request('/api/site-deployments', 'GET');
          if (read !== siteRead) return;
          renderSiteDeployments(payload);
          if (force && !hasPendingOperation()) setSiteDeployMsg('');
        } catch (err) {
          if (read !== siteRead) return;
          siteDeploySummaryEl.textContent = 'Unavailable';
          for (const operation of siteDeployOperations.values()) {
            if (operation.until && operation.pending) finishSiteDeployment(operation, false, 'Status unavailable · Refresh to check');
          }
          // Keep existing controls and any in-flight operation visible on a failed refresh.
          if (!dashboardState.siteDeployments) siteDeployListEl.innerHTML = '';
          if (!hasPendingOperation()) setSiteDeployMsg(err.message, true);
        } finally {
          if (force) setBtnLoading(siteDeployRefreshBtn, false);
        }
      }

      async function runSiteDeployment(siteId, button) {
        const restoreFocus = document.activeElement === button;
        const operation = beginSiteDeployment(siteId);
        if (!operation) return;
        setSiteDeployMsg('');
        try {
          const payload = await request('/api/site-deployments/' + encodeURIComponent(siteId) + '/run', 'POST', {});
          finishSiteDeployment(operation, false, acknowledgment(payload.steps || []));
          if (payload.deployment) followSiteDeployment(payload.deployment, true);
          syncSiteDeploymentActivity();
          await loadSiteDeployments();
        } catch (err) {
          finishSiteDeployment(operation, true, 'Failed · ' + err.message);
        } finally {
          if (restoreFocus && activePage === 'deploy' && document.activeElement === document.body) {
            siteDeployListEl.querySelector('[data-site-deploy-run="' + CSS.escape(siteId) + '"]:not(:disabled)')?.focus({ preventScroll: true });
          }
        }
      }

      async function runAllSiteDeployments(button) {
        const operation = beginSiteDeployment('*');
        if (!operation) return;
        setSiteDeployMsg('Reconciling all…');
        try {
          const payload = await request('/api/site-deployments/run', 'POST', {});
          finishSiteDeployment(operation, false);
          for (const item of payload.items || []) followSiteDeployment(item, true);
          syncSiteDeploymentActivity();
          setSiteDeployMsg(acknowledgment((payload.results || []).flatMap((result) => result.steps || [])));
          await loadSiteDeployments();
        } catch (err) {
          finishSiteDeployment(operation, true);
          setSiteDeployMsg('Failed · ' + err.message, true);
        }
      }

      async function saveJobConfig(jobId, button) {
        const scheduleEl = jobsListEl.querySelector('[data-job-schedule="' + CSS.escape(jobId) + '"]');
        const timeZoneEl = jobsListEl.querySelector('[data-job-timezone="' + CSS.escape(jobId) + '"]');
        const suspendEl = jobsListEl.querySelector('[data-job-suspend="' + CSS.escape(jobId) + '"]');
        setBtnLoading(button, true);
        setJobsMsg('Saving ' + jobId + '…');
        try {
          const payload = await request('/api/jobs/' + encodeURIComponent(jobId), 'PATCH', {
            schedule: scheduleEl ? scheduleEl.value : undefined,
            timeZone: timeZoneEl ? timeZoneEl.value : undefined,
            suspend: suspendEl ? suspendEl.checked : false,
          });
          setJobsMsg(payload.gitops && payload.gitops.changed ? 'Saved ' + jobId + '.' : 'No change.');
          await loadJobs();
        } catch (err) {
          setJobsMsg(err.message, true);
        } finally {
          setBtnLoading(button, false);
        }
      }

      async function runJobNow(jobId, button) {
        if (!confirm('Run ' + jobId + ' now?')) return;
        setBtnLoading(button, true);
        setJobsMsg('Starting ' + jobId + '…');
        try {
          const payload = await request('/api/jobs/' + encodeURIComponent(jobId) + '/run', 'POST', {});
          setJobsMsg('Started ' + (payload.jobName || jobId) + '.');
          await loadJobs();
        } catch (err) {
          setJobsMsg(err.message, true);
        } finally {
          setBtnLoading(button, false);
        }
      }

      async function loadJobLogs(jobId, jobName, button) {
        const output = jobsListEl.querySelector('[data-job-log-output="' + CSS.escape(jobId) + '"]');
        setBtnLoading(button, true);
        if (output) output.textContent = 'Loading…';
        try {
          const payload = await request('/api/jobs/' + encodeURIComponent(jobId) + '/runs/' + encodeURIComponent(jobName) + '/logs', 'GET');
          if (output) output.textContent = payload.logs || 'No logs.';
          output?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
        } catch (err) {
          if (output) output.textContent = err.message;
          setJobsMsg(err.message, true);
        } finally {
          setBtnLoading(button, false);
        }
      }

      // The way home as an overhead sign: four plates, and a plate that fails turns
      // red and says why. The gates below it are drawn by looks.js.
      let travelDrawn = false;
      function renderTravel(travel) {
        const { summary = {}, connector = {}, privateAccess = {}, exitNode = {}, transmission = {}, exposures = {}, bundles = [] } = travel || {};
        const plate = (id, value, label, closed) => {
          const node = document.getElementById(id);
          if (value !== null) fx.swapText(node.querySelector('a') || node.querySelector('b'), value);
          node.querySelector('span').textContent = label;
          node.toggleAttribute('data-closed', Boolean(closed));
        };
        document.getElementById('travelSummary').textContent = travel ? travelStateLabel(summary.state) : 'unavailable';

        const targets = bundles.flatMap((bundle) => bundle.targets || []);
        const down = targets.filter((target) => target.state !== 'ready').length;
        const missing = (connector.missingRoutes || []).length;
        const path = !travel ? 'Unavailable' : connector.state === 'blocked' ? 'Closed' : down ? targets.length - down + ' of ' + targets.length : { ready: 'Open', degraded: 'Limited' }[privateAccess.state] || 'Unknown';
        plate('travelPath', path, 'Private path' + (missing ? ', ' + missing + (missing === 1 ? ' route' : ' routes') + ' missing' : ''), path !== 'Open');
        document.getElementById('travelPath').title = travel ? (connector.advertisedRoutes || []).length + ' routes through ' + (connector.name || 'no connector') : '';
        plate('travelExit', !travel ? '' : { ready: 'On', degraded: 'Off', blocked: 'Down' }[exitNode.state] || 'Unknown', 'Exit node', travel && exitNode.state !== 'ready');

        const mode = transmission.desiredMode;
        const switching = transmission.rolloutPending || mode !== transmission.effectiveMode;
        const unready = mode === 'vpn' && transmission.placeholderConfig;
        plate('travelRoute', null, 'Transmission' + (!travel ? '' : unready ? ', not configured' : switching ? ', switching' : ''), unready);
        for (const [button, value] of [[travelDirectBtn, 'direct'], [travelVpnBtn, 'vpn']]) {
          button.setAttribute('aria-pressed', String(mode === value));
          button.disabled = !travel || mutationInFlight > 0 || mode === value;
        }

        const services = dashboardState.services || [];
        const open = services.length ? services.filter((svc) => svc.enabled && !isAgent(svc)).length : Number(exposures.activeCount || 0);
        plate('travelOpen', travel || services.length ? String(open) : '', 'Public');
        travelDisableSharesBtn.hidden = !open;
        travelDisableSharesBtn.disabled = mutationInFlight > 0;

        paintLinks(travelBundlesEl, window.Looks.gates(travel ? bundles : null));
        if (travel && !travelDrawn && activePage === 'travel') fx.arrive(travelEl);
        travelDrawn ||= Boolean(travel);
      }

      // The word that is lit is the route asked for; until it is the one in use,
      // the note says so.
      function renderTransmissionVpn(status) {
        transmissionVpnState = status || null;
        const desired = status ? status.desiredMode || 'direct' : '';
        const steady = status && desired === (status.effectiveMode || 'pending') && !status.rolloutPending;
        vpnSwitch.disabled = !status || mutationInFlight > 0;
        vpnSwitch.setAttribute('aria-checked', String(desired === 'vpn'));
        transmissionPanelEl.title = status ? (status.provider || 'custom') + ', ' + (status.vpnType || 'wireguard') : '';
        fx.swapText(vpnMetaEl, !status ? 'Unavailable' : !steady ? 'Switching' : status.placeholderConfig ? 'VPN not configured' : '');
        if (status && dashboardState.travel && dashboardState.travel.transmission) {
          dashboardState.travel.transmission = { ...dashboardState.travel.transmission, ...status };
          renderTravel(dashboardState.travel);
        }
      }

      const tuningEl = document.getElementById('tuning');
      let tuningDrawn = false;
      function renderPlanner(tuning) {
        tuningView.render(tuning);
        if (tuning && !tuningDrawn && activePage === 'tuning') fx.arrive(tuningEl);
        tuningDrawn ||= Boolean(tuning);
      }
      const [sightX, sightY] = tuningEl.querySelectorAll('.tn-cross i');
      tuningEl.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return;
        const sheet = tuningEl.getBoundingClientRect();
        sightX.style.translate = event.clientX - sheet.left + 'px 0';
        sightY.style.translate = '0 ' + (event.clientY - sheet.top) + 'px';
        sightX.parentElement.classList.add('is-on');
      });
      tuningEl.addEventListener('pointerleave', () => sightX.parentElement.classList.remove('is-on'));

      // Agent hosts are standing endpoints for machine clients, not temporary
      // shares: they live in their own block and stay out of share counts.
      function isAgent(service) {
        return Boolean(service) && service.kind === 'agent';
      }

      // One step of the ruler each, in the order `reach` in looks.js reads them.
      const SHARE_HOURS = [0.25, 0.5, 1, 2, 6, 12, 24, null];
      const ACCESS_CHOICES = [['none', 'Anyone with link'], ['cloudflare-access', 'Cloudflare login']];
      // The share being set up, kept across re-renders: { id, hours, authMode }.
      let shareDraft = null;
      // The one row whose panel is open.
      let openShareId = null;

      function fmtShareHours(hours) {
        if (hours === null) return 'never';
        return hours < 1 ? Math.round(hours * 60) + 'm' : hours + 'h';
      }

      function accessLabel(mode) {
        return mode === 'cloudflare-access' ? 'login' : 'anyone';
      }

      const auditDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const untilFormatter = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
      const untilDayFormatter = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

      function fmtUntil(value) {
        const date = validDate(value);
        if (!date) return '';
        const today = date.toDateString() === new Date().toDateString();
        return (today ? untilFormatter : untilDayFormatter).format(date);
      }

      function serviceById(id) {
        return (dashboardState.services || []).find((service) => service.id === id) || null;
      }

      function shareRow(id) {
        return Array.from(rowsEl.children).find((row) => row.dataset.serviceId === id) || null;
      }

      // Every exposure action reports through one toast: busy while the
      // request runs, then the outcome at the moment the page shows it.
      const MIN_BUSY_MS = 450;

      function shareTerms(service) {
        const expiry = service.expiresAt ? fmtExpiry(service.expiresAt, true).text : 'no expiry';
        return expiry + ' · ' + accessLabel(service.authMode);
      }

      function namesOf(services) {
        const names = services.map((service) => service.name || service.id);
        return names.length > 3 ? names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more' : names.join(', ');
      }

      // Snapshots returned by the API update the page at once; the rest of
      // the dashboard refreshes in the background.
      function applyServiceSnapshots(result) {
        const snapshots = (result && (result.services || (result.service ? [result.service] : []))) || [];
        const byId = new Map(snapshots.filter((service) => service && service.id).map((service) => [service.id, service]));
        if (!byId.size) return;
        dashboardState.services = (dashboardState.services || []).map((service) => byId.get(service.id) || service);
        renderRows(dashboardState.services);
        renderOverview();
      }

      async function runExposure(task) {
        const { btn, busy, request, done, fail } = task;
        const started = Date.now();
        window.Fx.toast('shares', busy.text, { tone: 'busy', detail: busy.detail });
        try {
          mutationInFlight += 1;
          if (btn) setBtnLoading(btn, true);
          const result = await request();
          await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_BUSY_MS - (Date.now() - started))));
          applyServiceSnapshots(result);
          const outcome = done(result || {});
          window.Fx.toast('shares', outcome.text, { tone: outcome.tone || 'done', detail: outcome.detail, action: outcome.action });
          void loadDashboard({ silent: true });
          return result || {};
        } catch (err) {
          window.Fx.toast('shares', fail, {
            tone: 'danger',
            detail: err.message,
            action: { label: 'Retry', run: () => runExposure({ ...task, btn: null }) },
          });
          return null;
        } finally {
          mutationInFlight = Math.max(0, mutationInFlight - 1);
          if (btn) setBtnLoading(btn, false);
        }
      }

      async function copyShareLink(service) {
        try {
          await navigator.clipboard.writeText(service.publicUrl);
          window.Fx.toast('shares', 'Link copied', { detail: service.publicUrl });
        } catch {
          window.Fx.toast('shares', 'Clipboard blocked', { tone: 'danger', detail: service.publicUrl });
        }
      }

      function shareOpened(label, service) {
        return { text: label + ' is public', detail: shareTerms(service), action: { label: 'Copy link', run: () => copyShareLink(service) } };
      }

      // Undo puts back whatever time was left, rounded up to the API's
      // 15-minute steps; more than a day left cannot be expressed.
      function remainingTerms(previous) {
        if (!previous.expiresAt) return { hours: null };
        const left = (Date.parse(previous.expiresAt) - Date.now()) / 3600000;
        if (!(left > 0) || left > 24) return null;
        return { hours: Math.min(24, Math.max(0.25, Math.ceil(left * 4) / 4)) };
      }

      function reopenShare(previous) {
        const label = previous.name || previous.id;
        const terms = remainingTerms(previous) || { hours: 24 };
        return runExposure({
          busy: { text: 'Reopening ' + label + '…', detail: previous.publicHost },
          request: () => exposureClient.enable(previous.id, { ...terms, authMode: previous.authMode === 'cloudflare-access' ? 'cloudflare-access' : 'none' }),
          done: ({ service }) => shareOpened(label, service || previous),
          fail: 'Couldn\'t reopen ' + label,
        });
      }

      function stopShare(id, btn) {
        const svc = serviceById(id);
        if (!svc || mutationInFlight > 0) return null;
        const label = svc.name || svc.id;
        if (openShareId === id) closeSharePanel();
        return runExposure({
          btn,
          busy: { text: 'Closing ' + label + '…', detail: svc.publicHost },
          request: () => exposureClient.disable(id),
          done: () => ({ text: label + ' is private', detail: svc.publicHost, action: { label: 'Undo', run: () => reopenShare(svc) } }),
          fail: 'Couldn\'t close ' + label,
        });
      }

      // Edits a live share in place: a fresh expiry or new access. The server
      // refuses a share that has closed meanwhile.
      async function editShare(id, change, btn) {
        const svc = serviceById(id);
        if (!svc || !svc.enabled || mutationInFlight > 0) return null;
        const label = svc.name || svc.id;
        const accessOnly = change.authMode !== undefined;
        const result = await runExposure({
          btn,
          busy: { text: (accessOnly ? 'Changing access to ' : 'Changing expiry of ') + label + '…', detail: svc.publicHost },
          request: () => exposureClient.update(id, change),
          done: ({ service }) => {
            const next = service || svc;
            const text = accessOnly ? (next.authMode === 'cloudflare-access' ? label + ' needs a login' : label + ' is open to anyone')
              : next.expiresAt ? label + ' expiry changed' : label + ' has no expiry';
            const undo = accessOnly ? { authMode: svc.authMode === 'cloudflare-access' ? 'cloudflare-access' : 'none' } : remainingTerms(svc);
            return { text, detail: shareTerms(next), action: undo ? { label: 'Undo', run: () => editShare(id, undo) } : undefined };
          },
          fail: 'Couldn\'t change ' + label,
        });
        // A refused edit leaves the page on the last known state.
        const row = shareRow(id);
        if (!result && row) dressStrip(row, serviceById(id));
        return result;
      }

      function panelButton(text, className, onClick, focusKey) {
        const button = document.createElement('button');
        button.type = 'button';
        if (className) button.className = className;
        button.textContent = text;
        if (focusKey) button.dataset.focusKey = focusKey;
        button.onclick = () => onClick(button);
        return button;
      }

      // One choice out of a few, as plain buttons.
      function choices(className, label, options, current, onPick, key) {
        const group = document.createElement('div');
        group.className = className;
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', label);
        options.forEach(([value, text]) => {
          const option = panelButton(text, '', () => {
            // WebKit doesn't focus tapped buttons. Keep Escape and Tab in this strip.
            option.focus({ preventScroll: true });
            if (option.getAttribute('aria-pressed') === 'true') return;
            group.querySelectorAll('button').forEach((item) => item.setAttribute('aria-pressed', String(item === option)));
            onPick(value);
          }, key + ':' + value);
          option.setAttribute('aria-pressed', String(value === current));
          group.appendChild(option);
        });
        return group;
      }

      function draftFor(svc) {
        if (!shareDraft || shareDraft.id !== svc.id) {
          const defaultHours = Number(svc.defaultExpiryHours || 1);
          shareDraft = {
            id: svc.id,
            hours: SHARE_HOURS.includes(defaultHours) ? defaultHours : 1,
            authMode: svc.authMode === 'cloudflare-access' ? 'cloudflare-access' : 'none',
          };
        }
        return shareDraft;
      }

      // Time left in as few characters as say it; the strip has the hour it ends.
      function shortLeft(expiresAt) {
        const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
        const minutes = Math.ceil(seconds / 60);
        return seconds < 60 ? seconds + 's' : minutes < 60 ? minutes + 'm' : Math.round(minutes / 60) + 'h';
      }

      // What a strip says: who may open the share, until when, and the time left. One
      // that is still being set up has the time it would be open.
      function stripTerms(svc) {
        const draft = svc.enabled ? null : draftFor(svc);
        const { authMode, hours } = draft || svc;
        const left = draft ? hours : svc.expiresAt ? (Date.parse(svc.expiresAt) - Date.now()) / 3600000 : null;
        return {
          who: accessLabel(authMode),
          says: draft ? '' : authMode === 'cloudflare-access' ? 'Login' : 'Anyone',
          until: !draft && svc.expiresAt ? 'Until ' + fmtUntil(svc.expiresAt) : '',
          time: left === null ? '' : draft ? fmtShareHours(hours) : shortLeft(svc.expiresAt),
          till: (window.Looks.reach(left) * 100).toFixed(2) + '%',
        };
      }

      // Both copies of a strip, the plain one and the lit one over it, say the same.
      function paintTerms(row, svc) {
        const terms = stripTerms(svc);
        const say = (selector, text) => row.querySelectorAll(selector).forEach((node) => { if (node.textContent !== text) node.textContent = text; });
        row.dataset.who = terms.who;
        say('.wl-who', terms.says);
        say('.wl-until', terms.until);
        spellWord(row, 'time', terms.time);
        row.style.setProperty('--till', terms.till);
      }

      // A private service: pick how long and for whom, then one button that says
      // exactly what it will do.
      function composeParts(row, svc) {
        const draft = draftFor(svc);
        const label = svc.name || svc.id;
        const go = panelButton('', 'wl-go', (button) => runExposure({
          btn: button,
          busy: { text: 'Opening ' + label + '…', detail: svc.publicHost },
          request: () => exposureClient.enable(svc.id, { hours: draft.hours, authMode: draft.authMode }),
          done: ({ service }) => {
            if (shareDraft === draft) shareDraft = null;
            return shareOpened(label, service || svc);
          },
          fail: 'Couldn\'t open ' + label,
        }), 'go');
        const show = () => {
          fx.swapText(go, draft.hours === null ? 'Share until stopped' : 'Share for ' + fmtShareHours(draft.hours));
          paintTerms(row, svc);
        };
        const pick = (change) => { Object.assign(draft, change); show(); layWall(); };
        return {
          hours: draft.hours,
          pickHours: (hours) => pick({ hours }),
          authMode: draft.authMode,
          pickAccess: (authMode) => pick({ authMode }),
          last: [panelButton('Cancel', '', () => closeSharePanel({ focus: true }), 'close'), go],
          show,
        };
      }

      // A live share: the same ruler gives it a fresh expiry, and its link is at hand.
      function manageParts(row, svc) {
        const id = svc.id;
        const open = openShareId === id;
        const link = document.createElement('a');
        link.className = 'wl-link';
        link.href = String(svc.publicUrl || '#');
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.dataset.focusKey = 'link';
        link.innerHTML = escapeHtml(svc.publicHost || '') + '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-arrow"/></svg>';
        const edit = panelButton(open ? 'Done' : 'Edit', '', () => toggleSharePanel(id), 'edit');
        edit.setAttribute('aria-hidden', 'true'); // the name is the same button
        edit.tabIndex = -1;
        const copy = panelButton('Copy link', '', () => copyShareLink(serviceById(id) || svc), 'copy');
        const stop = panelButton('Stop', '', (button) => stopShare(id, button), 'stop');
        stop.setAttribute('aria-label', 'Stop sharing ' + (svc.name || id));
        return {
          actions: [edit, copy, stop],
          hours: svc.expiresAt ? undefined : null,
          pickHours: (hours) => editShare(id, { hours }),
          authMode: svc.authMode === 'cloudflare-access' ? 'cloudflare-access' : 'none',
          pickAccess: (authMode) => editShare(id, { authMode }),
          last: [link],
        };
      }

      // A pressed button is disabled while its request runs, and a repainted strip has
      // new buttons. Both drop focus to the page, so the last control is remembered.
      let lastFocus = {};
      document.addEventListener('focusin', ({ target }) => { lastFocus = { row: target.closest('.access-row'), key: target.dataset.focusKey }; });
      function holdsFocus(row) {
        const active = document.activeElement;
        return lastFocus.row === row && (!active || active === document.body || row.contains(active));
      }

      // A public name has a strip across the page, and so has one whose terms are being
      // set: beside or below the name who may open it, then the ruler and the choices.
      // Over it lies a lit copy, cut off where the time runs out.
      function dressStrip(row, svc) {
        const live = Boolean(svc.enabled);
        const open = openShareId === svc.id;
        const morph = row.classList.contains('is-draft') && row.classList.contains('is-strip') && live;
        const word = '<i></i>' + drawnWord('name') + drawnWord('time');
        row.dataset.who = stripTerms(svc).who; // before there is anything to colour
        row.classList.remove('is-shutting');
        row.classList.toggle('is-fresh', morph || !row.classList.contains('is-strip'));
        row.classList.toggle('is-draft', !live);
        row.classList.toggle('is-live', live);
        row.classList.toggle('is-open', open);
        if (!row.classList.contains('is-strip')) {
          row.querySelectorAll('.wl-part').forEach((part) => part.remove());
          row.insertAdjacentHTML('beforeend', '<div class="wl-part wl-head"></div><div class="wl-part wl-below" id="access-panel-' + escapeHtml(svc.id) + '" role="region"></div><div class="wl-part wl-lit" aria-hidden="true" inert>' + word + '</div>');
          row.classList.add('is-strip');
          for (const kind of ['name', 'time']) row.querySelector('.wl-lit > .wl-' + kind + ' path').setAttribute('d', row.querySelector('.wl-' + kind + ' path').getAttribute('d') || '');
        }
        const focused = holdsFocus(row);
        const [head, below, former] = row.querySelectorAll('.wl-part');
        const parts = live ? manageParts(row, svc) : composeParts(row, svc);
        // Once it is public the strip fills anew, in its own colour. Where its facts get
        // a line to themselves, the ruler slides down off that line.
        const lit = morph ? former.cloneNode(true) : former;
        if (morph) former.replaceWith(lit);
        const placeHead = () => { head.hidden = !live; };
        if (morph) window.Fx.slide([below], placeHead); else placeHead();
        if (live) {
          const says = document.createElement('p');
          says.innerHTML = '<b class="wl-who"></b><span class="wl-until"></span>';
          const actions = document.createElement('div');
          actions.append(...parts.actions);
          head.replaceChildren(says, actions);
        }
        below.inert = !open;
        below.setAttribute('aria-label', (live ? 'Edit ' : 'Share ') + (svc.name || svc.id));
        if (open) {
          const choice = document.createElement('div');
          choice.className = 'wl-choice';
          const last = document.createElement('div');
          last.append(...parts.last);
          choice.append(choices('wl-access', 'Access', ACCESS_CHOICES, parts.authMode, parts.pickAccess, 'access'), last);
          below.replaceChildren(choices('wl-ruler', live ? 'Expire in' : 'Expires', SHARE_HOURS.map((hours) => [hours, fmtShareHours(hours)]), parts.hours, parts.pickHours, 'hours'), choice);
        }
        lit.querySelectorAll(':scope > :is(.wl-head, .wl-ruler)').forEach((copy) => copy.remove());
        lit.append(...[head, below.firstChild].filter((part) => part && !part.hidden).map((part) => {
          const copy = part.cloneNode(true);
          copy.classList.remove('wl-part');
          return copy;
        }));
        if (parts.show) parts.show(); else paintTerms(row, svc);
        const target = focused && (morph ? 'copy' : lastFocus.key);
        if (target) row.querySelector(':scope > .wl-part [data-focus-key="' + target + '"]')?.focus({ preventScroll: true });
      }

      // Back to a plain line. What the strip had stays until it is covered.
      function undressStrip(row) {
        if (!row.classList.contains('is-strip')) return;
        const toggle = row.querySelector('.access-toggle');
        toggle.setAttribute('aria-expanded', 'false');
        if (holdsFocus(row)) toggle.focus({ preventScroll: true });
        row.classList.remove('is-strip', 'is-open', 'is-live', 'is-fresh');
        row.classList.add('is-shutting');
        row.querySelectorAll('.wl-part').forEach((part) => { part.inert = true; part.removeAttribute('id'); });
      }

      // A line opens and closes in one movement: what stands below slides away and
      // uncovers it, or slides back over it. Nothing is set or measured on the way.
      let wallMove = 0;
      async function moveWall(change) {
        const move = wallMove += 1;
        const rows = Array.from(rowsEl.children);
        const shows = rowsEl.clientWidth && !rowsEl.classList.contains('is-unset');
        await window.Fx.slide(shows ? [rowsEl.previousElementSibling, ...rows, accessFootEl] : [], () => {
          change();
          if (!shows) return;
          // A page that has become too short for where it stood scrolls back in the same movement.
          const end = document.documentElement.scrollHeight - window.innerHeight;
          if (window.scrollY > end) window.scrollTo(0, Math.max(0, end));
        }, (row) => row.matches('.is-strip, .is-shutting'));
        await Promise.all(rows.filter((row) => row.classList.contains('is-shutting')).map(settled));
        if (move !== wallMove) return;
        for (const row of rowsEl.children) {
          if (row.classList.contains('is-shutting')) {
            row.classList.remove('is-shutting', 'is-draft');
            row.querySelectorAll('.wl-part').forEach((part) => part.remove());
            spellWord(row, 'time', '');
          } else if (row.classList.contains('is-strip') && !row.classList.contains('is-open')) {
            row.querySelectorAll('.wl-below, .wl-lit > .wl-ruler').forEach((part) => part.replaceChildren());
          }
        }
      }

      function closeSharePanel(options) {
        const id = openShareId;
        if (!id) return;
        const close = () => {
          openShareId = null;
          if (shareDraft && shareDraft.id === id) shareDraft = null;
          const row = shareRow(id);
          const svc = serviceById(id);
          if (!row || !svc) return;
          const toggle = row.querySelector('.access-toggle');
          toggle.setAttribute('aria-expanded', 'false');
          if (options && options.focus) toggle.focus({ preventScroll: true });
          if (svc.enabled) dressStrip(row, svc); else undressStrip(row);
        };
        if (options && options.next) close();
        else moveWall(() => { close(); layWall(); });
      }

      const scrollMotion = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

      // Once a node's own animations have run. The timeout steps out of the frame
      // that ends them: Safari ignores a scroll asked for inside one.
      async function settled(node) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await Promise.allSettled(node.getAnimations({ subtree: true }).map((animation) => animation.finished));
        await new Promise((resolve) => setTimeout(resolve));
      }

      function openSharePanel(id) {
        const svc = serviceById(id);
        const row = shareRow(id);
        if (!svc || !row) return;
        moveWall(() => {
          if (openShareId) closeSharePanel({ next: true });
          openShareId = id;
          const toggle = row.querySelector('.access-toggle');
          toggle.setAttribute('aria-expanded', 'true');
          toggle.focus({ preventScroll: true });
          dressStrip(row, svc);
          layWall();
          row.scrollIntoView({ block: 'nearest' });
        });
      }

      function toggleSharePanel(id) {
        if (openShareId === id) closeSharePanel({ focus: true });
        else openSharePanel(id);
      }

      function buildShareRow(svc) {
        const row = document.createElement('li');
        row.className = 'access-row';
        row.dataset.serviceId = svc.id;
        row.innerHTML = '<span class="sr-only" data-share-state></span><button class="access-toggle" type="button"></button>' + drawnWord('name') + drawnWord('time');
        const toggle = row.querySelector('.access-toggle');
        toggle.setAttribute('aria-expanded', String(openShareId === svc.id));
        toggle.setAttribute('aria-controls', 'access-panel-' + svc.id);
        toggle.onclick = () => toggleSharePanel(row.dataset.serviceId);
        row.addEventListener('keydown', (event) => {
          if (event.key !== 'Escape' || openShareId !== row.dataset.serviceId) return;
          event.stopPropagation();
          closeSharePanel({ focus: true });
        });
        return row;
      }

      // Rows are keyed by service and repainted in place, so a refresh never
      // folds a strip, steals focus or replays motion.
      function paintShareRow(row, svc) {
        const live = Boolean(svc.enabled);
        const key = [live, svc.name, svc.publicHost, svc.publicUrl, svc.authMode, svc.expiresAt, svc.openedAt].join('|');
        if (row.dataset.key === key) return;
        const label = svc.name || svc.id;
        // A share that has ended goes back to a plain line, whoever ended it.
        if (!live && row.dataset.state === 'public' && openShareId === svc.id) openShareId = null;
        row.dataset.key = key;
        row.dataset.state = live ? 'public' : 'private';
        row.title = svc.publicHost || '';
        spellWord(row, 'name', label);
        row.querySelector('[data-share-state]').textContent = row.dataset.state;
        row.querySelector('.access-toggle').setAttribute('aria-label', (live ? 'Edit ' : 'Share ') + label);
        if (live || openShareId === svc.id) dressStrip(row, svc); else undressStrip(row);
      }

      function renderRows(allServices) {
        const services = allServices.filter((svc) => !isAgent(svc));
        renderAgents(allServices);
        if (shareDraft && !services.some((svc) => svc.id === shareDraft.id && !svc.enabled)) shareDraft = null;
        if (openShareId && !services.some((svc) => svc.id === openShareId)) openShareId = null;
        const ids = new Set(services.map((svc) => svc.id));
        const existing = new Map();
        Array.from(rowsEl.children).forEach((node) => {
          if (node.dataset.serviceId && ids.has(node.dataset.serviceId)) existing.set(node.dataset.serviceId, node);
          else node.remove();
        });
        if (!services.length) { wallWord('No services'); return; }
        // Rows keep the configured order, whatever is public.
        moveWall(() => {
          services.forEach((svc, index) => {
            const row = existing.get(svc.id) || buildShareRow(svc);
            paintShareRow(row, svc);
            if (rowsEl.children[index] !== row) rowsEl.insertBefore(row, rowsEl.children[index] || null);
          });
          layWall();
        });
      }

      // One word in place of the names, and perhaps something to press.
      function wallWord(text, onClick) {
        const row = document.createElement('li');
        row.className = 'access-row';
        row.innerHTML = (onClick ? '<button class="access-toggle" type="button">' + escapeHtml(text) + '</button>' : '<span class="sr-only">' + escapeHtml(text) + '</span>') + drawnWord('name');
        if (onClick) row.firstChild.onclick = onClick;
        rowsEl.replaceChildren(row);
        spellWord(row, 'name', text);
        layWall();
      }

      // The words of the wall are drawn from their outlines, so that they open and close
      // smoothly. A strip shows each of its words twice.
      function drawnWord(kind) {
        return '<span class="wl-word wl-' + kind + '" aria-hidden="true"><svg><path/></svg></span>';
      }
      const wallType = window.Fx.follow((word, [setting, size, out]) => {
        const kind = word.classList.contains('wl-time') ? 'time' : 'name';
        const path = window.Looks.word(word.dataset.drawn || '', setting, size, out, wallPlan?.edge);
        word.parentNode?.querySelectorAll('.wl-' + kind + ' path').forEach((node) => node.setAttribute('d', path));
      });
      function spellWord(row, kind, text) {
        const word = row.querySelector('.wl-' + kind);
        const last = word.dataset.word || '';
        if (last === text) return;
        word.dataset.word = text;
        // A time comes in from the edge of the screen. Another in its place comes up from
        // closed, and a minute less is only a change of figures.
        word.dataset.from = text && (!last ? 'edge' : last.length === text.length ? '' : 'closed');
        // One that is no more stays drawn while it leaves.
        if (!text) return;
        word.dataset.drawn = text;
        wallType.redraw(word);
      }

      let wallPlan = null;
      let wallStage = '';
      const stageNow = () => rowsEl.clientWidth + ' by ' + getComputedStyle(rowsEl).minHeight;
      function layWall(still) {
        const rows = Array.from(rowsEl.children);
        const stage = stageNow();
        const same = stage === wallStage;
        wallStage = '';
        if (!rowsEl.clientWidth || !rows.length) return;
        wallStage = stage;
        const bar = getComputedStyle(rowsEl.previousElementSibling);
        const style = getComputedStyle(rowsEl);
        const [least, facts, under] = ['--least', '--facts', '--under'].map((name) => parseFloat(style.getPropertyValue(name)));
        const names = rows.map((row) => {
          const strip = row.classList.contains('is-strip');
          return {
            text: row.querySelector('.wl-name').dataset.word,
            strip,
            live: strip && row.classList.contains('is-live'),
            // Sized for any figures, so the name holds still while they count down.
            time: strip ? (row.querySelector('.wl-time').dataset.word || '').replace(/\d/g, '0') : '',
          };
        });
        // While a strip is open the letters keep their size, and nothing moves under the hand.
        wallPlan = window.Looks.nameWall(names, {
          width: rowsEl.clientWidth - parseFloat(bar.paddingLeft) - parseFloat(bar.paddingRight), height: parseFloat(style.minHeight),
          least, facts, under, room: same && openShareId && wallPlan ? wallPlan.room : 0,
        });
        wallPlan.edge = parseFloat(bar.paddingRight);
        rowsEl.style.setProperty('--pitch', wallPlan.pitch.toFixed(2) + 'px');
        rowsEl.style.setProperty('--slot', wallPlan.slot.toFixed(2) + 'px');
        rowsEl.classList.toggle('is-long', wallPlan.long);
        rowsEl.classList.toggle('is-beside', wallPlan.beside);
        const fresh = rowsEl.classList.contains('is-unset');
        rowsEl.classList.remove('is-unset');
        if (fresh) fx.arrive(rowsEl);
        setWall(fresh ? 'fresh' : still ? 'still' : '');
      }

      // On a long line the name under the pointer opens, and a little of it goes to the
      // names around it. Only a moving pointer counts, not a line that arrives under it.
      const LEAN = [1, .28, .08];
      let pointed = null;
      function setWall(how) {
        const rows = Array.from(rowsEl.children);
        const middle = wallPlan.long && pointed && !pointed.classList.contains('is-strip') ? rows.indexOf(pointed) : -1;
        rows.forEach((row, index) => {
          const { setting, open, time, size } = wallPlan.places[index];
          const strip = open === undefined;
          const to = strip || middle < 0 ? setting : setting + (open - setting) * (LEAN[Math.abs(index - middle)] || 0);
          const name = row.querySelector('.wl-name');
          const last = Number(name.dataset.setting || 0);
          name.dataset.setting = to;
          row.style.setProperty('--i', index);
          const pull = strip ? 11 : to > last ? 15 : 7;
          // What a strip said is gone before its name opens over the place.
          const wait = row.classList.contains('is-shutting') ? 100 : 0;
          if (how === 'fresh') wallType.set(name, [to, size], { from: [50, size], wait: 40 + index * 45, pull: 6 });
          else if (how === 'still') wallType.set(name, [to, size], { from: [to, size] });
          else wallType.set(name, [to, size], { pull, wait });
          // Its time keeps in step with it, so neither ever stands on the other.
          const clock = row.querySelector('.wl-time');
          const out = strip && clock.dataset.word ? 0 : 1;
          if (!out) clock.dataset.setting = time;
          else if (!clock.dataset.setting) return;
          const there = [Number(clock.dataset.setting), size, out];
          if (how === 'fresh') wallType.set(clock, there, { from: [50, size, out], wait: 240 + index * 45, pull: 6 });
          else if (how === 'still') wallType.set(clock, there, { from: there });
          else wallType.set(clock, there, { from: { edge: [time, size, 1], closed: [50, size, .05] }[clock.dataset.from], pull, wait });
          clock.dataset.from = '';
        });
      }
      function pointAt(row) {
        if (row === pointed || !wallPlan) return;
        pointed = row;
        setWall();
      }
      rowsEl.addEventListener('pointermove', (event) => { if (event.pointerType === 'mouse') pointAt(event.target.closest('.access-row')); });
      rowsEl.addEventListener('pointerleave', () => pointAt(null));
      // Set again at once when the stage changes, or when it comes into view. That shows
      // in the lines around the wall, which the wall itself never moves: the switches
      // below it may take a second line.
      const slotsEl = accessFootEl.firstElementChild;
      const fitWall = () => {
        if (!rowsEl.clientWidth) return;
        rowsEl.style.setProperty('--slots', slotsEl.offsetHeight + 'px');
        if (stageNow() !== wallStage) layWall(true);
      };
      const wallWatch = new ResizeObserver(fitWall);
      wallWatch.observe(rowsEl.previousElementSibling);
      wallWatch.observe(slotsEl);
      window.addEventListener('resize', fitWall);

      // Each agent host is one standing switch: on means reachable with its
      // Cloudflare Access service token and no expiry; off cuts it.
      function renderAgents(services) {
        if (!agentAccessEl) return;
        const agents = services.filter(isAgent);
        agentAccessEl.hidden = agents.length === 0;
        const ids = new Set(agents.map((agent) => agent.id));
        agentAccessEl.querySelectorAll('[data-agent-id]').forEach((node) => {
          if (!ids.has(node.dataset.agentId)) node.remove();
        });
        agents.forEach((agent) => {
          let node = agentAccessEl.querySelector('[data-agent-id="' + agent.id + '"]');
          if (!node) {
            node = document.createElement('div');
            node.className = 'wl-slot';
            node.dataset.agentId = agent.id;
            node.innerHTML = '<span class="wl-label"></span><button class="wl-switch" type="button" role="switch" aria-checked="false"><span>Off</span><span>On</span></button><span class="wl-note"></span>';
            const toggle = node.querySelector('.wl-switch');
            toggle.onclick = () => setAgentAccess(agent.id, toggle.getAttribute('aria-checked') !== 'true');
            agentAccessEl.appendChild(node);
          }
          const label = agent.name || agent.id;
          node.title = agent.publicHost || '';
          node.querySelector('.wl-label').textContent = label + ' agent';
          const toggle = node.querySelector('.wl-switch');
          toggle.setAttribute('aria-label', 'Agent access for ' + label);
          toggle.setAttribute('aria-checked', String(agent.enabled));
          // The service token and no expiry are the rule, so only an exception is written.
          const note = node.querySelector('.wl-note');
          const open = agent.enabled && agent.authMode !== 'cloudflare-access';
          note.innerHTML = [open ? '<span data-tone="danger">no token needed</span>' : '',
            agent.enabled && agent.expiresAt ? '<span class="expiry" data-enabled="1" data-expires-at="' + escapeHtml(agent.expiresAt) + '">' + escapeHtml(fmtExpiry(agent.expiresAt, true).short) + '</span>' : ''].filter(Boolean).join(', ');
        });
      }

      async function setAgentAccess(id, on) {
        const agent = (dashboardState.services || []).find((service) => service.id === id);
        const node = agentAccessEl.querySelector('[data-agent-id="' + id + '"]');
        if (!agent || !node || mutationInFlight > 0) return;
        if (!confirm(on ? 'Open ' + agent.publicHost + ' to its service token?' : 'Cut agent access on ' + agent.publicHost + '?')) return;
        const toggle = node.querySelector('.wl-switch');
        toggle.setAttribute('aria-checked', String(on));
        const result = await runExposure({
          btn: toggle,
          busy: { text: (on ? 'Opening' : 'Closing') + ' agent access…', detail: agent.publicHost },
          request: () => on ? exposureClient.enable(id, { hours: null, authMode: 'cloudflare-access' }) : exposureClient.disable(id),
          done: () => ({ text: 'Agent access ' + (on ? 'on' : 'off'), detail: (agent.name || agent.id) + ' · ' + agent.publicHost }),
          fail: 'Couldn\'t change agent access',
        });
        if (!result) toggle.setAttribute('aria-checked', String(agent.enabled));
      }

      const AUDIT_VERBS = {
        enable: 'Opened', update: 'Changed', disable: 'Closed', 'auto-expire': 'Expired', 'emergency-disable-all': 'Stopped all',
        'site-deploy': 'Deployed', 'site-deploy-all': 'Deployed all sites', 'managed-job-run': 'Ran', 'managed-job-config': 'Changed job',
        'transmission-vpn-set': 'Routed Transmission', 'secret-upsert': 'Saved secret', 'secret-delete': 'Deleted secret',
      };
      function renderAudit(entries) {
        auditMetaEl.textContent = entries ? String(entries.length) : '';
        const byId = new Map((dashboardState.services || []).map((service) => [service.id, service.name || service.id]));
        auditRowsEl.innerHTML = !entries ? '<tr><td colspan="2">Unavailable</td></tr>' : entries.map((entry) => {
          const share = /^(enable|update|disable|auto-expire)$/.test(entry.action);
          const whole = /-all$|^transmission/.test(entry.action || '');
          const parts = [
            entry.hours ? fmtShareHours(entry.hours) : '',
            entry.extendHours ? '+' + fmtShareHours(entry.extendHours) : '',
            entry.expiryMode === 'until-disabled' ? 'no expiry' : '',
            entry.authMode ? accessLabel(entry.authMode) : '',
            entry.mode ? { direct: 'direct', vpn: 'VPN' }[entry.mode] || entry.mode : '',
            entry.disabled != null ? entry.disabled + ' closed' : '',
          ].filter(Boolean);
          const date = validDate(entry.ts);
          return '<tr><td><time' + (date ? ' datetime="' + date.toISOString() + '" title="' + escapeHtml(fmtDateTime(entry.ts)) + '">' + escapeHtml(auditDay.format(date).replace('Sept', 'Sep')) : '>') + '</time></td>' +
            // An opening keeps the colour of its strip.
            '<td' + (entry.action === 'enable' ? ' data-who="' + accessLabel(entry.authMode) + '"' : '') + '>' + escapeHtml(AUDIT_VERBS[entry.action] || String(entry.action || '').replace(/-/g, ' ')) +
            (entry.serviceId && !whole ? ' ' + escapeHtml(share ? byId.get(entry.serviceId) || entry.serviceId : entry.serviceId).replace('/', '/<wbr>') : '') +
            (parts.length ? '&ensp;<span>' + escapeHtml(parts.join(', ')) + '</span>' : '') + '</td></tr>';
        }).join('');
      }

      // Each region repaints only when its markup changes, so a quiet refresh
      // leaves focus and an open disclosure alone.
      function paintUpdates(element, key, markup) {
        if (!element || updatesUi.painted[key] === markup) return;
        updatesUi.painted[key] = markup;
        element.innerHTML = markup;
      }

      // The older of the two reports sets the visible age; both sit in the tooltip.
      function updatesFreshness() {
        const reports = [['Images', dashboardState.updates], ['Charts', dashboardState.helmUpdates]].filter(([, payload]) => payload && payload.checkedAt);
        if (!reports.length) return { text: '', title: '' };
        const oldest = reports.map(([, payload]) => payload.checkedAt).sort()[0];
        const title = reports.map(([label, payload]) => label + ' ' + fmtDateTime(payload.checkedAt) +
          (payload.stale ? ' (stale)' : '') + (payload.nextCheckAt ? ', next ' + fmtDateTime(payload.nextCheckAt) : '')).join('\n');
        const age = window.UpdatesView.ago(oldest);
        return { text: age === 'now' ? age : age + ' ago', title };
      }

      function renderUpdatesPage() {
        const V = window.UpdatesView;
        if (!V || !updatesBodyEl) return;
        const now = Date.now();
        const renovate = dashboardState.renovate;
        const model = updatesModel({ kind: updatesUi.kind, query: updatesUi.query, now });
        const first = model.reportsLoaded && !updatesUi.loaded;
        setNavCount('updates', model.counts.available);
        paintUpdates(updatesCountsEl, 'counts', V.countsMarkup(model));
        paintUpdates(renovateStripEl, 'renovate', V.renovateMarkup(renovate, now));
        paintUpdates(renovateRunBtn, 'run', V.renovateLabel(renovate, now));
        paintUpdates(updatesBodyEl, 'body', V.bodyMarkup(model));
        paintUpdates(updatesIndexEl, 'index', V.indexMarkup(model));
        document.getElementById('updatesAll').hidden = !model.reportsLoaded || !model.counts.tracked;
        document.getElementById('updatesTracked').textContent = model.counts.tracked;
        document.getElementById('updatesImageCount').textContent = model.counts.images;
        document.getElementById('updatesChartCount').textContent = model.counts.charts;
        const freshness = updatesFreshness();
        updatesMetaEl.textContent = freshness.text;
        updatesRefreshBtn.title = freshness.title;
        // The poster is set in motion once, when the reports first arrive.
        if (first) { updatesUi.loaded = true; fx.arrive(updatesBodyEl); }
      }

      // Kept as the entry points the rest of the panel calls.
      function renderUpdates() { renderUpdatesPage(); }
      function renderHelmUpdates() { renderUpdatesPage(); }

      async function loadUpdates(options) {
        const force = Boolean(options && options.force);
        try {
          const payload = await request(force ? '/api/image-updates?force=1' : '/api/image-updates', 'GET');
          dashboardState.updates = payload;
          renderUpdatesPage();
          renderOverview();
          if (payload.stale) setUpdatesMsg('Images cached; refreshing.');
          else if (force) setUpdatesMsg('Images checked.');
        } catch (err) {
          setUpdatesMsg(err.message, true);
        }
      }

      async function loadHelmUpdates(options) {
        const force = Boolean(options && options.force);
        try {
          const payload = await request(force ? '/api/helm-updates?force=1' : '/api/helm-updates', 'GET');
          dashboardState.helmUpdates = payload;
          renderUpdatesPage();
          renderOverview();
          if (payload.stale) setHelmUpdatesMsg('Charts cached; refreshing.');
          else if (force) setHelmUpdatesMsg('Charts checked.');
        } catch (err) {
          setHelmUpdatesMsg(err.message, true);
        }
      }

      async function checkRegistries() {
        setBtnLoading(updatesRefreshBtn, true);
        setUpdatesMsg('Checking…');
        try {
          await Promise.all([loadUpdates({ force: true }), loadHelmUpdates({ force: true }), loadRenovateStatus({ force: true })]);
        } finally {
          setBtnLoading(updatesRefreshBtn, false);
        }
      }

      /* --------------------------------------------------------- secrets */

      const secretPath = (secret) => secret.namespace + '/' + secret.name;
      const secretUrl = (secret) => '/api/secrets/' + encodeURIComponent(secret.namespace) + '/' + encodeURIComponent(secret.name);
      const secretLines = () => [...secretsListEl.querySelectorAll('.cf-line')];
      const secretRows = () => [...secretKeyRowsEl.children].filter((row) => !row.classList.contains('is-removing'));
      const secretLineOf = (secret) => secretLines().find((line) => line.dataset.secretNamespace === secret?.namespace && line.dataset.secretName === secret?.name);
      let secretsMarkup = null;

      function secretAppName(item) {
        const name = String(item && item.name || '');
        const namespace = String(item && item.namespace || '');
        const platformNames = {
          'cloudflare-api-token': namespace === 'cert-manager' ? 'cert-manager' : 'external-dns',
          'ghcr-pull-secret': namespace === 'flux-system' ? 'image automation' : 'registry auth',
          'truenas-credentials': 'storage',
          'resource-advisor-github': 'resource-advisor',
          'cloudflared-tunnel-token': 'public-edge',
          'operator-oauth': 'tailscale',
        };
        return platformNames[name] || name;
      }

      // The wall is rebuilt only when the inventory changed. The panel is moved,
      // never rebuilt, so what is being typed survives.
      function renderSecretsList(payload) {
        const data = payload || { configured: false, items: [], namespaces: [] };
        dashboardState.secrets = data;
        newSecretBtn.disabled = !data.configured;
        const markup = window.Looks.vault(data.items);
        if (markup !== secretsMarkup) {
          const focused = document.activeElement;
          const held = secretPanelEl.contains(focused);
          secretsMarkup = markup;
          secretsListEl.innerHTML = markup;
          placeSecretPanel();
          if (held) focused.focus({ preventScroll: true });
        }
        findSecrets();
      }

      // Every word has to appear in a secret's path, app or key names. A matching
      // key is written into its line; the open secret always keeps its place.
      function findSecrets() {
        const data = dashboardState.secrets;
        if (!data) return;
        const items = data.items || [];
        const words = secretsSearchInputEl.value.toLowerCase().split(/\s+/).filter(Boolean);
        const lines = new Map(secretLines().map((line) => [line.dataset.secretNamespace + '/' + line.dataset.secretName, line]));
        let found = 0;
        for (const item of items) {
          const line = lines.get(secretPath(item));
          const keys = item.keys || [];
          const text = [secretPath(item), secretAppName(item), ...keys].join(' ').toLowerCase();
          const match = words.every((word) => text.includes(word));
          const hits = match ? keys.filter((key) => words.some((word) => key.toLowerCase().includes(word))) : [];
          if (match) found += 1;
          line.hidden = !match && line.getAttribute('aria-expanded') !== 'true';
          line.classList.toggle('is-hit', hits.length > 0);
          line.querySelector('.cf-keys').textContent = (hits.length ? hits : keys).join(' ') + ' ';
        }
        secretsListEl.querySelectorAll('.cf-group').forEach((group) => { group.hidden = !group.querySelector('.cf-line:not([hidden])'); });
        secretsSummaryEl.title = data.configured ? '' : data.reason || '';
        secretsSummaryEl.textContent = data.configured ? (words.length ? found + ' of ' + items.length : items.length + (items.length === 1 ? ' secret' : ' secrets')) : 'Not configured';
      }

      // The panel follows the line it belongs to; a new secret starts at the top.
      function placeSecretPanel() {
        const secret = dashboardState.selectedSecret;
        const line = secretLineOf(secret);
        secretLines().forEach((entry) => entry.setAttribute('aria-expanded', String(entry === line)));
        if (line) line.after(secretPanelEl);
        else if (secret) secretsListEl.prepend(secretPanelEl);
      }

      // What each row stands for: the saved key, and what has been typed over its
      // value. A value that is not on show is never in the page.
      const secretRowState = new WeakMap();
      function secretValue(row) {
        const { key, typed } = secretRowState.get(row);
        const saved = dashboardState.selectedSecret?.stringData;
        return typed ?? (key !== null && saved && Object.hasOwn(saved, key) ? saved[key] : '');
      }

      function secretRowHtml(key) {
        const field = ' rows="1" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off"';
        const name = escapeHtml(key || 'new key');
        return '<div class="cf-field cf-name"><span class="cf-size" aria-hidden="true">' + escapeHtml(key) + '\u200b</span><textarea class="secret-key-name" aria-label="Key" placeholder="KEY"' + field + '>' + escapeHtml(key) + '</textarea></div>' +
          '<div class="cf-does">' +
          '<button class="secret-remove-key-btn danger" type="button" aria-label="Remove ' + name + '">Remove</button>' +
          '<button class="secret-copy-btn" type="button" aria-label="Copy ' + name + '">Copy</button>' +
          '<button class="secret-reveal-btn" type="button" aria-label="Show ' + name + '">Show</button></div>' +
          '<div class="cf-field cf-value"><span class="cf-cover" aria-hidden="true">' + window.Looks.cipher(key, 240) + '</span><textarea class="secret-key-value" aria-label="Value of ' + name + '" placeholder="value" hidden' + field + '></textarea></div>';
      }

      function secretRow(key, index) {
        const row = document.createElement('div');
        row.className = 'cf-row';
        row.style.setProperty('--n', index || 0);
        row.dataset.value = 'hidden';
        row.innerHTML = secretRowHtml(key);
        secretRowState.set(row, { key, typed: undefined });
        return row;
      }

      // A value is decrypted where it stands. The passing characters are drawn on
      // the cover; the field under it only ever holds the real text.
      async function showSecretValue(row, on) {
        const [cover, field] = row.querySelector('.cf-value').children;
        const button = row.querySelector('.secret-reveal-btn');
        try { await dashboardState.selectedSecret?.ready; } catch { return; }
        if (!row.isConnected || (row.dataset.value === 'shown' || row.dataset.value === 'showing') === on) return;
        const value = secretValue(row);
        const code = window.Looks.cipher(secretRowState.get(row).key, 240);
        const line = code.slice(0, Math.floor(cover.parentElement.clientWidth / (parseFloat(getComputedStyle(cover).fontSize) * .6)));
        button.textContent = on ? 'Hide' : 'Show';
        button.setAttribute('aria-label', button.getAttribute('aria-label').replace(/^\S+/, button.textContent));
        row.dataset.value = on ? 'showing' : 'hiding';
        field.value = on ? value : '';
        field.hidden = !on;
        if (!await fx.decrypt(cover, on ? line : value, on ? value : line, on ? 440 : 260)) return;
        cover.textContent = on ? value + '\u200b' : code;
        row.dataset.value = on ? 'shown' : 'hidden';
      }

      // Values close again when the page is left; what was typed is kept.
      function hideSecretValues() {
        secretRows().forEach((row) => { if (!('new' in row.dataset)) showSecretValue(row, false); });
      }

      function secretRowChanged(row) {
        const { key, typed } = secretRowState.get(row);
        const name = row.querySelector('.secret-key-name').value.trim();
        if (key === null) return Boolean(name || typed);
        return name !== key || (typed !== undefined && typed !== dashboardState.selectedSecret.stringData?.[key]);
      }

      function secretChanged() {
        const secret = dashboardState.selectedSecret;
        const rows = secretRows();
        return Boolean(secret) && (Boolean(secret.draft && newSecretNameEl.value.trim()) || rows.filter((row) => secretRowState.get(row).key !== null).length !== secret.keys.length || rows.some(secretRowChanged));
      }

      // Commit is there to press only once there is something to commit.
      function syncSecret() {
        secretRows().forEach((row) => row.classList.toggle('is-changed', secretRowChanged(row)));
        secretSaveBtn.disabled = !secretChanged();
      }

      function leaveSecret() {
        const secret = dashboardState.selectedSecret;
        return !secretChanged() || confirm('Discard changes to ' + (secret.draft ? 'the new secret' : secretPath(secret)) + '?');
      }

      function showSecret(secret) {
        const line = secretLineOf(secret);
        const from = line?.getBoundingClientRect().top;
        const first = secretPanelEl.hidden || secretPanelEl.classList.contains('is-closing');
        dashboardState.selectedSecret = secret;
        secretPanelEl.classList.remove('is-closing');
        secretPanelEl.classList.toggle('is-moving', !first);
        secretPanelEl.dataset.draft = secret.draft ? '1' : '';
        secretPanelEl.inert = false;
        secretEditorTitleEl.textContent = secret.draft ? 'New secret' : secret.name;
        secretEditorMetaEl.innerHTML = secret.draft ? '' : '<b>' + escapeHtml(secret.namespace) + '</b>' + (secret.type && secret.type !== 'Opaque' ? '<span>' + escapeHtml(secret.type) + '</span>' : '');
        secretEditorMetaEl.title = secret.repoPath || '';
        newSecretNameEl.closest('.cf-new').hidden = !secret.draft;
        secretDeleteBtn.hidden = Boolean(secret.draft);
        secretKeyRowsEl.replaceChildren(...secret.keys.map(secretRow));
        placeSecretPanel();
        secretPanelEl.hidden = false;
        secretPanelEl.scrollTop = 0;
        syncSecret();
        findSecrets();
        fx.arrive(secretPanelEl);
        // Closing a panel further up must not carry this line away from the finger.
        if (line) window.scrollBy(0, line.getBoundingClientRect().top - from);
        settled(secretPanelEl).then(() => {
          if (dashboardState.selectedSecret === secret && getComputedStyle(secretPanelEl).position !== 'fixed') secretPanelEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      }

      function closeSecret(options) {
        const line = secretLineOf(dashboardState.selectedSecret);
        dashboardState.selectedSecret = null;
        placeSecretPanel();
        findSecrets();
        secretPanelEl.classList.add('is-closing');
        secretPanelEl.inert = true;
        settled(secretPanelEl).then(() => {
          if (dashboardState.selectedSecret) return;
          secretPanelEl.hidden = true;
          secretKeyRowsEl.replaceChildren();
        });
        if (options?.focus) (line || newSecretBtn).focus({ preventScroll: true });
      }

      function addSecretKey() {
        const row = secretRow(null);
        secretRowState.get(row).typed = '';
        row.dataset.value = 'shown';
        row.querySelector('.cf-cover').textContent = '\u200b';
        row.dataset.new = '';
        row.querySelector('.secret-key-value').hidden = false;
        secretKeyRowsEl.append(row);
        return row;
      }

      function newSecret() {
        const namespaces = dashboardState.secrets?.namespaces || [];
        if (!leaveSecret()) return;
        newSecretNamespaceEl.innerHTML = namespaces.map((namespace) => '<option>' + escapeHtml(namespace) + '</option>').join('');
        newSecretNameEl.value = '';
        showSecret({ draft: true, namespace: '', name: '', type: 'Opaque', keys: [], stringData: {} });
        addSecretKey();
        newSecretNameEl.focus({ preventScroll: true });
      }

      async function copySecretValue(button) {
        const row = button.closest('.cf-row');
        button.disabled = true;
        try {
          await dashboardState.selectedSecret?.ready;
          await navigator.clipboard.writeText(secretValue(row));
          button.textContent = 'Copied';
          button.classList.add('is-copied');
          secretsSummaryEl.textContent = 'Copied';
          window.setTimeout(() => {
            button.textContent = 'Copy';
            button.classList.remove('is-copied');
            button.disabled = false;
            findSecrets();
          }, 1800);
        } catch {
          button.disabled = false;
          setSecretsMsg('Clipboard blocked. Allow clipboard access, or show the value and copy it.', true);
        }
      }

      // The keys as they would be committed, or null once a field is marked.
      function readSecretForm() {
        const entries = new Map();
        for (const row of secretRows()) {
          const field = row.querySelector('.secret-key-name');
          const key = field.value.trim();
          const value = secretValue(row);
          const wrong = key ? (!/^[A-Za-z0-9._-]+$/.test(key) ? 'Use only letters, numbers, dots, hyphens and underscores.' : entries.has(key) ? 'Used twice.' : '') : value ? 'Name this value.' : '';
          if (wrong) {
            fx.fieldError(field, wrong);
            return null;
          }
          if (key) entries.set(key, value);
        }
        return Object.fromEntries(entries);
      }

      function newSecretTarget() {
        const target = { namespace: newSecretNamespaceEl.value, name: newSecretNameEl.value.trim() };
        const wrong = !target.name ? 'Enter a name.' : !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(target.name) ? 'Use only lowercase letters, numbers and hyphens.' :
          secretLineOf(target) ? 'Already exists.' : '';
        if (wrong) fx.fieldError(newSecretNameEl, wrong);
        return wrong ? null : target;
      }

      // Every write holds the panel still and leaves the edits in place if it fails.
      async function writeSecret(button, messages, work) {
        mutationInFlight += 1;
        setBtnLoading(button, true);
        secretPanelEl.classList.add('is-writing');
        secretKeyRowsEl.inert = true;
        setSecretsMsg(messages[0]);
        try {
          await work();
          setSecretsMsg(messages[1]);
        } catch (err) {
          setSecretsMsg(err.message, true);
        } finally {
          mutationInFlight = Math.max(0, mutationInFlight - 1);
          setBtnLoading(button, false);
          secretPanelEl.classList.remove('is-writing');
          secretKeyRowsEl.inert = false;
          syncSecret();
        }
      }

      async function commitSecret() {
        const secret = dashboardState.selectedSecret;
        if (!secret) return;
        const target = secret.draft ? newSecretTarget() : secret;
        const stringData = target && readSecretForm();
        if (!stringData) return;
        const type = secret.type || 'Opaque';
        if (!confirm(secret.draft ? 'Create ' + secretPath(target) + ' in Git?' : 'Commit encrypted changes for ' + secretPath(target) + '?')) return;
        await writeSecret(secretSaveBtn, secret.draft ? ['Creating…', 'Created.'] : ['Committing…', 'Committed.'], async () => {
          if (secret.draft) await request('/api/secrets', 'POST', { namespace: target.namespace, name: target.name, type, stringData });
          else await request(secretUrl(target), 'PUT', { type, stringData });
          await loadSecrets({ force: true });
          // The cluster follows Git a little later, so what was committed stands here.
          const keys = Object.keys(stringData).sort();
          const item = dashboardState.secrets.items.find((entry) => secretPath(entry) === secretPath(target));
          if (item) Object.assign(item, { keys, keyCount: keys.length });
          if (dashboardState.selectedSecret !== secret) return;
          const focused = secretPanelEl.contains(document.activeElement);
          showSecret({ ...item, namespace: target.namespace, name: target.name, type, keys, stringData });
          renderSecretsList(dashboardState.secrets);
          if (focused) secretLineOf(target)?.focus({ preventScroll: true });
        });
      }

      async function loadSecrets(options) {
        const force = Boolean(options && options.force);
        if (force) setBtnLoading(secretsRefreshBtn, true);
        try {
          renderSecretsList(await request(force ? '/api/secrets?force=1' : '/api/secrets', 'GET'));
        } catch (err) {
          if (!dashboardState.secrets) secretsSummaryEl.textContent = 'Unavailable';
          setSecretsMsg(err.message, true);
        } finally {
          if (force) setBtnLoading(secretsRefreshBtn, false);
        }
      }

      // The inventory knows the names of the keys, so the panel opens at once and
      // the values follow.
      async function openSecret(namespace, name) {
        const item = (dashboardState.secrets?.items || []).find((entry) => entry.namespace === namespace && entry.name === name);
        if (!item || !leaveSecret()) return;
        const secret = { ...item, keys: item.keys || [] };
        secret.ready = request(secretUrl(secret), 'GET').then((loaded) => {
          Object.assign(secret, loaded, { stringData: loaded.stringData || {} });
        });
        showSecret(secret);
        try {
          await secret.ready;
          const keys = Object.keys(secret.stringData).sort();
          if (dashboardState.selectedSecret !== secret || keys.join() === secret.keys.join()) return;
          secret.keys = keys;
          secretKeyRowsEl.replaceChildren(...keys.map(secretRow));
          syncSecret();
        } catch (err) {
          if (dashboardState.selectedSecret === secret) closeSecret();
          setSecretsMsg(err.message, true);
        }
      }

      async function deleteSecret() {
        const secret = dashboardState.selectedSecret;
        if (!secret || secret.draft) return;
        if (!confirm('Delete ' + secretPath(secret) + ' from Git and let Flux prune it?')) return;
        await writeSecret(secretDeleteBtn, ['Deleting…', 'Deleted.'], async () => {
          await request(secretUrl(secret), 'DELETE');
          if (dashboardState.selectedSecret === secret) closeSecret();
          await loadSecrets({ force: true });
        });
      }

      async function removeSecretKey(row) {
        const next = row.nextElementSibling || row.previousElementSibling;
        row.classList.add('is-removing');
        syncSecret();
        await settled(row);
        const held = row.contains(document.activeElement);
        row.remove();
        if (held) (next?.querySelector('.secret-reveal-btn') || secretAddKeyBtn).focus({ preventScroll: true });
      }

      async function refreshServicesOnly() {
        const payload = await exposureClient.list();
        dashboardState.services = payload.services || [];
        renderRows(dashboardState.services);
        renderOverview();
      }

      let pulseRequest = null;
      const pulseBatches = [
        { range: '24h', names: ['workload_cpu'] },
        { range: '24h', names: ['homelab_watts', 'node_watts', 'node_req_cpu', 'node_req_mem', 'node_info', 'node_hardware', 'node_pods', 'rpi_low_voltage'] },
        { range: '7d', names: ['homelab_watts', 'tariff'] },
        { range: '24h', names: ['pvc_class', 'pvc_util', 'pvc_used', 'pvc_capacity', 'pvc_requested'] },
        { range: '7d', names: ['pvc_util_7d'] },
        { range: '24h', names: ['pod_info', 'pod_mem_request', 'pod_mem_usage', 'pod_restarts_24h', 'pod_phase'] },
      ];
      const pulseMetric = (name, range = '24h') => dashboardState.metrics[name + '|' + range];

      const pulseEl = document.getElementById('pulse');
      const readingsEl = document.getElementById('pulseReadings');
      const machinesEl = document.getElementById('pulseMachines');
      const volumesEl = document.getElementById('storageIndex');
      const sampleTime = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const sampledAt = (seconds) => sampleTime.format(new Date(seconds * 1000)).replace(',', '');
      const pulseNodes = () => (pulseMetric('node_info')?.series || []).map((series) => series.labels.node);
      const figure = (value, label, more = '') => '<div class="figure"' + more + '><strong>' + value + '</strong><span>' + label + '</span></div>';

      // A plot keeps its element, listeners and the reading on it while the drawing
      // inside is repainted. `read(spot, view)` says where the tag goes and what it
      // says: { x, y, tag, text, time }; at rest the spot is null.
      function plot(node, read) {
        const entry = { node, view: null, size: '' };
        entry.survey = fx.survey(node, () => entry.view, (spot) => {
          entry.spot = spot;
          const view = entry.view;
          if (!view) return;
          const { x = 0, y = 0, tag = '', text = '', time = '', line = '' } = read(spot, view) || {};
          node.classList.toggle('is-read', Boolean(spot));
          const mark = node.querySelector('.plot-tag');
          mark.innerHTML = tag;
          mark.dataset.side = x > .62 ? 'left' : 'right';
          node.style.setProperty('--x', x * 100 + '%');
          node.style.setProperty('--y', y * 100 + '%');
          node.querySelector('.plot-time').textContent = time;
          node.querySelector('.ridge-hot')?.setAttribute('d', line);
          node.querySelectorAll('.spectrum-art > .is-hot').forEach((mark) => mark.classList.remove('is-hot'));
          if (spot && view.items) node.querySelector('.spectrum-art').children[spot.column].classList.add('is-hot');
          node.setAttribute('aria-valuenow', String(spot ? spot.column : 0));
          node.setAttribute('aria-valuetext', text);
        });
        entry.paint = (view, more = '') => {
          entry.view = view.peak ? view : null;
          node.innerHTML = view.svg + more + '<i class="plot-cursor"></i><time class="plot-time"></time><span class="plot-tag"></span>';
          node.tabIndex = view.peak ? 0 : -1;
          node.setAttribute('aria-valuemax', String((view.items || view.lines[0]?.points || [0]).length - 1));
          entry.survey.refresh();
        };
        return entry;
      }
      const ticks = (hours) => '<div class="plot-hours" aria-hidden="true">' + hours.map(({ x, label }) => '<span style="left:' + (x * 100).toFixed(2) + '%">' + label + '</span>').join('') + '</div>';

      function paintReadings(time) {
        const P = window.Pulse;
        readingsEl.innerHTML = vitalSeries(overviewNodes()).map(([name, series, format, threshold]) => {
          const text = format(time ? P.near(series, time) : P.last(series));
          const value = time ? P.near(series, time) : P.last(series);
          const shown = figure(time ? text : '<span data-roll="' + attrText(text) + '">' + text + '</span>', name === 'Restarts' ? 'Restarts, 1 h' : name, value > threshold ? ' data-tone="high"' : '');
          return name === 'Restarts' ? '<a class="reading-link" href="#restarts" title="What restarted">' + shown + '</a>' : shown;
        }).join('');
      }

      const ridgePlot = plot(document.getElementById('pulseRidge'), (spot, view) => {
        const at = spot || view.peak;
        const line = view.lines[at.line];
        const [x, , cores, time] = line.points[at.column];
        const { height } = ridgePlot;
        paintReadings(spot ? time : null);
        const reading = window.Pulse.fmt.cores(cores);
        return {
          x, y: line.spots[at.column][1] / height, line: spot ? line.line : '', time: sampledAt(time).slice(4),
          tag: '<b>' + escapeHtml(line.name) + '</b> ' + reading + (spot ? '' : ' at ' + sampledAt(time).slice(4)),
          text: sampledAt(time) + ', ' + line.key + ' ' + reading,
        };
      });
      // Until the first reading arrives every line lies flat.
      function paintRidge() {
        const P = window.Pulse;
        const { width, height } = ridgePlot.node.getBoundingClientRect();
        if (!width) return;
        const { times, rows } = P.workloads(pulseMetric('workload_cpu'), pulseNodes());
        const most = height < 460 ? 44 : 80;
        const lines = rows.length ? P.centred(rows.slice(0, most)) : Array.from({ length: most }, () => ({ points: [[0, 0, null, null], [1, 0, null, null]] }));
        ridgePlot.height = height;
        ridgePlot.paint(P.ridge(lines, { width, height }), ticks(P.hourTicks(times[0], times.at(-1))));
        if (!rows.length) paintReadings(null);
      }

      const weekPlot = plot(document.getElementById('powerWeek'), (spot, view) => {
        const at = spot || view.peak;
        const line = view.lines[at.line];
        const [x, , watts, time] = line.points[at.column];
        const reading = window.Pulse.fmt.watts(watts);
        return { x, y: line.spots[at.column][1] / weekPlot.height, line: spot ? line.line : '', tag: '<b>' + reading + '</b> ' + sampledAt(time), text: sampledAt(time) + ', ' + reading };
      });
      function paintWeek() {
        const P = window.Pulse;
        const { width, height } = weekPlot.node.getBoundingClientRect();
        if (!width) return;
        const rows = P.days(pulseMetric('homelab_watts', '7d')?.series?.[0]);
        const view = P.ridge(rows, { width, height, rise: 2.6 });
        weekPlot.height = height;
        weekPlot.paint(view, '<div class="week-days" aria-hidden="true">' + view.lines.map((line) => '<span style="top:' + (line.base / height * 100).toFixed(2) + '%">' + line.name + '</span>').join('') + '</div>' + ticks([0, 6, 12, 18].map((hour) => ({ x: hour / 24, label: String(hour).padStart(2, '0') + ':00' }))));
      }
      function paintPower() {
        const P = window.Pulse;
        const tariff = P.last(pulseMetric('tariff', '7d')?.series?.[0]);
        const power = P.power(pulseMetric('homelab_watts', '7d')?.series?.[0], tariff);
        const rate = P.numeric(tariff) ? ' title="S$ ' + tariff.toFixed(4) + ' per kWh"' : '';
        document.getElementById('powerReadings').innerHTML = figure(P.fmt.watts(P.last(pulseMetric('homelab_watts')?.series?.[0])), 'Now, all hosts', ' title="Kubernetes nodes + Iris + nas"') +
          figure(P.numeric(power.kwh24h) ? P.number(power.kwh24h, 2) + '\u00a0kWh' : '—', '24 h') + figure(P.fmt.sgd(power.sgdPerDay), 'A day', rate) + figure(P.fmt.sgd(power.sgd30d), 'A month', rate);
        document.getElementById('powerMonths').innerHTML = P.months(dashboardState.monthlyPower);
        paintWeek();
      }

      const machinePlots = new Map();
      function paintMachines() {
        const P = window.Pulse;
        const nodes = pulseNodes();
        const read = (metric, node) => P.byLabel(pulseMetric(metric), 'node').get(node);
        const pods = P.joinPods(Object.fromEntries(['pod_info', 'pod_mem_request', 'pod_mem_usage', 'pod_restarts_24h', 'pod_phase'].map((name) => [name, pulseMetric(name)])));
        // One scale for every machine, so their pods compare.
        const full = Math.max(1, ...pods.map((pod) => pod.usage || 0));
        const models = nodes.map((name) => {
          const value = (metric) => P.last(read(metric, name));
          const board = read('node_hardware', name)?.labels.machine;
          const arch = board === 'aarch64' ? 'arm64' : board === 'x86_64' ? 'amd64' : board || '';
          const roles = (pulseMetric('node_role')?.series || []).filter((entry) => entry.labels.node === name).map((entry) => entry.labels.role);
          return { name, arch, roles, ready: value('node_ready'), cpu: value('node_cpu'), mem: value('node_mem'), watts: value('node_watts'), reqCpu: value('node_req_cpu'), reqMem: value('node_req_mem'), pods: value('node_pods'), kernel: read('node_info', name)?.labels.kernel_version, lowVoltage: value('rpi_low_voltage') };
        }).sort((a, b) => Number(b.roles.includes('control-plane')) - Number(a.roles.includes('control-plane')) || a.name.localeCompare(b.name));
        const shape = models.map((model) => model.name).join(' ');
        if (machinesEl.dataset.shape !== shape) {
          machinesEl.dataset.shape = shape;
          machinePlots.clear();
          machinesEl.innerHTML = models.map(() => '<div class="machine-cell"><div></div><div class="spectrum" role="slider" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0"></div></div>').join('') || '<p class="plate-empty">Unavailable</p>';
        }
        models.forEach((model, index) => {
          const [head, node] = machinesEl.children[index].children;
          node.setAttribute('aria-label', 'Memory by pod on ' + model.name);
          head.innerHTML = P.machine(model);
          if (!machinePlots.has(model.name)) {
            const entry = plot(node, (spot, view) => {
              node.toggleAttribute('data-go', Boolean(spot && Math.round(view.items[spot.column].pod.restarts || 0)));
              if (!spot) return { text: view.items.length + ' pods' };
              const { pod, name } = view.items[spot.column];
              const restarted = Math.round(pod.restarts || 0);
              const facts = [P.fmt.bytes(pod.usage) + (pod.request ? ' of ' + P.fmt.bytes(pod.request) : ''), restarted ? restarted + ' restarted' : '', pod.phase === 'Running' ? '' : pod.phase].filter(Boolean).join(', ');
              return { x: (spot.column + .5) / view.items.length, y: 1 - Math.max(view.items[spot.column].level || 0, 0), tag: '<b>' + escapeHtml(name) + '</b> ' + facts + (restarted ? ' · why ↓' : ''), text: pod.namespace + '/' + pod.name + ', ' + facts };
            });
            // A pod with a red restart mark opens its row in the restart list.
            const follow = () => {
              const pod = entry.spot && entry.view?.items[entry.spot.column]?.pod;
              if (pod && Math.round(pod.restarts || 0)) showRestarts((item) => item.namespace === pod.namespace && item.pod === pod.name);
            };
            node.addEventListener('click', follow);
            node.addEventListener('keydown', (event) => { if (event.key === 'Enter') follow(); });
            machinePlots.set(model.name, entry);
          }
          const own = pods.filter((pod) => pod.node === model.name).sort((a, b) => (b.usage ?? -1) - (a.usage ?? -1) || a.name.localeCompare(b.name));
          machinePlots.get(model.name).paint(P.spectrum(own.map((pod) => ({
            pod, name: P.podName(pod.name, nodes), level: P.numeric(pod.usage) ? pod.usage / full : null, mark: P.numeric(pod.request) ? pod.request / full : null,
            tone: Math.round(pod.restarts || 0) ? 'restarted' : pod.phase === 'Running' ? '' : 'idle',
          }))));
        });
      }

      const claimSize = (claim) => {
        const P = window.Pulse;
        return claim.measured ? P.fmt.bytes(claim.used) + ' of ' + P.fmt.bytes(claim.capacity) : P.fmt.bytes(claim.requested) + ' requested';
      };
      const claimEnd = (claim) => window.Pulse.numeric(claim.daysToFull) && claim.daysToFull < 30 ? 'full in ' + Math.max(1, Math.ceil(claim.daysToFull)) + ' d' : '';
      const storagePlot = plot(document.getElementById('storagePlot'), (spot, view) => {
        for (const row of volumesEl.querySelectorAll('.is-lit')) row.classList.remove('is-lit');
        if (!spot) return { text: view.items.length + ' volumes' };
        const { claim, name, level } = view.items[spot.column];
        volumesEl.children[spot.column]?.classList.add('is-lit');
        const facts = [window.Pulse.fmt.pct(claim.util), claimSize(claim), claimEnd(claim)].filter(Boolean).join(', ');
        return { x: (spot.column + .5) / view.items.length, y: 1 - (level || 0), tag: '<b>' + escapeHtml(name) + '</b> ' + facts, text: claim.namespace + '/' + claim.name + ', ' + facts };
      });
      function paintStorage() {
        const P = window.Pulse;
        const metrics = Object.fromEntries(['pvc_class', 'pvc_util', 'pvc_used', 'pvc_capacity', 'pvc_requested'].map((name) => [name, pulseMetric(name)]));
        metrics.pvc_util_7d = pulseMetric('pvc_util_7d', '7d');
        const claims = P.joinPvcs(metrics).sort((a, b) => (b.util ?? -1) - (a.util ?? -1) || a.name.localeCompare(b.name));
        const tone = (claim) => claim.util >= .8 || claimEnd(claim) ? 'high' : '';
        const count = (test) => claims.filter(test).length;
        document.getElementById('storageReadings').innerHTML = claims.length
          ? figure(claims.length, 'Volumes') + figure(count((claim) => claim.util >= .8), 'Above 80%', count((claim) => claim.util >= .8) ? ' data-tone="high"' : '') + (count(claimEnd) ? figure(count(claimEnd), 'Full in 30 d', ' data-tone="high"') : '')
          : figure('—', 'Unavailable');
        volumesEl.innerHTML = claims.map((claim, index) => '<li data-volume="' + index + '"' + (tone(claim) ? ' data-tone="high"' : '') + ' title="' + attrText(claim.namespace + '/' + claim.name + ', ' + claim.storageClass + ', ' + claimSize(claim)) + '"><span>' + escapeHtml(P.claimName(claim.name)) + '</span>' + (claimEnd(claim) ? '<em>' + claimEnd(claim) + '</em>' : '') + '<b>' + P.fmt.pct(claim.util === null ? null : Math.round(claim.util * 100) / 100) + '</b></li>').join('');
        storagePlot.node.hidden = !claims.length;
        storagePlot.paint(P.spectrum(claims.map((claim) => ({ claim, name: P.claimName(claim.name), level: claim.util, tone: tone(claim) }))), '<i class="spectrum-limit"></i>');
      }
      volumesEl.addEventListener('pointerover', (event) => {
        const row = event.target.closest('[data-volume]');
        if (row && event.pointerType === 'mouse') storagePlot.survey.set({ line: 0, column: Number(row.dataset.volume) });
      });
      volumesEl.addEventListener('pointerleave', () => storagePlot.survey.set(null));

      /* Restarts: what restarted, how its run ended and the log the run left. */
      const restartsEl = document.getElementById('restartList');
      const restartUi = { open: new Set(), logs: new Map(), markup: '' };
      const restartKey = (entry) => entry.namespace + '/' + entry.pod + '/' + entry.container;
      const restartClock = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const restartEntry = (key) => (dashboardState.restarts?.entries || []).find((entry) => restartKey(entry) === key);

      function restartLog(key) {
        const log = restartUi.logs.get(key);
        if (!log) return '<p class="restart-note">Reading the log…</p>';
        if (log.state !== 'live') return '<p class="restart-note">' + escapeHtml(log.detail || 'Log unavailable.') + '</p>';
        if (!log.lines.length) return '<p class="restart-note">The run that stopped wrote no log.</p>';
        // Lines that say something failed are the ones to read first.
        const lines = log.lines.map((line) => /\b(fatal|panic|error|exception|traceback|oom)\b/i.test(line) ? '<span class="is-bad">' + escapeHtml(line) + '</span>' : escapeHtml(line));
        return '<p class="restart-note">' + (log.cut ? 'Last ' + log.lines.length + ' lines' : 'Log') + ' of the run that stopped</p><pre tabindex="0">' + lines.join('\n') + '</pre>';
      }

      function restartRow(entry, now) {
        const P = window.Pulse;
        const key = restartKey(entry);
        const name = restartName(entry);
        const end = P.stopped(entry);
        const state = P.standing(entry.now, now);
        const at = P.numeric(entry.stoppedAt);
        const where = [entry.namespace, entry.container !== name ? entry.container : ''].filter(Boolean).join(' · ');
        const facts = [
          'Pod ' + entry.pod,
          entry.node ? 'on ' + entry.node : '',
          P.numeric(entry.memoryLimit) && entry.reason !== 'OOMKilled' ? 'memory limit ' + P.fmt.bytes(entry.memoryLimit) : '',
          P.numeric(entry.restartsTotal) ? entry.restartsTotal + (entry.restartsTotal === 1 ? ' restart' : ' restarts') + ' in the pod’s life' : '',
        ].filter(Boolean).map(escapeHtml).join(' · ');
        const part = (className, tone, head, note) => '<span class="' + className + '"' + (tone ? ' data-tone="' + tone + '"' : '') + '><b>' + escapeHtml(head) + '</b><small>' + escapeHtml(note) + '</small></span>';
        return '<li class="restart" data-key="' + attrText(key) + '"' + (entry.restarts1h > 0 ? ' data-recent' : '') + '>' +
          '<details' + (restartUi.open.has(key) ? ' open' : '') + '><summary title="' + attrText(entry.namespace + '/' + entry.pod + ', ' + entry.container) + '">' +
          '<time' + (at ? ' datetime="' + new Date(entry.stoppedAt).toISOString() + '"' : '') + '><b>' + (at ? restartClock.format(new Date(entry.stoppedAt)) : '—') + '</b><small>' + (at ? P.span(now - entry.stoppedAt) + ' ago' : '') + '</small></time>' +
          part('restart-what', '', name, where) +
          part('restart-why', end.tone, end.why, end.detail) +
          part('restart-count', '', entry.restarts24h === 1 ? 'Once' : entry.restarts24h + ' times', entry.restarts1h > 0 ? entry.restarts1h + ' in the last hour' : 'in 24 h') +
          part('restart-now', state.tone, state.text, state.detail) +
          '</summary><div class="restart-body">' +
          (entry.message ? '<p class="restart-message">' + escapeHtml(entry.message) + '</p>' : '') +
          '<p class="restart-facts">' + facts + '</p>' +
          (entry.memory ? '<div class="restart-memory"><p class="restart-note">Memory in the three hours before it stopped</p>' +
            P.memoryTrace(entry.memory, { limit: entry.memoryLimit, stoppedAt: entry.stoppedAt, time: (ms) => restartClock.format(new Date(ms)) }) + '</div>' : '') +
          '<div class="restart-log">' + restartLog(key) + '</div>' +
          (entry.grafana ? '<p><a class="restart-out" href="' + attrText(entry.grafana) + '" target="_blank" rel="noreferrer">Memory and CPU around the restart, in Grafana</a></p>' : '') +
          '</div></details></li>';
      }

      function paintRestarts() {
        const snapshot = dashboardState.restarts;
        const live = snapshot?.state === 'live';
        document.getElementById('restartReadings').innerHTML =
          figure(live ? String(snapshot.restarts1h) : '—', 'Last hour', live && snapshot.restarts1h > 0 ? ' data-tone="high"' : '') +
          figure(live ? String(snapshot.restarts24h) : '—', '24 h') +
          (snapshot?.grafana ? '<a class="restart-out" href="' + attrText(snapshot.grafana) + '" target="_blank" rel="noreferrer">All in Grafana</a>' : '');
        const note = (text) => '<li class="restarts-empty">' + text + '</li>';
        const markup = !snapshot ? ''
          : !live ? note('Unavailable' + (snapshot.detail ? ': ' + escapeHtml(snapshot.detail) : '') + '.')
          : !snapshot.entries.length ? note('Nothing restarted in the last 24 hours.')
          : snapshot.entries.map((entry) => restartRow(entry, Date.now())).join('') + (snapshot.more ? note(snapshot.more + ' more in Grafana.') : '');
        if (markup === restartUi.markup) return;
        const held = document.activeElement?.closest?.('.restart')?.dataset.key;
        restartUi.markup = markup;
        restartsEl.innerHTML = markup;
        if (held) restartsEl.querySelector('[data-key="' + CSS.escape(held) + '"] summary')?.focus({ preventScroll: true });
        for (const pre of restartsEl.querySelectorAll('pre')) pre.scrollTop = pre.scrollHeight;
      }

      // The log of the run that stopped is read once a row opens, and again only
      // after another restart.
      async function loadRestartLog(key) {
        const entry = restartEntry(key);
        if (!entry) return;
        const kept = restartUi.logs.get(key);
        if (kept && kept.state !== 'error' && kept.stoppedAt === entry.stoppedAt) return;
        restartUi.logs.delete(key);
        let log;
        try {
          log = await request('/api/restarts/log?' + new URLSearchParams({ namespace: entry.namespace, pod: entry.pod, container: entry.container }), 'GET');
        } catch (err) {
          log = { state: 'error', detail: 'Log unavailable: ' + err.message };
        }
        restartUi.logs.set(key, { ...log, stoppedAt: entry.stoppedAt });
        const shown = restartsEl.querySelector('[data-key="' + CSS.escape(key) + '"] .restart-log');
        if (!shown) return;
        shown.innerHTML = restartLog(key);
        const pre = shown.querySelector('pre');
        if (pre) pre.scrollTop = pre.scrollHeight;
      }
      restartsEl.addEventListener('toggle', (event) => {
        const key = event.target.closest?.('.restart')?.dataset.key;
        if (!key) return;
        if (event.target.open) {
          if (!restartUi.open.has(key)) event.target.querySelector('.trace')?.classList.add('is-drawing');
          restartUi.open.add(key);
          void loadRestartLog(key);
        } else {
          restartUi.open.delete(key);
        }
      }, true);

      // Every way in lands on the list; a pod's mark also opens its row.
      function showRestarts(match) {
        const entry = match && (dashboardState.restarts?.entries || []).find(match);
        const row = entry && restartsEl.querySelector('[data-key="' + CSS.escape(restartKey(entry)) + '"]');
        const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        (row || document.getElementById('pulseRestarts')).scrollIntoView({ block: row ? 'center' : 'start', behavior });
        if (!row) return;
        row.querySelector('details').open = true;
        row.querySelector('summary').focus({ preventScroll: true });
      }
      pulseEl.addEventListener('click', (event) => {
        if (!event.target.closest('a[href="#restarts"]')) return;
        event.preventDefault();
        showRestarts();
      });

      // The two stacked drawings are laid out in pixels, so they follow their size.
      const ridgeSizes = new ResizeObserver(() => window.requestAnimationFrame(() => {
        for (const [entry, paint] of [[ridgePlot, paintRidge], [weekPlot, paintWeek]]) {
          const { width, height } = entry.node.getBoundingClientRect();
          const size = Math.round(width) + 'x' + Math.round(height);
          if (!width || size === entry.size) continue;
          entry.size = size;
          paint();
        }
      }));
      ridgeSizes.observe(ridgePlot.node);
      ridgeSizes.observe(weekPlot.node);

      let pulseDrawn = false;
      function renderPulse() {
        paintRidge();
        paintMachines();
        paintRestarts();
        paintPower();
        paintStorage();
        if (restartsLanding && activePage === 'pulse') document.getElementById('pulseRestarts').scrollIntoView({ block: 'start', behavior: 'auto' });
        restartsLanding = false;
        if (!pulseDrawn && activePage === 'pulse') fx.arrive(pulseEl);
        pulseDrawn = true;
      }

      async function loadPulse() {
        if (pulseRequest) return pulseRequest;
        const status = document.getElementById('pulseStatus');
        pulseRequest = (async () => {
          await Promise.all([loadVitals(true), loadRestarts(), ...pulseBatches.map(({ names, range }) => loadMetrics(names, range)), (async () => {
            try {
              dashboardState.monthlyPower = await request('/api/power-cost-ledger', 'GET');
            } catch {
              dashboardState.monthlyPower = { state: 'unavailable', months: [] };
            }
          })()]);
          const missing = Object.values(dashboardState.metrics).filter((metric) => metric.state !== 'live').length;
          status.textContent = !missing ? '' : pulseMetric('workload_cpu').state !== 'live' ? 'No readings' : missing + (missing === 1 ? ' reading' : ' readings') + ' missing';
          renderPulse();
        })().finally(() => { pulseRequest = null; });
        return pulseRequest;
      }

      /* --------------------------------------------------------- activity */

      const FEED_PAGE = 40;
      const feedState = { payload: null, view: 'all', limit: FEED_PAGE, seen: null, loadedAt: 0, request: null, painted: {} };

      // Each region repaints only when its markup changes, so a quiet refresh
      // leaves focus, hover and finished animations alone.
      function paintFeed(element, key, markup) {
        if (feedState.painted[key] === markup) return;
        feedState.painted[key] = markup;
        element.innerHTML = markup;
      }

      // The busiest hour is named at rest; any other is read off the tape.
      const feedHours = plot(document.getElementById('feedHours'), (spot, view) => {
        const at = spot || view.peak;
        const { count, at: hour } = view.items[at.column].slot;
        const label = window.Feed.clock(new Date(hour));
        return { x: (at.column + .5) / 24, y: 1 - view.items[at.column].level, tag: '<b>' + count + '</b>' + (spot ? ' ' + label : ''), text: label + ', ' + count + (count === 1 ? ' event' : ' events') };
      });
      function paintHours(events, now) {
        const slots = window.Feed.hours(events, now);
        const most = Math.max(1, ...slots.map((slot) => slot.count));
        const view = window.Pulse.spectrum(slots.map((slot) => ({ slot, level: slot.count / most, tone: slot.failed ? 'high' : '' })));
        feedHours.paint({ ...view, peak: { line: 0, column: slots.findLastIndex((slot) => slot.count === most) } }, ticks(window.Pulse.hourTicks(slots[0].at / 1000, slots[23].at / 1000 + 3599)));
      }

      // `swap` marks a change of view: rows enter together. Otherwise only
      // events that were not in the previous snapshot announce themselves.
      function renderActivity(options) {
        const payload = feedState.payload;
        if (!payload) return;
        const F = window.Feed;
        const now = Date.now();
        const events = Array.isArray(payload.events) ? payload.events : [];
        const swap = Boolean(options && options.swap) || !feedState.seen;
        feedStateEl.dataset.state = F.stateOf(payload.state);
        paintFeed(feedHeadlineEl, 'headline', F.headlineMarkup(payload.state));
        paintFeed(feedCountersEl, 'counters', F.countersMarkup(payload.summary));
        paintFeed(feedFiltersEl, 'filters', F.filtersMarkup(events, feedState.view));
        paintFeed(feedAreasEl, 'areas', F.areasMarkup(events, feedState.view));
        paintHours(events, now);
        const visible = F.select(events, feedState.view);
        const fresh = swap ? new Set() : new Set(visible.filter((event) => !feedState.seen.has(event.id)).map((event) => event.id));
        feedListEl.classList.toggle('is-swapping', swap);
        paintFeed(feedListEl, 'list', F.listMarkup(visible, {
          limit: feedState.limit, fresh, now,
          empty: feedState.view === 'failed' ? 'Nothing failed' : 'Nothing',
        }));
        feedStatusEl.textContent = F.statusLine(payload);
        if (!feedState.seen && activePage === 'activity') fx.arrive(feedStateEl.parentElement);
        feedState.seen = new Set(events.map((event) => event.id));
      }

      async function loadActivity(options) {
        const force = Boolean(options && options.force);
        if (feedState.request) return feedState.request;
        // The server caches the feed for 30 seconds; sooner repeats add nothing.
        if (!force && feedState.payload && Date.now() - feedState.loadedAt < 20000) return undefined;
        if (!feedState.payload) paintFeed(feedListEl, 'list', window.Feed.waitingMarkup(24));
        if (force) setBtnLoading(feedRefreshBtn, true);
        feedState.request = (async () => {
          try {
            feedState.payload = await request(force ? '/api/activity?force=1' : '/api/activity', 'GET');
            feedState.loadedAt = Date.now();
            dashboardState.activity = feedState.payload;
            renderActivity();
            renderUpdatesPage();
          } catch (err) {
            feedStatusEl.textContent = feedState.payload ? 'Unavailable' : '';
            if (!feedState.payload) {
              feedStateEl.dataset.state = 'unknown';
              paintFeed(feedHeadlineEl, 'headline', window.Feed.headlineMarkup('unknown'));
              paintFeed(feedListEl, 'list', '<p class="feed-none">' + escapeHtml(err.message) + '</p>');
            }
          } finally {
            feedState.request = null;
            if (force) setBtnLoading(feedRefreshBtn, false);
          }
        })();
        return feedState.request;
      }

      // Area tags toggle; the fixed views behave like a segmented control.
      function setFeedView(view) {
        const next = String(view || 'all');
        feedState.view = next.startsWith('area:') && feedState.view === next ? 'all' : next;
        feedState.limit = FEED_PAGE;
        const pressed = feedAreasEl.contains(document.activeElement) ? feedAreasEl : feedFiltersEl;
        renderActivity({ swap: true });
        (pressed.querySelector('[aria-pressed="true"]') || feedFiltersEl.firstElementChild)?.focus({ preventScroll: true });
        // A chosen area is the last key, past the edge on a phone.
        feedFiltersEl.scrollLeft = feedState.view.startsWith('area:') ? feedFiltersEl.scrollWidth : 0;
        // A shorter list must start under the filter bar: bring a bar that has
        // scrolled away back to where it pins, or the list up to a pinned one.
        const bar = feedFiltersEl.parentElement.getBoundingClientRect();
        const ceiling = parseFloat(getComputedStyle(feedFiltersEl.parentElement).top) || 0;
        const top = feedListEl.getBoundingClientRect().top;
        if (bar.top < ceiling - 1) window.scrollBy({ top: bar.top - ceiling, behavior: 'auto' });
        else if (top < bar.bottom) window.scrollBy({ top: top - bar.bottom, behavior: 'auto' });
      }

      async function loadDashboard(options) {
        // Telemetry has its own loading state; a slow metrics query must not
        // delay rendering the operator controls returned by the other APIs.
        if (activePage === 'pulse') void loadPulse();
        if (activePage === 'activity' || activePage === 'updates') void loadActivity();
        const silent = Boolean(options && options.silent);
        if (!silent) {
          setLoadState();
          setBtnLoading(refreshAllBtn, true);
          if (!hasLoadedDashboard) {
            rowsEl.setAttribute('aria-busy', 'true');
            auditRowsEl.innerHTML = skeletonTableRows(2, 3);
          }
        }

        try {
          const [svcData, auditData, vpnData, tuningData, updatesData, helmUpdatesData, renovateData, travelData, dnsData] = await Promise.allSettled([
            exposureClient.list(),
            exposureClient.audit(),
            request('/api/transmission-vpn', 'GET'),
            request('/api/tuning', 'GET'),
            request('/api/image-updates', 'GET'),
            request('/api/helm-updates', 'GET'),
            request('/api/renovate', 'GET'),
            request('/api/travel', 'GET'),
            request('/api/dns-usage', 'GET'),
          ]);

          // Keep tuning evidence independent of unrelated dashboard failures.
          if (tuningData.status === 'fulfilled') {
            dashboardState.tuning = tuningData.value;
            renderPlanner(dashboardState.tuning);
          } else {
            dashboardState.tuning = null;
            renderPlanner(null);
          }
          dashboardState.audit = auditData.status === 'fulfilled' ? auditData.value.entries || [] : null;
          renderAudit(dashboardState.audit);
          if (svcData.status === 'fulfilled') {
            dashboardState.services = svcData.value.services || [];
            renderRows(dashboardState.services);
          } else if (!hasLoadedDashboard) {
            exposureMetaEl.textContent = 'Services unavailable';
            wallWord('Retry', () => loadDashboard());
          }
          if (vpnData.status === 'fulfilled') {
            dashboardState.vpn = vpnData.value;
            renderTransmissionVpn(dashboardState.vpn);
            if (!silent) setVpnMsg('');
          } else {
            dashboardState.vpn = null;
            renderTransmissionVpn(null);
            setVpnMsg(vpnData.reason.message, true);
          }
          if (updatesData.status === 'fulfilled') {
            dashboardState.updates = updatesData.value;
            renderUpdates(dashboardState.updates);
            if (!silent) setUpdatesMsg('');
          } else {
            dashboardState.updates = { items: [], error: updatesData.reason.message };
            renderUpdates();
            setUpdatesMsg(updatesData.reason.message, true);
          }
          if (helmUpdatesData.status === 'fulfilled') {
            dashboardState.helmUpdates = helmUpdatesData.value;
            renderHelmUpdates(dashboardState.helmUpdates);
            if (!silent) setHelmUpdatesMsg('');
          } else {
            dashboardState.helmUpdates = { items: [], error: helmUpdatesData.reason.message };
            renderHelmUpdates();
            setHelmUpdatesMsg(helmUpdatesData.reason.message, true);
          }
          if (renovateData.status === 'fulfilled') {
            renderRenovateStatus(renovateData.value);
            if (!silent) setRenovateMsg('');
          } else {
            renovateUnread(renovateData.reason.message);
            if (!silent) setRenovateMsg(renovateData.reason.message, true);
          }
          if (travelData && travelData.status === 'fulfilled') {
            dashboardState.travel = travelData.value;
            renderTravel(dashboardState.travel);
            if (!silent) setTravelMsg('');
          } else {
            dashboardState.travel = null;
            renderTravel(null);
            if (travelData && !silent) setTravelMsg(travelData.reason.message, true);
          }
          dashboardState.dns = dnsData.status === 'fulfilled' ? dnsData.value : { state: 'unavailable', detail: dnsData.reason.message };
          // Every other region has what it could get before this one fails the load.
          if (svcData.status !== 'fulfilled') throw svcData.reason;
          readAt = Date.now();
          setLoadState();
          renderOverview();
          hasLoadedDashboard = true;
          if (!silent) setMsg('');
        } catch (err) {
          setLoadState(err.message);
          if (!silent && activePage !== 'overview') setMsg(err.message, true);
        } finally {
          if (!silent) {
            rowsEl.removeAttribute('aria-busy');
            setBtnLoading(refreshAllBtn, false);
          }
        }
      }

      refreshAllBtn.onclick = () => { loadDashboard(); loadVitals(true); syncPlayback(true); void loadInventory(activePage, true); };
      updatesRefreshBtn.onclick = () => checkRegistries();
      updatesSearchInputEl.addEventListener('input', () => {
        updatesUi.query = updatesSearchInputEl.value || '';
        renderUpdatesPage();
      });
      updatesKindButtons.forEach((button) => {
        button.onclick = () => {
          updatesUi.kind = button.dataset.updatesKind;
          updatesKindButtons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
          renderUpdatesPage();
        };
      });
      renovateRunBtn.onclick = () => runRenovate();
      for (const [page, inventory] of Object.entries(inventories)) {
        inventory.button.onclick = () => loadInventory(page, true);
      }
      feedRefreshBtn.onclick = () => loadActivity({ force: true });
      feedFiltersEl.onclick = feedAreasEl.onclick = (event) => {
        const chip = event.target.closest('[data-feed-view]');
        if (chip) setFeedView(chip.dataset.feedView);
      };
      feedListEl.onclick = (event) => {
        const area = event.target.closest('[data-feed-view]');
        if (area) {
          setFeedView(area.dataset.feedView);
        } else if (event.target.closest('[data-feed-more]')) {
          feedState.limit += FEED_PAGE;
          renderActivity();
        }
      };
      siteDeployAllBtn.onclick = () => runAllSiteDeployments(siteDeployAllBtn);
      newSecretBtn.onclick = newSecret;
      secretSaveBtn.onclick = commitSecret;
      secretDeleteBtn.onclick = deleteSecret;
      secretCloseBtn.onclick = () => { if (leaveSecret()) closeSecret({ focus: true }); };
      secretAddKeyBtn.onclick = () => {
        const row = addSecretKey();
        row.querySelector('.secret-key-name').focus({ preventScroll: true });
        row.scrollIntoView({ block: 'nearest' });
        syncSecret();
      };
      // From auto, the first press goes to the other theme, then around.
      themeBtn.onclick = () => {
        const order = ['system', resolvedThemeMode('system') === 'dark' ? 'light' : 'dark', resolvedThemeMode('system')];
        switchTheme(order[(order.indexOf(storedThemeMode()) + 1) % 3]);
      };
      if (themeMedia) {
        themeMedia.addEventListener('change', () => {
          if (storedThemeMode() === 'system') applyThemeMode('system');
        });
      }
      secretsSearchInputEl.addEventListener('input', findSecrets);
      secretsListEl.addEventListener('click', (event) => {
        const line = event.target.closest('.cf-line');
        if (!line) return;
        if (line.getAttribute('aria-expanded') !== 'true') openSecret(line.dataset.secretNamespace, line.dataset.secretName);
        else if (leaveSecret()) closeSecret();
      });
      document.getElementById('secrets').addEventListener('keydown', (event) => {
        if (event.isComposing) return;
        const line = event.target.closest('.cf-line');
        const finding = event.target === secretsSearchInputEl;
        const lines = secretLines().filter((entry) => !entry.hidden && !entry.closest('[hidden]'));
        if (event.key === 'Escape' && dashboardState.selectedSecret && (line || secretPanelEl.contains(event.target))) {
          if (leaveSecret()) closeSecret({ focus: true });
        } else if ((line || finding) && /^Arrow(Up|Down)$/.test(event.key)) {
          (lines[lines.indexOf(line) + (event.key === 'ArrowDown' ? 1 : -1)] || (line && event.key === 'ArrowUp' ? secretsSearchInputEl : null))?.focus();
        } else if (finding && event.key === 'Enter' && secretsSearchInputEl.value.trim()) {
          lines[0]?.click();
        } else if (event.key === 'Enter' && event.target.matches('.secret-key-name')) {
          const row = event.target.closest('.cf-row');
          showSecretValue(row, true).then(() => row.querySelector('.secret-key-value').focus());
        } else return;
        event.preventDefault();
      });
      secretPanelEl.addEventListener('input', (event) => {
        const row = event.target.closest('.cf-row');
        if (row) {
          if (event.target.matches('.secret-key-value')) secretRowState.get(row).typed = event.target.value;
          else if (/\s/.test(event.target.value)) event.target.value = event.target.value.replace(/\s+/g, '');
          event.target.previousElementSibling.textContent = event.target.value + '\u200b';
        }
        syncSecret();
      });
      secretKeyRowsEl.addEventListener('click', (event) => {
        const row = event.target.closest('.cf-row');
        if (!row || row.classList.contains('is-removing')) return;
        if (event.target.closest('.secret-copy-btn')) copySecretValue(event.target);
        else if (event.target.closest('.secret-remove-key-btn')) removeSecretKey(row);
        else if (event.target.closest('.secret-reveal-btn')) showSecretValue(row, event.target.textContent === 'Show');
        else if (event.target.closest('.cf-cover')) showSecretValue(row, true);
      });
      // Each count jumps to its list.
      updatesCountsEl.onclick = (event) => {
        const target = document.getElementById(event.target.closest('[data-updates-jump]')?.dataset.updatesJump || '');
        if (!target) return;
        target.tabIndex = -1;
        target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
        target.focus({ preventScroll: true });
      };
      siteDeployListEl.onclick = async (event) => {
        const runButton = event.target.closest('[data-site-deploy-run]');
        if (runButton) await runSiteDeployment(runButton.dataset.siteDeployRun, runButton);
      };

      jobsListEl.onclick = async (event) => {
        const saveButton = event.target.closest('[data-job-save]');
        const runButton = event.target.closest('[data-job-run]:not([data-job-log])');
        const logButton = event.target.closest('[data-job-log][data-job-run]');
        if (saveButton) {
          await saveJobConfig(saveButton.dataset.jobSave, saveButton);
          return;
        }
        if (runButton) {
          await runJobNow(runButton.dataset.jobRun, runButton);
          return;
        }
        if (logButton) {
          await loadJobLogs(logButton.dataset.jobLog, logButton.dataset.jobRun, logButton);
        }
      };

      const jobUnder = (event) => event.target.closest('[data-job-card], [data-ring]');
      for (const surface of [jobsListEl, jobsDialEl]) {
        surface.addEventListener('pointerover', (event) => { const node = jobUnder(event); lightRing(node && (node.dataset.ring || node.dataset.jobCard)); });
        surface.addEventListener('pointerleave', () => lightRing());
      }
      jobsListEl.addEventListener('focusin', (event) => lightRing(jobUnder(event)?.dataset.jobCard));
      jobsListEl.addEventListener('focusout', () => lightRing());
      jobsListEl.addEventListener('toggle', (event) => {
        const id = jobUnder(event)?.dataset.jobCard;
        if (!id) return;
        openedJob = event.target.open ? id : openedJob === id ? '' : openedJob;
        lightRing();
      }, true);
      jobsDialEl.addEventListener('click', (event) => {
        const id = jobUnder(event)?.dataset.ring;
        const row = id && jobsListEl.querySelector('[data-job-card="' + CSS.escape(id) + '"] .job-details');
        if (!row) return;
        row.open = !row.open;
        if (row.open) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });

      // The names fill the screen, so the log opens below it and the page moves down.
      auditEl.querySelector('summary').onclick = () => {
        if (!auditEl.open) requestAnimationFrame(() => accessFootEl.scrollIntoView({ block: 'start', behavior: scrollMotion() }));
      };

      emergencyBtn.onclick = async () => {
        if (!confirm('Stop every share and agent access?')) return;
        const open = (dashboardState.services || []).filter((svc) => svc.enabled);
        await runExposure({
          btn: emergencyBtn,
          busy: { text: 'Closing everything…', detail: open.length ? namesOf(open) : '' },
          request: () => exposureClient.disableAll(),
          done: () => ({ text: 'Everything is private', detail: open.length ? namesOf(open) + ' closed' : 'nothing was public' }),
          fail: 'Couldn\'t close everything',
        });
      };

      async function setTransmissionVpnMode(mode) {
        const nextMode = mode === 'vpn' ? 'vpn' : 'direct';
        const prompt = nextMode === 'vpn'
          ? 'Route Transmission through the VPN?'
          : 'Route Transmission directly?';
        if (!confirm(prompt)) return;
        try {
          mutationInFlight += 1;
          setBtnLoading(vpnSwitch, true);
          setVpnMsg('Requesting ' + nextMode + '…');
          const payload = await request('/api/transmission-vpn', 'POST', { mode: nextMode });
          renderTransmissionVpn(payload);
          setVpnMsg('Route requested · ' + nextMode);
          await loadDashboard({ silent: true });
        } catch (err) {
          setVpnMsg(err.message, true);
        } finally {
          mutationInFlight = Math.max(0, mutationInFlight - 1);
          vpnSwitch.classList.remove('is-loading');
          if (transmissionVpnState) renderTransmissionVpn(transmissionVpnState);
        }
      }

      vpnSwitch.onclick = () => setTransmissionVpnMode(vpnSwitch.getAttribute('aria-checked') === 'true' ? 'direct' : 'vpn');
      if (travelDirectBtn) travelDirectBtn.onclick = () => setTransmissionVpnMode('direct');
      if (travelVpnBtn) travelVpnBtn.onclick = () => setTransmissionVpnMode('vpn');

      if (travelDisableSharesBtn) {
        // Travel closes temporary shares only; agent access is not travel posture.
        travelDisableSharesBtn.onclick = async () => {
          if (!confirm('Disable all temporary shares?')) return;
          const services = dashboardState.services || [];
          const open = services.filter((svc) => svc.enabled && !isAgent(svc));
          const agentOn = services.some((svc) => svc.enabled && isAgent(svc));
          await runExposure({
            btn: travelDisableSharesBtn,
            busy: { text: 'Closing ' + open.length + (open.length === 1 ? ' share…' : ' shares…'), detail: namesOf(open) },
            request: async () => ({ services: (await Promise.all(open.map((svc) => exposureClient.disable(svc.id)))).map((reply) => reply && reply.service) }),
            done: () => ({ text: 'Shares closed', detail: namesOf(open) + (agentOn ? ' · agent access kept' : '') }),
            fail: 'Couldn\'t close shares',
          });
        };
      }

      if (travelExposureLink) {
        travelExposureLink.addEventListener('click', (event) => {
          event.preventDefault();
          setActivePage('exposure');
        });
      }

      pageLinks.forEach((link) => {
        link.addEventListener('click', (event) => {
          const target = normalizePage(link.getAttribute('href'));
          if (!target) return;
          event.preventDefault();
          fx.turn(() => setActivePage(target, { focus: true }));
        });
      });

      // Only a reload keeps its place on the page.
      window.addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });
      window.addEventListener('hashchange', () => {
        fx.turn(() => setActivePage(window.location.hash, { replace: true, focus: true }));
      });

      // Telemetry refreshes only for the page that is on screen.
      function refreshVisibleTelemetry() {
        if (document.visibilityState !== 'visible') return;
        if (activePage === 'pulse') loadPulse({ silent: true });
        if (activePage === 'overview') loadVitals();
        if (activePage === 'activity') loadActivity();
        // Renovate runs and Flux rollouts move on their own; keep the page honest.
        if (activePage === 'updates') { loadActivity(); loadRenovateStatus(); loadUpdates(); loadHelmUpdates(); }
      }
      setInterval(refreshVisibleTelemetry, 60000);
      document.documentElement.classList.toggle('is-backgrounded', document.hidden);
      document.addEventListener('visibilitychange', () => {
        document.documentElement.classList.toggle('is-backgrounded', document.hidden);
        refreshVisibleTelemetry();
        if (activePage === 'deploy' && !document.hidden) void loadSiteDeployments();
        syncPlayback();
      });
      setInterval(tickExpiryCountdowns, 1000);

      /* ------------------------------------------------- presentation */

      document.querySelectorAll('.search-shell input').forEach(fx.clearable);
      fx.glide(navTabs, navTabs.querySelector('.nav-indicator'), '[aria-current="page"]', 'x');
      // Where the names run wider than the screen, the current one comes to the
      // middle: on a page change, a fold or turn of the device, a late font, and
      // a count that widens one of them.
      function centreCurrentTab() {
        const tab = navTabs.querySelector('[aria-current="page"]');
        if (tab && navTabs.scrollWidth > navTabs.clientWidth) navTabs.scrollTo({ left: tab.offsetLeft - (navTabs.clientWidth - tab.offsetWidth) / 2, behavior: document.documentElement.classList.contains('is-opening') ? 'auto' : 'smooth' });
      }
      new MutationObserver(centreCurrentTab).observe(navTabs, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
      const navSizes = new ResizeObserver(centreCurrentTab);
      [navTabs, ...navTabs.querySelectorAll('.tab')].forEach((node) => navSizes.observe(node));
      document.fonts?.ready.then(centreCurrentTab);

      // Figures roll to a new value and stay still when it has not changed.
      const rolledFigures = new Map();
      function rollFigures() {
        document.querySelectorAll('[data-roll]:not([data-rolled])').forEach((node) => {
          const label = node.closest('.digest-head, .vital, .figure, dl > div')?.querySelector('h2, .vital-label, strong + span, dt');
          const key = (node.closest('[id]')?.id || '') + '|' + (label?.textContent || '');
          node.dataset.rolled = '1';
          fx.roll(node, node.dataset.roll, rolledFigures.get(key));
          rolledFigures.set(key, node.dataset.roll);
        });
      }
      new MutationObserver(rollFigures).observe(document.getElementById('mainContent'), { childList: true, subtree: true });

      // The clock lands on each whole second. Minutes turn over like an odometer,
      // and a dot carries the seconds round them on the compositor.
      const clockEl = document.getElementById('clock');
      clockEl.innerHTML = '<span class="sr-only"></span><span class="clock-hm" aria-hidden="true"></span><span aria-hidden="true">SGT</span><span class="clock-sweep"></span>';
      const [clockLabel, clockHm, , clockSweep] = clockEl.children;
      const clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      let clockTimer = 0;
      function tickClock(animate) {
        const now = new Date();
        const part = Object.fromEntries(clockFormat.formatToParts(now).map((entry) => [entry.type, entry.value]));
        const hm = part.hour + ':' + part.minute;
        const moving = animate && !document.hidden && clockEl.getClientRects().length > 0;
        fx.tick(clockHm, hm, { animate: moving });
        if (clockLabel.textContent !== hm + ' Singapore time') {
          clockLabel.textContent = hm + ' Singapore time';
          clockEl.dateTime = hm;
          paintDial();
        }
        tickOverview(now, part, animate && !document.hidden);
        // Pin the sweep to the wall clock on load, on return and once a minute.
        const sweep = (!moving || part.second === '00') && clockSweep.getAnimations?.()[0];
        if (sweep) sweep.currentTime = Number(part.second) * 1000 + now.getMilliseconds();
      }
      function scheduleClock() {
        clearTimeout(clockTimer);
        clockTimer = setTimeout(() => { tickClock(true); scheduleClock(); }, 1000 - (Date.now() % 1000) + 8);
      }

      // Overview reads the same second in numerals that bend from one into the
      // next, between the day and how old the readings are.
      const overviewClockEl = document.getElementById('overviewClock');
      overviewClockEl.innerHTML = '<span class="sr-only"></span><span></span>';
      const [overviewClockLabel, overviewStrokes] = overviewClockEl.children;
      const overviewClock = fx.strokes(overviewStrokes, looks);
      const overviewDateEl = document.getElementById('overviewDate');
      const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: CLOCK_ZONE, weekday: 'short', day: 'numeric', month: 'short' });
      let opened = 0;
      function tickOverview(now, part, animate) {
        const hm = part.hour + ':' + part.minute;
        if (overviewClockLabel.textContent !== hm) {
          overviewClockLabel.textContent = hm;
          overviewClockEl.dateTime = hm;
          overviewDateEl.textContent = dayFormat.format(now).replace(',', '');
          paintAge();
        }
        // It opens on the second at which it has finished opening.
        if (!overviewClockEl.getClientRects().length || (animate && now < opened)) return;
        overviewClock[animate ? 'turn' : 'show'](part.hour + part.minute + part.second);
      }
      function openOverviewClock() {
        opened = Date.now() + overviewClock.unfold((wait) => clockFormat.format(Date.now() + wait).replace(/:/g, ''));
      }

      tickClock(false);
      scheduleClock();
      // Hidden tabs throttle timers; a returning tab snaps to the time without replaying motion.
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) return;
        tickClock(false);
        scheduleClock();
      });

      // Everything reachable by pointer is reachable from the palette.
      const commandPalette = fx.palette({
        getCommands() {
          const commands = pageLinks.map((link) => ({
            group: 'Go to',
            label: link.dataset.pageTitle,
            run: () => fx.turn(() => setActivePage(link.getAttribute('href'), { focus: true })),
          }));
          commands.push({ group: 'Run', label: 'Refresh', hint: 'all data', run: () => refreshAllBtn.click() });
          if (!renovateRunBtn.disabled) commands.push({ group: 'Run', label: 'Run Renovate', run: () => runRenovate() });
          const renovateIssue = dashboardState.renovate && dashboardState.renovate.dashboardIssueUrl;
          if (renovateIssue) commands.push({ group: 'Run', label: 'Open Renovate dashboard', hint: 'GitHub', run: () => window.open(renovateIssue, '_blank', 'noopener') });
          commands.push(
            { group: 'Run', label: 'Check for updates', hint: 'registries + charts', run: () => { setActivePage('updates'); checkRegistries(); } },
            { group: 'Run', label: 'Deploy all sites', hint: 'flux reconcile', run: () => { setActivePage('deploy'); runAllSiteDeployments(siteDeployAllBtn); } },
          );
          if (transmissionVpnState) {
            const next = transmissionVpnState.desiredMode === 'vpn' ? 'direct' : 'vpn';
            commands.push({ group: 'Run', label: 'Route Transmission ' + next, hint: 'asks first', run: () => setTransmissionVpnMode(next) });
          }
          commands.push({ group: 'Run', label: 'Stop all public access', hint: 'asks first', danger: true, run: () => emergencyBtn.click() });
          for (const mode of ['system', 'light', 'dark']) {
            commands.push({ group: 'Theme', label: mode === 'system' ? 'Auto' : mode[0].toUpperCase() + mode.slice(1), keywords: 'theme appearance system', run: () => switchTheme(mode) });
          }
          for (const service of dashboardState.services || []) {
            if (isAgent(service)) {
              commands.push({
                group: 'Public access',
                label: service.name || service.id,
                hint: 'agent ' + (service.enabled ? 'on' : 'off'),
                keywords: [service.id, service.publicHost, 'agent token'].join(' '),
                run: () => {
                  setActivePage('exposure');
                  const node = agentAccessEl.querySelector('[data-agent-id="' + service.id + '"]');
                  if (!node) return;
                  node.scrollIntoView({ block: 'center' });
                  node.querySelector('.wl-switch').focus({ preventScroll: true });
                },
              });
              continue;
            }
            commands.push({
              group: 'Public access',
              label: service.name || service.id,
              hint: service.enabled ? 'public · ' + fmtExpiry(service.expiresAt, true).text : 'private',
              keywords: [service.id, service.publicHost].join(' '),
              run: () => {
                setActivePage('exposure');
                if (openShareId !== service.id) openSharePanel(service.id);
              },
            });
          }
          return commands;
        },
      });
      const paletteBtn = document.getElementById('paletteBtn');
      paletteBtn.title = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl K';
      paletteBtn.onclick = () => commandPalette.open();
      document.addEventListener('keydown', (event) => {
        const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) || event.target.isContentEditable;
        const plain = !typing && !event.metaKey && !event.ctrlKey && !event.altKey;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
          event.preventDefault();
          commandPalette.toggle();
        } else if (event.key === '/' && plain) {
          event.preventDefault();
          commandPalette.open();
        } else if (plain && !event.repeat && activePage === 'travel' && /^[1-9]$/.test(event.key) && !document.querySelector('dialog[open]')) {
          travelBundlesEl.querySelector('[aria-keyshortcuts="' + event.key + '"]')?.click();
        }
      });

      renderVitals();
      renderSign([]);
      document.getElementById('secretsRest').textContent = window.Looks.cipher('', 16000);
      paintLinks(travelBundlesEl, window.Looks.gates(null));
      renderUpdatesPage();
      applyThemeMode(storedThemeMode());
      setActivePage(window.location.hash || '#overview', { replace: true });
      loadDashboard();
      setTimeout(() => document.documentElement.classList.remove('is-opening'), 1800);
