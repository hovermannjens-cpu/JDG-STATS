/**
 * JDG Dartgarage PWA — App Controller
 * Login per persönlicher PIN, Kopfzeilen-Navigation (◀ [Überschrift] ▶),
 * Firebase Live-Turnier-Alarm (Pop-up + Vibration), Statistiken, Best/Worst,
 * Spielvergleich, 12er-Spieltage (inkl. Tabelle & Turnierbaum) & Grand Champion Vollbild.
 */
(function () {
  'use strict';

  const Engine = window.JdgStatsEngine;
  const AUTH_STORAGE_KEY = 'jdg_pwa_logged_player_v2';
  const ALERT_CALLKEY_STORAGE = 'jdg_pwa_last_alarm_key_v2';

  const PAGES = [
    { id: 'live', title: 'Live-Turnier' },
    { id: 'stats', title: 'Statistiken' },
    { id: 'best', title: 'Best Stats' },
    { id: 'worst', title: 'Worst Stats' },
    { id: 'compare', title: 'Spielvergleich' },
    { id: 'gamedays', title: 'Spieltage' },
    { id: 'champion', title: 'Aktueller Grand Champion' }
  ];

  const appState = {
    players: [],
    playersById: new Map(),
    seasons: [],
    matchesBySeason: {},
    bracketsBySeason: {},
    liveConfig: { enabled: false, databaseUrl: '' },
    liveState: null,

    loggedPlayer: null,
    loginCandidate: null,
    loginSearch: '',

    currentPageIndex: 1, // Default: Statistiken; wechselt auf 0 (Live-Turnier) falls Turnier aktiv
    hasAppliedInitialLiveRoute: false,
    selectedSeasonId: null,
    selectedGamedayId: null,
    comparePlayerIndex: 0,
    liveStatsSortBy: 'average', // 'average' | 'checkoutPercent'
    lastAlarmCallKey: localStorage.getItem(ALERT_CALLKEY_STORAGE) || ''
  };

  let firebaseEventSource = null;
  let firebasePollTimer = null;

  const escapeHtml = (s) => String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const fetchJson = async (path, fallback) => {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (!res.ok) return fallback;
      return await res.json();
    } catch (_) {
      return fallback;
    }
  };

  const slugifyName = (name) => String(name || '')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

  const getPhotoCandidates = (playerId, name) => {
    const list = [];
    if (playerId) {
      list.push(`photos/${playerId}.jpg`, `photos/${playerId}.png`, `photos/${playerId}.webp`);
    }
    const rawUnderscore = String(name || '').trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, '_');
    const slug = slugifyName(name);
    [rawUnderscore, slug].filter(Boolean).forEach((key) => {
      ['jpg', 'png', 'webp'].forEach((ext) => {
        const candidate = `photos/${key}.${ext}`;
        if (!list.includes(candidate)) list.push(candidate);
      });
    });
    return list;
  };

  const getSeasonMatches = (seasonId) => appState.matchesBySeason[String(seasonId)] || [];
  const getSeasonBrackets = (seasonId) => appState.bracketsBySeason[String(seasonId)] || {};

  const getAllMatches = () => Object.values(appState.matchesBySeason).flat();
  const getAllGamedays = () => appState.seasons.flatMap(s => s.gamedays || []);
  const getAllBrackets = () => Object.assign({}, ...Object.values(appState.bracketsBySeason));

  const initData = async () => {
    const [players, seasons, liveConfig] = await Promise.all([
      fetchJson('data/players.json', []),
      fetchJson('data/seasons.json', []),
      fetchJson('data/live_config.json', { enabled: false, databaseUrl: '' })
    ]);

    appState.players = Array.isArray(players) ? players : [];
    appState.playersById = new Map(appState.players.map(p => [Number(p.id), p]));
    appState.seasons = Array.isArray(seasons) ? seasons : [];
    appState.liveConfig = liveConfig || { enabled: false, databaseUrl: '' };

    // Optionaler URL-Parameter ?fb=... zum direkten Testen einer Firebase URL
    try {
      const fbParam = new URLSearchParams(window.location.search).get('fb');
      if (fbParam) {
        appState.liveConfig = { enabled: true, databaseUrl: fbParam.replace(/\/+$/, '').replace(/\.json$/i, '') };
      }
    } catch (_) {}

    const activeSeason = appState.seasons.find(s => s.isActive) || appState.seasons[0] || null;
    appState.selectedSeasonId = activeSeason ? activeSeason.id : 1;

    await Promise.all(
      appState.seasons.map(async (s) => {
        const [mList, bMap] = await Promise.all([
          fetchJson(`data/matches_season_${s.id}.json`, []),
          fetchJson(`data/brackets_season_${s.id}.json`, {})
        ]);
        appState.matchesBySeason[String(s.id)] = Array.isArray(mList) ? mList : [];
        appState.bracketsBySeason[String(s.id)] = (bMap && typeof bMap === 'object') ? bMap : {};
      })
    );

    // Gespeicherten Login wiederherstellen
    try {
      const saved = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || 'null');
      if (saved?.id) {
        const found = appState.players.find(p => Number(p.id) === Number(saved.id));
        if (found) appState.loggedPlayer = found;
      }
    } catch (_) {}
  };

  // ==========================================================================
  // FIREBASE REALTIME STREAM & HANDY-ALARM (Pop-up + Vibration)
  // ==========================================================================
  const handleIncomingLiveState = (nextState) => {
    appState.liveState = nextState && typeof nextState === 'object' ? nextState : null;

    if (!appState.hasAppliedInitialLiveRoute) {
      appState.hasAppliedInitialLiveRoute = true;
      if (appState.liveState?.tournamentActive) {
        appState.currentPageIndex = 0; // Live-Turnier
      }
    }

    checkPersonalLiveAlarm();
    if (appState.loggedPlayer) {
      renderHeaderAndBanner();
      if (PAGES[appState.currentPageIndex]?.id === 'live') {
        renderCurrentPage();
      }
    }
  };

  const connectFirebaseLive = () => {
    const dbUrl = String(appState.liveConfig?.databaseUrl || '').trim().replace(/\/+$/, '').replace(/\.json$/i, '');
    if (!dbUrl || appState.liveConfig?.enabled === false) return;

    const liveUrl = `${dbUrl}/jdg_live.json`;

    const pollOnce = async () => {
      const data = await fetchJson(liveUrl, null);
      if (data !== null) handleIncomingLiveState(data);
    };

    pollOnce();

    if (typeof EventSource !== 'undefined') {
      try {
        if (firebaseEventSource) firebaseEventSource.close();
        firebaseEventSource = new EventSource(liveUrl);
        firebaseEventSource.addEventListener('put', (ev) => {
          try {
            const payload = JSON.parse(ev.data || '{}');
            if (payload.path === '/' || !payload.path) {
              handleIncomingLiveState(payload.data);
            } else {
              pollOnce();
            }
          } catch (_) {}
        });
        firebaseEventSource.addEventListener('patch', () => pollOnce());
      } catch (_) {}
    }

    if (firebasePollTimer) clearInterval(firebasePollTimer);
    firebasePollTimer = setInterval(pollOnce, 15000);
  };

  const checkPersonalLiveAlarm = () => {
    if (!appState.loggedPlayer || !appState.liveState?.tournamentActive) return;
    const myPs = appState.liveState?.playerStates?.[String(Number(appState.loggedPlayer.id))];
    if (!myPs || !myPs.callKey) return;
    if (!['playing_now', 'freilos', 'up_next'].includes(myPs.status)) return;
    if (myPs.callKey === appState.lastAlarmCallKey) return;

    appState.lastAlarmCallKey = myPs.callKey;
    try { localStorage.setItem(ALERT_CALLKEY_STORAGE, myPs.callKey); } catch (_) {}

    const overlay = document.getElementById('live-alarm-modal');
    const badge = document.getElementById('alarm-badge');
    const title = document.getElementById('alarm-title');
    const sub = document.getElementById('alarm-subtitle');
    const meta = document.getElementById('alarm-meta');

    if (myPs.status === 'playing_now') {
      badge.textContent = '🎯 DU BIST DRAN!';
      title.textContent = `Scheibe ${myPs.boardNumber || 1}`;
      sub.textContent = `Gegner: ${(myPs.opponentNames || []).join(' & ') || '—'}`;
      meta.textContent = myPs.partnerNames?.length
        ? `Dein Partner: ${myPs.partnerNames.join(', ')} • Bitte ans Oche treten!`
        : 'Bitte direkt an die Dartscheibe treten!';
    } else if (myPs.status === 'freilos') {
      badge.textContent = '🎉 FREILOS!';
      title.textContent = 'Runde weiter';
      sub.textContent = myPs.label || 'Du hast in dieser Runde ein Freilos.';
      meta.textContent = 'Du musst aktuell an keine Scheibe.';
    } else {
      badge.textContent = '⏳ GLEICH DRAN';
      title.textContent = myPs.boardNumber ? `Scheibe ${myPs.boardNumber}` : 'Nächstes Match';
      sub.textContent = `Gegner: ${(myPs.opponentNames || []).join(' & ') || '—'}`;
      meta.textContent = 'Mach dich bereit — dein Spiel startet in Kürze.';
    }

    overlay.style.display = 'flex';
    // Q3 = b: Vibration ohne Ton
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([250, 100, 250, 100, 350]);
      }
    } catch (_) {}
  };

  // ==========================================================================
  // LOGIN RENDERING & FLOW
  // ==========================================================================
  const renderLoginScreen = () => {
    const loginView = document.getElementById('login-view');
    const mainApp = document.getElementById('main-app');
    if (appState.loggedPlayer) {
      loginView.style.display = 'none';
      mainApp.style.display = 'block';
      return;
    }

    loginView.style.display = 'flex';
    mainApp.style.display = 'none';

    const grid = document.getElementById('login-player-grid');
    const q = appState.loginSearch.trim().toLowerCase();
    const filtered = appState.players.filter(p => !q || p.name.toLowerCase().includes(q));

    grid.innerHTML = filtered.map((p) => {
      const sel = appState.loginCandidate && Number(appState.loginCandidate.id) === Number(p.id);
      return `<button type="button" class="login-player-chip ${sel ? 'selected' : ''}" data-pid="${p.id}">${escapeHtml(p.name)}</button>`;
    }).join('');

    const pinBox = document.getElementById('login-pin-box');
    if (appState.loginCandidate) {
      pinBox.style.display = 'block';
      document.getElementById('login-selected-name').textContent = appState.loginCandidate.name;
    } else {
      pinBox.style.display = 'none';
    }
  };

  const attemptLogin = () => {
    const cand = appState.loginCandidate;
    if (!cand) return;
    const pinInp = document.getElementById('login-pin-input');
    const errEl = document.getElementById('login-error-msg');
    const pin = (pinInp.value || '').trim();

    if (!Engine.verifyPlayerPin(cand, pin)) {
      errEl.textContent = '❌ Falsche PIN! Bitte persönliche Spieler-PIN prüfen.';
      pinInp.select();
      pinInp.focus();
      return;
    }

    errEl.textContent = '';
    pinInp.value = '';
    appState.loggedPlayer = cand;
    appState.loginCandidate = null;
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ id: cand.id, name: cand.name }));
    } catch (_) {}

    renderLoginScreen();
    renderHeaderAndBanner();
    renderCurrentPage();
    checkPersonalLiveAlarm();
  };

  // ==========================================================================
  // HEADER & STICKY LIVE BANNER
  // ==========================================================================
  const renderHeaderAndBanner = () => {
    const page = PAGES[appState.currentPageIndex] || PAGES[1];
    const header = document.getElementById('pwa-header');
    const content = document.getElementById('pwa-content');
    const isChampPage = page.id === 'champion';

    header.classList.toggle('is-champion-overlay', isChampPage);
    content.classList.toggle('is-fullscreen-champion', isChampPage);

    document.getElementById('header-user-name').textContent = appState.loggedPlayer?.name || '—';
    document.getElementById('header-page-title').textContent = page.title;

    const dotsWrap = document.getElementById('header-dots');
    dotsWrap.innerHTML = PAGES.map((p, idx) =>
      `<span class="header-dot ${idx === appState.currentPageIndex ? 'active' : ''}" data-pidx="${idx}" title="${escapeHtml(p.title)}"></span>`
    ).join('');

    const isLiveActive = Boolean(appState.liveState?.tournamentActive);
    document.getElementById('header-live-badge').style.display = isLiveActive ? 'inline-block' : 'none';

    const banner = document.getElementById('sticky-live-banner');
    if (isLiveActive && !isChampPage && page.id !== 'live') {
      const myPs = appState.liveState?.playerStates?.[String(Number(appState.loggedPlayer?.id))];
      banner.style.display = 'flex';
      banner.className = 'sticky-live-banner';
      if (myPs?.status === 'playing_now') {
        banner.classList.add('is-now');
        banner.innerHTML = `<span>🎯 ${escapeHtml(myPs.label)}</span><span>Zur Live-Ansicht →</span>`;
      } else if (myPs?.status === 'freilos') {
        banner.classList.add('is-bye');
        banner.innerHTML = `<span>🎉 ${escapeHtml(myPs.label)}</span><span>Zur Live-Ansicht →</span>`;
      } else {
        banner.innerHTML = `<span>⚡ Live-Turnier läuft: ${escapeHtml(myPs?.label || 'Boards ansehen')}</span><span>Öffnen →</span>`;
      }
    } else {
      banner.style.display = 'none';
    }
  };

  // ==========================================================================
  // SEITEN-RENDERER (1 bis 7)
  // ==========================================================================
  const renderLivePage = () => {
    const live = appState.liveState;
    if (!live || !live.tournamentActive) {
      return `
        <div class="pwa-card" style="text-align: center; padding: 28px 16px;">
          <div style="font-size: 2.2rem; margin-bottom: 8px;">🎯</div>
          <h2 style="margin: 0 0 6px 0;">Aktuell kein Live-Turnier aktiv</h2>
          <p style="margin: 0; font-size: 0.86rem; color: #94a3b8;">
            Sobald das nächste Turnier auf dem Garage-PC gestartet wird, erscheinen hier in Echtzeit deine Scheiben-Aufrufe, alle 5 Boards und die Live-Turnier-Statistiken.
          </p>
        </div>
      `;
    }

    const mySid = String(Number(appState.loggedPlayer?.id));
    const myPs = live.playerStates?.[mySid];
    const phase = live.phase || 'dyp';
    const boards = Array.isArray(live.boards) ? live.boards : [];

    let statusBannerColor = 'rgba(66,153,225,0.16)';
    let statusBorder = 'rgba(66,153,225,0.45)';
    if (myPs?.status === 'playing_now') {
      statusBannerColor = 'rgba(56,178,172,0.22)';
      statusBorder = '#38b2ac';
    } else if (myPs?.status === 'freilos') {
      statusBannerColor = 'rgba(246,173,85,0.2)';
      statusBorder = '#f6ad55';
    }

    // Live-Turnier-Statistik-Abteil: 2v2 Livetabelle ODER 1v1 Live-Stats sortiert nach Avg / CO%
    let liveStatsHtml = '';
    if (phase === 'dyp') {
      const rows = Array.isArray(live.dypStandings) ? live.dypStandings : [];
      liveStatsHtml = `
        <div class="pwa-card">
          <div class="pwa-card-title">
            <span>📊 Live-Turnier-Statistik • 2v2 Livetabelle (Runde ${live.currentRound || 1})</span>
          </div>
          ${rows.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Noch keine 2v2-Ergebnisse eingetragen.</div>` : `
            <div class="table-scroll">
              <table class="pwa-table">
                <thead>
                  <tr><th>#</th><th>Spieler</th><th>Pkt</th><th>S / N</th><th>Legs</th></tr>
                </thead>
                <tbody>
                  ${rows.map(r => `
                    <tr style="${Number(r.playerId) === Number(mySid) ? 'background:rgba(56,178,172,0.18);font-weight:800;' : ''}">
                      <td>${r.rank}.</td>
                      <td>${escapeHtml(r.name)}</td>
                      <td><strong>${r.points}</strong></td>
                      <td>${r.wins} / ${r.losses}</td>
                      <td>${r.legsWon}:${r.legsLost}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
    } else {
      const koPlayers = [...(live.koLiveStats?.players || [])];
      const sortKey = appState.liveStatsSortBy === 'checkoutPercent' ? 'checkoutPercent' : 'average';
      koPlayers.sort((a, b) => Number(b[sortKey] || 0) - Number(a[sortKey] || 0));

      liveStatsHtml = `
        <div class="pwa-card">
          <div class="pwa-card-title">
            <span>📊 Live-Turnier-Statistik • 1v1 K.O.</span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn-pwa-outline ${sortKey === 'average' ? 'active' : ''}" data-live-sort="average">Nach Avg</button>
              <button type="button" class="btn-pwa-outline ${sortKey === 'checkoutPercent' ? 'active' : ''}" data-live-sort="checkoutPercent">Nach CO-%</button>
            </div>
          </div>
          ${koPlayers.length === 0 ? `
            <div style="color:#94a3b8;font-size:0.84rem;">
              Sobald das erste 1v1-Match mit Autodarts beendet ist, erscheinen hier Live-Average, Checkout-%, Waschmaschinen-Counter &amp; Leberhaken-Counter.
            </div>
          ` : `
            <div class="table-scroll">
              <table class="pwa-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Spieler</th>
                    <th>Avg</th>
                    <th>CO-%</th>
                    <th>180</th>
                    <th>🧺 26er</th>
                    <th>🥊 D1</th>
                    <th>HF</th>
                  </tr>
                </thead>
                <tbody>
                  ${koPlayers.map((p, idx) => `
                    <tr style="${Number(p.playerId) === Number(mySid) ? 'background:rgba(56,178,172,0.18);font-weight:800;' : ''}">
                      <td>${idx + 1}.</td>
                      <td>${escapeHtml(p.name)}</td>
                      <td><strong>${Number(p.average || 0).toFixed(2)}</strong></td>
                      <td>${Number(p.checkoutPercent || 0).toFixed(1)}%</td>
                      <td>${p.count180 || 0}</td>
                      <td>${p.count26 || 0}</td>
                      <td>${p.leberhaken || 0}</td>
                      <td>${p.highestFinish || '—'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      `;
    }

    return `
      <div class="pwa-card" style="background: ${statusBannerColor}; border-color: ${statusBorder};">
        <div style="font-size: 0.74rem; font-weight: 800; text-transform: uppercase; color: #81e6d9;">
          Dein aktueller Turnierstatus (${escapeHtml(appState.loggedPlayer?.name || '')})
        </div>
        <div style="font-size: 1.25rem; font-weight: 900; margin-top: 4px;">
          ${escapeHtml(myPs?.label || 'Im aktuellen Turnier nicht eingecheckt')}
        </div>
      </div>

      <div class="pwa-card">
        <div class="pwa-card-title"><span>🎯 Aktuelle Scheiben (Boards 1–5)</span></div>
        <div class="boards-grid">
          ${boards.map(b => `
            <div class="board-card ${b.status === 'in_game' ? 'in-game' : ''}">
              <div style="display:flex;justify-content:space-between;font-size:0.78rem;color:#94a3b8;font-weight:700;">
                <span>Scheibe ${b.boardNumber}</span>
                <span>${b.status === 'in_game' ? '🟢 LIVE' : (b.status === 'online' ? '⚪ Frei' : '⚫ Offline')}</span>
              </div>
              <div style="font-weight:800;margin-top:4px;font-size:0.9rem;">${escapeHtml(b.matchLabel || 'Frei')}</div>
            </div>
          `).join('')}
        </div>
      </div>

      ${liveStatsHtml}
    `;
  };

  const renderMyStatsPage = () => {
    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: getAllMatches(),
      gamedays: getAllGamedays(),
      bracketsByGameday: getAllBrackets()
    });
    const me = agg.find(p => Number(p.playerId) === Number(appState.loggedPlayer?.id)) || {
      name: appState.loggedPlayer?.name || '—',
      matchesPlayed: 0, wins: 0, losses: 0, winRate: 0, legsWon: 0, legsLost: 0, legDiff: 0,
      average: 0, first9Average: 0, checkoutPercent: 0, checkoutsHit: 0, checkoutsAttempts: 0,
      highestFinish: 0, bestLegDarts: null, count180: 0, count140: 0, count100: 0, count60: 0,
      count26: 0, leberhaken: 0, walkedKm: 0, totalDarts: 0, grandChampionTitles: 0,
      placements: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }
    };

    const visitsCount = Math.ceil((me.totalDarts || 0) / 3);

    return `
      <div class="pwa-card">
        <div class="pwa-card-title">
          <span>🎯 Alle Statistiken • ${escapeHtml(me.name)}</span>
          <span style="font-size:0.76rem;color:#94a3b8;">${me.matchesPlayed} 1v1-Matches</span>
        </div>
        <div class="kpi-grid">
          <div class="kpi-tile highlight">
            <div class="kpi-label">3-Dart Average</div>
            <div class="kpi-value">${me.average.toFixed(2)}</div>
            <div class="kpi-sub">First-9: ${me.first9Average.toFixed(2)}</div>
          </div>
          <div class="kpi-tile highlight">
            <div class="kpi-label">Checkout-Quote</div>
            <div class="kpi-value">${me.checkoutPercent.toFixed(1)}%</div>
            <div class="kpi-sub">${me.checkoutsHit} / ${me.checkoutsAttempts} Darts</div>
          </div>
          <div class="kpi-tile">
            <div class="kpi-label">Siege / Niederlagen</div>
            <div class="kpi-value">${me.wins} : ${me.losses}</div>
            <div class="kpi-sub">Siegrate ${me.winRate.toFixed(1)}%</div>
          </div>
          <div class="kpi-tile">
            <div class="kpi-label">Legs (+/-)</div>
            <div class="kpi-value">${me.legsWon}:${me.legsLost}</div>
            <div class="kpi-sub">Diff ${me.legDiff >= 0 ? '+' : ''}${me.legDiff}</div>
          </div>

          <div class="kpi-tile">
            <div class="kpi-label">High Finish</div>
            <div class="kpi-value">${me.highestFinish || '—'}</div>
            <div class="kpi-sub">Best Leg: ${me.bestLegDarts ? `${me.bestLegDarts} Darts` : '—'}</div>
          </div>
          <div class="kpi-tile">
            <div class="kpi-label">180er / 140+ / 100+</div>
            <div class="kpi-value">${me.count180} / ${me.count140} / ${me.count100}</div>
            <div class="kpi-sub">60+: ${me.count60}×</div>
          </div>
          <div class="kpi-tile warn">
            <div class="kpi-label">🧺 Waschmaschinen-Counter</div>
            <div class="kpi-value">${me.count26}×</div>
            <div class="kpi-sub">26er-Aufnahmen</div>
          </div>
          <div class="kpi-tile warn">
            <div class="kpi-label">🥊 Leberhaken-Counter</div>
            <div class="kpi-value">${me.leberhaken}</div>
            <div class="kpi-sub">Matches auf Doppel 1</div>
          </div>
        </div>
      </div>

      <div class="pwa-card">
        <div class="pwa-card-title"><span>🚶 Gelaufene Strecke in der Dartgarage</span></div>
        <div class="kpi-tile highlight" style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div class="kpi-label">Zurückgelegte Distanz (Hin &amp; Zurück)</div>
            <div class="kpi-value" style="font-size:1.65rem;">${me.walkedKm.toFixed(2)} km</div>
            <div class="kpi-sub">${me.totalDarts} geworfene Darts = ${visitsCount} Gänge × 4,74 m (2 × 2,37 m Oche)</div>
          </div>
          <div style="font-size:2rem;">👟</div>
        </div>
      </div>

      <div class="pwa-card">
        <div class="pwa-card-title">
          <span>🏅 Erreichte Platzierungen (1–8)</span>
          <span style="font-size:0.78rem;color:#f6ad55;">👑 ${me.grandChampionTitles}× Grand Champion</span>
        </div>
        <div class="placements-grid">
          ${[1, 2, 3, 4, 5, 6, 7, 8].map(r => `
            <div class="placement-box rank-${r}">
              <div class="placement-rank">${r}. Platz</div>
              <div class="placement-count">${me.placements?.[r] || 0}×</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  };

  const renderRecordsPage = (mode) => {
    const allMatches = getAllMatches();
    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: allMatches,
      gamedays: getAllGamedays(),
      bracketsByGameday: getAllBrackets()
    });
    const { bestStats, worstStats } = Engine.computeBestAndWorstRecords(agg, allMatches);
    const list = mode === 'best' ? bestStats : worstStats;

    return `
      <div class="pwa-card">
        <div class="pwa-card-title">
          <span>${mode === 'best' ? '🏆 Aktuelle Best-Rekorde' : '🧼 Aktuelle Worst-Rekorde'}</span>
          <span style="font-size:0.74rem;color:#94a3b8;">${mode === 'worst' ? 'Saisonschnitte ab 3 Matches' : 'Saison- & Allzeit-Werte'}</span>
        </div>
        <div class="record-list">
          ${list.map(item => `
            <div class="record-row">
              <div>
                <div class="record-label">${escapeHtml(item.label)}</div>
                <div class="record-holder">${item.rec ? escapeHtml(item.rec.playerName) : 'Noch kein Eintrag'}</div>
              </div>
              <div class="record-val">
                ${item.rec ? `${Number.isInteger(item.rec.value) ? item.rec.value : Number(item.rec.value).toFixed(2)} ${escapeHtml(item.unit)}` : '—'}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  };

  const renderComparePage = () => {
    const allMatches = getAllMatches();
    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: allMatches,
      gamedays: getAllGamedays(),
      bracketsByGameday: getAllBrackets()
    });

    const myId = Number(appState.loggedPlayer?.id);
    const me = agg.find(p => Number(p.playerId) === myId) || agg[0];
    const others = agg.filter(p => Number(p.playerId) !== myId);

    if (others.length === 0) {
      return `<div class="pwa-card">Keine weiteren Spieler zum Vergleichen vorhanden.</div>`;
    }

    if (appState.comparePlayerIndex >= others.length) appState.comparePlayerIndex = 0;
    if (appState.comparePlayerIndex < 0) appState.comparePlayerIndex = others.length - 1;
    const other = others[appState.comparePlayerIndex];
    const h2h = Engine.computeHeadToHead(myId, other.playerId, allMatches);

    const rows = [
      { label: '3-Dart Avg', v1: me.average, v2: other.average, fmt: v => v.toFixed(2), higherBetter: true },
      { label: 'First-9 Avg', v1: me.first9Average, v2: other.first9Average, fmt: v => v.toFixed(2), higherBetter: true },
      { label: 'Checkout-%', v1: me.checkoutPercent, v2: other.checkoutPercent, fmt: v => `${v.toFixed(1)}%`, higherBetter: true },
      { label: 'Siegrate', v1: me.winRate, v2: other.winRate, fmt: v => `${v.toFixed(1)}%`, higherBetter: true },
      { label: 'High Finish', v1: me.highestFinish, v2: other.highestFinish, fmt: v => v || '—', higherBetter: true },
      { label: 'Best Leg', v1: me.bestLegDarts, v2: other.bestLegDarts, fmt: v => v ? `${v} D.` : '—', higherBetter: false },
      { label: '180er', v1: me.count180, v2: other.count180, fmt: v => v, higherBetter: true },
      { label: 'Waschmaschinen', v1: me.count26, v2: other.count26, fmt: v => `${v}×`, higherBetter: false },
      { label: 'Leberhaken (D1)', v1: me.leberhaken, v2: other.leberhaken, fmt: v => `${v}`, higherBetter: false },
      { label: 'Gelaufene km', v1: me.walkedKm, v2: other.walkedKm, fmt: v => `${v.toFixed(2)}`, higherBetter: true },
      { label: 'Grand Champion', v1: me.grandChampionTitles, v2: other.grandChampionTitles, fmt: v => `${v}×`, higherBetter: true }
    ];

    return `
      <div class="pwa-card">
        <div class="compare-switcher">
          <button type="button" class="nav-arrow-btn" id="btn-compare-prev" title="Vorheriger Spieler">◀</button>
          <div style="flex:1;min-width:0;">
            <select id="compare-player-select" class="pwa-select">
              ${others.map((o, idx) => `<option value="${idx}" ${idx === appState.comparePlayerIndex ? 'selected' : ''}>Gegner ${idx + 1}/${others.length}: ${escapeHtml(o.name)}</option>`).join('')}
            </select>
          </div>
          <button type="button" class="nav-arrow-btn" id="btn-compare-next" title="Nächster Spieler">▶</button>
        </div>

        <div class="kpi-tile highlight" style="text-align:center;margin-bottom:12px;">
          <div class="kpi-label">Direktes Head-to-Head (${h2h.total} Duelle)</div>
          <div class="kpi-value" style="font-size:1.5rem;">
            ${escapeHtml(me.name)} &nbsp; ${h2h.myWins} : ${h2h.otherWins} &nbsp; ${escapeHtml(other.name)}
          </div>
          <div class="kpi-sub">Legs: ${h2h.myLegs} : ${h2h.otherLegs}</div>
        </div>

        <div style="display:flex;justify-content:space-between;font-size:0.84rem;font-weight:800;margin-bottom:6px;padding:0 6px;">
          <span style="color:#81e6d9;">${escapeHtml(me.name)}</span>
          <span style="color:#feebc8;">${escapeHtml(other.name)}</span>
        </div>

        ${rows.map((r) => {
          const n1 = r.v1 === null ? null : Number(r.v1);
          const n2 = r.v2 === null ? null : Number(r.v2);
          const leftBetter = (n1 !== null && n2 !== null && n1 !== n2) && (r.higherBetter ? n1 > n2 : n1 < n2);
          const rightBetter = (n1 !== null && n2 !== null && n1 !== n2) && (r.higherBetter ? n2 > n1 : n2 < n1);
          return `
            <div class="compare-table-row">
              <div class="compare-val-left ${leftBetter ? 'compare-win' : ''}">${r.fmt(r.v1)}</div>
              <div class="compare-val-mid">${escapeHtml(r.label)}</div>
              <div class="compare-val-right ${rightBetter ? 'compare-win' : ''}">${r.fmt(r.v2)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  };

  const renderGamedaysPage = () => {
    const season = appState.seasons.find(s => Number(s.id) === Number(appState.selectedSeasonId)) || appState.seasons[0];
    if (!season) {
      return `<div class="pwa-card">Noch keine Saison vorhanden.</div>`;
    }

    const sMatches = getSeasonMatches(season.id);
    const sBrackets = getSeasonBrackets(season.id);

    // Detailansicht eines Spieltags (Tabelle inkl. Stats + Turnierbaum)
    if (appState.selectedGamedayId) {
      const gd = (season.gamedays || []).find(g => Number(g.id) === Number(appState.selectedGamedayId));
      if (!gd) {
        appState.selectedGamedayId = null;
      } else {
        const gdMatches = sMatches.filter(m => Number(m.gamedayId) === Number(gd.id));
        const bracketEntry = sBrackets[String(gd.id)] || null;
        const standings = Engine.deriveGamedayStandings(gd, gdMatches, bracketEntry, appState.playersById);
        const aggGd = Engine.aggregatePlayers({
          players: appState.players,
          matches: gdMatches,
          gamedays: [gd],
          bracketsByGameday: sBrackets,
          filterGamedayId: gd.id
        });
        const aggMap = new Map(aggGd.map(a => [Number(a.playerId), a]));

        const bracketMatches = Object.values(bracketEntry?.koBracket?.matches || {});
        const byGroup = {
          winners: bracketMatches.filter(m => m.bracket === 'winners' || !m.bracket),
          losers: bracketMatches.filter(m => m.bracket === 'losers'),
          grand_final: bracketMatches.filter(m => m.bracket === 'grand_final')
        };

        return `
          <div class="pwa-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
              <button type="button" class="btn-pwa-outline" id="btn-back-to-gamedays">← Alle 12 Spieltage</button>
              <span style="font-size:0.8rem;color:#94a3b8;">${escapeHtml(gd.date || '')}</span>
            </div>
            <h2 style="margin:0 0 4px 0;font-size:1.15rem;">${escapeHtml(gd.name)}</h2>
            <div style="font-size:0.86rem;color:#feebc8;font-weight:700;margin-bottom:12px;">
              👑 Grand Champion: ${escapeHtml(standings[0]?.name || gd.championName || '—')}
            </div>

            <div class="pwa-card-title"><span>📋 Spieltags-Tabelle &amp; Spieler-Statistiken</span></div>
            <div class="table-scroll">
              <table class="pwa-table">
                <thead>
                  <tr>
                    <th>Platz</th><th>Spieler</th><th>S:N</th><th>Avg</th><th>F9</th><th>CO-%</th><th>HF</th><th>Best</th><th>180</th><th>🧺 26</th><th>🥊 D1</th>
                  </tr>
                </thead>
                <tbody>
                  ${standings.map(st => {
                    const ps = aggMap.get(Number(st.playerId)) || {};
                    return `
                      <tr>
                        <td><strong>${st.rank}.</strong></td>
                        <td>${escapeHtml(st.name)}</td>
                        <td>${ps.wins || 0}:${ps.losses || 0}</td>
                        <td><strong>${(ps.average || 0).toFixed(2)}</strong></td>
                        <td>${(ps.first9Average || 0).toFixed(2)}</td>
                        <td>${(ps.checkoutPercent || 0).toFixed(1)}%</td>
                        <td>${ps.highestFinish || '—'}</td>
                        <td>${ps.bestLegDarts || '—'}</td>
                        <td>${ps.count180 || 0}</td>
                        <td>${ps.count26 || 0}</td>
                        <td>${ps.leberhaken || 0}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>

          <div class="pwa-card">
            <div class="pwa-card-title"><span>🏆 Gespielter Turnierbaum (1v1 Doppel-K.O.)</span></div>
            ${bracketMatches.length === 0 ? `
              <div style="font-size:0.82rem;color:#94a3b8;margin-bottom:10px;">
                Für diesen älteren Spieltag aus der Vor-Import-Datenbank liegt noch kein kompletter Baum vor — hier sind alle ${gdMatches.length} Einzelergebnisse:
              </div>
              <div class="record-list">
                ${gdMatches.map(m => {
                  const p1 = m.players?.[0];
                  const p2 = m.players?.[1];
                  return `
                    <div class="record-row">
                      <div class="record-label">${escapeHtml(p1?.playerName || '?')} vs. ${escapeHtml(p2?.playerName || '?')}</div>
                      <div class="record-val">${p1?.legsWon ?? 0} : ${p2?.legsWon ?? 0}</div>
                    </div>
                  `;
                }).join('')}
              </div>
            ` : `
              <div class="pwa-bracket-rounds">
                ${[
                  { key: 'winners', label: 'Winners Bracket' },
                  { key: 'losers', label: 'Losers Bracket' },
                  { key: 'grand_final', label: 'Grand Final' }
                ].map(grp => `
                  <div class="pwa-bracket-col">
                    <div class="pwa-bracket-col-title">${grp.label}</div>
                    ${byGroup[grp.key].filter(m => m.status !== 'not_needed').map(m => `
                      <div class="pwa-bracket-match">
                        <div style="font-size:0.68rem;color:#718096;margin-bottom:3px;">${escapeHtml(m.roundTitle || m.id)}</div>
                        <div class="pwa-bracket-slot ${m.winner?.name && m.winner.name === m.player1?.name ? 'is-winner' : ''}">
                          <span>${escapeHtml(m.player1?.name || 'Freilos')}</span>
                          <span>${m.score1 ?? 0}</span>
                        </div>
                        <div class="pwa-bracket-slot ${m.winner?.name && m.winner.name === m.player2?.name ? 'is-winner' : ''}">
                          <span>${escapeHtml(m.player2?.name || 'Freilos')}</span>
                          <span>${m.score2 ?? 0}</span>
                        </div>
                      </div>
                    `).join('')}
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        `;
      }
    }

    const slots12 = Engine.buildGameday12Slots(season, sMatches, sBrackets, appState.playersById);

    return `
      <div class="pwa-card">
        <div style="margin-bottom: 12px;">
          <label class="pwa-label" for="gamedays-season-select">Jahr / Saison auswählen</label>
          <select id="gamedays-season-select" class="pwa-select">
            ${appState.seasons.map(s => `<option value="${s.id}" ${Number(s.id) === Number(season.id) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        <div class="gamedays-12-grid">
          ${slots12.map(sl => `
            <button type="button"
                    class="gameday-tile ${sl.played ? '' : 'is-empty'}"
                    ${sl.played ? `data-gameday-id="${sl.gameday.id}"` : 'disabled'}>
              <div class="gameday-tile-num">Spieltag ${sl.slotNumber}</div>
              <div class="gameday-tile-date">${escapeHtml(sl.dateLabel)}</div>
              <div class="gameday-tile-champ-label">Grand Champion</div>
              <div class="gameday-tile-champ-name">${escapeHtml(sl.championName)}</div>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  };

  const renderChampionFullscreenPage = () => {
    const allGds = getAllGamedays();
    const latestGd = allGds.length > 0 ? allGds[allGds.length - 1] : null;
    const allBrackets = getAllBrackets();
    const allMatches = getAllMatches();

    let champName = 'Noch kein Champion';
    let champId = null;
    let dateText = '—';

    if (latestGd) {
      const gdMatches = allMatches.filter(m => Number(m.gamedayId) === Number(latestGd.id));
      const standings = Engine.deriveGamedayStandings(latestGd, gdMatches, allBrackets[String(latestGd.id)], appState.playersById);
      champId = Number(latestGd.championPlayerId || standings[0]?.playerId || 0) || null;
      champName = latestGd.championName || standings[0]?.name || (champId ? appState.playersById.get(champId)?.name : null) || 'Unbekannt';
      dateText = `${latestGd.name} • ${latestGd.date || ''}`;
    }

    const candidates = getPhotoCandidates(champId, champName);
    const initialSrc = candidates[0] || '';

    return `
      <div class="champion-fullscreen">
        ${initialSrc ? `
          <img id="champion-photo-img"
               class="champion-fullscreen-img"
               src="${escapeHtml(initialSrc)}"
               data-candidates='${escapeHtml(JSON.stringify(candidates))}'
               data-cidx="0"
               alt="Grand Champion ${escapeHtml(champName)}" />
        ` : ''}
        <div id="champion-photo-fallback" class="champion-fullscreen-fallback" style="display: ${initialSrc ? 'none' : 'block'};">
          <div style="font-size: 4.5rem; margin-bottom: 10px;">👑</div>
          <div style="font-size: 1.6rem; font-weight: 900; color: #feebc8;">${escapeHtml(champName)}</div>
          <p style="font-size: 0.85rem; color: #94a3b8; margin-top: 8px;">
            Foto noch nicht hochgeladen. Lege <code>photos/${champId || 'name'}.jpg</code> ins GitHub-Repo, dann erscheint es hier automatisch im Vollbild!
          </p>
        </div>

        <div class="champion-fullscreen-caption">
          <div style="font-size:0.74rem;text-transform:uppercase;color:#f6ad55;font-weight:800;">Aktueller JDG-Grand Champion</div>
          <div class="champion-fullscreen-name">${escapeHtml(champName)}</div>
          <div class="champion-fullscreen-sub">${escapeHtml(dateText)}</div>
        </div>
      </div>
    `;
  };

  const renderCurrentPage = () => {
    const content = document.getElementById('pwa-content');
    const page = PAGES[appState.currentPageIndex] || PAGES[1];

    if (page.id === 'live') content.innerHTML = renderLivePage();
    else if (page.id === 'stats') content.innerHTML = renderMyStatsPage();
    else if (page.id === 'best') content.innerHTML = renderRecordsPage('best');
    else if (page.id === 'worst') content.innerHTML = renderRecordsPage('worst');
    else if (page.id === 'compare') content.innerHTML = renderComparePage();
    else if (page.id === 'gamedays') content.innerHTML = renderGamedaysPage();
    else if (page.id === 'champion') content.innerHTML = renderChampionFullscreenPage();

    // Foto-Fallback-Kette für Aktueller Grand Champion Vollbild
    const champImg = document.getElementById('champion-photo-img');
    if (champImg) {
      champImg.onerror = () => {
        try {
          const list = JSON.parse(champImg.getAttribute('data-candidates') || '[]');
          const nextIdx = Number(champImg.getAttribute('data-cidx') || 0) + 1;
          if (nextIdx < list.length) {
            champImg.setAttribute('data-cidx', String(nextIdx));
            champImg.src = list[nextIdx];
          } else {
            champImg.style.display = 'none';
            const fb = document.getElementById('champion-photo-fallback');
            if (fb) fb.style.display = 'block';
          }
        } catch (_) {}
      };
    }
  };

  // ==========================================================================
  // EVENTS
  // ==========================================================================
  const bindEvents = () => {
    document.getElementById('login-search-input').addEventListener('input', (e) => {
      appState.loginSearch = e.target.value || '';
      renderLoginScreen();
    });

    document.getElementById('login-player-grid').addEventListener('click', (e) => {
      const chip = e.target.closest('.login-player-chip');
      if (!chip) return;
      const pid = Number(chip.getAttribute('data-pid'));
      appState.loginCandidate = appState.players.find(p => Number(p.id) === pid) || null;
      document.getElementById('login-error-msg').textContent = '';
      renderLoginScreen();
      setTimeout(() => document.getElementById('login-pin-input')?.focus(), 30);
    });

    document.getElementById('btn-login-submit').addEventListener('click', attemptLogin);
    document.getElementById('login-pin-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        attemptLogin();
      }
    });

    document.getElementById('header-user-pill').addEventListener('click', () => {
      appState.loggedPlayer = null;
      appState.loginCandidate = null;
      try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch (_) {}
      renderLoginScreen();
    });

    const navigateBy = (delta) => {
      appState.selectedGamedayId = null;
      appState.currentPageIndex = (appState.currentPageIndex + delta + PAGES.length) % PAGES.length;
      renderHeaderAndBanner();
      renderCurrentPage();
      window.scrollTo({ top: 0, behavior: 'instant' });
    };

    document.getElementById('btn-nav-prev').addEventListener('click', () => navigateBy(-1));
    document.getElementById('btn-nav-next').addEventListener('click', () => navigateBy(1));

    document.getElementById('header-dots').addEventListener('click', (e) => {
      const dot = e.target.closest('[data-pidx]');
      if (!dot) return;
      appState.selectedGamedayId = null;
      appState.currentPageIndex = Number(dot.getAttribute('data-pidx')) || 0;
      renderHeaderAndBanner();
      renderCurrentPage();
    });

    document.getElementById('sticky-live-banner').addEventListener('click', () => {
      appState.selectedGamedayId = null;
      appState.currentPageIndex = 0;
      renderHeaderAndBanner();
      renderCurrentPage();
    });

    document.getElementById('btn-close-alarm').addEventListener('click', () => {
      document.getElementById('live-alarm-modal').style.display = 'none';
    });

    const content = document.getElementById('pwa-content');
    content.addEventListener('click', (e) => {
      const sortBtn = e.target.closest('[data-live-sort]');
      if (sortBtn) {
        appState.liveStatsSortBy = sortBtn.getAttribute('data-live-sort') || 'average';
        renderCurrentPage();
        return;
      }

      if (e.target.closest('#btn-compare-prev')) {
        appState.comparePlayerIndex -= 1;
        renderCurrentPage();
        return;
      }
      if (e.target.closest('#btn-compare-next')) {
        appState.comparePlayerIndex += 1;
        renderCurrentPage();
        return;
      }

      const gdTile = e.target.closest('[data-gameday-id]');
      if (gdTile) {
        appState.selectedGamedayId = Number(gdTile.getAttribute('data-gameday-id'));
        renderCurrentPage();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }

      if (e.target.closest('#btn-back-to-gamedays')) {
        appState.selectedGamedayId = null;
        renderCurrentPage();
      }
    });

    content.addEventListener('change', (e) => {
      if (e.target.id === 'compare-player-select') {
        appState.comparePlayerIndex = Number(e.target.value) || 0;
        renderCurrentPage();
      } else if (e.target.id === 'gamedays-season-select') {
        appState.selectedSeasonId = Number(e.target.value);
        appState.selectedGamedayId = null;
        renderCurrentPage();
      }
    });
  };

  // ==========================================================================
  // STARTUP
  // ==========================================================================
  const boot = async () => {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    bindEvents();
    await initData();
    renderLoginScreen();
    if (appState.loggedPlayer) {
      renderHeaderAndBanner();
      renderCurrentPage();
    }
    connectFirebaseLive();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
