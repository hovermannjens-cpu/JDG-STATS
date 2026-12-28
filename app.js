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
  const CHAMP_ALARM_KEY_STORAGE = 'jdg_pwa_last_champ_alarm_key_v2';
  const VIEW_STATE_STORAGE_KEY = 'jdg_pwa_view_state_v1';
  const SEEN_AWARDS_STORAGE_PREFIX = 'jdg_pwa_seen_awards_v1_';

  const MATCH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const getBoardLiveMatchUrl = (boardObj) => {
    if (!boardObj) return null;
    const explicitUrl = String(boardObj.matchUrl || boardObj.followUrl || '').trim();
    if (/^https:\/\/play\.autodarts\.com\/matches\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(explicitUrl)) {
      return explicitUrl;
    }
    const candidates = [boardObj.autodartsMatchId, boardObj.matchId];
    for (const c of candidates) {
      const s = String(c || '').trim();
      if (MATCH_UUID_RE.test(s)) {
        return `https://play.autodarts.com/matches/${s.toLowerCase()}`;
      }
    }
    return null;
  };

  const PAGES = [
    { id: 'live', title: 'Live-Turnier' },
    { id: 'stats', title: 'Statistiken' },
    { id: 'best', title: 'Best Stats' },
    { id: 'worst', title: 'Worst Stats' },
    { id: 'compare', title: 'Spielvergleich' },
    { id: 'gamedays', title: 'Spieltage' },
    { id: 'members', title: 'Mitglieder' },
    { id: 'quiz', title: 'Quiz' }
  ];

  const appState = {
    players: [],
    playersById: new Map(),
    seasons: [],
    matchesBySeason: {},
    bracketsBySeason: {},
    dypBySeason: {},
    liveConfig: { enabled: false, databaseUrl: '' },
    liveState: null,
    quizHistory: { version: 1, usedQuestionIdsByYear: {}, quizzes: [] },
    quizState: null,
    quizActiveTab: 'rank', // 'live' | 'rank'
    quizLocalError: '',
    quizEstimateDraft: '',
    lastAutoRoutedQuizId: '',

    loggedPlayer: null,
    loginCandidate: null,
    loginSearch: '',

    currentPageIndex: 1, // Default: Statistiken; wechselt auf 0 (Live-Turnier) falls Turnier aktiv
    hasAppliedInitialLiveRoute: false,
    selectedSeasonId: null,
    selectedGamedayId: null,
    selectedMemberId: null,
    showTrophyHistory: false,
    trophyHistoryPlayerId: null,
    membersFeedScrollTop: 0,
    statsYearFilter: 'all', // 'all' | seasonId
    statsActiveTab: 'form', // 'form' | 'activity' | 'scoring' | 'checkouts' | 'trophies'
    statsModeFilter: 'all', // 'all' | '1v1' | '2v2'
    statsWindowFilter: 'last25', // 'last10' | 'last25' | 'last50' | 'season'
    statsChartGamedayFilter: 'all',
    statsMatchesGamedayFilter: 'all',
    statsDypMatchesGamedayFilter: 'all',
    stats1v1ListOpen: false,
    stats2v2ListOpen: false,
    comparePlayerIndex: 0,
    searchModalMode: 'members', // 'members' | 'compare'
    liveStatsSortBy: 'average', // 'average' | 'checkoutPercent'
    boardModeFilter: 'all', // 'all' | '1v1' | '2v2'
    heatmapYearFilter: 'all', // 'all' | '2026' | '2027' ...
    heatmapScopeFilter: 'all', // 'all' | 'gameday'
    heatmapGamedayFilter: null, // null -> letzter gespielter Spieltag
    liveError: '',
    lastAlarmCallKey: localStorage.getItem(ALERT_CALLKEY_STORAGE) || '',
    lastChampionAlarmKey: localStorage.getItem(CHAMP_ALARM_KEY_STORAGE) || '',
    awardUnlockQueue: [],
    awardUnlockIndex: 0,
    awardUnlockPendingSnapshot: null
  };

  let firebaseEventSource = null;
  let firebasePollTimer = null;
  let firebaseQuizEventSource = null;
  let firebaseQuizPollTimer = null;
  let quizCountdownTimer = null;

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

  const DEFAULT_PLAYER_COLOR_PALETTE = [
    '#f59e0b', '#38bdf8', '#ec4899', '#22c55e', '#a855f7', '#ef4444', '#14b8a6', '#fb923c',
    '#6366f1', '#84cc16', '#f43f5e', '#06b6d4', '#eab308', '#8b5cf6', '#10b981', '#d946ef'
  ];

  const getPlayerColor = (playerId, playerName = '') => {
    const pid = Number(playerId);
    if (pid > 0) {
      const byId = appState.playersById.get(pid);
      if (byId?.color) return byId.color;
    }
    const clean = String(playerName || '').trim().toLowerCase();
    if (clean) {
      const byName = appState.players.find(p => String(p?.name || '').trim().toLowerCase() === clean);
      if (byName?.color) return byName.color;
    }
    const keyStr = `${pid || ''}:${clean}`;
    let hash = 0;
    for (let i = 0; i < keyStr.length; i++) {
      hash = ((hash * 31) + keyStr.charCodeAt(i)) >>> 0;
    }
    return DEFAULT_PLAYER_COLOR_PALETTE[hash % DEFAULT_PLAYER_COLOR_PALETTE.length];
  };

  const hexToRgba = (hex, alpha = 1) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || '').trim());
    if (!m) return `rgba(250, 204, 21, ${alpha})`;
    return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${alpha})`;
  };

  const getSeasonMatches = (seasonId) => appState.matchesBySeason[String(seasonId)] || [];
  const getSeasonBrackets = (seasonId) => appState.bracketsBySeason[String(seasonId)] || {};

  const getAllMatches = () => Object.values(appState.matchesBySeason).flat();
  const getAllDypMatches = () => Object.values(appState.dypBySeason).flat();
  const getAllGamedays = () => appState.seasons.flatMap(s => s.gamedays || []);
  const getAllBrackets = () => Object.assign({}, ...Object.values(appState.bracketsBySeason));

  const getFilteredDataForStats = () => {
    const yf = String(appState.statsYearFilter || 'all');
    if (yf === 'all') {
      return {
        yearFilter: 'all',
        matches: getAllMatches(),
        gamedays: getAllGamedays(),
        dypMatches: getAllDypMatches(),
        bracketsByGameday: getAllBrackets()
      };
    }
    const seasonObj = appState.seasons.find(s => String(s.id) === yf);
    if (!seasonObj) {
      return {
        yearFilter: 'all',
        matches: getAllMatches(),
        gamedays: getAllGamedays(),
        dypMatches: getAllDypMatches(),
        bracketsByGameday: getAllBrackets()
      };
    }
    return {
      yearFilter: String(seasonObj.id),
      matches: getSeasonMatches(seasonObj.id),
      gamedays: seasonObj.gamedays || [],
      dypMatches: appState.dypBySeason[String(seasonObj.id)] || [],
      bracketsByGameday: getSeasonBrackets(seasonObj.id)
    };
  };

  const renderStatsModeTabsHtml = () => {
    const modeFilter = ['all', '1v1', '2v2'].includes(appState.statsModeFilter)
      ? appState.statsModeFilter
      : 'all';
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid var(--border-1);width:100%;">
        <span style="font-size:0.72rem;font-weight:800;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;">Modus</span>
        <div class="board-mode-tabs">
          ${[
            { k: 'all', lbl: 'Alle (1v1+2v2)' },
            { k: '1v1', lbl: '1v1' },
            { k: '2v2', lbl: '2v2' }
          ].map(m => `<button type="button" class="btn-pwa-outline ${modeFilter === m.k ? 'active' : ''}" data-stats-mode="${m.k}">${m.lbl}</button>`).join('')}
        </div>
      </div>
    `;
  };

  const renderStatsYearFilterBarHtml = ({ showModeTabs = false } = {}) => {
    const cur = String(appState.statsYearFilter || 'all');
    const ordered = [...(appState.seasons || [])].sort((a, b) => Number(b.id) - Number(a.id));
    return `
      <div class="pro-card pwa-year-filter-bar" style="padding:9px 12px;margin-bottom:10px;${showModeTabs ? 'flex-direction:column;align-items:stretch;' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;">
          <span style="font-size:0.74rem;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;">Zeitraum / Saison</span>
          <select id="stats-year-filter-select" class="pwa-select" style="width:auto;min-width:175px;padding:5px 10px;font-size:0.8rem;">
            <option value="all" ${cur === 'all' ? 'selected' : ''}>Gesamt (Alle Jahre)</option>
            ${ordered.map(s => `<option value="${s.id}" ${cur === String(s.id) ? 'selected' : ''}>${escapeHtml(s.name || `Saison ${s.id}`)}</option>`).join('')}
          </select>
        </div>
        ${showModeTabs ? renderStatsModeTabsHtml() : ''}
      </div>
    `;
  };

  const renderSimplifiedPwaBracketSvgHtml = (koBracket) => {
    const matches = koBracket?.matches || {};
    const keys = Object.keys(matches);
    if (keys.length === 0) return '';

    const hasLb = keys.some(k => k.startsWith('LB-'));
    const system = koBracket?.system || (hasLb ? 'double' : 'single');
    const inferredMaxWbRound = keys.reduce((acc, k) => {
      const m = /^WB-R(\d+)-/.exec(k);
      return m ? Math.max(acc, Number(m[1])) : acc;
    }, 2);
    const size = Number(koBracket?.bracketSize) || Math.pow(2, inferredMaxWbRound);
    const wbRounds = Number(koBracket?.wbRounds) || Math.log2(size);
    const lbRounds = system === 'double' ? (Number(koBracket?.lbRounds) || (wbRounds - 1) * 2) : 0;

    const BOX_W = 152;
    const BOX_H = 44;
    const ROW_STEP = 56;
    const COL_GAP = 26;
    const PAD_X = 16;
    const TOP_LABEL_H = 26;

    const pos = {};
    const wbR1Count = size / 2;
    const wbAreaTop = TOP_LABEL_H;
    for (let r = 1; r <= wbRounds; r++) {
      const mCount = size / Math.pow(2, r);
      const step = Math.pow(2, r - 1) * ROW_STEP;
      const x = PAD_X + (r - 1) * (BOX_W + COL_GAP);
      for (let i = 1; i <= mCount; i++) {
        const y = wbAreaTop + (i - 1) * step + (step - BOX_H) / 2;
        pos[`WB-R${r}-M${i}`] = { x, y, w: BOX_W, h: BOX_H };
      }
    }

    const wbBottom = wbAreaTop + wbR1Count * ROW_STEP;
    let lbBottom = wbBottom;
    const lbLabelY = wbBottom + 24;
    const lbAreaTop = lbLabelY + 14;

    if (system === 'double' && lbRounds > 0) {
      let maxLbHeight = 0;
      for (let lr = 1; lr <= lbRounds; lr++) {
        const mCount = size / Math.pow(2, Math.floor((lr + 1) / 2) + 1);
        const step = Math.pow(2, Math.floor((lr - 1) / 2)) * ROW_STEP;
        const x = PAD_X + (lr - 1) * (BOX_W + COL_GAP);
        maxLbHeight = Math.max(maxLbHeight, mCount * step);
        for (let i = 1; i <= mCount; i++) {
          const y = lbAreaTop + (i - 1) * step + (step - BOX_H) / 2;
          pos[`LB-R${lr}-M${i}`] = { x, y, w: BOX_W, h: BOX_H };
        }
      }
      lbBottom = lbAreaTop + maxLbHeight;
    }

    const gf2 = matches['GF2'];
    const showGf2 = system === 'double' && Boolean(gf2 && gf2.status !== 'not_needed' && (gf2.player1 || gf2.player2 || gf2.status === 'finished' || gf2.status === 'live'));
    const maxColsBeforeGf = system === 'double' ? Math.max(wbRounds, lbRounds) : wbRounds;
    let totalCols = maxColsBeforeGf;

    if (system === 'double' && matches['GF']) {
      const wbFin = pos[`WB-R${wbRounds}-M1`];
      const lbFin = pos[`LB-R${lbRounds}-M1`];
      const gfX = PAD_X + maxColsBeforeGf * (BOX_W + COL_GAP);
      const midY = (wbFin && lbFin)
        ? Math.round(((wbFin.y + BOX_H / 2) + (lbFin.y + BOX_H / 2)) / 2 - BOX_H / 2)
        : (wbFin ? wbFin.y : 60);
      pos['GF'] = { x: gfX, y: midY, w: BOX_W, h: BOX_H };
      totalCols += 1;
      if (showGf2) {
        pos['GF2'] = { x: gfX + BOX_W + COL_GAP, y: midY, w: BOX_W, h: BOX_H };
        totalCols += 1;
      }
    }

    const svgW = PAD_X * 2 + totalCols * BOX_W + Math.max(0, totalCols - 1) * COL_GAP;
    const svgH = Math.max(180, lbBottom + 22);

    const linePaths = [];
    const addPairLine = (m1, m2, mt, color) => {
      const r1 = pos[m1];
      const r2 = pos[m2];
      const rt = pos[mt];
      if (!r1 || !r2 || !rt) return;
      const x1 = r1.x + r1.w;
      const y1 = r1.y + r1.h / 2;
      const x2 = r2.x + r2.w;
      const y2 = r2.y + r2.h / 2;
      const xt = rt.x;
      const yt = rt.y + rt.h / 2;
      const xf = Math.round(Math.max(x1, x2) + (xt - Math.max(x1, x2)) * 0.5);
      const d = `M ${x1} ${y1} H ${xf} M ${x2} ${y2} H ${xf} M ${xf} ${Math.min(y1, y2, yt)} V ${Math.max(y1, y2, yt)} M ${xf} ${yt} H ${xt}`;
      linePaths.push(`<path d="${d}" stroke="${color}" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" />`);
    };
    const addSingleLine = (ms, mt, color) => {
      const rs = pos[ms];
      const rt = pos[mt];
      if (!rs || !rt) return;
      const xs = rs.x + rs.w;
      const ys = rs.y + rs.h / 2;
      const xt = rt.x;
      const yt = rt.y + rt.h / 2;
      const xm = Math.round((xs + xt) / 2);
      linePaths.push(`<path d="M ${xs} ${ys} H ${xm} V ${yt} H ${xt}" stroke="${color}" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" />`);
    };

    for (let r = 1; r < wbRounds; r++) {
      const mCount = size / Math.pow(2, r);
      for (let i = 1; i <= mCount; i += 2) {
        addPairLine(`WB-R${r}-M${i}`, `WB-R${r}-M${i + 1}`, `WB-R${r + 1}-M${Math.ceil(i / 2)}`, 'rgba(99, 179, 237, 0.55)');
      }
    }
    if (system === 'double') {
      for (let lr = 1; lr < lbRounds; lr++) {
        const mCount = size / Math.pow(2, Math.floor((lr + 1) / 2) + 1);
        if (lr % 2 === 1) {
          for (let i = 1; i <= mCount; i++) {
            addSingleLine(`LB-R${lr}-M${i}`, `LB-R${lr + 1}-M${i}`, 'rgba(246, 173, 85, 0.55)');
          }
        } else {
          for (let i = 1; i <= mCount; i += 2) {
            addPairLine(`LB-R${lr}-M${i}`, `LB-R${lr}-M${i + 1}`, `LB-R${lr + 1}-M${Math.ceil(i / 2)}`, 'rgba(246, 173, 85, 0.55)');
          }
        }
      }
      addPairLine(`WB-R${wbRounds}-M1`, `LB-R${lbRounds}-M1`, 'GF', 'rgba(246, 173, 85, 0.78)');
      if (showGf2) addSingleLine('GF', 'GF2', 'rgba(246, 173, 85, 0.85)');
    }

    const trimName = (str) => {
      const s = String(str || '—').trim();
      return s.length > 17 ? `${s.slice(0, 16)}…` : s;
    };

    const matchNodes = Object.entries(pos).map(([mid, rect]) => {
      const m = matches[mid] || {};
      const p1 = m.player1;
      const p2 = m.player2;
      const p1Bye = Boolean(p1?.isBye || String(p1?.id || '').startsWith('BYE'));
      const p2Bye = Boolean(p2?.isBye || String(p2?.id || '').startsWith('BYE'));
      const wName = m.winner?.name || '';
      const wId = m.winner?.statsPlayerId || m.winner?.id || null;
      const isSameP = (p) => Boolean(p && m.winner && ((wId && (p.statsPlayerId === wId || p.id === wId)) || (wName && p.name === wName)));
      const p1Won = isSameP(p1) && !p1Bye;
      const p2Won = isSameP(p2) && !p2Bye;
      const hasWinner = p1Won || p2Won || Boolean(m.winner);
      const p1Lost = hasWinner && !p1Won;
      const p2Lost = hasWinner && !p2Won;

      const isLive = m.status === 'live';
      const isGf = mid === 'GF' || mid === 'GF2';
      const borderStroke = isLive ? '#22c55e' : (isGf ? '#f6ad55' : (m.status === 'ready' ? '#38bdf8' : '#2d3a54'));
      const p1Name = p1 ? (p1Bye ? 'Freilos' : p1.name) : '—';
      const p2Name = p2 ? (p2Bye ? 'Freilos' : p2.name) : '—';
      const showScores = (m.status === 'finished' || m.status === 'live') && !p1Bye && !p2Bye && (Number(m.score1 || 0) > 0 || Number(m.score2 || 0) > 0);
      const halfH = BOX_H / 2;

      return `
        <g data-simple-match-id="${escapeHtml(mid)}">
          <rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="6" fill="#151d2e" stroke="${borderStroke}" stroke-width="${isLive || isGf ? '1.6' : '1.1'}" />
          ${p1Won ? `
            <rect x="${rect.x + 1}" y="${rect.y + 1}" width="${rect.w - 2}" height="${halfH - 1}" rx="5" fill="rgba(34, 197, 94, 0.16)" />
            <rect x="${rect.x}" y="${rect.y + 1}" width="5" height="${halfH - 1}" rx="2" fill="#22c55e" class="pwa-winner-bar" />
          ` : ''}
          ${p2Won ? `
            <rect x="${rect.x + 1}" y="${rect.y + halfH}" width="${rect.w - 2}" height="${halfH - 1}" rx="5" fill="rgba(34, 197, 94, 0.16)" />
            <rect x="${rect.x}" y="${rect.y + halfH}" width="5" height="${halfH - 1}" rx="2" fill="#22c55e" class="pwa-winner-bar" />
          ` : ''}
          <line x1="${rect.x + 4}" y1="${rect.y + halfH}" x2="${rect.x + rect.w - 4}" y2="${rect.y + halfH}" stroke="rgba(148, 163, 184, 0.16)" stroke-width="1" />
          <text x="${rect.x + 10}" y="${rect.y + 15}" font-size="10.5" font-weight="${p1Won ? '800' : '600'}" fill="${p1Won ? '#86efac' : (p1Lost || p1Bye || !p1 ? '#64748b' : '#e2e8f0')}" opacity="${p1Lost || p1Bye ? '0.42' : (!p1 ? '0.6' : '1')}" class="${p1Won ? 'pwa-slot-winner' : (p1Lost ? 'pwa-slot-loser' : '')}">${escapeHtml(trimName(p1Name))}</text>
          ${showScores ? `<text x="${rect.x + rect.w - 8}" y="${rect.y + 15}" font-size="10" font-weight="800" text-anchor="end" fill="${p1Won ? '#86efac' : '#94a3b8'}" opacity="${p1Lost ? '0.45' : '1'}">${Number(m.score1 || 0)}</text>` : ''}
          <text x="${rect.x + 10}" y="${rect.y + halfH + 15}" font-size="10.5" font-weight="${p2Won ? '800' : '600'}" fill="${p2Won ? '#86efac' : (p2Lost || p2Bye || !p2 ? '#64748b' : '#e2e8f0')}" opacity="${p2Lost || p2Bye ? '0.42' : (!p2 ? '0.6' : '1')}" class="${p2Won ? 'pwa-slot-winner' : (p2Lost ? 'pwa-slot-loser' : '')}">${escapeHtml(trimName(p2Name))}</text>
          ${showScores ? `<text x="${rect.x + rect.w - 8}" y="${rect.y + halfH + 15}" font-size="10" font-weight="800" text-anchor="end" fill="${p2Won ? '#86efac' : '#94a3b8'}" opacity="${p2Lost ? '0.45' : '1'}">${Number(m.score2 || 0)}</text>` : ''}
        </g>
      `;
    }).join('');

    return `
      <div class="pwa-bracket-zoom-shell" data-svg-w="${svgW}" data-svg-h="${svgH}">
        <div class="pwa-bracket-toolbar">
          <span style="font-size:0.74rem;color:#94a3b8;font-weight:700;">
            ${system === 'single' ? 'Einfach-K.O.' : 'Doppel-K.O.'} · ${size}er Feld · Wischen zum Bewegen
          </span>
          <div class="pwa-bracket-zoom-controls">
            <button type="button" class="pwa-bracket-zoom-btn" data-bracket-zoom="out" aria-label="Turnierbaum verkleinern">−</button>
            <button type="button" class="pwa-bracket-zoom-btn" data-bracket-zoom="reset">Reset</button>
            <button type="button" class="pwa-bracket-zoom-btn" data-bracket-zoom="in" aria-label="Turnierbaum vergrößern">+</button>
          </div>
        </div>
        <div class="pwa-bracket-viewport">
          <div class="pwa-bracket-stage">
            <svg width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}" style="display:block;">
              <text x="${PAD_X}" y="17" font-size="10.5" font-weight="800" fill="#63b3ed">${system === 'single' ? 'EINFACH-K.O. TURNIERBAUM' : 'WINNERS BRACKET'}</text>
              ${system === 'double' && lbRounds > 0 ? `<text x="${PAD_X}" y="${lbLabelY}" font-size="10.5" font-weight="800" fill="#f6ad55">LOSERS BRACKET</text>` : ''}
              ${pos['GF'] ? `<text x="${pos['GF'].x}" y="${Math.max(17, pos['GF'].y - 10)}" font-size="10.5" font-weight="800" fill="#feebc8">GRAND FINAL</text>` : ''}
              ${linePaths.join('')}
              ${matchNodes}
            </svg>
          </div>
        </div>
      </div>
    `;
  };

  const initPwaPanZoomShell = (shell) => {
    if (!shell || shell.dataset.panZoomBound === 'true') return;
    shell.dataset.panZoomBound = 'true';
    const viewport = shell.querySelector('.pwa-bracket-viewport, .pwa-heatmap-viewport');
    const stage = shell.querySelector('.pwa-bracket-stage, .pwa-heatmap-stage');
    if (!viewport || !stage) return;

    const svgW = Number(shell.dataset.svgW || 600);
    const svgH = Number(shell.dataset.svgH || 360);
    const fitMode = shell.dataset.fitMode || 'bracket';
    const minScale = Number(shell.dataset.minScale || (fitMode === 'center' ? 0.6 : 0.3));
    const maxScale = Number(shell.dataset.maxScale || (fitMode === 'center' ? 5.0 : 3.0));

    const computeResetPose = () => {
      const curW = Math.max(240, viewport.clientWidth || (fitMode === 'center' ? 300 : 340));
      const curH = Math.max(200, viewport.clientHeight || (fitMode === 'center' ? 300 : 410));
      if (fitMode === 'center') {
        const s = Math.min(1.35, Math.max(0.65, Math.min(curW - 12, curH - 12) / svgW));
        return {
          scale: s,
          tx: (curW - svgW * s) / 2,
          ty: (curH - svgH * s) / 2
        };
      }
      return {
        scale: Math.min(1.0, Math.max(0.45, (curW - 16) / svgW)),
        tx: 8,
        ty: 8
      };
    };

    const st = computeResetPose();

    const applyTransform = () => {
      st.scale = Math.max(minScale, Math.min(maxScale, st.scale));
      stage.style.transform = `translate(${st.tx.toFixed(1)}px, ${st.ty.toFixed(1)}px) scale(${st.scale.toFixed(3)})`;
      stage.dataset.scale = st.scale.toFixed(3);
      stage.dataset.tx = st.tx.toFixed(1);
      stage.dataset.ty = st.ty.toFixed(1);
      const badge = shell.querySelector('[data-panzoom-scale-label]');
      if (badge) badge.textContent = `${Math.round(st.scale * 100)}%`;
    };
    applyTransform();

    shell.querySelectorAll('[data-bracket-zoom], [data-heatmap-zoom]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = btn.getAttribute('data-bracket-zoom') || btn.getAttribute('data-heatmap-zoom');
        const curW = Math.max(240, viewport.clientWidth || 320);
        const curH = Math.max(200, viewport.clientHeight || 310);
        if (act === 'reset') {
          const resetPose = computeResetPose();
          st.scale = resetPose.scale;
          st.tx = resetPose.tx;
          st.ty = resetPose.ty;
          applyTransform();
          return;
        }
        const factor = act === 'in' ? 1.3 : 0.77;
        const nextScale = Math.max(minScale, Math.min(maxScale, st.scale * factor));
        const ratio = nextScale / st.scale;
        const cx = curW / 2;
        const cy = curH / 2;
        st.tx = cx - (cx - st.tx) * ratio;
        st.ty = cy - (cy - st.ty) * ratio;
        st.scale = nextScale;
        applyTransform();
      });
    });

    const pointers = new Map();
    let dragOrigin = null;
    let pinchOrigin = null;

    viewport.addEventListener('pointerdown', (e) => {
      viewport.setPointerCapture?.(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        dragOrigin = { x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty };
        pinchOrigin = null;
      } else if (pointers.size === 2) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const rect = viewport.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        pinchOrigin = { dist: Math.max(10, dist), scale: st.scale, tx: st.tx, ty: st.ty, midX, midY };
        dragOrigin = null;
      }
    });

    viewport.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinchOrigin) {
        const pts = Array.from(pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const nextScale = Math.max(minScale, Math.min(maxScale, pinchOrigin.scale * (dist / pinchOrigin.dist)));
        const ratio = nextScale / pinchOrigin.scale;
        st.tx = pinchOrigin.midX - (pinchOrigin.midX - pinchOrigin.tx) * ratio;
        st.ty = pinchOrigin.midY - (pinchOrigin.midY - pinchOrigin.ty) * ratio;
        st.scale = nextScale;
        applyTransform();
      } else if (pointers.size === 1 && dragOrigin) {
        st.tx = dragOrigin.tx + (e.clientX - dragOrigin.x);
        st.ty = dragOrigin.ty + (e.clientY - dragOrigin.y);
        applyTransform();
      }
    });

    const endPtr = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 1) {
        const rem = Array.from(pointers.values())[0];
        dragOrigin = { x: rem.x, y: rem.y, tx: st.tx, ty: st.ty };
        pinchOrigin = null;
      } else if (pointers.size === 0) {
        dragOrigin = null;
        pinchOrigin = null;
      }
    };
    viewport.addEventListener('pointerup', endPtr);
    viewport.addEventListener('pointercancel', endPtr);

    viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      const nextScale = Math.max(minScale, Math.min(maxScale, st.scale * factor));
      const ratio = nextScale / st.scale;
      st.tx = px - (px - st.tx) * ratio;
      st.ty = py - (py - st.ty) * ratio;
      st.scale = nextScale;
      applyTransform();
    }, { passive: false });
  };

  const attachPhotoFallbackChain = (imgEl, fallbackEl) => {
    if (!imgEl) return;
    imgEl.onerror = () => {
      try {
        const list = JSON.parse(imgEl.getAttribute('data-candidates') || '[]');
        const nextIdx = Number(imgEl.getAttribute('data-cidx') || 0) + 1;
        if (nextIdx < list.length) {
          imgEl.setAttribute('data-cidx', String(nextIdx));
          imgEl.src = list[nextIdx];
        } else {
          imgEl.style.display = 'none';
          if (fallbackEl) fallbackEl.style.display = 'block';
        }
      } catch (_) {}
    };
  };

  const playSirenSound = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
      if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
        return false;
      }

      const now = ctx.currentTime;
      const duration = 6.0;
      const sr = Math.min(48000, Math.max(22050, Number(ctx.sampleRate) || 44100));
      const totalSamples = Math.floor(sr * duration);
      const buffer = ctx.createBuffer(1, totalSamples, sr);
      const ch = buffer.getChannelData(0);

      const crowdEnvelope = (t) => {
        if (t < 0.45) return Math.max(0.05, t / 0.45);
        if (t <= 4.1) return 1.0;
        return Math.max(0, 1.0 - (t - 4.1) / 1.9);
      };

      // Dezentes Publikums-Grundrauschen (Haende-Teppich im Raum)
      let lp = 0;
      for (let i = 0; i < totalSamples; i++) {
        const t = i / sr;
        const white = Math.random() * 2 - 1;
        lp = lp * 0.82 + white * 0.18;
        ch[i] = (white * 0.35 + lp * 0.65) * 0.11 * crowdEnvelope(t);
      }

      // ~165 einzelne Klatschen mit variabler Handflaechen-Resonanz (6 Sek. langer Applaus)
      const clapCount = 165;
      for (let c = 0; c < clapCount; c++) {
        const baseT = (c / clapCount) * 5.65;
        const tClap = Math.min(5.85, Math.max(0.01, baseT + (Math.random() - 0.5) * 0.09));
        const envScale = crowdEnvelope(tClap);
        if (envScale <= 0.02) continue;

        const startIdx = Math.floor(tClap * sr);
        const f0 = 750 + Math.random() * 1450;
        const tau = 0.016 + Math.random() * 0.026;
        const amp = (0.26 + Math.random() * 0.44) * envScale;
        const len = Math.min(totalSamples - startIdx, Math.floor(sr * 0.09));

        for (let k = 0; k < len; k++) {
          const dt = k / sr;
          const atk = dt < 0.0014 ? dt / 0.0014 : 1.0;
          const dec = Math.exp(-dt / tau);
          const slap = Math.sin(2 * Math.PI * f0 * dt) * 0.45 + 0.55;
          const sample = (Math.random() * 2 - 1) * slap * atk * dec * amp;
          ch[startIdx + k] += sample;
        }
      }

      // Sanfte Begrenzung gegen Uebersteuerung
      for (let i = 0; i < totalSamples; i++) {
        ch[i] = Math.tanh(ch[i] * 0.9) * 0.65;
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.001, now);
      masterGain.gain.linearRampToValueAtTime(0.85, now + 0.18);
      masterGain.gain.setValueAtTime(0.85, now + 4.4);
      masterGain.gain.linearRampToValueAtTime(0.001, now + duration);

      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(3800, now);
        src.connect(filter);
        filter.connect(masterGain);
      } else {
        src.connect(masterGain);
      }

      masterGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + duration + 0.05);
      setTimeout(() => {
        try {
          if (typeof ctx.close === 'function') ctx.close().catch(() => {});
        } catch (_) {}
      }, 6400);
      return true;
    } catch (_) {
      return false;
    }
  };

  const initData = async () => {
    const [players, seasons, liveConfig, quizHistory] = await Promise.all([
      fetchJson('data/players.json', []),
      fetchJson('data/seasons.json', []),
      fetchJson('data/live_config.json', { enabled: false, databaseUrl: '' }),
      fetchJson('data/quiz_history.json', { version: 1, usedQuestionIdsByYear: {}, quizzes: [] })
    ]);

    appState.players = Array.isArray(players) ? players : [];
    appState.playersById = new Map(appState.players.map(p => [Number(p.id), p]));
    appState.seasons = Array.isArray(seasons) ? seasons : [];
    appState.liveConfig = liveConfig || { enabled: false, databaseUrl: '' };
    appState.quizHistory = (quizHistory && typeof quizHistory === 'object')
      ? quizHistory
      : { version: 1, usedQuestionIdsByYear: {}, quizzes: [] };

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
        const [mList, bMap, dList] = await Promise.all([
          fetchJson(`data/matches_season_${s.id}.json`, []),
          fetchJson(`data/brackets_season_${s.id}.json`, {}),
          fetchJson(`data/dyp_season_${s.id}.json`, [])
        ]);
        appState.matchesBySeason[String(s.id)] = Array.isArray(mList) ? mList : [];
        appState.bracketsBySeason[String(s.id)] = (bMap && typeof bMap === 'object') ? bMap : {};
        appState.dypBySeason[String(s.id)] = Array.isArray(dList) ? dList : [];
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

    restoreViewState();
  };

  const buildViewSnapshot = (extra = {}) => {
    const page = PAGES[appState.currentPageIndex] || PAGES[1];
    const currentFeed = document.getElementById('members-fullscreen-feed');
    const liveFeedTop = (page.id === 'members' && !appState.selectedMemberId && currentFeed)
      ? currentFeed.scrollTop
      : appState.membersFeedScrollTop;
    return {
      stateVersion: 31,
      pageId: page.id,
      selectedSeasonId: appState.selectedSeasonId,
      selectedGamedayId: appState.selectedGamedayId,
      selectedMemberId: appState.selectedMemberId,
      showTrophyHistory: Boolean(appState.showTrophyHistory),
      trophyHistoryPlayerId: appState.trophyHistoryPlayerId != null ? Number(appState.trophyHistoryPlayerId) : null,
      membersFeedScrollTop: Number(liveFeedTop) || 0,
      comparePlayerIndex: appState.comparePlayerIndex,
      statsYearFilter: appState.statsYearFilter,
      statsActiveTab: appState.statsActiveTab,
      statsModeFilter: appState.statsModeFilter,
      statsWindowFilter: appState.statsWindowFilter,
      statsChartGamedayFilter: appState.statsChartGamedayFilter,
      statsMatchesGamedayFilter: appState.statsMatchesGamedayFilter,
      statsDypMatchesGamedayFilter: appState.statsDypMatchesGamedayFilter,
      liveStatsSortBy: appState.liveStatsSortBy,
      boardModeFilter: appState.boardModeFilter,
      heatmapYearFilter: appState.heatmapYearFilter,
      heatmapScopeFilter: appState.heatmapScopeFilter,
      heatmapGamedayFilter: appState.heatmapGamedayFilter,
      windowScrollY: (typeof extra.windowScrollY === 'number')
        ? extra.windowScrollY
        : (typeof window !== 'undefined' ? (window.scrollY || 0) : 0)
    };
  };

  const syncCurrentHistoryScroll = () => {
    if (!appState.loggedPlayer) return;
    try {
      if (typeof history === 'undefined' || typeof history.replaceState !== 'function') return;
      const snap = buildViewSnapshot();
      const targetHash = `#${snap.pageId}`;
      const prevMeta = (history.state && typeof history.state === 'object') ? history.state : {};
      history.replaceState({ ...prevMeta, jdgState: snap }, '', window.location.hash || targetHash);
    } catch (_) {}
  };

  const persistViewState = (historyMode = 'replace', historyMeta = null) => {
    if (!appState.loggedPlayer) return;
    const payload = buildViewSnapshot();
    try {
      sessionStorage.setItem(VIEW_STATE_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
    if (historyMode === 'none') return;
    try {
      if (typeof history === 'undefined') return;
      const targetHash = `#${payload.pageId}`;
      const existingMeta = (historyMode === 'replace' && history.state && typeof history.state === 'object') ? history.state : {};
      const stateObj = { ...existingMeta, ...(historyMeta || {}), jdgState: payload };
      if (historyMode === 'push' && typeof history.pushState === 'function') {
        history.pushState(stateObj, '', targetHash);
      } else if (typeof history.replaceState === 'function') {
        history.replaceState(stateObj, '', targetHash);
      }
    } catch (_) {}
  };

  const isQuizLiveActive = () => Boolean(
    appState.quizState?.active && ['intro', 'question', 'reveal', 'finished'].includes(appState.quizState.phase)
  );
  const getVisiblePages = () => (isQuizLiveActive() ? PAGES : PAGES.filter(p => p.id !== 'quiz'));
  const clampCurrentPageToVisible = () => {
    const visible = getVisiblePages();
    const curPage = PAGES[appState.currentPageIndex];
    if (!curPage || !visible.some(p => p.id === curPage.id)) {
      const statsIdx = PAGES.findIndex(p => p.id === 'stats');
      appState.currentPageIndex = statsIdx >= 0 ? statsIdx : 0;
    }
  };

  const restoreViewState = () => {
    if (!appState.loggedPlayer) return;
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(VIEW_STATE_STORAGE_KEY) || 'null');
    } catch (_) {}

    const hashId = String(window.location.hash || '').replace(/^#/, '').trim();
    const visibleIds = new Set(getVisiblePages().map(p => p.id));
    const validHashIdx = (hashId && visibleIds.has(hashId)) ? PAGES.findIndex(p => p.id === hashId) : -1;
    const validSavedIdx = (saved?.pageId && visibleIds.has(saved.pageId)) ? PAGES.findIndex(p => p.id === saved.pageId) : -1;
    const targetIdx = validHashIdx >= 0 ? validHashIdx : validSavedIdx;

    if (targetIdx >= 0) {
      appState.currentPageIndex = targetIdx;
      // Verhindert, dass ein aktives Turnier beim Seiten-Refresh zurück auf Live-Turnier springt
      appState.hasAppliedInitialLiveRoute = true;
    }
    clampCurrentPageToVisible();

    if (saved && typeof saved === 'object') {
      if (saved.selectedSeasonId != null && appState.seasons.some(s => Number(s.id) === Number(saved.selectedSeasonId))) {
        appState.selectedSeasonId = Number(saved.selectedSeasonId);
      }
      if (saved.selectedGamedayId != null) {
        appState.selectedGamedayId = Number(saved.selectedGamedayId);
      }
      if (saved.selectedMemberId != null) {
        appState.selectedMemberId = Number(saved.selectedMemberId);
      }
      if (saved.showTrophyHistory != null) {
        appState.showTrophyHistory = Boolean(saved.showTrophyHistory);
      }
      if (saved.trophyHistoryPlayerId != null) {
        appState.trophyHistoryPlayerId = Number(saved.trophyHistoryPlayerId);
      }
      if (typeof saved.membersFeedScrollTop === 'number' && Number.isFinite(saved.membersFeedScrollTop) && saved.membersFeedScrollTop >= 0) {
        appState.membersFeedScrollTop = saved.membersFeedScrollTop;
      }
      if (typeof saved.comparePlayerIndex === 'number' && Number.isFinite(saved.comparePlayerIndex)) {
        appState.comparePlayerIndex = saved.comparePlayerIndex;
      }
      if (typeof saved.statsYearFilter === 'string' && saved.statsYearFilter) {
        appState.statsYearFilter = saved.statsYearFilter;
      }
      if (['form', 'activity', 'scoring', 'checkouts', 'trophies'].includes(saved.statsActiveTab)) {
        appState.statsActiveTab = saved.statsActiveTab;
      }
      if (Number(saved.stateVersion) >= 30) {
        if (['all', '1v1', '2v2'].includes(saved.statsModeFilter)) {
          appState.statsModeFilter = saved.statsModeFilter;
        }
        if (saved.boardModeFilter === 'all' || saved.boardModeFilter === '1v1' || saved.boardModeFilter === '2v2') {
          appState.boardModeFilter = saved.boardModeFilter;
        }
      } else {
        // Einmaliges Synchronisieren älterer gespeicherter Filter auf den Standard 'all'
        const unifiedMode = (saved.boardModeFilter && ['all', '1v1', '2v2'].includes(saved.boardModeFilter))
          ? saved.boardModeFilter
          : 'all';
        appState.statsModeFilter = unifiedMode;
        appState.boardModeFilter = unifiedMode;
      }
      if (['last10', 'last25', 'last50', 'season'].includes(saved.statsWindowFilter)) {
        appState.statsWindowFilter = saved.statsWindowFilter;
      }
      if (typeof saved.statsChartGamedayFilter === 'string' && saved.statsChartGamedayFilter) {
        appState.statsChartGamedayFilter = saved.statsChartGamedayFilter;
      }
      if (typeof saved.statsMatchesGamedayFilter === 'string' && saved.statsMatchesGamedayFilter) {
        appState.statsMatchesGamedayFilter = saved.statsMatchesGamedayFilter;
      }
      if (typeof saved.statsDypMatchesGamedayFilter === 'string' && saved.statsDypMatchesGamedayFilter) {
        appState.statsDypMatchesGamedayFilter = saved.statsDypMatchesGamedayFilter;
      }
      if (saved.liveStatsSortBy === 'average' || saved.liveStatsSortBy === 'checkoutPercent') {
        appState.liveStatsSortBy = saved.liveStatsSortBy;
      }
      if (typeof saved.heatmapYearFilter === 'string' && saved.heatmapYearFilter) {
        appState.heatmapYearFilter = saved.heatmapYearFilter;
      }
      if (saved.heatmapScopeFilter === 'all' || saved.heatmapScopeFilter === 'gameday') {
        appState.heatmapScopeFilter = saved.heatmapScopeFilter;
      }
      if (saved.heatmapGamedayFilter != null && saved.heatmapGamedayFilter !== '') {
        appState.heatmapGamedayFilter = Number(saved.heatmapGamedayFilter);
      }
    }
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
    checkChampionVictoryAlarm();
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
      try {
        const res = await fetch(liveUrl, { cache: 'no-store' });
        if (!res.ok) {
          appState.liveError = `Firebase HTTP ${res.status}`;
          if (appState.loggedPlayer && PAGES[appState.currentPageIndex]?.id === 'live') renderCurrentPage();
          return;
        }
        const data = await res.json();
        appState.liveError = '';
        if (data !== null) handleIncomingLiveState(data);
      } catch (err) {
        appState.liveError = 'Keine Verbindung zu Firebase Live-Stream';
      }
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

  // ==========================================================================
  // LIVE-SPIELTAGS-QUIZ (Firebase /jdg_quiz_state + /jdg_quiz_answers)
  // ==========================================================================
  const getQuizTimerStorageKey = (quizId, roundId) => `jdg_quiz_timer_${quizId}_${roundId}`;
  const getQuizAnswerStorageKey = (quizId, roundId, pid) => `jdg_quiz_ans_${quizId}_${roundId}_${pid}`;

  const getQuizLocalStartMs = (quizState) => {
    if (!quizState?.quizId || !quizState?.roundId) return Date.now();
    const key = getQuizTimerStorageKey(quizState.quizId, quizState.roundId);
    try {
      const saved = Number(localStorage.getItem(key) || 0);
      if (saved > 0) return saved;
      const now = Date.now();
      localStorage.setItem(key, String(now));
      return now;
    } catch (_) {
      return Date.now();
    }
  };

  const getQuizSavedAnswer = (quizState, pid) => {
    if (!quizState?.quizId || !quizState?.roundId || !pid) return null;
    try {
      return JSON.parse(localStorage.getItem(getQuizAnswerStorageKey(quizState.quizId, quizState.roundId, pid)) || 'null');
    } catch (_) {
      return null;
    }
  };

  const saveQuizLocalAnswer = (quizState, pid, entry) => {
    if (!quizState?.quizId || !quizState?.roundId || !pid) return;
    try {
      localStorage.setItem(getQuizAnswerStorageKey(quizState.quizId, quizState.roundId, pid), JSON.stringify(entry));
    } catch (_) {}
  };

  const getFirebaseBaseUrl = () => String(appState.liveConfig?.databaseUrl || '').trim().replace(/\/+$/, '').replace(/\.json$/i, '');

  const submitQuizAnswer = async (answerIdx) => {
    const qs = appState.quizState;
    const pid = Number(appState.loggedPlayer?.id || 0);
    if (!qs || !qs.active || qs.phase !== 'question' || !pid) return;
    const aliveIds = Array.isArray(qs.aliveIds) ? qs.aliveIds.map(Number) : [];
    if (!aliveIds.includes(pid)) return;
    if (getQuizSavedAnswer(qs, pid)) return; // Erster Klick sofort fest eingeloggt

    const startMs = getQuizLocalStartMs(qs);
    const durMs = (Number(qs.durationSec) || 30) * 1000;
    const rawElapsed = Math.max(0, Date.now() - startMs);
    if (rawElapsed > durMs) {
      saveQuizLocalAnswer(qs, pid, { answerIdx: -1, elapsedMs: durMs, timeout: true });
      renderCurrentPage();
      return;
    }

    const payload = {
      playerId: pid,
      answerIdx: Number(answerIdx),
      elapsedMs: Math.round(rawElapsed),
      submittedAt: Date.now()
    };
    saveQuizLocalAnswer(qs, pid, payload);
    appState.quizLocalError = '';
    renderCurrentPage();

    const dbUrl = getFirebaseBaseUrl();
    if (!dbUrl) return;
    try {
      const targetUrl = `${dbUrl}/jdg_quiz_answers/${encodeURIComponent(qs.quizId)}/${encodeURIComponent(qs.roundId)}/${pid}.json`;
      const res = await fetch(targetUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        appState.quizLocalError = `Senden fehlgeschlagen (HTTP ${res.status})`;
        renderCurrentPage();
      }
    } catch (_) {
      appState.quizLocalError = 'Netzwerkfehler beim Senden der Antwort';
      renderCurrentPage();
    }
  };

  const parseEstimateNumber = (raw) => {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim().replace(/\s+/g, '');
    if (!s) return null;
    if (s.includes(',') && s.includes('.')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  const formatEstimateValue = (val, decimals = 0) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    try {
      return new Intl.NumberFormat('de-DE', {
        minimumFractionDigits: 0,
        maximumFractionDigits: Math.max(0, Math.min(3, Number(decimals) || 0))
      }).format(n);
    } catch (_) {
      return String(n).replace('.', ',');
    }
  };

  const submitQuizEstimate = async (rawText) => {
    const qs = appState.quizState;
    const pid = Number(appState.loggedPlayer?.id || 0);
    if (!qs || !qs.active || qs.phase !== 'question' || qs.question?.type !== 'estimate' || !pid) return;
    const aliveIds = Array.isArray(qs.aliveIds) ? qs.aliveIds.map(Number) : [];
    if (!aliveIds.includes(pid)) return;
    if (getQuizSavedAnswer(qs, pid)) return;

    const numVal = parseEstimateNumber(rawText);
    if (numVal === null) {
      appState.quizLocalError = 'Bitte eine gültige Zahl eingeben (z. B. 82 oder 123,4).';
      renderCurrentPage();
      return;
    }

    const startMs = getQuizLocalStartMs(qs);
    const durMs = (Number(qs.durationSec) || 30) * 1000;
    const rawElapsed = Math.max(0, Date.now() - startMs);
    if (rawElapsed > durMs) {
      saveQuizLocalAnswer(qs, pid, { answerIdx: -1, elapsedMs: durMs, timeout: true });
      appState.quizEstimateDraft = '';
      renderCurrentPage();
      return;
    }

    // answerIdx: 0 sichert Kompatibilität mit den bestehenden Firebase-Regeln
    const payload = {
      playerId: pid,
      answerIdx: 0,
      guess: numVal,
      elapsedMs: Math.round(rawElapsed),
      submittedAt: Date.now()
    };
    saveQuizLocalAnswer(qs, pid, payload);
    appState.quizEstimateDraft = '';
    appState.quizLocalError = '';
    renderCurrentPage();

    const dbUrl = getFirebaseBaseUrl();
    if (!dbUrl) return;
    try {
      const targetUrl = `${dbUrl}/jdg_quiz_answers/${encodeURIComponent(qs.quizId)}/${encodeURIComponent(qs.roundId)}/${pid}.json`;
      const res = await fetch(targetUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        appState.quizLocalError = `Senden fehlgeschlagen (HTTP ${res.status})`;
        renderCurrentPage();
      }
    } catch (_) {
      appState.quizLocalError = 'Netzwerkfehler beim Senden der Schätzung';
      renderCurrentPage();
    }
  };

  const handleIncomingQuizState = (nextState) => {
    const prev = appState.quizState;
    const activeEl = (typeof document !== 'undefined') ? document.activeElement : null;
    const wasTypingEst = activeEl && activeEl.id === 'qz-est-input';
    const estCaret = wasTypingEst ? (activeEl.selectionStart ?? activeEl.value?.length ?? 0) : null;
    const prevKey = `${prev?.quizId || ''}|${prev?.roundId || ''}|${prev?.phase || ''}`;

    appState.quizState = (nextState && typeof nextState === 'object') ? nextState : null;
    const nextKey = `${appState.quizState?.quizId || ''}|${appState.quizState?.roundId || ''}|${appState.quizState?.phase || ''}`;
    if (prevKey !== nextKey) {
      appState.quizEstimateDraft = '';
      appState.quizLocalError = '';
    }

    if (appState.quizState?.active && ['intro', 'question'].includes(appState.quizState.phase)) {
      // Sofort lokalen Start-Timestamp setzen, sobald Frage auf diesem Handy erscheint
      if (appState.quizState.phase === 'question') getQuizLocalStartMs(appState.quizState);
      appState.quizActiveTab = 'live';
      if (appState.quizState.quizId && appState.quizState.quizId !== appState.lastAutoRoutedQuizId && appState.loggedPlayer) {
        appState.lastAutoRoutedQuizId = appState.quizState.quizId;
        const quizIdx = PAGES.findIndex(p => p.id === 'quiz');
        if (quizIdx >= 0) appState.currentPageIndex = quizIdx;
      }
    } else if (prev?.active && !appState.quizState?.active) {
      // Nach Abschluss Quiz-Historie frisch vom Server laden
      fetchJson('data/quiz_history.json', appState.quizHistory).then((qh) => {
        if (qh && typeof qh === 'object') {
          appState.quizHistory = qh;
          if (appState.loggedPlayer) {
            renderCurrentPage();
            checkNewlyUnlockedAwards();
          }
        }
      });
    }

    if (appState.loggedPlayer) {
      clampCurrentPageToVisible();
      renderHeaderAndBanner();
      renderCurrentPage();
      if (wasTypingEst && prevKey === nextKey) {
        const nextInp = document.getElementById('qz-est-input');
        if (nextInp && !nextInp.disabled) {
          nextInp.focus();
          try { if (estCaret !== null) nextInp.setSelectionRange(estCaret, estCaret); } catch (_) {}
        }
      }
    }
  };

  const connectFirebaseQuiz = () => {
    const dbUrl = getFirebaseBaseUrl();
    if (!dbUrl || appState.liveConfig?.enabled === false) return;
    const quizUrl = `${dbUrl}/jdg_quiz_state.json`;

    const pollOnce = async () => {
      try {
        const res = await fetch(quizUrl, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        handleIncomingQuizState(data);
      } catch (_) {}
    };

    pollOnce();

    if (typeof EventSource !== 'undefined') {
      try {
        if (firebaseQuizEventSource) firebaseQuizEventSource.close();
        firebaseQuizEventSource = new EventSource(quizUrl);
        firebaseQuizEventSource.addEventListener('put', (ev) => {
          try {
            const payload = JSON.parse(ev.data || '{}');
            if (payload.path === '/' || !payload.path) handleIncomingQuizState(payload.data);
            else pollOnce();
          } catch (_) {}
        });
        firebaseQuizEventSource.addEventListener('patch', () => pollOnce());
      } catch (_) {}
    }

    if (firebaseQuizPollTimer) clearInterval(firebaseQuizPollTimer);
    firebaseQuizPollTimer = setInterval(pollOnce, 5000);
  };

  const syncQuizCountdownLoop = () => {
    if (quizCountdownTimer) { clearInterval(quizCountdownTimer); quizCountdownTimer = null; }
    const page = PAGES[appState.currentPageIndex];
    const qs = appState.quizState;
    if (!page || page.id !== 'quiz' || !qs?.active) return;

    if (qs.phase === 'intro' && qs.introEndsAt) {
      const tickIntro = () => {
        const el = document.getElementById('qz-phone-intro-rem');
        const r = Math.max(0, Math.ceil((Number(qs.introEndsAt) - Date.now()) / 1000));
        if (el) el.textContent = r > 0 ? `Frage 1 startet in ${r}s…` : 'Gleich geht’s los!';
        if (r <= 0 && quizCountdownTimer) {
          clearInterval(quizCountdownTimer);
          quizCountdownTimer = null;
        }
      };
      tickIntro();
      quizCountdownTimer = setInterval(tickIntro, 200);
      return;
    }

    if (qs.phase === 'reveal' && qs.autoNextAt && !qs.autoPaused) {
      const tickNext = () => {
        const nextEl = document.getElementById('qz-live-autonext');
        const r = Math.max(0, Math.ceil((Number(qs.autoNextAt) - Date.now()) / 1000));
        if (nextEl) nextEl.textContent = r > 0 ? `Nächste Frage automatisch in ${r}s…` : 'Nächste Frage startet…';
        if (r <= 0 && quizCountdownTimer) {
          clearInterval(quizCountdownTimer);
          quizCountdownTimer = null;
        }
      };
      tickNext();
      quizCountdownTimer = setInterval(tickNext, 250);
      return;
    }

    if (qs.phase !== 'question') return;
    const durMs = (Number(qs.durationSec) || 30) * 1000;
    const startMs = getQuizLocalStartMs(qs);

    const tick = () => {
      const remMs = Math.max(0, durMs - (Date.now() - startMs));
      const remSec = remMs / 1000;
      const fill = document.getElementById('qz-live-timer-fill');
      const txt = document.getElementById('qz-live-timer-txt');
      const pendingTxt = document.getElementById('qz-pending-timer-txt');
      const secText = `${Math.ceil(remSec)}s`;
      const secColor = remSec <= 8 ? '#ef4444' : '#38bdf8';
      if (fill) {
        fill.style.width = `${(remMs / durMs) * 100}%`;
        fill.classList.toggle('is-warn', remSec <= 8);
      }
      if (txt) {
        txt.textContent = secText;
        txt.style.color = secColor;
      }
      if (pendingTxt) {
        pendingTxt.textContent = secText;
        pendingTxt.style.color = remSec <= 8 ? '#ef4444' : '#fbbf24';
      }
      if (remMs <= 0) {
        clearInterval(quizCountdownTimer);
        quizCountdownTimer = null;
        const pid = Number(appState.loggedPlayer?.id || 0);
        const aliveIds = Array.isArray(qs.aliveIds) ? qs.aliveIds.map(Number) : [];
        if (pid && aliveIds.includes(pid) && !getQuizSavedAnswer(qs, pid)) {
          saveQuizLocalAnswer(qs, pid, { answerIdx: -1, elapsedMs: durMs, timeout: true });
          renderCurrentPage();
        }
      }
    };
    tick();
    quizCountdownTimer = setInterval(tick, 120);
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
    const bullOffEl = document.getElementById('alarm-bulloff');
    const sub = document.getElementById('alarm-subtitle');
    const meta = document.getElementById('alarm-meta');

    const buildDuelHtml = (ps) => {
      const oppText = escapeHtml((ps.opponentNames || []).join(' & ') || '—');
      if (ps.partnerNames?.length) {
        return `<div style="color:#81e6d9;font-size:1.12rem;margin-bottom:6px;">🤝 Du spielst mit: <strong>${escapeHtml(ps.partnerNames.join(', '))}</strong></div><div>⚔️ Gegner: ${oppText}</div>`;
      }
      return `⚔️ Gegner: ${oppText}`;
    };

    const showBullOff = (ps) => {
      if (bullOffEl && ps.bullOffText) {
        bullOffEl.style.display = 'inline-block';
        bullOffEl.textContent = `🎯 ${ps.bullOffText}`;
      } else if (bullOffEl) {
        bullOffEl.style.display = 'none';
      }
    };

    if (myPs.status === 'playing_now') {
      badge.textContent = '🎯 DU BIST DRAN!';
      title.textContent = `Scheibe ${myPs.boardNumber || 1}`;
      showBullOff(myPs);
      sub.innerHTML = buildDuelHtml(myPs);
      meta.textContent = 'Bitte direkt an die Dartscheibe treten!';
    } else if (myPs.status === 'freilos') {
      badge.textContent = '🎉 FREILOS!';
      title.textContent = 'Runde weiter';
      if (bullOffEl) bullOffEl.style.display = 'none';
      sub.textContent = myPs.label || 'Du hast in dieser Runde ein Freilos.';
      meta.textContent = 'Du musst aktuell an keine Scheibe.';
    } else {
      badge.textContent = '⏳ GLEICH DRAN';
      title.textContent = myPs.boardNumber ? `Scheibe ${myPs.boardNumber}` : 'Nächstes Match';
      showBullOff(myPs);
      sub.innerHTML = buildDuelHtml(myPs);
      meta.textContent = 'Mach dich bereit — dein Spiel startet in Kürze.';
    }

    overlay.style.display = 'flex';
    // Q3 = b: Vibration ohne Ton für normale Match-Aufrufe
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([250, 100, 250, 100, 350]);
      }
    } catch (_) {}
  };

  const spawnChampionParticles = (accentColor = '#fbbf24') => {
    const layer = document.getElementById('champion-particles-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const palette = ['#fbbf24', '#fde68a', '#f59e0b', '#e2e8f0', accentColor];
    const count = 24;
    for (let i = 0; i < count; i++) {
      const sp = document.createElement('span');
      sp.className = 'champ-spark';
      const w = (i % 3 === 0) ? 4 : (i % 2 === 0 ? 6 : 5);
      const h = (i % 3 === 0) ? 11 : 5;
      sp.style.left = `${((i * 4.17) + (i % 5) * 1.4) % 98}%`;
      sp.style.width = `${w}px`;
      sp.style.height = `${h}px`;
      sp.style.background = palette[i % palette.length];
      sp.style.setProperty('--spark-dur', `${(3.6 + (i % 6) * 0.45).toFixed(2)}s`);
      sp.style.setProperty('--spark-delay', `${((i % 8) * 0.38).toFixed(2)}s`);
      sp.style.setProperty('--spark-drift', `${(i % 2 === 0 ? 1 : -1) * (10 + (i % 4) * 10)}px`);
      sp.style.setProperty('--spark-rot', `${(i % 2 === 0 ? 1 : -1) * (180 + (i % 5) * 55)}deg`);
      sp.style.setProperty('--spark-op', (0.45 + (i % 4) * 0.1).toFixed(2));
      layer.appendChild(sp);
    }
  };

  const closeChampionAlarmModal = () => {
    const overlay = document.getElementById('champion-alarm-modal');
    if (overlay) overlay.style.display = 'none';
    const layer = document.getElementById('champion-particles-layer');
    if (layer) layer.innerHTML = '';
  };

  const checkChampionVictoryAlarm = () => {
    const live = appState.liveState;
    if (!appState.loggedPlayer || !live?.tournamentActive || live.phase !== 'finished' || !live.champion?.name) return;
    const callKey = live.champion.callKey || `ko-champion:${live.champion.name}`;
    if (callKey === appState.lastChampionAlarmKey) return;

    appState.lastChampionAlarmKey = callKey;
    try { localStorage.setItem(CHAMP_ALARM_KEY_STORAGE, callKey); } catch (_) {}

    const overlay = document.getElementById('champion-alarm-modal');
    const card = document.getElementById('champion-victory-card');
    const nameEl = document.getElementById('champion-alarm-name');
    const subEl = document.getElementById('champion-alarm-sub');
    const photoWrap = document.getElementById('champion-victory-photo-wrap');
    if (!overlay || !nameEl || !photoWrap) return;

    const champName = live.champion.name;
    const champId = live.champion.playerId || null;
    const champColor = getPlayerColor(champId, champName) || '#fbbf24';
    const runnerUpName = live.runnerUp?.name || '';
    const candidates = getPhotoCandidates(champId, champName);

    if (card) {
      card.style.setProperty('--champ-accent', champColor);
    }

    nameEl.textContent = champName;
    if (subEl) {
      subEl.innerHTML = runnerUpName
        ? `<span class="champ-accent-dot" style="background:${escapeHtml(champColor)};color:${escapeHtml(champColor)};"></span><span>Finale gegen ${escapeHtml(runnerUpName)}</span>`
        : `<span class="champ-accent-dot" style="background:${escapeHtml(champColor)};color:${escapeHtml(champColor)};"></span><span>Turniersieger in der Dartgarage</span>`;
    }

    const fallbackSvg = `<div class="champ-fallback-badge">${proIcon('trophy', '#fbbf24', 56)}<span style="font-size:0.82rem;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:#fde68a;">Champion</span></div>`;
    photoWrap.innerHTML = candidates.length > 0 ? `
      <img id="champion-victory-img" class="champion-victory-photo" src="${escapeHtml(candidates[0])}" data-candidates='${escapeHtml(JSON.stringify(candidates))}' data-cidx="0" alt="${escapeHtml(champName)}" />
      <div id="champion-victory-fb" style="display:none;">${fallbackSvg}</div>
    ` : fallbackSvg;

    attachPhotoFallbackChain(
      document.getElementById('champion-victory-img'),
      document.getElementById('champion-victory-fb')
    );

    spawnChampionParticles(champColor);
    overlay.style.display = 'flex';
    playSirenSound();
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([300, 120, 300, 120, 600]);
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
    checkChampionVictoryAlarm();
    checkNewlyUnlockedAwards();
  };

  // ==========================================================================
  // HEADER & STICKY LIVE BANNER
  // ==========================================================================
  const renderHeaderAndBanner = () => {
    clampCurrentPageToVisible();
    const page = PAGES[appState.currentPageIndex] || PAGES[1];
    const visiblePages = getVisiblePages();
    const header = document.getElementById('pwa-header');
    const content = document.getElementById('pwa-content');
    const isFullscreenMode = page.id === 'members' && !appState.selectedMemberId && !appState.showTrophyHistory;

    header.classList.toggle('is-champion-overlay', isFullscreenMode);
    content.classList.toggle('is-fullscreen-champion', isFullscreenMode);

    document.getElementById('header-user-name').textContent = appState.loggedPlayer?.name || '—';
    document.getElementById('header-page-title').textContent = page.title;

    const dotsWrap = document.getElementById('header-dots');
    dotsWrap.innerHTML = visiblePages.map((p) => {
      const realIdx = PAGES.findIndex(x => x.id === p.id);
      return `<span class="header-dot ${realIdx === appState.currentPageIndex ? 'active' : ''}" data-pidx="${realIdx}" title="${escapeHtml(p.title)}"></span>`;
    }).join('');

    const isLiveActive = Boolean(appState.liveState?.tournamentActive);
    document.getElementById('header-live-badge').style.display = isLiveActive ? 'inline-block' : 'none';

    const membersSearchBar = document.getElementById('members-search-header-bar');
    if (membersSearchBar) {
      membersSearchBar.style.display = isFullscreenMode ? 'flex' : 'none';
    }

    const banner = document.getElementById('sticky-live-banner');
    const isQuizLive = Boolean(appState.quizState?.active && ['intro', 'question', 'reveal', 'finished'].includes(appState.quizState.phase));
    if (isQuizLive && !isFullscreenMode && page.id !== 'quiz') {
      banner.style.display = 'flex';
      banner.className = 'sticky-live-banner is-now';
      banner.dataset.targetPage = 'quiz';
      banner.innerHTML = `<span>🧠 Live-Quiz läuft${appState.quizState.phase === 'question' ? ` · Runde ${appState.quizState.roundNumber || 1}` : ''}</span><span>Zum Quiz →</span>`;
    } else if (isLiveActive && !isFullscreenMode && page.id !== 'live') {
      const myPs = appState.liveState?.playerStates?.[String(Number(appState.loggedPlayer?.id))];
      banner.style.display = 'flex';
      banner.className = 'sticky-live-banner';
      banner.dataset.targetPage = 'live';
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
      delete banner.dataset.targetPage;
    }
  };

  // ==========================================================================
  // PRO-DASHBOARD HAIRLINE SVG ICONS & ACHIEVEMENT BADGE SVGS
  // ==========================================================================
  const proIcon = (name, stroke = 'currentColor', size = 14) => {
    const attrs = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;" aria-hidden="true"`;
    if (name === 'target') return `<svg ${attrs}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>`;
    if (name === 'chart') return `<svg ${attrs}><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>`;
    if (name === 'trophy') return `<svg ${attrs}><path d="M6 9H4a2 2 0 0 1-2-2V5h4"/><path d="M18 9h2a2 2 0 0 0 2-2V5h-4"/><path d="M6 4h12v6a6 6 0 0 1-12 0V4z"/><path d="M12 16v4"/><path d="M8 20h8"/></svg>`;
    if (name === 'bolt') return `<svg ${attrs}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
    if (name === 'users') return `<svg ${attrs}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    if (name === 'calendar') return `<svg ${attrs}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
    if (name === 'shield') return `<svg ${attrs}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
    if (name === 'search') return `<svg ${attrs}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`;
    return `<svg ${attrs}><circle cx="12" cy="12" r="8"/></svg>`;
  };

  // ==========================================================================
  // SEITEN-RENDERER (1 bis 7)
  // ==========================================================================
  const renderLivePage = () => {
    const dbUrl = String(appState.liveConfig?.databaseUrl || '').trim();
    if (!dbUrl || appState.liveConfig?.enabled === false) {
      return `
        <div class="pro-card" style="text-align: center; padding: 28px 16px; border-color: rgba(245,158,11,0.45);">
          <div style="display:flex;justify-content:center;margin-bottom:10px;color:#fbbf24;">${proIcon('bolt', '#fbbf24', 28)}</div>
          <h2 style="margin: 0 0 6px 0; color: #fbbf24; font-size:1.1rem;">Live-Sync noch nicht verknüpft</h2>
          <p style="margin: 0; font-size: 0.84rem; color: #cbd5e1;">
            Die Datei <code>data/live_config.json</code> auf GitHub enthält aktuell noch keine Firebase-URL.<br><br>
            <strong>So verbindest du es sofort:</strong> Auf dem Turnier-PC in Chrome auf <strong>Live</strong> klicken → <strong>Testen &amp; Aktivieren</strong> drücken.
          </p>
        </div>
      `;
    }

    const live = appState.liveState;
    if (!live || !live.tournamentActive) {
      return `
        <div class="pro-card" style="text-align: center; padding: 28px 16px;">
          <div style="display:flex;justify-content:center;margin-bottom:10px;color:#60a5fa;">${proIcon('target', '#60a5fa', 28)}</div>
          <h2 style="margin: 0 0 6px 0; font-size:1.1rem;">Aktuell kein Live-Turnier aktiv</h2>
          <p style="margin: 0; font-size: 0.84rem; color: #94a3b8;">
            Sobald das nächste Turnier auf dem Garage-PC gestartet wird (Teilnehmer einchecken + erste 2v2-Runde oder K.O.-Baum starten), erscheinen hier in Echtzeit deine Scheiben-Aufrufe, alle 5 Boards und die Live-Turnier-Statistiken.
          </p>
          ${appState.liveError ? `<p style="margin: 10px 0 0 0; font-size: 0.78rem; color: #ef4444;">Hinweis: ${escapeHtml(appState.liveError)}</p>` : ''}
        </div>
      `;
    }

    const mySid = String(Number(appState.loggedPlayer?.id));
    const myPs = live.playerStates?.[mySid];
    const phase = live.phase || 'dyp';
    const liveScoresMap = live.liveMatchScores && typeof live.liveMatchScores === 'object' ? live.liveMatchScores : {};
    const rawBoards = Array.isArray(live.boards) ? live.boards : [];
    const boardsByNum = new Map();
    rawBoards.forEach((b) => {
      if (!b) return;
      const num = Number(b.boardNumber || 0);
      if (!num) return;
      const scoreSnap = liveScoresMap[b.autodartsMatchId || b.matchId] || null;
      const sideAName = b.sideAName || scoreSnap?.sideAName || '';
      const sideBName = b.sideBName || scoreSnap?.sideBName || '';
      const sA = b.scoreLeftA != null ? b.scoreLeftA : scoreSnap?.scoreLeftA;
      const sB = b.scoreLeftB != null ? b.scoreLeftB : scoreSnap?.scoreLeftB;
      const isBullOff = Boolean(b.isBullOff || scoreSnap?.isBullOff || b.bullOffText);
      boardsByNum.set(num, {
        ...b,
        boardNumber: num,
        sideAName,
        sideBName,
        scoreLeftA: sA != null && Number.isFinite(Number(sA)) ? Number(sA) : null,
        scoreLeftB: sB != null && Number.isFinite(Number(sB)) ? Number(sB) : null,
        isBullOff
      });
    });

    const getLiveBoardStatusKind = (b) => {
      if (!b) return 'offline';
      const st = String(b.status || '').trim().toLowerCase();
      if (['in_game', 'throwing', 'takeout', 'calibrating', 'playing', 'game', 'match'].includes(st) || Boolean(getBoardLiveMatchUrl(b))) {
        return 'in_game';
      }
      if (['online', 'running', 'connected', 'ready', 'idle', 'standby'].includes(st)) {
        return 'online';
      }
      return 'offline';
    };

    const orderedBoards = [1, 2, 3, 4, 5].map((num) => {
      const b = boardsByNum.get(num) || {
        boardNumber: num,
        status: 'offline',
        mode: 'idle',
        matchLabel: 'Offline',
        sideAName: '',
        sideBName: '',
        scoreLeftA: null,
        scoreLeftB: null,
        isBullOff: false
      };
      const kind = getLiveBoardStatusKind(b);
      return { ...b, _kind: kind };
    });

    // Prüfe ob der eingeloggte Spieler gerade live spielt -> große Hero-Karte oben anpinnen
    const myBoard = orderedBoards.find((b) => {
      if (b._kind !== 'in_game') return false;
      if (myPs?.boardNumber && Number(myPs.boardNumber) === b.boardNumber) return true;
      return Array.isArray(b.playerIds) && b.playerIds.some(pid => Number(pid) === Number(mySid));
    }) || null;
    const secondaryBoards = myBoard
      ? orderedBoards.filter(b => b.boardNumber !== myBoard.boardNumber)
      : orderedBoards;

    // 45-Sekunden-Stale-Hinweis wenn updatedAt älter als 45s
    let staleNoticeHtml = '';
    if (live.updatedAt) {
      const updatedMs = Date.parse(live.updatedAt);
      if (Number.isFinite(updatedMs) && (Date.now() - updatedMs) > 45000) {
        const d = new Date(updatedMs);
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        staleNoticeHtml = `<div class="live-stale-note">Live-Stand von ${hh}:${mm} (Verbindung pausiert)</div>`;
      }
    }

    const extractPairNames = (b) => {
      if (b.sideAName && b.sideBName) return { a: b.sideAName, b: b.sideBName };
      const lbl = String(b.matchLabel || '').trim();
      const parts = lbl.split(/\s+vs\.?\s+/i);
      if (parts.length >= 2) return { a: parts[0].trim(), b: parts.slice(1).join(' vs. ').trim() };
      return { a: lbl || 'Match', b: '' };
    };

    const phaseLabel = phase === 'dyp'
      ? `2v2 Vorrunde · Runde ${live.currentRound || 1}`
      : '1v1 K.O.-Phase';

    let heroMatchHtml = '';
    if (myBoard) {
      const matchUrl = getBoardLiveMatchUrl(myBoard);
      const heroInnerHtml = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span style="font-size:0.7rem;font-weight:800;letter-spacing:0.08em;color:#60a5fa;text-transform:uppercase;">${escapeHtml(phaseLabel)} · Dein Match</span>
            <span style="font-size:0.72rem;font-weight:800;color:#4ade80;">Scheibe ${myBoard.boardNumber} · ● LIVE</span>
          </div>
          <div style="font-size:1.12rem;font-weight:800;margin-top:8px;color:#f8fafc;">${escapeHtml(myBoard.matchLabel || myPs?.label || '')}</div>
          ${myBoard.bullOffText ? `<div class="bulloff-pill" style="margin-top:10px;margin-bottom:0;">${escapeHtml(myBoard.bullOffText)}</div>` : ''}
          ${matchUrl ? `<div style="font-size:0.72rem;font-weight:700;color:var(--sec-blue-hi);margin-top:10px;display:inline-flex;align-items:center;gap:5px;">${proIcon('bolt', '#60a5fa', 13)}<span>Live-Match öffnen ↗</span></div>` : ''}
      `;
      heroMatchHtml = matchUrl
        ? `<a href="${escapeHtml(matchUrl)}" target="_blank" rel="noopener" class="live-hero-pro live-board-follow-link live-board-match-link">${heroInnerHtml}</a>`
        : `<div class="live-hero-pro">${heroInnerHtml}</div>`;
    }

    let statusAccent = 'var(--sec-blue)';
    if (myPs?.status === 'playing_now') statusAccent = 'var(--sec-teal)';
    else if (myPs?.status === 'freilos') statusAccent = 'var(--sec-gold)';

    // Live-Turnier-Statistik-Abteil: 2v2 Livetabelle ODER 1v1 Live-Stats sortiert nach Avg / CO%
    let liveStatsHtml = '';
    if (phase === 'dyp') {
      const rows = Array.isArray(live.dypStandings) ? live.dypStandings : [];
      liveStatsHtml = `
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-blue);"></span>2v2 Livetabelle (Runde ${live.currentRound || 1})</span>
        </div>
        <div class="pro-card">
          ${rows.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Noch keine 2v2-Ergebnisse eingetragen.</div>` : `
            <div class="table-scroll">
              <table class="pro-table pwa-table">
                <thead>
                  <tr><th>#</th><th>Spieler</th><th style="text-align:right;">Pkt</th><th style="text-align:right;">S / N</th><th style="text-align:right;">Legs</th></tr>
                </thead>
                <tbody>
                  ${rows.map(r => `
                    <tr style="${Number(r.playerId) === Number(mySid) ? 'background:rgba(37,99,235,0.18);font-weight:800;' : ''}">
                      <td>${r.rank}.</td>
                      <td>${escapeHtml(r.name)}</td>
                      <td class="num">${r.points}</td>
                      <td class="num">${r.wins} / ${r.losses}</td>
                      <td class="num">${r.legsWon}:${r.legsLost}</td>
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
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-teal);"></span>Live-Statistik • 1v1 K.O.</span>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn-pwa-outline ${sortKey === 'average' ? 'active' : ''}" data-live-sort="average">Avg</button>
            <button type="button" class="btn-pwa-outline ${sortKey === 'checkoutPercent' ? 'active' : ''}" data-live-sort="checkoutPercent">CO-%</button>
          </div>
        </div>
        <div class="pro-card">
          ${koPlayers.length === 0 ? `
            <div style="color:#94a3b8;font-size:0.84rem;">
              Sobald das erste 1v1-Match mit Autodarts beendet ist, erscheinen hier Live-Average, Checkout-%, Waschmaschinen-Counter &amp; Leberhaken-Counter.
            </div>
          ` : `
            <div class="table-scroll">
              <table class="pro-table pwa-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Spieler</th>
                    <th style="text-align:right;">Avg</th>
                    <th style="text-align:right;">CO-%</th>
                    <th style="text-align:right;">180</th>
                    <th style="text-align:right;">26er</th>
                    <th style="text-align:right;">D1</th>
                    <th style="text-align:right;">HF</th>
                  </tr>
                </thead>
                <tbody>
                  ${koPlayers.map((p, idx) => `
                    <tr style="${Number(p.playerId) === Number(mySid) ? 'background:rgba(20,184,166,0.16);font-weight:800;' : ''}">
                      <td>${idx + 1}.</td>
                      <td>${escapeHtml(p.name)}</td>
                      <td class="num">${Number(p.average || 0).toFixed(2)}</td>
                      <td class="num">${Number(p.checkoutPercent || 0).toFixed(1)}%</td>
                      <td class="num">${p.count180 || 0}</td>
                      <td class="num">${p.count26 || 0}</td>
                      <td class="num">${p.leberhaken || 0}</td>
                      <td class="num">${p.highestFinish || '—'}</td>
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
      ${heroMatchHtml || `
        <div class="pro-card" style="border-left: 3px solid ${statusAccent};">
          <div style="font-size: 0.7rem; font-weight: 800; text-transform: uppercase; letter-spacing:0.06em; color: #94a3b8;">
            Dein Status (${escapeHtml(appState.loggedPlayer?.name || '')})
          </div>
          <div style="font-size: 1.15rem; font-weight: 800; margin-top: 4px; color:#f8fafc;">
            ${escapeHtml(myPs?.label || 'Im aktuellen Turnier nicht eingecheckt')}
          </div>
          ${myPs?.bullOffText ? `<div class="bulloff-pill" style="margin-top:8px;margin-bottom:0;">${escapeHtml(myPs.bullOffText)}</div>` : ''}
        </div>
      `}
      ${staleNoticeHtml}

      <div class="pro-sec-head-row">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-purple);"></span>${myBoard ? 'Übrige Scheiben (Boards 1–5)' : 'Alle Scheiben (Boards 1–5)'}</span>
      </div>
      <div class="boards-grid" style="margin-bottom:12px;">
        ${secondaryBoards.map((b) => {
          const matchUrl = getBoardLiveMatchUrl(b);
          const isLive = b._kind === 'in_game';
          const isOnline = b._kind === 'online';
          const statusLabel = isLive ? '● LIVE' : (isOnline ? 'Frei' : 'Offline');
          const statusColor = isLive ? '#4ade80' : (isOnline ? '#93c5fd' : '#7c8aa1');
          const fallbackLabel = isLive ? 'Match aktiv' : (isOnline ? 'Frei' : 'Offline');
          const labelText = (b.matchLabel && b.matchLabel !== 'Offline') ? b.matchLabel : fallbackLabel;
          const cardInnerHtml = `
              <div style="display:flex;justify-content:space-between;font-size:0.74rem;color:#94a3b8;font-weight:700;">
                <span>Scheibe ${b.boardNumber}</span>
                <span style="color:${statusColor};">${statusLabel}</span>
              </div>
              <div style="font-weight:800;margin-top:5px;font-size:0.86rem;color:${isLive ? '#f8fafc' : (isOnline ? '#cbd5e1' : '#7c8aa1')};">${escapeHtml(labelText)}</div>
              ${b.bullOffText ? `<div style="font-size:0.72rem;color:#fde68a;margin-top:4px;font-weight:700;">${escapeHtml(b.bullOffText)}</div>` : ''}
              ${matchUrl ? `<div style="font-size:0.68rem;font-weight:700;color:var(--sec-blue-hi);margin-top:6px;display:inline-flex;align-items:center;gap:4px;">${proIcon('bolt', '#60a5fa', 12)}<span>Live-Match öffnen ↗</span></div>` : ''}
          `;
          return matchUrl
            ? `<a href="${escapeHtml(matchUrl)}" target="_blank" rel="noopener" class="board-card live-board-follow-link live-board-match-link ${isLive ? 'in-game' : ''}" style="${isLive ? 'border-left:2.5px solid var(--sec-teal);' : ''}">${cardInnerHtml}</a>`
            : `<div class="board-card ${isLive ? 'in-game' : ''}" style="${isLive ? 'border-left:2.5px solid var(--sec-teal);' : ''}">${cardInnerHtml}</div>`;
        }).join('')}
      </div>

      ${liveStatsHtml}

      ${phase !== 'dyp' && live.koBracket && Object.keys(live.koBracket.matches || {}).length > 0 ? `
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-gold);"></span>Live K.O.-Turnierbaum</span>
        </div>
        <div class="pro-card">
          ${renderSimplifiedPwaBracketSvgHtml(live.koBracket)}
        </div>
      ` : ''}
    `;
  };

  const renderAverageBarChartSvg = (series) => {
    const bars = series?.bars || [];
    const overallAvg = Number(series?.overallAverage || 0);
    if (bars.length === 0) {
      return `<div style="color:#94a3b8;font-size:0.84rem;">Für diese Auswahl liegen noch keine Average-Daten vor.</div>`;
    }

    const maxVal = Math.max(80, overallAvg * 1.15, ...bars.map(b => b.average * 1.12));
    const barW = 36;
    const gap = 14;
    const padL = 36;
    const padR = 16;
    const padT = 22;
    const padB = 56;
    const chartH = 170;
    const svgW = Math.max(320, padL + padR + bars.length * (barW + gap));
    const svgH = padT + chartH + padB;
    const yFor = (val) => padT + chartH - (Math.min(maxVal, Math.max(0, val)) / maxVal) * chartH;
    const avgLineY = yFor(overallAvg);

    return `
      <div class="avg-chart-scroll">
        <svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" style="display:block;max-width:none;" role="img" aria-label="Average Vergleichsdiagramm">
          <line x1="${padL}" y1="${padT + chartH}" x2="${svgW - padR}" y2="${padT + chartH}" stroke="rgba(255,255,255,0.22)" stroke-width="1" />
          ${[0, 25, 50, 75].map(v => v <= maxVal ? `
            <line x1="${padL}" y1="${yFor(v)}" x2="${svgW - padR}" y2="${yFor(v)}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />
            <text x="${padL - 6}" y="${yFor(v) + 4}" fill="#94a3b8" font-size="10" text-anchor="end">${v}</text>
          ` : '').join('')}
          ${bars.map((b, i) => {
            const x = padL + i * (barW + gap);
            const y = yFor(b.average);
            const h = Math.max(4, (padT + chartH) - y);
            const fill = b.isMe ? '#38b2ac' : '#4299e1';
            const shortName = b.name.length > 9 ? `${b.name.slice(0, 8)}…` : b.name;
            return `
              <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="5" fill="${fill}" opacity="${b.isMe ? '1' : '0.82'}" />
              <text x="${x + barW / 2}" y="${y - 5}" fill="${b.isMe ? '#81e6d9' : '#e2e8f0'}" font-size="10" font-weight="700" text-anchor="middle">${b.average.toFixed(1)}</text>
              <text x="${x + barW / 2}" y="${padT + chartH + 16}" fill="${b.isMe ? '#81e6d9' : '#cbd5e1'}" font-size="10" font-weight="${b.isMe ? '800' : '600'}" text-anchor="middle">${escapeHtml(shortName)}</text>
            `;
          }).join('')}
          ${overallAvg > 0 ? `
            <line x1="${padL}" y1="${avgLineY}" x2="${svgW - padR}" y2="${avgLineY}" stroke="#f6ad55" stroke-width="2" stroke-dasharray="6,4" />
            <rect x="${svgW - padR - 134}" y="${Math.max(2, avgLineY - 20)}" width="132" height="17" rx="4" fill="rgba(20,24,33,0.9)" stroke="#f6ad55" stroke-width="1" />
            <text x="${svgW - padR - 68}" y="${Math.max(14, avgLineY - 8)}" fill="#feebc8" font-size="10" font-weight="800" text-anchor="middle">Ø Spieltag: ${overallAvg.toFixed(2)}</text>
          ` : ''}
        </svg>
      </div>
    `;
  };

  const renderMultiYearTrendChartSvg = (trendSeries = []) => {
    const activeSeries = (trendSeries || []).filter(s => (s.points || []).some(p => p.myAvg !== null || p.fieldAvg !== null));
    if (activeSeries.length === 0) {
      return `<div style="color:#94a3b8;font-size:0.84rem;">Noch keine Spieltags-Verläufe für das Jahres-Diagramm vorhanden.</div>`;
    }

    const useFieldFallback = !activeSeries.some(s => (s.points || []).some(p => p.myAvg !== null));
    const allVals = [];
    activeSeries.forEach((s) => {
      (s.points || []).forEach((pt) => {
        const val = useFieldFallback ? pt.fieldAvg : (pt.myAvg !== null ? pt.myAvg : pt.fieldAvg);
        if (val !== null && val > 0) allVals.push(val);
      });
    });

    const maxVal = Math.max(60, ...allVals.map(v => v * 1.15));
    const minVal = 0;
    const svgW = 540;
    const svgH = 210;
    const padL = 36;
    const padR = 16;
    const padT = 18;
    const padB = 34;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const xForSlot = (slot) => padL + ((slot - 1) / 11) * plotW;
    const yForVal = (val) => padT + plotH - ((Math.min(maxVal, Math.max(minVal, val)) - minVal) / (maxVal - minVal)) * plotH;

    const linesAndDots = activeSeries.map((s) => {
      const validPts = (s.points || []).map((pt) => {
        const v = useFieldFallback ? pt.fieldAvg : (pt.myAvg !== null ? pt.myAvg : null);
        return v !== null ? { slot: pt.slot, val: v } : null;
      }).filter(Boolean);
      if (validPts.length === 0) return '';
      const polylinePts = validPts.map(pt => `${xForSlot(pt.slot).toFixed(1)},${yForVal(pt.val).toFixed(1)}`).join(' ');
      return `
        ${validPts.length >= 2 ? `<polyline points="${polylinePts}" fill="none" stroke="${s.color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />` : ''}
        ${validPts.map(pt => `
          <circle cx="${xForSlot(pt.slot).toFixed(1)}" cy="${yForVal(pt.val).toFixed(1)}" r="4" fill="${s.color}" stroke="#0f172a" stroke-width="1.4" />
          <text x="${xForSlot(pt.slot).toFixed(1)}" y="${(yForVal(pt.val) - 7).toFixed(1)}" fill="${s.color}" font-size="9.5" font-weight="800" text-anchor="middle">${pt.val.toFixed(1)}</text>
        `).join('')}
      `;
    }).join('');

    return `
      <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px;font-size:0.74rem;color:#cbd5e1;">
        ${activeSeries.map(s => `
          <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;">
            <span style="width:10px;height:10px;border-radius:999px;background:${s.color};display:inline-block;"></span>
            ${escapeHtml(s.seasonName)}
          </span>
        `).join('')}
        <span style="color:#94a3b8;margin-left:auto;">${useFieldFallback ? 'Ø Feld-Average' : 'Mein Average pro Spieltag'}</span>
      </div>
      <div class="avg-chart-scroll">
        <svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" style="display:block;max-width:none;" role="img" aria-label="Average Entwicklung nach Jahren Spieltag 1 bis 12">
          <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.24)" stroke-width="1" />
          ${[0, 20, 40, 60, 80].map(v => v <= maxVal ? `
            <line x1="${padL}" y1="${yForVal(v)}" x2="${svgW - padR}" y2="${yForVal(v)}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />
            <text x="${padL - 6}" y="${yForVal(v) + 4}" fill="#94a3b8" font-size="9.5" text-anchor="end">${v}</text>
          ` : '').join('')}
          ${Array.from({ length: 12 }, (_, idx) => idx + 1).map(slot => `
            <line x1="${xForSlot(slot).toFixed(1)}" y1="${padT}" x2="${xForSlot(slot).toFixed(1)}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.04)" stroke-width="1" />
            <text x="${xForSlot(slot).toFixed(1)}" y="${padT + plotH + 16}" fill="#cbd5e1" font-size="10" font-weight="700" text-anchor="middle">${slot}</text>
          `).join('')}
          <text x="${padL + plotW / 2}" y="${svgH - 4}" fill="#94a3b8" font-size="9.5" text-anchor="middle">Spieltag 1 – 12</text>
          ${linesAndDots}
        </svg>
      </div>
    `;
  };

  const getEmptyPlayerAggregate = (name = '—') => ({
    name,
    matchesPlayed: 0, wins: 0, losses: 0, winRate: 0, legsWon: 0, legsLost: 0, legDiff: 0,
    average: 0, first9Average: 0, checkoutPercent: 0, checkoutsHit: 0, checkoutsAttempts: 0,
    highestFinish: 0, bestLegDarts: null, count180: 0, count140: 0, count100: 0, count60: 0,
    count26: 0, leberhaken: 0, walkedMeters: 0, walkedKm: 0, walkVisits: 0,
    totalDarts: 0, oneVoneDarts: 0, dypDarts: 0, walkedDarts: 0, grandChampionTitles: 0,
    placements: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }
  });

  const renderCoreStatsCardsHtml = (me, opts = {}) => {
    const visitsCount = Number(me.walkVisits || Math.ceil((me.totalDarts || 0) / 3));
    const oneVoneDarts = Number(me.oneVoneDarts ?? me.totalDarts ?? 0);
    const dypDarts = Number(me.dypDarts || 0);
    const walkedDarts = Number(me.walkedDarts ?? (oneVoneDarts + dypDarts));
    const walkedMeters = Number(me.walkedMeters ?? Engine.calcWalkedMeters?.(visitsCount, true) ?? (me.walkedKm * 1000));
    const titlePrefix = opts.titlePrefix || 'X01-Leistung & Haupt-Statistiken';
    const modeLabel = opts.modeLabel || '1v1+2v2';
    return `
      <div class="pro-sec-head-row">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-blue);"></span>${escapeHtml(titlePrefix)} (${escapeHtml(me.name)})</span>
        <span style="font-size:0.72rem;color:var(--text-muted);font-weight:700;">${me.matchesPlayed} ${escapeHtml(modeLabel)}-Matches</span>
      </div>
      <div class="pro-card">
        <div class="pro-grid-2" style="margin-bottom:0;">
          <div class="pro-accent-metric">
            <div class="pro-metric-big">${me.average.toFixed(2)}</div>
            <div class="pro-metric-lbl">3-Dart Average · First-9: ${me.first9Average.toFixed(2)}</div>
          </div>
          <div class="pro-accent-metric gold">
            <div class="pro-metric-big">${me.checkoutPercent.toFixed(1)}%</div>
            <div class="pro-metric-lbl">Checkout-Quote (${me.checkoutsHit} / ${me.checkoutsAttempts} Darts)</div>
          </div>
          <div class="pro-accent-metric teal">
            <div class="pro-metric-big">${me.wins} : ${me.losses}</div>
            <div class="pro-metric-lbl">Siege / Niederlagen (${me.winRate.toFixed(1)}%)</div>
          </div>
          <div class="pro-accent-metric">
            <div class="pro-metric-big">${me.legsWon}:${me.legsLost}</div>
            <div class="pro-metric-lbl">Legs (+/-) · Diff ${me.legDiff >= 0 ? '+' : ''}${me.legDiff}</div>
          </div>
          <div class="pro-accent-metric gold">
            <div class="pro-metric-big">${me.highestFinish || '—'}</div>
            <div class="pro-metric-lbl">High Finish · Best Leg: ${me.bestLegDarts ? `${me.bestLegDarts} Darts` : '—'}</div>
          </div>
          <div class="pro-accent-metric teal">
            <div class="pro-metric-big">${me.count180} / ${me.count140} / ${me.count100}</div>
            <div class="pro-metric-lbl">180er / 140+ / 100+ (60+: ${me.count60}×)</div>
          </div>
          <div class="pro-accent-metric gold">
            <div class="pro-metric-big">${me.count26}×</div>
            <div class="pro-metric-lbl">Waschmaschinen-Counter (S1+S5+S20)</div>
          </div>
          <div class="pro-accent-metric red">
            <div class="pro-metric-big">${me.leberhaken}</div>
            <div class="pro-metric-lbl">Leberhaken-Counter (D1)</div>
          </div>
        </div>
      </div>

      ${opts.extraAfterKpiHtml || ''}

      <div class="pro-sec-head-row">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-purple);"></span>Aktivität &amp; Laufstrecke</span>
      </div>
      <div class="pro-card">
        <div class="pro-accent-metric purple">
          <div class="pro-metric-big" style="font-size:1.45rem;">${me.walkedKm.toFixed(2)} km <span style="font-size:0.9rem;color:#c084fc;">(${Math.round(walkedMeters)} m)</span></div>
          <div class="pro-metric-lbl">${walkedDarts} Darts (1v1: ${oneVoneDarts} · 2v2: ${dypDarts}) = ${visitsCount} Gänge × 4,74 m</div>
        </div>
      </div>

      <div class="pro-card">
        <div class="pwa-card-title">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-gold);"></span>Erreichte Platzierungen (1–8)</span>
          <span style="font-size:0.78rem;color:#fbbf24;font-weight:800;">${me.grandChampionTitles}× Grand Champion</span>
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

  const render2v2Vs1v1CardHtml = (modeCompare, { hideMatchCount = false, centerHeadings = false } = {}) => `
    <div class="pro-card">
      <div class="pwa-card-title">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-blue);"></span>Vergleich: 2v2 vs. 1v1</span>
        ${hideMatchCount ? '' : `<span style="font-size:0.74rem;color:var(--text-muted);">${modeCompare.twoVtwo.matchesPlayed}× 2v2 · ${modeCompare.oneVone.matchesPlayed}× 1v1</span>`}
      </div>
      <div class="mode-compare-grid">
        <div class="mode-compare-tile">
          <div class="kpi-label" style="${centerHeadings ? 'text-align:center;' : ''}">Match-Average</div>
          <div class="mode-compare-vals">
            <div><div style="font-size:0.68rem;color:#38b2ac;font-weight:800;">2v2</div><div style="font-size:1.1rem;font-weight:900;">${modeCompare.twoVtwo.average.toFixed(2)}</div></div>
            <div style="text-align:right;"><div style="font-size:0.68rem;color:#60a5fa;font-weight:800;">1v1</div><div style="font-size:1.1rem;font-weight:900;">${modeCompare.oneVone.average.toFixed(2)}</div></div>
          </div>
        </div>
        <div class="mode-compare-tile">
          <div class="kpi-label" style="${centerHeadings ? 'text-align:center;' : ''}">First-9 Darts</div>
          <div class="mode-compare-vals">
            <div><div style="font-size:0.68rem;color:#38b2ac;font-weight:800;">2v2</div><div style="font-size:1.1rem;font-weight:900;">${modeCompare.twoVtwo.first9Average.toFixed(2)}</div></div>
            <div style="text-align:right;"><div style="font-size:0.68rem;color:#60a5fa;font-weight:800;">1v1</div><div style="font-size:1.1rem;font-weight:900;">${modeCompare.oneVone.first9Average.toFixed(2)}</div></div>
          </div>
        </div>
        <div class="mode-compare-tile">
          <div class="kpi-label" style="${centerHeadings ? 'text-align:center;' : ''}">Checkout-Quote (Doppel)</div>
          <div class="mode-compare-vals">
            <div><div style="font-size:0.68rem;color:#38b2ac;font-weight:800;">2v2</div><div style="font-size:1.05rem;font-weight:900;">${modeCompare.twoVtwo.checkoutPercent.toFixed(1)}%</div><div style="font-size:0.68rem;color:#94a3b8;">${modeCompare.twoVtwo.checkoutsHit}/${modeCompare.twoVtwo.checkoutsAttempts}</div></div>
            <div style="text-align:right;"><div style="font-size:0.68rem;color:#60a5fa;font-weight:800;">1v1</div><div style="font-size:1.05rem;font-weight:900;">${modeCompare.oneVone.checkoutPercent.toFixed(1)}%</div><div style="font-size:0.68rem;color:#94a3b8;">${modeCompare.oneVone.checkoutsHit}/${modeCompare.oneVone.checkoutsAttempts}</div></div>
          </div>
        </div>
        <div class="mode-compare-tile">
          <div class="kpi-label" style="${centerHeadings ? 'text-align:center;' : ''}">Winrate</div>
          <div class="mode-compare-vals">
            <div><div style="font-size:0.68rem;color:#38b2ac;font-weight:800;">2v2</div><div style="font-size:1.05rem;font-weight:900;">${modeCompare.twoVtwo.winRate.toFixed(1)}%</div><div style="font-size:0.68rem;color:#94a3b8;">${modeCompare.twoVtwo.wins}:${modeCompare.twoVtwo.losses}</div></div>
            <div style="text-align:right;"><div style="font-size:0.68rem;color:#60a5fa;font-weight:800;">1v1</div><div style="font-size:1.05rem;font-weight:900;">${modeCompare.oneVone.winRate.toFixed(1)}%</div><div style="font-size:0.68rem;color:#94a3b8;">${modeCompare.oneVone.wins}:${modeCompare.oneVone.losses}</div></div>
          </div>
        </div>
      </div>
      ${modeCompare.twoVtwo.matchesPlayed > 0 && modeCompare.twoVtwo.avgMatchesCount === 0 ? `
        <div style="margin-top:8px;font-size:0.74rem;color:#94a3b8;">
          Hinweis: 2v2 Average, First-9 &amp; Checkout-Quote werden ab dem nächsten Turnier automatisch aus den geworfenen Autodarts-Pfeilen berechnet.
        </div>
      ` : ''}
    </div>
  `;

  const BOARD_CLOCKWISE_NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

  const formatCheckoutPctDe = (pct) => {
    const n = Number(pct || 0);
    const str = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return `${str.replace('.', ',')}%`;
  };

  const formatDoubleDisplayLabel = (fieldKey) => (String(fieldKey || '').toUpperCase() === 'BULL' ? 'Bull' : String(fieldKey || ''));

  const renderDartboardSvg = ({ mode = 'heatmap', points = [], top3Checkouts = [], compactDots = false } = {}) => {
    const cx = 150;
    const cy = 150;
    const R = 112;
    const rInnerBull = R * (6.35 / 170);
    const rOuterBull = R * (15.9 / 170);
    const rTripleIn = R * (99 / 170);
    const rTripleOut = R * (107 / 170);
    const rDoubleIn = R * (162 / 170);
    const rDoubleOut = R;
    const rSurround = R * 1.24;
    const rNum = R * 1.125;

    const topSet = new Set((top3Checkouts || []).map(c => String(c.field || '').toUpperCase()));
    const isHeatmap = mode === 'heatmap';
    const isCheckouts = mode === 'checkouts';

    const ringArcPath = (r1, r2, degStart, degEnd) => {
      const a1 = (degStart * Math.PI) / 180;
      const a2 = (degEnd * Math.PI) / 180;
      const x1o = (cx + r2 * Math.cos(a1)).toFixed(2);
      const y1o = (cy + r2 * Math.sin(a1)).toFixed(2);
      const x2o = (cx + r2 * Math.cos(a2)).toFixed(2);
      const y2o = (cy + r2 * Math.sin(a2)).toFixed(2);
      const x2i = (cx + r1 * Math.cos(a2)).toFixed(2);
      const y2i = (cy + r1 * Math.sin(a2)).toFixed(2);
      const x1i = (cx + r1 * Math.cos(a1)).toFixed(2);
      const y1i = (cy + r1 * Math.sin(a1)).toFixed(2);
      return `M ${x1o} ${y1o} A ${r2} ${r2} 0 0 1 ${x2o} ${y2o} L ${x2i} ${y2i} A ${r1} ${r1} 0 0 0 ${x1i} ${y1i} Z`;
    };

    const sectorsSvg = BOARD_CLOCKWISE_NUMBERS.map((num, idx) => {
      const startDeg = -99 + idx * 18;
      const endDeg = -81 + idx * 18;
      const midRad = ((-90 + idx * 18) * Math.PI) / 180;
      const isEven = idx % 2 === 0;

      const singleFill = isHeatmap
        ? (isEven ? '#161b26' : '#232a3b')
        : (isEven ? '#141923' : '#2a2722');
      const ringAccent = isHeatmap
        ? (isEven ? '#4a2025' : '#18362a')
        : (isEven ? '#b91c1c' : '#15803d');

      const doubleHitTop = isCheckouts && topSet.has(`D${num}`);
      const doubleFill = doubleHitTop ? '#22c55e' : ringAccent;
      const doubleStroke = doubleHitTop ? '#bbf7d0' : 'rgba(255,255,255,0.28)';
      const doubleStrokeW = doubleHitTop ? '1.8' : '0.6';

      const lx = (cx + rNum * Math.cos(midRad)).toFixed(1);
      const ly = (cy + rNum * Math.sin(midRad) + 3.5).toFixed(1);

      return `
        <path d="${ringArcPath(rOuterBull, rTripleIn, startDeg, endDeg)}" fill="${singleFill}" stroke="rgba(255,255,255,0.22)" stroke-width="0.5" />
        <path d="${ringArcPath(rTripleIn, rTripleOut, startDeg, endDeg)}" fill="${ringAccent}" stroke="rgba(255,255,255,0.25)" stroke-width="0.55" />
        <path d="${ringArcPath(rTripleOut, rDoubleIn, startDeg, endDeg)}" fill="${singleFill}" stroke="rgba(255,255,255,0.22)" stroke-width="0.5" />
        <path d="${ringArcPath(rDoubleIn, rDoubleOut, startDeg, endDeg)}" class="${doubleHitTop ? 'checkout-top-segment' : ''}" fill="${doubleFill}" stroke="${doubleStroke}" stroke-width="${doubleStrokeW}" />
        <text x="${lx}" y="${ly}" fill="#e2e8f0" font-size="9.5" font-weight="800" text-anchor="middle">${num}</text>
      `;
    }).join('');

    const bullTop = isCheckouts && topSet.has('BULL');
    const outerBullFill = isHeatmap ? '#18362a' : '#15803d';
    const innerBullFill = bullTop ? '#22c55e' : (isHeatmap ? '#582127' : '#b91c1c');

    const haloRadius = compactDots ? '7.0' : '11.2';
    const dotRadius = compactDots ? '1.05' : '1.9';
    const dotStrokeW = compactDots ? '0.35' : '0.55';
    const heatOverlaySvg = isHeatmap ? `
      <g class="heatmap-points-layer">
        ${(points || []).map((pt) => {
          const px = (cx + Math.max(-1.22, Math.min(1.22, Number(pt.x) || 0)) * R).toFixed(1);
          const py = (cy - Math.max(-1.22, Math.min(1.22, Number(pt.y) || 0)) * R).toFixed(1);
          return `<circle cx="${px}" cy="${py}" r="${haloRadius}" fill="url(#jdgHeatGrad)" />`;
        }).join('')}
        ${(points || []).map((pt) => {
          const px = (cx + Math.max(-1.22, Math.min(1.22, Number(pt.x) || 0)) * R).toFixed(1);
          const py = (cy - Math.max(-1.22, Math.min(1.22, Number(pt.y) || 0)) * R).toFixed(1);
          return `<circle class="heatmap-hit-dot" cx="${px}" cy="${py}" r="${dotRadius}" fill="#fef08a" stroke="#7c2d12" stroke-width="${dotStrokeW}" />`;
        }).join('')}
      </g>
    ` : '';

    return `
      <svg width="300" height="300" viewBox="0 0 300 300" class="jdg-dartboard-svg" role="img" aria-label="${isHeatmap ? 'First-9 Scoring Heatmap Dartscheibe' : 'Checkout Top-3 Dartscheibe'}">
        <defs>
          <radialGradient id="jdgHeatGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#ef4444" stop-opacity="0.72" />
            <stop offset="45%" stop-color="#f97316" stop-opacity="0.42" />
            <stop offset="80%" stop-color="#facc15" stop-opacity="0.14" />
            <stop offset="100%" stop-color="#facc15" stop-opacity="0" />
          </radialGradient>
        </defs>
        <circle cx="${cx}" cy="${cy}" r="${rSurround}" fill="#0b0e14" stroke="rgba(255,255,255,0.16)" stroke-width="1.5" />
        ${sectorsSvg}
        <circle cx="${cx}" cy="${cy}" r="${rOuterBull}" fill="${outerBullFill}" stroke="rgba(255,255,255,0.35)" stroke-width="0.7" />
        <circle cx="${cx}" cy="${cy}" r="${rInnerBull}" class="${bullTop ? 'checkout-top-segment' : ''}" fill="${innerBullFill}" stroke="${bullTop ? '#bbf7d0' : 'rgba(255,255,255,0.45)'}" stroke-width="${bullTop ? '2' : '0.7'}" />
        ${heatOverlaySvg}
      </svg>
    `;
  };

  const extractHeatmapItemYear = (obj, seasonYearFallback = null) => {
    const m1 = /\b(20\d{2})\b/.exec(String(obj?.date || obj?.createdAt || obj?.name || ''));
    if (m1) return m1[1];
    return seasonYearFallback ? String(seasonYearFallback) : '';
  };

  const renderScoringHeatmapCardHtml = (playerId, matchesScope = null, dypScope = null, gamedaysScope = null, { modeOverride = null } = {}) => {
    const mode = modeOverride || appState.boardModeFilter || 'all';
    const scope = appState.heatmapScopeFilter === 'gameday' ? 'gameday' : 'all';
    const effMatches = matchesScope || getAllMatches();
    const effDyp = dypScope || getAllDypMatches();
    const effGamedays = (gamedaysScope || getAllGamedays()).filter(g => g && !g.isEmptySlot && !g.isExcelArchive);

    // Kalenderjahre für alle gespielten Spieltage / Matches ermitteln
    const seasonYearBySeasonId = new Map();
    const gdYearById = new Map();
    (appState.seasons || []).forEach((s) => {
      const mS = /\b(20\d{2})\b/.exec(String(s?.name || s?.createdAt || ''));
      const sYr = mS ? mS[1] : '';
      if (s?.id != null) seasonYearBySeasonId.set(Number(s.id), sYr);
      (s?.gamedays || []).forEach((gd) => {
        if (!gd || gd.isEmptySlot || gd.isExcelArchive) return;
        const gdYr = extractHeatmapItemYear(gd, sYr);
        if (gdYr && gd.id != null) gdYearById.set(Number(gd.id), gdYr);
      });
    });
    const yearSet = new Set();
    effGamedays.forEach((gd) => {
      const y = gdYearById.get(Number(gd.id)) || extractHeatmapItemYear(gd, seasonYearBySeasonId.get(Number(gd.seasonId)));
      if (y) {
        gdYearById.set(Number(gd.id), y);
        yearSet.add(y);
      }
    });
    effMatches.forEach((m) => {
      const y = gdYearById.get(Number(m?.gamedayId)) || extractHeatmapItemYear(m, '');
      if (y) yearSet.add(y);
    });
    effDyp.forEach((dm) => {
      const y = gdYearById.get(Number(dm?.gamedayId)) || extractHeatmapItemYear(dm, '');
      if (y) yearSet.add(y);
    });

    const availableYears = Array.from(yearSet).sort((a, b) => Number(b) - Number(a));
    const selectedYear = (appState.heatmapYearFilter && appState.heatmapYearFilter !== 'all' && availableYears.includes(String(appState.heatmapYearFilter)))
      ? String(appState.heatmapYearFilter)
      : 'all';

    const yearGamedays = selectedYear === 'all'
      ? effGamedays
      : effGamedays.filter(g => (gdYearById.get(Number(g.id)) || extractHeatmapItemYear(g, seasonYearBySeasonId.get(Number(g.seasonId)))) === selectedYear);

    const yearMatches = selectedYear === 'all'
      ? effMatches
      : effMatches.filter((m) => (gdYearById.get(Number(m?.gamedayId)) || extractHeatmapItemYear(m, '')) === selectedYear);

    const yearDyp = selectedYear === 'all'
      ? effDyp
      : effDyp.filter((dm) => (gdYearById.get(Number(dm?.gamedayId)) || extractHeatmapItemYear(dm, '')) === selectedYear);

    const latestGd = yearGamedays.length > 0 ? yearGamedays[yearGamedays.length - 1] : null;
    const resolvedGdId = (appState.heatmapGamedayFilter != null && yearGamedays.some(g => Number(g.id) === Number(appState.heatmapGamedayFilter)))
      ? Number(appState.heatmapGamedayFilter)
      : (latestGd ? Number(latestGd.id) : null);

    const heatmapGdFilter = scope === 'gameday' ? resolvedGdId : null;
    const heatmapVisuals = Engine.computePlayerBoardVisuals(playerId, yearMatches, yearDyp, mode, heatmapGdFilter);
    const points = heatmapVisuals.scoringPoints || [];
    const compactDots = scope === 'all' || points.length > 35;

    const scopeBarHtml = `
      <div class="heatmap-scope-bar">
        ${availableYears.length > 0 ? `
          <select id="heatmap-year-select" class="pwa-select" style="width:auto;min-width:128px;padding:5px 8px;font-size:0.78rem;" aria-label="Jahr für Heatmap wählen">
            <option value="all" ${selectedYear === 'all' ? 'selected' : ''}>Alle Jahre</option>
            ${availableYears.map(yr => `<option value="${escapeHtml(yr)}" ${selectedYear === yr ? 'selected' : ''}>Jahr ${escapeHtml(yr)}</option>`).join('')}
          </select>
        ` : ''}
        <div class="board-mode-tabs">
          <button type="button" class="btn-pwa-outline ${scope === 'all' ? 'active' : ''}" data-heatmap-scope="all">Alle Spieltage</button>
          <button type="button" class="btn-pwa-outline ${scope === 'gameday' ? 'active' : ''}" data-heatmap-scope="gameday">Einzelner Spieltag</button>
        </div>
        ${scope === 'gameday' && yearGamedays.length > 0 ? `
          <select id="heatmap-gameday-select" class="pwa-select" style="width:auto;min-width:155px;padding:5px 8px;font-size:0.78rem;">
            ${[...yearGamedays].reverse().map(g => `<option value="${g.id}" ${Number(g.id) === Number(resolvedGdId) ? 'selected' : ''}>${escapeHtml(g.name || `Spieltag ${g.id}`)}${g.date ? ` (${escapeHtml(g.date)})` : ''}</option>`).join('')}
          </select>
        ` : ''}
      </div>
    `;

    const modeTabsHtml = `
      <div class="board-mode-tabs">
        ${[
          { key: 'all', label: 'Alle' },
          { key: '1v1', label: '1v1' },
          { key: '2v2', label: '2v2' }
        ].map(tab => `
          <button type="button" class="btn-pwa-outline ${mode === tab.key ? 'active' : ''}" data-board-mode="${tab.key}">${tab.label}</button>
        `).join('')}
      </div>
    `;

    const selectedGdObj = heatmapGdFilter != null ? yearGamedays.find(g => Number(g.id) === Number(heatmapGdFilter)) : null;
    const scopeLabelText = selectedGdObj
      ? ` · ${escapeHtml(selectedGdObj.name)}`
      : (selectedYear === 'all' ? ' (Alle Jahre · Alle Spieltage)' : ` (Jahr ${escapeHtml(selectedYear)} · Alle Spieltage)`);

    return `
      <div class="pro-card">
        <div class="pwa-card-title" style="margin-bottom:8px;">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-teal);"></span>Scoring-Heatmap (First 9 Darts)</span>
          ${modeTabsHtml}
        </div>
        ${scopeBarHtml}
        <div class="board-card-subtitle">
          ${points.length > 0
            ? `${points.length} gemessene First-9-Einschlagpunkte aus ${heatmapVisuals.first9LegsCount} Legs${scopeLabelText}${compactDots ? ' · feine Punkte aktiv' : ''}`
            : (selectedGdObj
                ? `Keine First-9-Einschlagpunkte für „${escapeHtml(selectedGdObj.name)}“ gespeichert.`
                : `Noch keine exakten x/y-Einschlagpunkte für ${selectedYear === 'all' ? 'diesen Bereich' : `Jahr ${escapeHtml(selectedYear)}`} gespeichert.`)}
        </div>
        <div class="pwa-heatmap-zoom-shell" data-svg-w="300" data-svg-h="300" data-fit-mode="center" data-min-scale="0.7" data-max-scale="5">
          <div class="pwa-bracket-toolbar">
            <span style="font-size:0.72rem;color:#94a3b8;font-weight:700;">
              Zoom: <strong data-panzoom-scale-label style="color:#e2e8f0;">100%</strong> · Ziehen zum Verschieben
            </span>
            <div class="pwa-bracket-zoom-controls">
              <button type="button" class="pwa-bracket-zoom-btn" data-heatmap-zoom="out" aria-label="Heatmap verkleinern">−</button>
              <button type="button" class="pwa-bracket-zoom-btn" data-heatmap-zoom="reset">Reset</button>
              <button type="button" class="pwa-bracket-zoom-btn" data-heatmap-zoom="in" aria-label="Heatmap vergrößern">+</button>
            </div>
          </div>
          <div class="pwa-heatmap-viewport">
            <div class="pwa-heatmap-stage">
              ${renderDartboardSvg({ mode: 'heatmap', points, compactDots })}
            </div>
          </div>
        </div>
      </div>
    `;
  };

  const renderCheckoutBoardCardHtml = (playerId, matchesScope = null, dypScope = null, { modeOverride = null, showModeTabs = true, hideOtherDoublesHeading = false } = {}) => {
    const mode = modeOverride || appState.boardModeFilter || 'all';
    const effMatches = matchesScope || getAllMatches();
    const effDyp = dypScope || getAllDypMatches();
    const checkoutVisuals = Engine.computePlayerBoardVisuals(playerId, effMatches, effDyp, mode, null);
    const top3 = checkoutVisuals.top3Checkouts || [];
    const allCo = checkoutVisuals.checkoutByDouble || [];

    const modeTabsHtml = showModeTabs ? `
      <div class="board-mode-tabs" style="margin-bottom:8px;">
        ${[
          { key: 'all', label: 'Alle' },
          { key: '1v1', label: '1v1' },
          { key: '2v2', label: '2v2' }
        ].map(tab => `
          <button type="button" class="btn-pwa-outline ${mode === tab.key ? 'active' : ''}" data-board-mode="${tab.key}">${tab.label}</button>
        `).join('')}
      </div>
    ` : '';

    return `
      <div class="pro-card">
        <div class="pwa-card-title" style="margin-bottom:8px;">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-gold);"></span>Checkout-Scheibe (Top 3 Doppelfelder)</span>
          <span style="font-size:0.74rem;color:#94a3b8;">${allCo.length} Felder geprüft</span>
        </div>
        ${modeTabsHtml}
        <div class="checkout-board-layout">
          <div class="checkout-board-visual">
            ${renderDartboardSvg({ mode: 'checkouts', top3Checkouts: top3 })}
          </div>
          <div class="checkout-board-stats">
            <div style="font-size:0.72rem;font-weight:800;color:#4ade80;text-transform:uppercase;margin-bottom:8px;">
              Beste 3 Checkout-Felder
            </div>
            ${top3.length === 0 ? `
              <div style="color:#94a3b8;font-size:0.84rem;">Noch keine einzelnen Doppel-Versuche aufgezeichnet — ab den nächsten Spielen erscheinen hier automatisch deine Top 3 Doppelfelder.</div>
            ` : `
              <div class="checkout-top3-list">
                ${top3.map((item, idx) => `
                  <div class="checkout-top3-row">
                    <div>
                      <span class="checkout-rank-pill">#${idx + 1}</span>
                      <strong>${escapeHtml(formatDoubleDisplayLabel(item.field))}</strong>
                      <span class="checkout-pct-text">${formatCheckoutPctDe(item.checkoutPercent)} Checkout</span>
                    </div>
                    <span class="checkout-ratio-text">(${item.hits}/${item.attempts})</span>
                  </div>
                `).join('')}
              </div>
            `}
            ${allCo.length > 3 ? `
              <div style="margin-top:10px;">
                ${hideOtherDoublesHeading ? '' : '<div style="font-size:0.72rem;font-weight:800;color:#94a3b8;margin-bottom:5px;">WEITERE VERSUCHTE DOPPELFELDER</div>'}
                <div class="checkout-other-chips">
                  ${allCo.slice(3).map(item => `
                    <span class="checkout-mini-chip">${escapeHtml(formatDoubleDisplayLabel(item.field))}: ${formatCheckoutPctDe(item.checkoutPercent)} (${item.hits}/${item.attempts})</span>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  };

  const renderPlayerBoardVisualsSectionHtml = (playerId, matchesScope = null, dypScope = null, gamedaysScope = null) => {
    return `
      ${renderScoringHeatmapCardHtml(playerId, matchesScope, dypScope, gamedaysScope)}
      ${renderCheckoutBoardCardHtml(playerId, matchesScope, dypScope)}
    `;
  };

  // ==========================================================================
  // ORDEN-SVGs (inkl. Waschmaschine Bronze/Silber/Gold) & TROPHÄENSCHRANK
  // ==========================================================================
  const tierPalette = (tier) => {
    if (tier === 'platinum') return { main: '#f472b6', dark: '#831843', trim: '#fbcfe8' };
    if (tier === 'gold')     return { main: '#fde047', dark: '#92400e', trim: '#fef08a' };
    if (tier === 'silver')   return { main: '#e2e8f0', dark: '#475569', trim: '#ffffff' };
    if (tier === 'bronze')   return { main: '#e09f67', dark: '#6c3a12', trim: '#fed7aa' };
    return { main: '#64748b', dark: '#1e293b', trim: '#94a3b8' };
  };

  const renderMedalIconSvg = (iconType, tier, size = 28) => {
    const pal = tierPalette(tier);
    if (iconType === 'washingMachine') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <rect x="6" y="4" width="24" height="28" rx="4" fill="${pal.main}" stroke="${pal.dark}" stroke-width="2" />
          <line x1="6" y1="11" x2="30" y2="11" stroke="${pal.dark}" stroke-width="1.8" />
          <rect x="9" y="6.2" width="6" height="2.6" rx="1" fill="${pal.dark}" />
          <circle cx="24" cy="7.5" r="1.4" fill="${pal.dark}" />
          <circle cx="27.2" cy="7.5" r="1.1" fill="${pal.dark}" />
          <circle cx="18" cy="21" r="7.5" fill="${pal.dark}" stroke="${pal.trim}" stroke-width="1.8" />
          <circle cx="18" cy="21" r="4.6" fill="#0f172a" />
          <path d="M14.5 21.5 Q18 18.5 21.5 21.5" fill="none" stroke="${pal.trim}" stroke-width="1.6" stroke-linecap="round" />
          <text x="18" y="24.2" font-size="4.8" font-weight="900" fill="${pal.trim}" text-anchor="middle">26</text>
        </svg>
      `;
    }
    if (iconType === 'bullseye') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2.2" />
          <circle cx="18" cy="18" r="9" fill="none" stroke="${pal.trim}" stroke-width="1.6" />
          <circle cx="18" cy="18" r="4" fill="${pal.main}" />
          <text x="18" y="33.5" font-size="6.5" font-weight="900" fill="${pal.trim}" text-anchor="middle">180</text>
        </svg>
      `;
    }
    if (iconType === 'crown') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="5,26 7,12 13,18 18,9 23,18 29,12 31,26" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.8" stroke-linejoin="round" />
          <rect x="6" y="27" width="24" height="3.5" rx="1.5" fill="${pal.trim}" />
        </svg>
      `;
    }
    if (iconType === 'trophy') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <path d="M10 7 H26 V15 C26 20 22.5 23 18 23 C13.5 23 10 20 10 15 Z" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.8" />
          <path d="M10 9 H6 C6 14 8 16 10 16 M26 9 H30 C30 14 28 16 26 16" fill="none" stroke="${pal.trim}" stroke-width="1.8" />
          <rect x="16" y="23" width="4" height="5" fill="${pal.main}" />
          <rect x="11" y="28" width="14" height="3.5" rx="1.5" fill="${pal.trim}" />
        </svg>
      `;
    }
    if (iconType === 'footprints') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2" />
          <path d="M11 23 C13 18 16 18 18 14 C20 11 23 11 25 13" fill="none" stroke="${pal.trim}" stroke-width="2.4" stroke-linecap="round" />
          <circle cx="25" cy="13" r="2.6" fill="${pal.main}" />
          <circle cx="11" cy="23" r="2.4" fill="${pal.main}" />
        </svg>
      `;
    }
    if (iconType === 'darts') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2" />
          <line x1="9" y1="27" x2="25" y2="11" stroke="${pal.trim}" stroke-width="2.2" stroke-linecap="round" />
          <polygon points="23,9 28,8 27,13" fill="${pal.main}" />
          <path d="M9 27 L6 23 L11 22 Z" fill="${pal.main}" />
          <path d="M9 27 L13 30 L14 25 Z" fill="${pal.trim}" />
        </svg>
      `;
    }
    if (iconType === 'doubleMiss') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2.2" />
          <circle cx="18" cy="18" r="9.5" fill="none" stroke="${pal.trim}" stroke-width="1.3" stroke-dasharray="3,2" />
          <line x1="13" y1="13" x2="23" y2="23" stroke="#f87171" stroke-width="2.6" stroke-linecap="round" />
          <line x1="23" y1="13" x2="13" y2="23" stroke="#f87171" stroke-width="2.6" stroke-linecap="round" />
        </svg>
      `;
    }
    if (iconType === 'bullEye') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2.2" />
          <circle cx="18" cy="18" r="9.5" fill="#15803d" stroke="${pal.trim}" stroke-width="1.5" />
          <circle cx="18" cy="18" r="4.8" fill="#dc2626" stroke="${pal.main}" stroke-width="1.5" />
          <circle cx="18" cy="18" r="1.7" fill="#fef08a" />
        </svg>
      `;
    }
    if (iconType === 'wmTrophy') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="12" r="7" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.8" />
          <ellipse cx="18" cy="12" rx="3.2" ry="7" fill="none" stroke="${pal.dark}" stroke-width="1.1" />
          <line x1="11" y1="12" x2="25" y2="12" stroke="${pal.dark}" stroke-width="1.1" />
          <path d="M14 19 H22 L20 26 H16 Z" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.5" />
          <rect x="11" y="26" width="14" height="4" rx="1.5" fill="${pal.trim}" />
          <text x="18" y="34" font-size="6.2" font-weight="900" fill="${pal.main}" text-anchor="middle">WM26</text>
        </svg>
      `;
    }
    if (iconType === 'calendar') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <rect x="6" y="7" width="24" height="23" rx="4" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2" />
          <line x1="6" y1="14" x2="30" y2="14" stroke="${pal.main}" stroke-width="1.8" />
          <line x1="12" y1="4.5" x2="12" y2="9.5" stroke="${pal.trim}" stroke-width="2.2" stroke-linecap="round" />
          <line x1="24" y1="4.5" x2="24" y2="9.5" stroke="${pal.trim}" stroke-width="2.2" stroke-linecap="round" />
          <path d="M12.5 22 L16.2 25.5 L23.8 18" fill="none" stroke="${pal.trim}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      `;
    }
    if (iconType === 'streakFlame') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <path d="M18.5 3.5 C20.5 9 27 12.5 27 20.5 C27 26.8 23 31.5 18 31.5 C12.6 31.5 9 27.2 9 21.4 C9 16.4 11.8 12.8 14.5 10.6 C14.2 13.6 15.6 15.2 17 15.4 C15.8 11.2 16.8 6.8 18.5 3.5 Z" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.8" stroke-linejoin="round" />
          <path d="M18.2 16.5 C20.8 19 22.5 21.2 22.5 24 C22.5 26.8 20.5 28.8 18 28.8 C15.5 28.8 13.8 26.8 13.8 24.3 C13.8 21.5 15.8 19.2 18.2 16.5 Z" fill="${pal.trim}" opacity="0.92" />
          <path d="M14 25 L16.8 27.6 L22.5 21.5" fill="none" stroke="${pal.dark}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      `;
    }
    if (iconType === 'quizBrain') {
      return `
        <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="14" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2.2" />
          <path d="M13 21.5c-2.2-.3-3.8-2.1-3.8-4.3 0-1.6.9-3 2.2-3.7-.2-.5-.2-1.1-.1-1.7.5-2.1 2.4-3.6 4.6-3.6.8 0 1.5.2 2.1.6.6-.4 1.3-.6 2.1-.6 2.2 0 4.1 1.5 4.6 3.6.1.6.1 1.2-.1 1.7 1.3.7 2.2 2.1 2.2 3.7 0 2.2-1.6 4-3.8 4.3-.4 2-2.1 3.5-4.2 3.5h-1.6c-2.1 0-3.8-1.5-4.2-3.5z" fill="${pal.main}" stroke="${pal.dark}" stroke-width="1.3" />
          <line x1="18" y1="9" x2="18" y2="25" stroke="${pal.dark}" stroke-width="1.5" />
          <circle cx="14.5" cy="15.5" r="1.4" fill="${pal.trim}" />
          <circle cx="21.5" cy="15.5" r="1.4" fill="${pal.trim}" />
          <text x="18" y="34" font-size="5.6" font-weight="900" fill="${pal.trim}" text-anchor="middle">QUIZ</text>
        </svg>
      `;
    }
    return `
      <svg width="${size}" height="${size}" viewBox="0 0 36 36" aria-hidden="true">
        <path d="M18 4 L29 8.5 V17.5 C29 24.5 24 29.5 18 32 C12 29.5 7 24.5 7 17.5 V8.5 Z" fill="${pal.dark}" stroke="${pal.main}" stroke-width="2.2" />
        <text x="18" y="21.5" font-size="10.5" font-weight="900" fill="${pal.trim}" text-anchor="middle">D1</text>
      </svg>
    `;
  };

  const AWARD_TIER_ORDER = { none: 0, bronze: 1, silver: 2, gold: 3, platinum: 4 };
  const AWARD_UNLOCK_LABELS = {
    gamedaysPlayed:   { name: 'Gespielte Spieltage', countFmt: (v) => `(${v}xSpieltage)` },
    attendanceStreak: { name: 'Spieltage in Folge',  countFmt: (v) => `(${v}x in Folge)` },
    max180:           { name: 'Maximum!',            countFmt: (v) => `(${v}x180)` },
    highFinish:       { name: 'High-Finisher',       countFmt: (v) => `(${v}x100+)` },
    grandChamp:       { name: 'Grand Champion',      countFmt: (v) => `(${v}xSieg)` },
    marathon:         { name: 'Dartgarage-Marathon', countFmt: (v) => `(${v} km)` },
    wasch26:          { name: 'Schleudergang',       countFmt: (v) => `(${v}x26)` },
    leberhaken:       { name: 'Leberhaken',          countFmt: (v) => `(${v}xLeberhaken)` },
    dartsThrown:      { name: 'Geworfene Pfeile',    countFmt: (v) => `(${v} Darts)` },
    failedCheckouts:  { name: 'Failed Checkouts',    countFmt: (v) => `(${v}x vorbei)` },
    bullHits:         { name: 'Bull-Treffer',        countFmt: (v) => `(${v}xBull)` }
  };

  const renderAwardUnlockSlide = () => {
    const modal = document.getElementById('award-unlock-modal');
    const card = document.getElementById('award-unlock-card');
    const stage = document.getElementById('award-unlock-stage');
    const caption = document.getElementById('award-unlock-caption');
    const prevBtn = document.getElementById('btn-award-unlock-prev');
    const nextBtn = document.getElementById('btn-award-unlock-next');
    const counterEl = document.getElementById('award-unlock-counter');
    if (!modal || !stage || !caption) return;

    const queue = Array.isArray(appState.awardUnlockQueue) ? appState.awardUnlockQueue : [];
    if (queue.length === 0) {
      modal.style.display = 'none';
      return;
    }

    const idx = ((Number(appState.awardUnlockIndex) || 0) % queue.length + queue.length) % queue.length;
    appState.awardUnlockIndex = idx;
    const award = queue[idx];
    const tierKey = ['bronze', 'silver', 'gold', 'platinum'].includes(award?.tier) ? award.tier : 'gold';

    if (card) {
      card.classList.remove('tier-bronze', 'tier-silver', 'tier-gold', 'tier-platinum');
      card.classList.add(`tier-${tierKey}`);
    }

    stage.innerHTML = `<div class="award-unlock-icon-anim">${renderMedalIconSvg(award.icon || 'trophy', tierKey, 108)}</div>`;

    const tierText = tierKey === 'platinum' ? 'Platinstufe' : (tierKey === 'gold' ? 'Goldstufe' : (tierKey === 'silver' ? 'Silberstufe' : 'Bronzestufe'));
    const meta = AWARD_UNLOCK_LABELS[award.key];
    const rawVal = award.key === 'attendanceStreak'
      ? Math.max(Number(award.value || 0), Number(award.maxStreak || 0))
      : award.value;
    const displayTitle = award.isQuizMaster
      ? `Quiz-Master-Level Lv. ${award.level}`
      : (award.isSpecial
        ? String(award.title || 'Sonder-Award')
        : `${meta ? meta.name : (award.title || award.key)} ${tierText}`);
    const countParen = award.isQuizMaster
      ? `(${award.level}× Quiz-Sieg)`
      : (award.isSpecial
        ? (award.value != null && award.value !== '' ? `(${award.value})` : '')
        : (meta ? meta.countFmt(rawVal) : `(${rawVal})`));

    caption.innerHTML = `
      <span class="award-unlock-title">${escapeHtml(displayTitle)}</span>${countParen ? `<span class="award-unlock-count">${escapeHtml(countParen)}</span>` : ''}
    `;

    const hasMultiple = queue.length > 1;
    if (prevBtn) prevBtn.style.display = hasMultiple ? 'inline-flex' : 'none';
    if (nextBtn) nextBtn.style.display = hasMultiple ? 'inline-flex' : 'none';
    if (counterEl) {
      counterEl.style.display = hasMultiple ? 'block' : 'none';
      counterEl.textContent = hasMultiple ? `${idx + 1} / ${queue.length}` : '';
    }
  };

  const closeAwardUnlockModal = () => {
    const modal = document.getElementById('award-unlock-modal');
    if (modal) modal.style.display = 'none';
    const snap = appState.awardUnlockPendingSnapshot;
    if (snap && snap.pid) {
      try {
        localStorage.setItem(`${SEEN_AWARDS_STORAGE_PREFIX}${snap.pid}`, JSON.stringify({
          tiers: snap.tiers || {},
          lastGamedayKey: snap.lastGamedayKey || ''
        }));
      } catch (_) {}
    }
    appState.awardUnlockQueue = [];
    appState.awardUnlockIndex = 0;
    appState.awardUnlockPendingSnapshot = null;
  };

  const checkNewlyUnlockedAwards = () => {
    if (!appState.loggedPlayer || !Engine.computePlayerAchievements || !Engine.computeNewlyUnlockedAwardsOnLatestGameday) return;
    const pid = Number(appState.loggedPlayer.id);
    if (!Number.isFinite(pid) || pid <= 0) return;

    const dataArgs = {
      players: appState.players,
      seasons: appState.seasons,
      matchesBySeason: appState.matchesBySeason,
      bracketsBySeason: appState.bracketsBySeason,
      dypBySeason: appState.dypBySeason,
      quizHistory: appState.quizHistory
    };
    const ach = Engine.computePlayerAchievements(pid, dataArgs);
    const latestDiff = Engine.computeNewlyUnlockedAwardsOnLatestGameday(pid, dataArgs);

    const currentTiers = {};
    if (ach.quizMasterAward && ach.quizMasterAward.level > 0) {
      currentTiers['global:quizMasterLevel'] = `lv:${ach.quizMasterAward.level}`;
    }
    (ach.seasons || []).forEach((sr) => {
      (sr.tieredItems || []).forEach((it) => {
        if (it.tier && it.tier !== 'none') {
          currentTiers[`${it.year}:${it.key}`] = it.tier;
        }
      });
    });
    (ach.historyByYear || []).forEach((grp) => {
      (grp.items || []).forEach((it) => {
        if (it.isSpecial) {
          currentTiers[`${it.year}:special:${it.id || it.title}`] = it.tier || 'gold';
        }
      });
    });

    const storageKey = `${SEEN_AWARDS_STORAGE_PREFIX}${pid}`;
    let seenSnap = null;
    try {
      seenSnap = JSON.parse(localStorage.getItem(storageKey) || 'null');
    } catch (_) {
      seenSnap = null;
    }

    let newlyUnlocked = [];
    if (!seenSnap || typeof seenSnap !== 'object' || !seenSnap.tiers) {
      // Erstmaliges Öffnen auf diesem Gerät: nur Awards anzeigen, die am letzten Spieltag neu erspielt wurden.
      // Hat der Spieler am letzten Spieltag keinen Award freigeschaltet -> kein Pop-up!
      newlyUnlocked = Array.isArray(latestDiff?.unlocked) ? [...latestDiff.unlocked] : [];
    } else {
      const prevTiers = seenSnap.tiers || {};
      const seenKeys = new Set();
      const collectUpgrades = (itemsList) => {
        (itemsList || []).forEach((it) => {
          const entryKey = it.isSpecial
            ? `${it.year}:special:${it.id || it.title}`
            : `${it.year}:${it.key}`;
          if (seenKeys.has(entryKey)) return;
          const curRank = AWARD_TIER_ORDER[it.tier] || 0;
          const prevRank = AWARD_TIER_ORDER[prevTiers[entryKey] || 'none'] || 0;
          if (curRank > 0 && curRank > prevRank) {
            seenKeys.add(entryKey);
            newlyUnlocked.push(it);
          }
        });
      };
      (ach.seasons || []).forEach(sr => collectUpgrades(sr.tieredItems));
      (ach.historyByYear || []).forEach(grp => collectUpgrades((grp.items || []).filter(i => i.isSpecial && !i.isQuizMaster)));
      if (ach.quizMasterAward && ach.quizMasterAward.level > 0) {
        const prevQmRaw = String(prevTiers['global:quizMasterLevel'] || 'lv:0');
        const prevQmLv = prevQmRaw.startsWith('lv:') ? Number(prevQmRaw.slice(3)) : 0;
        if (ach.quizMasterAward.level > prevQmLv) {
          newlyUnlocked.push(ach.quizMasterAward);
        }
      }
    }

    if (newlyUnlocked.length === 0) {
      try {
        localStorage.setItem(storageKey, JSON.stringify({
          tiers: currentTiers,
          lastGamedayKey: latestDiff?.latestGamedayKey || ''
        }));
      } catch (_) {}
      return;
    }

    appState.awardUnlockQueue = newlyUnlocked;
    appState.awardUnlockIndex = 0;
    appState.awardUnlockPendingSnapshot = {
      pid,
      tiers: currentTiers,
      lastGamedayKey: latestDiff?.latestGamedayKey || ''
    };
    renderAwardUnlockSlide();
    const modal = document.getElementById('award-unlock-modal');
    if (modal) modal.style.display = 'flex';
  };

  const getPlayerAchievements = (playerId, seasonId = null) => {
    if (Engine.computePlayerAchievements) {
      return Engine.computePlayerAchievements(playerId, {
        players: appState.players,
        seasons: appState.seasons,
        matchesBySeason: appState.matchesBySeason,
        bracketsBySeason: appState.bracketsBySeason,
        dypBySeason: appState.dypBySeason,
        quizHistory: appState.quizHistory,
        seasonId
      });
    }
    return {
      activeSeasonId: null,
      activeYear: 'Aktuell',
      activeSeasonName: '',
      year: 'Aktuell',
      seasonName: '',
      items: [],
      totals: {},
      seasons: [],
      historyByYear: [],
      earnedHistoryCount: 0
    };
  };

  const renderAchievementCardHtml = (a, { isHistoryView = false } = {}) => {
    const pct = a.nextTarget ? Math.min(100, Math.round((Number(a.value) / Number(a.nextTarget)) * 100)) : 100;
    const fillCls = a.tier === 'platinum'
      ? 'trophy-prog-platinum'
      : (a.tier === 'gold'
        ? 'trophy-prog-gold'
        : (a.tier === 'silver' ? 'trophy-prog-silver' : (a.tier === 'bronze' ? 'trophy-prog-bronze' : 'trophy-prog-none')));
    const displayVal = a.key === 'marathon' ? Number(a.value).toFixed(2) : a.value;
    const subHtml = a.isQuizMaster
      ? `<strong>Lv. ${a.level}</strong> · ${a.value} ${escapeHtml(a.unit)}${a.nextTarget ? ` · Ziel ${a.nextTarget}` : ' · Max-Stufe'}`
      : (a.isSpecial
        ? `<strong>${escapeHtml(a.unit)}</strong> · Sonder-Award${a.year ? ` (${escapeHtml(a.year)})` : ''}`
        : `<strong>${displayVal}</strong> ${escapeHtml(a.unit)} ${isHistoryView ? `· ${escapeHtml(a.year || '')}` : (a.nextTarget ? `· Ziel ${a.nextTarget}` : '· Max')}`);
    return `
      <div class="trophy-card medal-tier-${a.tier}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          ${renderMedalIconSvg(a.icon, a.tier, 32)}
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
            ${isHistoryView && a.year ? `<span class="trophy-year-pill">${escapeHtml(a.year)}</span>` : ''}
            <span class="tier-tag tier-tag-${a.tier}">${escapeHtml(a.label)}</span>
          </div>
        </div>
        <div>
          <div style="font-size:0.84rem;font-weight:800;line-height:1.2;">${escapeHtml(a.title)}</div>
          <div style="font-size:0.72rem;color:#cbd5e1;margin-top:2px;">
            ${subHtml}
          </div>
        </div>
        <div class="trophy-prog-track"><div class="${fillCls}" style="width:${pct}%"></div></div>
      </div>
    `;
  };

  const renderTrophyCabinetHtml = (playerId) => {
    const ach = getPlayerAchievements(playerId);
    const items = ach.items || [];
    const unlockedCount = items.filter(a => a.tier !== 'none').length;
    const curYear = ach.activeYear || ach.year || 'Aktuell';
    const historyCount = Number(ach.earnedHistoryCount || 0);
    return `
      <div class="pro-sec-head-row">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:#ec4899;"></span>Trophäenschrank · ${escapeHtml(curYear)}</span>
        <span style="font-size:0.72rem;color:var(--text-muted);font-weight:700;">${unlockedCount} / ${items.length} Orden · Laufendes Jahr (${escapeHtml(curYear)})</span>
      </div>
      <div class="trophy-grid-2" style="margin-bottom:10px;">
        ${items.map(a => renderAchievementCardHtml(a, { isHistoryView: false })).join('')}
      </div>
      <button type="button" class="btn-pwa-outline trophy-history-btn" id="btn-open-trophy-history" data-trophy-player-id="${playerId}" style="margin-bottom:14px;">
        <span style="display:inline-flex;align-items:center;gap:7px;">${proIcon('trophy', '#f472b6', 15)}<span>Trophäenschrank-Historie</span></span>
        <span style="font-size:0.75rem;color:#f472b6;">${historyCount} erspielte Awards →</span>
      </button>
    `;
  };

  const renderTrophyHistoryPage = (playerId) => {
    const pid = Number(playerId || appState.loggedPlayer?.id);
    const playerObj = appState.playersById.get(pid) || appState.players.find(p => Number(p.id) === pid) || appState.loggedPlayer;
    const playerName = playerObj?.name || 'Spieler';
    const ach = getPlayerAchievements(pid);
    const groups = ach.historyByYear || [];

    return `
      <div class="pro-sec-head-row" style="margin-top:2px;">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:#ec4899;"></span>${escapeHtml(playerName)} · Orden nach Jahren</span>
        <button type="button" class="btn-pwa-outline" id="btn-back-from-trophy-history">← Zurück</button>
      </div>

      ${groups.length === 0 ? `
        <div class="pro-card" style="text-align:center;padding:24px 14px;">
          <div style="display:flex;justify-content:center;margin-bottom:8px;">${proIcon('trophy', '#f472b6', 28)}</div>
          <div style="font-weight:800;color:var(--text-main);margin-bottom:4px;">Noch keine Awards erspielt</div>
          <div style="font-size:0.82rem;color:var(--text-muted);">Sobald du Bronze, Silber, Gold oder einen Sonder-Award erreichst, wird er hier dauerhaft mit Jahreszahl gespeichert.</div>
        </div>
      ` : groups.map(yg => `
        <div class="trophy-history-year-block">
          <div class="pro-sec-head-row" style="margin-top:6px;">
            <span class="pro-sec-label"><span class="pro-sec-dot" style="background:#ec4899;"></span>Jahr ${escapeHtml(yg.year)}${yg.seasonNames?.length ? ` · ${escapeHtml(yg.seasonNames.join(', '))}` : ''}</span>
            <span style="font-size:0.74rem;color:#f472b6;font-weight:800;">${yg.items.length} ${yg.items.length === 1 ? 'Award' : 'Awards'}</span>
          </div>
          <div class="trophy-grid-2" style="margin-bottom:14px;">
            ${yg.items.map(a => renderAchievementCardHtml(a, { isHistoryView: true })).join('')}
          </div>
        </div>
      `).join('')}
    `;
  };

  // ==========================================================================
  // PRO-DASHBOARD SVG VISUALISIERUNGEN (Form / Aktivität / Scoring / Checkouts)
  // ==========================================================================
  const renderBreakdownAvgSvg = (curAvg, opts = {}) => {
    const c = Number(curAvg || 0);
    const barClass = opts.barClass || 'avg-bar-3dart';
    const fill = opts.fill || '#3b82f6';
    const stroke = opts.stroke || 'none';
    const valColor = opts.valColor || '#93c5fd';
    const maxV = Math.max(60, c * 1.24);
    const hCur = Math.max(6, Math.round((c / maxV) * 58));
    const yCur = 74 - hCur;
    return `
      <svg viewBox="0 0 110 86" width="100%" style="height:76px;max-width:110px;display:block;margin:0 auto;">
        <rect x="38" y="${yCur}" width="34" height="${hCur}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${stroke !== 'none' ? '1.2' : '0'}" class="${barClass}" />
        <text x="55" y="${Math.max(10, yCur - 4)}" fill="${valColor}" font-size="8" font-weight="800" text-anchor="middle">${c.toFixed(1)}</text>
      </svg>
    `;
  };

  const renderBreakdownDonutSvg = (curPct) => {
    const c = Math.max(0, Math.min(100, Number(curPct || 0)));
    const r = 30;
    const circ = 2 * Math.PI * r;
    const dash = (c / 100) * circ;
    return `
      <svg viewBox="0 0 120 90" width="100%" style="height:76px;max-width:110px;display:block;margin:0 auto;">
        <circle cx="60" cy="46" r="${r}" fill="none" stroke="#1e293b" stroke-width="8.5" />
        <circle cx="60" cy="46" r="${r}" fill="none" stroke="#2563eb" stroke-width="8.5"
                stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 60 46)" stroke-linecap="round" />
        <text x="60" y="50" fill="#f8fafc" font-size="12.5" font-weight="800" text-anchor="middle">${c.toFixed(1)}%</text>
      </svg>
    `;
  };

  const renderActivityDartsBarSvg = (series = [], avgVal = 0) => {
    if (!series || series.length === 0) {
      return `<div style="color:#94a3b8;font-size:0.82rem;">Noch keine Wurfdaten pro Spieltag gespeichert.</div>`;
    }
    const maxV = Math.max(50, avgVal * 1.2, ...series.map(s => s.darts * 1.12));
    const barW = 24;
    const gap = 12;
    const padL = 32;
    const padR = 44;
    const padT = 16;
    const padB = 28;
    const chartH = 92;
    const svgW = Math.max(300, padL + padR + series.length * (barW + gap));
    const svgH = padT + chartH + padB;
    const yFor = (v) => padT + chartH - (Math.min(maxV, Math.max(0, v)) / maxV) * chartH;
    const avgY = yFor(avgVal);
    return `
      <div class="avg-chart-scroll">
        <svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" style="display:block;max-width:none;">
          <defs>
            <linearGradient id="jdgPurpGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#c084fc" />
              <stop offset="100%" stop-color="#7e22ce" />
            </linearGradient>
          </defs>
          <line x1="${padL}" y1="${padT + chartH}" x2="${svgW - padR + 8}" y2="${padT + chartH}" stroke="rgba(255,255,255,0.16)" stroke-width="1" />
          ${series.map((s, i) => {
            const x = padL + i * (barW + gap);
            const y = yFor(s.darts);
            const h = Math.max(3, (padT + chartH) - y);
            return `
              <rect x="${x}" y="${y.toFixed(1)}" width="${barW}" height="${h.toFixed(1)}" rx="3.5" fill="url(#jdgPurpGrad)" />
              <text x="${x + barW / 2}" y="${(y - 4).toFixed(1)}" fill="#e9d5ff" font-size="8" font-weight="700" text-anchor="middle">${s.darts}</text>
              <text x="${x + barW / 2}" y="${padT + chartH + 15}" fill="#7c8aa1" font-size="8" text-anchor="middle">${escapeHtml(s.shortLabel)}</text>
            `;
          }).join('')}
          ${avgVal > 0 ? `
            <line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${svgW - padR + 8}" y2="${avgY.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3,3" stroke-width="1" />
            <text x="${svgW - padR + 12}" y="${(avgY + 3).toFixed(1)}" fill="#cbd5e1" font-size="8.5" font-weight="700">Ø ${avgVal}</text>
          ` : ''}
        </svg>
      </div>
    `;
  };

  const renderScoringTrendSvg = (series = []) => {
    if (!series || series.length === 0) {
      return `<div style="color:#94a3b8;font-size:0.82rem;">Noch zu wenige Einzelmatches für die Formkurve.</div>`;
    }
    const maxV = Math.max(80, ...series.map(p => Math.max(p.avg || 0, p.first9 || 0) * 1.15));
    const padL = 28;
    const padR = 16;
    const padT = 14;
    const padB = 28;
    const isScrollable = series.length > 18;
    const svgW = isScrollable ? Math.max(360, padL + padR + (series.length - 1) * 16) : 360;
    const svgH = 152;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const xAt = (i) => series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
    const yAt = (v) => padT + plotH - (Math.min(maxV, Math.max(0, v)) / maxV) * plotH;
    const avgPts = series.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.avg).toFixed(1)}`).join(' ');
    const f9Pts = series.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.first9).toFixed(1)}`).join(' ');
    let lastGdMarker = null;
    let lastLabelX = -999;
    const xMarkers = series.map((p, i) => {
      const gdLbl = p.gamedayLabel || p.label || '';
      const x = xAt(i);
      const isNewGd = gdLbl && gdLbl !== lastGdMarker;
      if (!isNewGd && i !== series.length - 1) return '';
      if (isNewGd) lastGdMarker = gdLbl;
      const showText = isNewGd && (x - lastLabelX >= 42);
      if (showText) lastLabelX = x;
      const anchor = i === 0 ? 'start' : (x >= svgW - padR - 24 ? 'end' : 'middle');
      return `
        ${isNewGd && i > 0 ? `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(148,163,184,0.22)" stroke-width="1" stroke-dasharray="2,2" />` : ''}
        ${showText ? `<text x="${x.toFixed(1)}" y="${svgH - 6}" fill="#94a3b8" font-size="8" font-weight="700" text-anchor="${anchor}">${escapeHtml(gdLbl)}</text>` : ''}
      `;
    }).join('');
    return `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:0.72rem;color:#cbd5e1;margin-bottom:6px;">
        <div style="display:flex;gap:14px;">
          <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:9px;height:3px;background:#2dd4bf;display:inline-block;"></span>AVG</span>
          <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:9px;height:3px;background:#60a5fa;display:inline-block;"></span>First 9 (Scoring)</span>
        </div>
        <span style="color:#7c8aa1;font-size:0.7rem;font-weight:700;">${series.length} Spiele</span>
      </div>
      <div class="avg-chart-scroll">
        <svg viewBox="0 0 ${svgW} ${svgH}" ${isScrollable ? `width="${svgW}" height="${svgH}" style="display:block;max-width:none;"` : `width="100%" style="display:block;"`} role="img" aria-label="Scoring-Verlauf">
          ${[0, 40, 80].filter(v => v <= maxV).map(v => `
            <line x1="${padL}" y1="${yAt(v).toFixed(1)}" x2="${svgW - padR}" y2="${yAt(v).toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />
            <text x="${padL - 5}" y="${(yAt(v) + 3).toFixed(1)}" fill="#7c8aa1" font-size="8" text-anchor="end">${v}</text>
          `).join('')}
          ${xMarkers}
          ${series.length >= 2 ? `<polyline points="${f9Pts}" fill="none" stroke="#60a5fa" stroke-width="1.8" stroke-dasharray="3,2" />` : ''}
          ${series.length >= 2 ? `<polyline points="${avgPts}" fill="none" stroke="#2dd4bf" stroke-width="2.2" />` : ''}
          ${series.map((p, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(p.avg).toFixed(1)}" r="2.6" fill="#2dd4bf" class="scoring-trend-dot" />`).join('')}
        </svg>
      </div>
    `;
  };

  const renderCheckoutTrendSvg = (series = [], overallCoPct = null) => {
    if (!series || series.length === 0) return '';
    const ov = (overallCoPct != null && Number.isFinite(Number(overallCoPct))) ? Number(overallCoPct) : null;
    const maxV = Math.max(40, (ov || 0) * 1.15, ...series.map(p => Number(p.coPct || 0) * 1.15));
    const cappedMax = Math.min(100, maxV);
    const padL = 28;
    const padR = 16;
    const padT = 12;
    const padB = 26;
    const isScrollable = series.length > 18;
    const svgW = isScrollable ? Math.max(360, padL + padR + (series.length - 1) * 16) : 360;
    const svgH = 134;
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const xAt = (i) => series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
    const yAt = (v) => padT + plotH - (Math.min(cappedMax, Math.max(0, v)) / cappedMax) * plotH;
    const pts = series.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.coPct).toFixed(1)}`).join(' ');
    const avgY = ov !== null ? yAt(ov) : null;
    const avgLabelY = avgY !== null ? Math.max(padT + 10, avgY - 4) : 0;
    let lastGdMarker = null;
    let lastLabelX = -999;
    const xMarkers = series.map((p, i) => {
      const gdLbl = p.gamedayLabel || p.label || '';
      const x = xAt(i);
      const isNewGd = gdLbl && gdLbl !== lastGdMarker;
      if (!isNewGd) return '';
      lastGdMarker = gdLbl;
      const showText = (x - lastLabelX >= 42);
      if (showText) lastLabelX = x;
      const anchor = i === 0 ? 'start' : (x >= svgW - padR - 24 ? 'end' : 'middle');
      return `
        ${i > 0 ? `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="rgba(148,163,184,0.22)" stroke-width="1" stroke-dasharray="2,2" />` : ''}
        ${showText ? `<text x="${x.toFixed(1)}" y="${svgH - 5}" fill="#94a3b8" font-size="8" font-weight="700" text-anchor="${anchor}">${escapeHtml(gdLbl)}</text>` : ''}
      `;
    }).join('');
    return `
      <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:0.72rem;color:#cbd5e1;margin-bottom:6px;">
        <span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:9px;height:3px;background:#f59e0b;display:inline-block;"></span>Checkout-% pro Spiel (${series.length})</span>
        ${ov !== null ? `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:12px;height:0;border-top:2px dashed #38bdf8;display:inline-block;"></span>Gesamt-Ø (${ov.toFixed(1)}%)</span>` : ''}
      </div>
      <div class="avg-chart-scroll">
        <svg viewBox="0 0 ${svgW} ${svgH}" ${isScrollable ? `width="${svgW}" height="${svgH}" style="display:block;max-width:none;"` : `width="100%" style="display:block;"`} role="img" aria-label="Checkout-Quote Verlauf">
          ${[0, 25, 50, 75].filter(v => v <= cappedMax).map(v => `
            <line x1="${padL}" y1="${yAt(v).toFixed(1)}" x2="${svgW - padR}" y2="${yAt(v).toFixed(1)}" stroke="rgba(255,255,255,0.06)" stroke-width="1" />
            <text x="${padL - 5}" y="${(yAt(v) + 3).toFixed(1)}" fill="#7c8aa1" font-size="8" text-anchor="end">${v}%</text>
          `).join('')}
          ${xMarkers}
          ${avgY !== null ? `
            <line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${svgW - padR}" y2="${avgY.toFixed(1)}" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="4,3" class="checkout-avg-line" />
            <rect x="${svgW - padR - 54}" y="${(avgLabelY - 8.5).toFixed(1)}" width="54" height="12" rx="3" fill="rgba(8,12,20,0.9)" stroke="#38bdf8" stroke-width="0.7" />
            <text x="${svgW - padR - 27}" y="${avgLabelY.toFixed(1)}" fill="#bae6fd" font-size="7.5" font-weight="800" text-anchor="middle">Ø ${ov.toFixed(1)}%</text>
          ` : ''}
          ${series.length >= 2 ? `<polyline points="${pts}" fill="none" stroke="#f59e0b" stroke-width="2.2" />` : ''}
          ${series.map((p, i) => `<circle cx="${xAt(i).toFixed(1)}" cy="${yAt(p.coPct).toFixed(1)}" r="2.6" fill="#fbbf24" class="checkout-trend-dot" />`).join('')}
        </svg>
      </div>
    `;
  };

  const renderRadialDoubleChartSvg = (doublePerf = [], bestDouble = null, worstDouble = null) => {
    const cx = 140;
    const cy = 135;
    const rOuter = 90;
    const rInner = 16;
    const maxPct = Math.max(25, ...doublePerf.map(d => Number(d.pct || 0)));
    const polar = (r, deg) => {
      const rad = (deg * Math.PI) / 180;
      return [(cx + r * Math.cos(rad)).toFixed(1), (cy + r * Math.sin(rad)).toFixed(1)];
    };
    const wedges = (doublePerf || []).map((d, i) => {
      const a0 = -99 + i * 18;
      const a1 = -81 + i * 18;
      const amid = -90 + i * 18;
      const pct = Number(d.pct || 0);
      const rVal = pct > 0 ? (rInner + 6 + (pct / maxPct) * (rOuter - rInner - 6)) : rInner + 2;
      const [x1, y1] = polar(rVal, a0);
      const [x2, y2] = polar(rVal, a1);
      const [x3, y3] = polar(rInner, a1);
      const [x4, y4] = polar(rInner, a0);
      const [lx, ly] = polar(rOuter + 12, amid);
      const [ox, oy] = polar(rOuter, a0);
      const isBest = bestDouble && bestDouble.n === d.n;
      const fillCol = pct <= 0
        ? 'rgba(255,255,255,0.06)'
        : (isBest ? '#fbbf24' : (pct >= 16 ? '#f59e0b' : 'rgba(245, 158, 11, 0.7)'));
      return `
        <line x1="${cx}" y1="${cy}" x2="${ox}" y2="${oy}" stroke="rgba(255,255,255,0.08)" stroke-width="0.7" />
        <path d="M ${x1} ${y1} A ${rVal.toFixed(1)} ${rVal.toFixed(1)} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 0 0 ${x4} ${y4} Z"
              fill="${fillCol}" stroke="#080c14" stroke-width="0.8" />
        <text x="${lx}" y="${(Number(ly) + 3).toFixed(1)}" fill="${isBest ? '#fbbf24' : '#94a3b8'}" font-size="8.5" font-weight="700" text-anchor="middle">${d.n}</text>
      `;
    }).join('');

    return `
      <svg viewBox="0 0 280 272" width="100%" style="max-width:280px;display:block;margin:0 auto;" role="img" aria-label="Radiale Doppel-Leistung">
        <circle cx="${cx}" cy="${cy}" r="${rOuter}" fill="rgba(255,255,255,0.02)" stroke="rgba(255,255,255,0.12)" stroke-width="1" />
        <circle cx="${cx}" cy="${cy}" r="${(rOuter * 0.65).toFixed(1)}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="0.7" />
        ${wedges}
        <circle cx="${cx}" cy="${cy}" r="${rInner}" fill="#0c121e" stroke="#3b82f6" stroke-width="1.5" />
        <circle cx="${cx}" cy="${cy}" r="5.5" fill="#2563eb" />
        ${bestDouble ? `
          <text x="8" y="16" fill="#94a3b8" font-size="7.5" font-weight="700">Beste</text>
          <text x="8" y="27" fill="#fbbf24" font-size="8.5" font-weight="800">${escapeHtml(bestDouble.field)} · ${formatCheckoutPctDe(bestDouble.pct)}</text>
        ` : ''}
        ${worstDouble ? `
          <text x="272" y="256" fill="#94a3b8" font-size="7.5" font-weight="700" text-anchor="end">Schlechteste</text>
          <text x="272" y="267" fill="#cbd5e1" font-size="8.5" font-weight="800" text-anchor="end">${escapeHtml(worstDouble.field)} · ${formatCheckoutPctDe(worstDouble.pct)}</text>
        ` : ''}
      </svg>
    `;
  };

  const renderDypPartnerOpponentGridHtml = (dypInsights, { isSelf = true, soloInsights = null } = {}) => {
    const formatTiedList = (list, fallbackSingle, prefix = '') => {
      const items = (Array.isArray(list) && list.length > 0)
        ? list
        : (fallbackSingle ? [fallbackSingle] : []);
      if (items.length === 0) return { names: '—', sub: 'Keine Daten' };
      const names = items.map(x => x.name).join(', ');
      const first = items[0];
      let sub;
      if (items.length === 1) {
        sub = `${prefix}${first.winRate.toFixed(1)}% (${first.wins}:${first.losses})`;
      } else if (items.every(x => x.wins === first.wins && x.losses === first.losses)) {
        sub = `${prefix}${first.winRate.toFixed(1)}% (je ${first.wins}:${first.losses})`;
      } else {
        sub = `${prefix}${first.winRate.toFixed(1)}% (${items.map(x => `${x.name} ${x.wins}:${x.losses}`).join(', ')})`;
      }
      return { names, sub };
    };

    const bestP = formatTiedList(dypInsights?.bestPartners, dypInsights?.bestPartner);
    const worstP = formatTiedList(dypInsights?.worstPartners, dypInsights?.worstPartner);
    const oppSource = soloInsights || {};
    const toughO = formatTiedList(oppSource?.toughestOpponents, oppSource?.toughestOpponent, isSelf ? '1v1 Winrate: ' : '1v1 Winrate: ');
    const easyO = formatTiedList(oppSource?.easiestOpponents, oppSource?.easiestOpponent, isSelf ? '1v1 Winrate: ' : '1v1 Winrate: ');

    return `
      <div class="insight-grid-4">
        <div class="insight-box" style="border-left:2.5px solid #22c55e;">
          <div style="font-size:0.68rem;font-weight:800;color:#4ade80;text-transform:uppercase;">Bester Mitspieler</div>
          <div class="insight-names">${escapeHtml(bestP.names)}</div>
          <div style="font-size:0.74rem;color:#cbd5e1;">${escapeHtml(bestP.sub)}</div>
        </div>
        <div class="insight-box" style="border-left:2.5px solid #f59e0b;">
          <div style="font-size:0.68rem;font-weight:800;color:#fbbf24;text-transform:uppercase;">Schlechtester Mitspieler</div>
          <div class="insight-names">${escapeHtml(worstP.names)}</div>
          <div style="font-size:0.74rem;color:#cbd5e1;">${escapeHtml(worstP.sub)}</div>
        </div>
        <div class="insight-box" style="border-left:2.5px solid #ef4444;">
          <div style="font-size:0.68rem;font-weight:800;color:#f87171;text-transform:uppercase;">Härtester Gegner</div>
          <div class="insight-names">${escapeHtml(toughO.names)}</div>
          <div style="font-size:0.74rem;color:#cbd5e1;">${escapeHtml(toughO.sub)}</div>
        </div>
        <div class="insight-box" style="border-left:2.5px solid #14b8a6;">
          <div style="font-size:0.68rem;font-weight:800;color:#2dd4bf;text-transform:uppercase;">Einfachster Gegner</div>
          <div class="insight-names">${escapeHtml(easyO.names)}</div>
          <div style="font-size:0.74rem;color:#cbd5e1;">${escapeHtml(easyO.sub)}</div>
        </div>
      </div>
    `;
  };

  const renderMyStatsPage = () => {
    const myId = Number(appState.loggedPlayer?.id);
    if (appState.showTrophyHistory) {
      return renderTrophyHistoryPage(appState.trophyHistoryPlayerId || myId);
    }
    const filtered = getFilteredDataForStats();
    const allMatches = filtered.matches;
    const allGamedays = filtered.gamedays;
    const allDyp = filtered.dypMatches;

    const activeTab = ['form', 'activity', 'scoring', 'checkouts', 'trophies'].includes(appState.statsActiveTab)
      ? appState.statsActiveTab
      : 'form';
    const modeFilter = ['all', '1v1', '2v2'].includes(appState.statsModeFilter)
      ? appState.statsModeFilter
      : 'all';
    const windowFilter = ['last10', 'last25', 'last50', 'season'].includes(appState.statsWindowFilter)
      ? appState.statsWindowFilter
      : 'last25';

    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: allMatches,
      gamedays: allGamedays,
      bracketsByGameday: filtered.bracketsByGameday,
      dypMatches: allDyp,
      modeFilter
    });
    const me = agg.find(p => Number(p.playerId) === myId) || getEmptyPlayerAggregate(appState.loggedPlayer?.name || '—');

    const dash = Engine.computePlayerProDashboard
      ? Engine.computePlayerProDashboard(myId, {
          players: appState.players,
          matches: allMatches,
          gamedays: allGamedays,
          bracketsByGameday: filtered.bracketsByGameday,
          dypMatches: allDyp,
          modeFilter,
          windowFilter
        })
      : null;

    const tabDefs = [
      { k: 'form', lbl: 'Form', col: 'var(--sec-blue)' },
      { k: 'activity', lbl: 'Aktivität', col: 'var(--sec-purple)' },
      { k: 'scoring', lbl: 'Scoring', col: 'var(--sec-teal)' },
      { k: 'checkouts', lbl: 'Checkouts', col: '#f97316' },
      { k: 'trophies', lbl: 'Trophäen', col: '#ec4899' }
    ];

    const tabsHtml = `
      <div class="pro-tab-bar" role="tablist" aria-label="Statistik-Bereiche">
        ${tabDefs.map(t => `
          <button type="button" class="pro-tab-btn ${activeTab === t.k ? 'active' : ''}" data-stats-tab="${t.k}" role="tab" aria-selected="${activeTab === t.k ? 'true' : 'false'}">
            <span class="pro-tab-dot" style="background:${t.col};"></span>
            <span>${t.lbl}</span>
          </button>
        `).join('')}
      </div>
    `;

    const summary = dash?.summary || { totalLegsPlayed: me.legsWon + me.legsLost, totalLegsWon: me.legsWon, totalMatchesPlayed: me.matchesPlayed };
    const x01HeaderHtml = `
      <div class="pro-sec-head-row">
        <span class="pro-sec-label">X01-Leistung (${escapeHtml(me.name)})</span>
        <span style="font-size:0.72rem;color:var(--text-muted);font-weight:700;">${modeFilter === 'all' ? '1v1 + 2v2' : modeFilter}</span>
      </div>
      <div class="pro-grid-3">
        <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric"><div class="pro-metric-big">${summary.totalLegsPlayed}</div><div class="pro-metric-lbl">Gespielte Legs</div></div></div>
        <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric"><div class="pro-metric-big">${summary.totalLegsWon}</div><div class="pro-metric-lbl">Gewonnene Legs</div></div></div>
        <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric"><div class="pro-metric-big">${summary.totalMatchesPlayed}</div><div class="pro-metric-lbl">Matches</div></div></div>
      </div>
    `;

    let tabBodyHtml = '';

    if (activeTab === 'form') {
      const chartGdId = appState.statsChartGamedayFilter === 'all' ? null : Number(appState.statsChartGamedayFilter);
      const chartSeries = Engine.computeGamedayAverageSeries(myId, appState.players, allMatches, allGamedays, chartGdId, { dypMatches: allDyp, modeFilter });
      const trendSeasons = appState.statsYearFilter === 'all'
        ? appState.seasons
        : appState.seasons.filter(s => String(s.id) === String(appState.statsYearFilter));
      const multiYearTrend = Engine.computeMultiYearAverageTrendSeries
        ? Engine.computeMultiYearAverageTrendSeries(myId, trendSeasons, appState.matchesBySeason, appState.players, { dypBySeason: appState.dypBySeason, modeFilter })
        : [];
      const modeCompare = Engine.computeMy2v2Vs1v1Comparison(myId, appState.players, allMatches, allDyp);
      const dypInsights = Engine.computeDypPartnerAndOpponentInsights(myId, allDyp);
      const soloOpponentInsights = Engine.compute1v1OpponentInsights(myId, allMatches);
      const dypWinrates = dypInsights.partners;
      const { best2v2Match, worst2v2Match } = Engine.computeBestAndWorst2v2Matches(myId, allDyp, allGamedays);

      const curB = dash?.breakdown?.cur || {
        legsCount: me.legsWon + me.legsLost,
        legsWon: me.legsWon,
        average: me.average,
        first9Average: me.first9Average,
        checkoutPercent: me.checkoutPercent,
        checkoutsHit: me.checkoutsHit,
        checkoutsAttempts: me.checkoutsAttempts,
        avgCheckoutPts: 0,
        count60: me.count60,
        count100: me.count100,
        count140: me.count140,
        count170: 0,
        count180: me.count180,
        perLeg: { c60: '0.00', c100: '0.00', c140: '0.00', c170: '0.00', c180: '0.00' }
      };
      const windowLbl = windowFilter === 'last10' ? 'Letzte 10 Legs' : (windowFilter === 'last25' ? 'Letzte 25 Legs' : (windowFilter === 'last50' ? 'Letzte 50 Legs' : 'Gesamter Zeitraum'));
      const achievedPlacements = [1, 2, 3, 4, 5, 6, 7, 8].filter(r => Number(me.placements?.[r] || 0) > 0);

      tabBodyHtml = `
        <div class="pro-sec-head-row">
          <div>
            <div class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-blue);"></span>Aufschlüsselung</div>
            <div class="pro-sec-sub">${windowLbl}</div>
          </div>
          <select id="stats-window-select" class="pwa-select" style="width:auto;min-width:136px;padding:5px 8px;font-size:0.74rem;" aria-label="Leg-Zeitraum">
            <option value="last10" ${windowFilter === 'last10' ? 'selected' : ''}>Letzte 10 Legs</option>
            <option value="last25" ${windowFilter === 'last25' ? 'selected' : ''}>Letzte 25 Legs</option>
            <option value="last50" ${windowFilter === 'last50' ? 'selected' : ''}>Letzte 50 Legs</option>
            <option value="season" ${windowFilter === 'season' ? 'selected' : ''}>Gesamter Zeitraum</option>
          </select>
        </div>

        <div class="pro-grid-3 pro-breakdown-3col" style="margin-bottom:10px;">
          <div class="pro-card pro-breakdown-card">
            ${renderBreakdownAvgSvg(curB.average, { barClass: 'avg-bar-3dart', fill: '#3b82f6', valColor: '#93c5fd' })}
            <div class="pro-metric-big">${curB.average.toFixed(2)}</div>
            <div class="pro-metric-lbl">3-Dart-Average</div>
          </div>
          <div class="pro-card pro-breakdown-card">
            ${renderBreakdownAvgSvg(curB.first9Average, { barClass: 'avg-bar-first9', fill: '#1e3a8a', stroke: '#2563eb', valColor: '#bfdbfe' })}
            <div class="pro-metric-big">${curB.first9Average.toFixed(2)}</div>
            <div class="pro-metric-lbl">First 9 Avg</div>
          </div>
          <div class="pro-card pro-breakdown-card">
            ${renderBreakdownDonutSvg(curB.checkoutPercent)}
            <div class="pro-metric-big">${curB.checkoutsHit} / ${curB.checkoutsAttempts}</div>
            <div class="pro-metric-lbl">Checkout-Quote</div>
          </div>
        </div>

        <div class="pro-card">
          <div class="pwa-card-title">
            <span class="pro-sec-label">Teilnehmer-Averages &amp; Ø Spieltag-Average</span>
            <select id="stats-chart-gameday-select" class="pwa-select" style="width:auto;min-width:140px;padding:5px 8px;font-size:0.78rem;">
              <option value="all" ${appState.statsChartGamedayFilter === 'all' ? 'selected' : ''}>Alle Spieltage</option>
              ${allGamedays.filter(g => !g.isExcelArchive && (!g.isEmptySlot || allMatches.some(m => Number(m?.gamedayId) === Number(g.id)) || allDyp.some(d => Number(d?.gamedayId) === Number(g.id)))).map(g => `<option value="${g.id}" ${String(g.id) === String(appState.statsChartGamedayFilter) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
            </select>
          </div>
          ${renderAverageBarChartSvg(chartSeries)}
        </div>

        <div class="pro-card">
          <table class="pro-table">
            <thead><tr><th>Aus ${curB.legsCount} Legs (${curB.legsWon} Siege)</th><th style="text-align:right;">Gesamt</th><th style="text-align:right;">Pro Leg</th></tr></thead>
            <tbody>
              <tr><td>60+</td><td class="num">${curB.count60}</td><td class="num">${curB.perLeg.c60}</td></tr>
              <tr><td>100+</td><td class="num">${curB.count100}</td><td class="num">${curB.perLeg.c100}</td></tr>
              <tr><td>140+</td><td class="num">${curB.count140}</td><td class="num">${curB.perLeg.c140}</td></tr>
              <tr><td>170+</td><td class="num">${curB.count170}</td><td class="num">${curB.perLeg.c170}</td></tr>
              <tr><td>180</td><td class="num">${curB.count180}</td><td class="num">${curB.perLeg.c180}</td></tr>
            </tbody>
          </table>
        </div>

        <div class="pro-card">
          <div class="pro-grid-2" style="margin-bottom:0;">
            <div class="pro-accent-metric gold">
              <div class="pro-metric-lbl" style="margin-top:0;margin-bottom:4px;font-weight:800;color:var(--text-main);">Waschmaschinen</div>
              <div class="pro-metric-big">${me.count26}×</div>
            </div>
            <div class="pro-accent-metric red">
              <div class="pro-metric-lbl" style="margin-top:0;margin-bottom:4px;font-weight:800;color:var(--text-main);">Leberhaken</div>
              <div class="pro-metric-big">${me.leberhaken}</div>
            </div>
          </div>
        </div>

        ${render2v2Vs1v1CardHtml(modeCompare, { hideMatchCount: true, centerHeadings: true })}

        <div class="pro-card">
          <div class="pwa-card-title">
            <span class="pro-sec-label">Average-Entwicklung pro Jahr (Spieltag 1–12)</span>
          </div>
          ${renderMultiYearTrendChartSvg(multiYearTrend)}
        </div>

        <div class="pro-card">
          <div class="pwa-card-title">
            <span class="pro-sec-label">Erreichte Platzierungen</span>
            <span style="font-size:0.78rem;color:#fbbf24;font-weight:800;">${me.grandChampionTitles}× Grand Champion</span>
          </div>
          ${achievedPlacements.length === 0 ? `
            <div style="color:var(--text-muted);font-size:0.82rem;">Noch keine K.O.-Platzierungen (1–8) erreicht.</div>
          ` : `
            <div class="placements-grid">
              ${achievedPlacements.map(r => `
                <div class="placement-box rank-${r}">
                  <div class="placement-rank">${r}. Platz</div>
                  <div class="placement-count">${me.placements[r]}×</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        ${(best2v2Match || worst2v2Match) ? `
          <div class="pro-card">
            <div class="pwa-card-title" style="justify-content:center;text-align:center;">
              <span class="pro-sec-label">Bestes &amp; Schlechtestes 2v2-Match</span>
            </div>
            ${best2v2Match ? `
              <div class="best-2v2-box" data-dyp-detail-id="${escapeHtml(best2v2Match.key)}">
                <div style="font-weight:800;color:#f0fdf4;">
                  ${escapeHtml([me.name, ...best2v2Match.partnerNames].filter(Boolean).join(' & '))} vs. ${escapeHtml(best2v2Match.oppNames.join(' & ') || '—')}
                </div>
                <div class="best-green-num">${best2v2Match.myAvg > 0 ? `${best2v2Match.myAvg.toFixed(2)} Avg` : (best2v2Match.won ? 'Sieg' : '—')}</div>
              </div>
            ` : ''}
            ${worst2v2Match ? `
              <div class="worst-match-box" style="margin-top:0;" data-dyp-detail-id="${escapeHtml(worst2v2Match.key)}">
                <div style="font-weight:800;color:#fecaca;">
                  ${escapeHtml([me.name, ...worst2v2Match.partnerNames].filter(Boolean).join(' & '))} vs. ${escapeHtml(worst2v2Match.oppNames.join(' & ') || '—')}
                </div>
                <div class="worst-red-num">${worst2v2Match.myAvg > 0 ? `${worst2v2Match.myAvg.toFixed(2)} Avg` : (worst2v2Match.won ? 'Sieg' : 'Niederlage')}</div>
              </div>
            ` : ''}
          </div>
        ` : ''}

        <div class="pro-card">
          ${dypWinrates.length === 0 && dypInsights.opponents.length === 0 && soloOpponentInsights.opponents.length === 0 ? `
            <div style="color:#94a3b8;font-size:0.84rem;">Noch keine Partner- oder Gegner-Statistiken ausgewertet.</div>
          ` : `
            ${renderDypPartnerOpponentGridHtml(dypInsights, { isSelf: true, soloInsights: soloOpponentInsights })}
            ${dypWinrates.length > 0 ? `
              <div style="font-size:0.74rem;font-weight:800;color:#94a3b8;margin:4px 0;">MITSPIELER-WINRATE (2v2)</div>
              <div class="table-scroll" style="margin-bottom:10px;">
                <table class="pro-table pwa-table">
                  <thead><tr><th>Mitspieler</th><th>Spiele</th><th>S : N</th><th style="text-align:right;">Winrate</th></tr></thead>
                  <tbody>
                    ${dypWinrates.map(w => `
                      <tr>
                        <td><strong>${escapeHtml(w.partnerName)}</strong></td>
                        <td>${w.games}</td>
                        <td>${w.wins} : ${w.losses}</td>
                        <td class="num" style="color:${w.winRate >= 50 ? '#4ade80' : '#fbbf24'};">${w.winRate.toFixed(1)}%</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : ''}
            ${dypInsights.opponents.length > 0 ? `
              <div style="font-size:0.74rem;font-weight:800;color:#94a3b8;margin:4px 0;">EINZEL-GEGNER-WINRATE (2v2)</div>
              <div class="table-scroll">
                <table class="pro-table pwa-table">
                  <thead><tr><th>Gegner</th><th>Spiele</th><th>S : N</th><th style="text-align:right;">Winrate</th></tr></thead>
                  <tbody>
                    ${dypInsights.opponents.map(o => `
                      <tr>
                        <td><strong>${escapeHtml(o.name)}</strong></td>
                        <td>${o.games}</td>
                        <td>${o.wins} : ${o.losses}</td>
                        <td class="num" style="color:${o.winRate >= 50 ? '#4ade80' : '#f87171'};">${o.winRate.toFixed(1)}%</td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            ` : ''}
          `}
        </div>
      `;
    } else if (activeTab === 'activity') {
      const act = dash?.activity || {
        totalDarts: me.walkedDarts, oneVoneDarts: me.oneVoneDarts, dypDarts: me.dypDarts,
        walkVisits: me.walkVisits, walkedMeters: me.walkedMeters, walkedKm: me.walkedKm,
        matchesPlayed: me.matchesPlayed, wins: me.wins, dartsPerGameday: [], avgDartsPerGameday: 0
      };
      const scLegs = dash?.scoring || { worst3Legs: [] };
      const { top10Legs } = Engine.computeMyTop10LegsAndWorstMatch(myId, allMatches, allGamedays);
      const top10Colors = ['#22c55e', '#2dd470', '#3dd180', '#4fc48e', '#61b598', '#71a69e', '#7e999e', '#848f9e', '#868a98', '#64748b'];
      const allMyMatches = Engine.computeMyPlayedMatches(myId, allMatches, allGamedays);
      const matchesFilterGdId = appState.statsMatchesGamedayFilter === 'all' ? null : Number(appState.statsMatchesGamedayFilter);
      const visibleMyMatches = matchesFilterGdId ? allMyMatches.filter(m => Number(m.gamedayId) === matchesFilterGdId) : allMyMatches;

      const { allMyDypMatches } = Engine.computeBestAndWorst2v2Matches(myId, allDyp, allGamedays);
      const dypFilterGdId = appState.statsDypMatchesGamedayFilter === 'all' ? null : Number(appState.statsDypMatchesGamedayFilter);
      const orderedMyDypMatches = [...(allMyDypMatches || [])].sort((a, b) => (b.gamedayId !== a.gamedayId ? b.gamedayId - a.gamedayId : b.round - a.round));
      const visibleMyDypMatches = dypFilterGdId ? orderedMyDypMatches.filter(m => Number(m.gamedayId) === dypFilterGdId) : orderedMyDypMatches;
      const is1v1Open = Boolean(appState.stats1v1ListOpen);
      const is2v2Open = Boolean(appState.stats2v2ListOpen);

      tabBodyHtml = `
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-purple);"></span>Aktivität &amp; Laufstrecke</span>
        </div>
        <div class="pro-card">
          <div class="pro-grid-2" style="margin-bottom:10px;">
            <div class="pro-accent-metric purple"><div class="pro-metric-big">${act.totalDarts}</div><div class="pro-metric-lbl">Geworfene Darts</div></div>
            <div class="pro-accent-metric purple"><div class="pro-metric-big">${act.wins} / ${act.matchesPlayed}</div><div class="pro-metric-lbl">Siege / Spiele</div></div>
          </div>
          <div class="pro-accent-metric purple" style="padding-top:4px;border-top:1px solid var(--border-1);">
            <div class="pro-metric-big" style="font-size:1.45rem;">${me.walkedKm.toFixed(2)} km <span style="font-size:0.9rem;color:#c084fc;">(${Math.round(me.walkedMeters)} m)</span></div>
            <div class="pro-metric-lbl">${me.walkedDarts} Darts (1v1: ${me.oneVoneDarts} · 2v2: ${me.dypDarts}) = ${me.walkVisits} Gänge × 4,74 m</div>
          </div>
        </div>

        <div class="pro-card">
          <div class="pwa-card-title" style="margin-bottom:8px;"><span class="pro-sec-label">Geworfene Darts je Spieltag</span></div>
          ${renderActivityDartsBarSvg(act.dartsPerGameday, act.avgDartsPerGameday)}
        </div>

        <div class="pro-card">
          <div class="pwa-card-title">
            <span class="pro-sec-label">All-Time Top 10 Beste Legs (1v1)</span>
            <span style="font-size:0.72rem;color:#94a3b8;">Antippen für Pfeile</span>
          </div>
          ${top10Legs.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Noch keine gewonnenen 1v1-Legs gespeichert.</div>` : `
            <div class="record-list">
              ${top10Legs.map((item, idx) => {
                const col = top10Colors[idx] || '#64748b';
                return `
                  <div class="top10-row ${item.rank === 1 ? 'rank-1-hero' : ''}" data-match-detail-id="${escapeHtml(item.matchId)}" style="${item.rank > 1 ? `border-color:${col}55;` : ''}">
                    <div>
                      <div style="font-weight:800;color:${col};font-size:${item.rank === 1 ? '1rem' : '0.86rem'};">
                        #${item.rank} ${item.rank === 1 ? 'BESTES LEG · ' : ''}vs. ${escapeHtml(item.opponentName)} (${escapeHtml(item.scoreText)})
                      </div>
                      <div style="font-size:0.74rem;color:#94a3b8;">${escapeHtml(item.gamedayName)} · ${escapeHtml(item.date)} · Avg ${item.average.toFixed(2)}</div>
                    </div>
                    <div class="top10-darts" style="font-weight:900;color:${col};white-space:nowrap;">${item.darts} Darts</div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
          ${scLegs.worst3Legs.length > 0 ? `
            <div style="margin-top:12px;font-size:0.72rem;font-weight:800;color:#f87171;text-transform:uppercase;letter-spacing:0.06em;">Worst 3 Legs (Antippen für Pfeile)</div>
            ${scLegs.worst3Legs.map((w, idx) => `
              <div class="worst-match-box" style="margin-top:7px;" data-match-detail-id="${escapeHtml(w.matchId)}">
                <div>
                  <div style="font-size:0.72rem;font-weight:800;color:#fca5a5;text-transform:uppercase;">#${idx + 1} Worst Leg · vs. ${escapeHtml(w.opponentName)} (${escapeHtml(w.scoreText)})</div>
                  <div style="font-size:0.74rem;color:#fca5a5;margin-top:2px;">${escapeHtml(w.gamedayName)} · ${escapeHtml(w.date)}</div>
                </div>
                <div class="worst-red-num">${w.darts && !w.isMatchFallback ? `${w.darts} Darts` : `${w.average.toFixed(2)} Avg`}</div>
              </div>
            `).join('')}
          ` : ''}
        </div>

        <div class="pro-card">
          <button type="button" class="matches-collapse-btn" data-toggle-matches="1v1" aria-expanded="${is1v1Open ? 'true' : 'false'}">
            <span class="pro-sec-label">Meine gespielten 1v1-Matches (${allMyMatches.length})</span>
            <span style="font-size:0.76rem;color:var(--text-muted);font-weight:800;">${is1v1Open ? '▲ Zuklappen' : '▼ Aufklappen'}</span>
          </button>
          ${is1v1Open ? `
            <div style="margin-top:10px;">
              <select id="stats-matches-gameday-select" class="pwa-select" style="margin-bottom:10px;padding:6px 10px;font-size:0.8rem;">
                <option value="all" ${appState.statsMatchesGamedayFilter === 'all' ? 'selected' : ''}>Alle Spieltage</option>
                ${allGamedays.filter(g => !g.isExcelArchive && !g.isEmptySlot).map(g => `<option value="${g.id}" ${String(g.id) === String(appState.statsMatchesGamedayFilter) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
              </select>
              ${visibleMyMatches.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Keine eigenen 1v1-Matches in diesem Spieltag gefunden.</div>` : `
                <div class="record-list">
                  ${visibleMyMatches.map(m => `
                    <div class="record-row" data-match-detail-id="${escapeHtml(m.matchId)}" style="cursor:pointer;border-left:3px solid ${m.won ? 'var(--sec-teal)' : 'var(--red)'};">
                      <div>
                        <div class="record-label">${m.won ? 'Sieg' : 'Niederlage'} vs. ${escapeHtml(m.opponentName)} (${escapeHtml(m.scoreText)})</div>
                        <div style="font-size:0.74rem;color:#94a3b8;">${escapeHtml(m.gamedayName)} · ${escapeHtml(m.gamedayDate)} · Tippen für Pfeile</div>
                      </div>
                      <div class="record-val" style="font-size:0.95rem;">
                        <div>${m.myAvg.toFixed(2)} Avg</div>
                        <div style="font-size:0.72rem;color:#94a3b8;">CO ${m.myCo.toFixed(1)}%</div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>
          ` : ''}
        </div>

        <div class="pro-card">
          <button type="button" class="matches-collapse-btn" data-toggle-matches="2v2" aria-expanded="${is2v2Open ? 'true' : 'false'}">
            <span class="pro-sec-label">Meine gespielten 2v2-Matches (${orderedMyDypMatches.length})</span>
            <span style="font-size:0.76rem;color:var(--text-muted);font-weight:800;">${is2v2Open ? '▲ Zuklappen' : '▼ Aufklappen'}</span>
          </button>
          ${is2v2Open ? `
            <div style="margin-top:10px;">
              <select id="stats-dyp-matches-gameday-select" class="pwa-select" style="margin-bottom:10px;padding:6px 10px;font-size:0.8rem;">
                <option value="all" ${appState.statsDypMatchesGamedayFilter === 'all' ? 'selected' : ''}>Alle Spieltage</option>
                ${allGamedays.filter(g => !g.isExcelArchive && !g.isEmptySlot).map(g => `<option value="${g.id}" ${String(g.id) === String(appState.statsDypMatchesGamedayFilter) ? 'selected' : ''}>${escapeHtml(g.name)}</option>`).join('')}
              </select>
              ${visibleMyDypMatches.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Keine eigenen 2v2-Matches in diesem Spieltag gefunden.</div>` : `
                <div class="record-list">
                  ${visibleMyDypMatches.map(m => `
                    <div class="record-row" data-dyp-detail-id="${escapeHtml(m.key)}" style="cursor:pointer;border-left:3px solid ${m.won ? 'var(--sec-purple)' : 'var(--red)'};">
                      <div>
                        <div class="record-label">${m.won ? 'Sieg' : 'Niederlage'} mit ${escapeHtml(m.partnerNames.join(', ') || '—')} vs. ${escapeHtml(m.oppNames.join(' & ') || '—')} (${escapeHtml(m.scoreText)})</div>
                        <div style="font-size:0.74rem;color:#94a3b8;">${escapeHtml(m.gamedayName)} · Runde ${m.round}${m.myWalkedMeters > 0 ? ` · ${Math.round(m.myWalkedMeters)} m` : ''} · Tippen für Pfeile</div>
                      </div>
                      <div class="record-val" style="font-size:0.95rem;">
                        <div>${m.myAvg > 0 ? `${m.myAvg.toFixed(2)} Avg` : (m.won ? 'Sieg' : 'Nied.')}</div>
                        <div style="font-size:0.72rem;color:#94a3b8;">CO ${m.myCo.toFixed(1)}%</div>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>
          ` : ''}
        </div>
      `;
    } else if (activeTab === 'scoring') {
      const sc = dash?.scoring || { bestMatchAvg: 0, total180: me.count180, buckets: { b0_59: 0, b60_99: 0, b100_139: 0, b140_169: 0, b170_179: 0, b180: 0 }, matchTrendSeries: [], worst3Legs: [] };
      const bucketRows = [
        { l: '0–59', c: sc.buckets.b0_59 },
        { l: '60–99', c: sc.buckets.b60_99 },
        { l: '100–139', c: sc.buckets.b100_139 },
        { l: '140–169', c: sc.buckets.b140_169 },
        { l: '170–179', c: sc.buckets.b170_179 },
        { l: '180', c: sc.buckets.b180 }
      ];
      const maxBucket = Math.max(1, ...bucketRows.map(r => r.c));

      tabBodyHtml = `
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-teal);"></span>Scoring &amp; Konstanz</span>
        </div>
        <div class="pro-card pro-grid-2">
          <div class="pro-accent-metric teal"><div class="pro-metric-big">${sc.bestMatchAvg.toFixed(2)}</div><div class="pro-metric-lbl">Bester Match-Durchschnitt</div></div>
          <div class="pro-accent-metric teal"><div class="pro-metric-big">${sc.total180}</div><div class="pro-metric-lbl">180er gesamt</div></div>
        </div>

        <div class="pro-card">
          <div style="font-size:0.74rem;font-weight:700;color:var(--text-mid);margin-bottom:9px;">Scoring-Aufschlüsselung</div>
          ${bucketRows.map(r => `
            <div class="pro-score-bar-row">
              <span style="color:var(--text-muted);">${r.l}</span>
              <div class="pro-score-bar-track"><div class="pro-score-bar-fill" style="width:${Math.max(r.c > 0 ? 3 : 0, Math.round((r.c / maxBucket) * 100))}%;"></div></div>
              <span style="text-align:right;font-weight:700;">${r.c}</span>
            </div>
          `).join('')}
        </div>

        <div class="pro-card" style="margin-bottom:8px;">
          <div style="font-size:0.74rem;font-weight:700;color:var(--text-mid);margin-bottom:8px;">Scoring-Verlauf (AVG &amp; First 9 (Scoring))</div>
          ${renderScoringTrendSvg(sc.matchTrendSeries)}
        </div>

        ${renderScoringHeatmapCardHtml(myId, allMatches, allDyp, allGamedays)}
      `;
    } else if (activeTab === 'trophies') {
      tabBodyHtml = renderTrophyCabinetHtml(myId);
    } else {
      const co = dash?.checkouts || { highestFinish: me.highestFinish, highFinishCount: 0, checkoutPercent: me.checkoutPercent, checkoutsHit: me.checkoutsHit, checkoutsAttempts: me.checkoutsAttempts, doublePerf: [], bestDouble: null, worstDouble: null, top3Checkouts: [], allAttemptedDoubles: [], checkoutTrendSeries: [], top5Checkouts: [] };

      tabBodyHtml = `
        <div class="pro-sec-head-row">
          <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-gold);"></span>Checkouts &amp; Doppel-Leistung</span>
        </div>

        <div class="pro-grid-3">
          <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric gold"><div class="pro-metric-big">${co.highestFinish || '—'}</div><div class="pro-metric-lbl">Bestes Checkout</div></div></div>
          <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric gold"><div class="pro-metric-big">${co.highFinishCount}</div><div class="pro-metric-lbl">High-Finishes (100+)</div></div></div>
          <div class="pro-card" style="margin-bottom:0;"><div class="pro-accent-metric gold"><div class="pro-metric-big">${co.checkoutPercent.toFixed(1)}%</div><div class="pro-metric-lbl">${co.checkoutsHit}/${co.checkoutsAttempts} Darts</div></div></div>
        </div>

        ${renderCheckoutBoardCardHtml(myId, allMatches, allDyp, { modeOverride: modeFilter, showModeTabs: true, hideOtherDoublesHeading: true })}

        ${co.checkoutTrendSeries.length > 0 ? `
          <div class="pro-card">
            <div style="font-size:0.74rem;font-weight:700;color:var(--text-mid);margin-bottom:8px;">Checkout-Quote Verlauf</div>
            ${renderCheckoutTrendSvg(co.checkoutTrendSeries, co.checkoutPercent)}
          </div>
        ` : ''}

        <div class="pro-card">
          <div class="pwa-card-title">
            <span class="pro-sec-label">Top 5 Checkouts</span>
            <span style="font-size:0.72rem;color:#94a3b8;">Antippen für Match</span>
          </div>
          ${co.top5Checkouts.length === 0 ? `<div style="color:#94a3b8;font-size:0.84rem;">Noch keine Checkouts gespeichert.</div>` : `
            <div class="record-list">
              ${co.top5Checkouts.map((item, idx) => `
                <div class="record-row" ${item.matchId ? `data-match-detail-id="${escapeHtml(item.matchId)}"` : `data-dyp-detail-id="${escapeHtml(item.dypKey)}"`} style="cursor:pointer;border-left:2.5px solid var(--sec-gold);">
                  <div>
                    <div class="record-label">#${idx + 1} · ${escapeHtml(item.gamedayName)} ${item.date ? `(${escapeHtml(item.date)})` : ''}</div>
                    <div style="font-size:0.74rem;color:#94a3b8;">${escapeHtml(item.opponentLabel)}</div>
                  </div>
                  <div class="record-val">
                    <div style="color:#fbbf24;">${item.finish}</div>
                    <div style="font-size:0.68rem;color:#94a3b8;">${escapeHtml(item.routeText)}</div>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      `;
    }

    return `
      ${renderStatsYearFilterBarHtml({ showModeTabs: true })}
      ${tabsHtml}
      ${activeTab === 'form' ? x01HeaderHtml : ''}
      ${tabBodyHtml}
    `;
  };

  const renderRecordsPage = (mode) => {
    const filtered = getFilteredDataForStats();
    const allMatches = filtered.matches;
    const allDyp = filtered.dypMatches;
    const modeFilter = ['all', '1v1', '2v2'].includes(appState.statsModeFilter)
      ? appState.statsModeFilter
      : 'all';
    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: allMatches,
      gamedays: filtered.gamedays,
      bracketsByGameday: filtered.bracketsByGameday,
      dypMatches: allDyp,
      modeFilter
    });
    const { bestStats, worstStats } = Engine.computeBestAndWorstRecords(agg, allMatches, { dypMatches: allDyp, modeFilter });
    const list = mode === 'best' ? bestStats : worstStats;
    const isBest = mode === 'best';
    const dotCol = isBest ? 'var(--sec-teal)' : 'var(--red)';

    return `
      ${renderStatsYearFilterBarHtml({ showModeTabs: true })}
      <div class="pro-sec-head-row">
        <span class="pro-sec-label"><span class="pro-sec-dot" style="background:${dotCol};"></span>${isBest ? 'Aktuelle Best-Rekorde' : 'Aktuelle Worst-Rekorde'}</span>
        <span style="font-size:0.72rem;color:#94a3b8;">${isBest ? (modeFilter === 'all' ? '1v1 + 2v2' : modeFilter) : 'Ab 3 Matches'}</span>
      </div>
      <div class="pro-card">
        <div class="record-list">
          ${list.map(item => `
            <div class="record-row" style="border-left:2.5px solid ${dotCol};">
              <div>
                <div class="record-label">${escapeHtml(item.label)}</div>
                <div class="record-holder" style="color:${isBest ? '#2dd4bf' : '#fca5a5'};">${item.rec ? escapeHtml(item.rec.playerName) : 'Noch kein Eintrag'}</div>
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

  const getCompareOthersList = () => {
    const filtered = getFilteredDataForStats();
    const modeFilter = ['all', '1v1', '2v2'].includes(appState.statsModeFilter)
      ? appState.statsModeFilter
      : 'all';
    const agg = Engine.aggregatePlayers({
      players: appState.players,
      matches: filtered.matches,
      gamedays: filtered.gamedays,
      bracketsByGameday: filtered.bracketsByGameday,
      dypMatches: filtered.dypMatches,
      modeFilter
    });
    const myId = Number(appState.loggedPlayer?.id);
    return {
      filtered,
      modeFilter,
      me: agg.find(p => Number(p.playerId) === myId) || agg[0],
      others: agg.filter(p => Number(p.playerId) !== myId)
    };
  };

  const renderComparePage = () => {
    const { filtered, modeFilter, me, others } = getCompareOthersList();
    const myId = Number(appState.loggedPlayer?.id);

    if (others.length === 0) {
      return `<div class="pro-card">Keine weiteren Spieler zum Vergleichen vorhanden.</div>`;
    }

    if (appState.comparePlayerIndex >= others.length) appState.comparePlayerIndex = 0;
    if (appState.comparePlayerIndex < 0) appState.comparePlayerIndex = others.length - 1;
    const other = others[appState.comparePlayerIndex];
    const h2h = Engine.computeHeadToHead(myId, other.playerId, filtered.matches, { dypMatches: filtered.dypMatches, modeFilter });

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
      ${renderStatsYearFilterBarHtml({ showModeTabs: true })}
      <div class="pro-card">
        <div class="compare-switcher">
          <button type="button" class="nav-arrow-btn" id="btn-compare-prev" title="Vorheriger Spieler">◀</button>
          <div style="flex:1;min-width:0;">
            <select id="compare-player-select" class="pwa-select">
              ${others.map((o, idx) => `<option value="${idx}" ${idx === appState.comparePlayerIndex ? 'selected' : ''}>Gegner ${idx + 1}/${others.length}: ${escapeHtml(o.name)}</option>`).join('')}
            </select>
          </div>
          <button type="button" class="nav-arrow-btn" id="btn-compare-next" title="Nächster Spieler">▶</button>
        </div>
        <div style="display:flex;justify-content:center;margin-bottom:12px;">
          <button type="button" id="btn-open-compare-list" class="btn-pwa-outline" style="display:inline-flex;align-items:center;gap:6px;border-color:rgba(96,165,250,0.45);color:#93c5fd;">
            ${proIcon('users', '#93c5fd', 14)}
            <span>Spielerliste öffnen (Alle ${others.length})</span>
          </button>
        </div>

        <div class="pro-card" style="background:var(--bg-inset);border-left:3px solid var(--sec-blue);text-align:center;margin-bottom:12px;">
          <div style="font-size:0.7rem;font-weight:800;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.06em;">Head-to-Head (${modeFilter === 'all' ? '1v1+2v2' : modeFilter} · ${h2h.total} Duelle)</div>
          <div style="font-size:1.35rem;font-weight:900;margin:6px 0 2px 0;color:var(--text-main);">
            ${escapeHtml(me.name)} &nbsp; ${h2h.myWins} : ${h2h.otherWins} &nbsp; ${escapeHtml(other.name)}
          </div>
          <div style="font-size:0.74rem;color:var(--text-muted);">Legs: ${h2h.myLegs} : ${h2h.otherLegs}</div>
        </div>

        <div style="display:flex;justify-content:space-between;font-size:0.8rem;font-weight:800;margin-bottom:6px;padding:0 6px;">
          <span style="color:#2dd4bf;">${escapeHtml(me.name)}</span>
          <span style="color:#fbbf24;">${escapeHtml(other.name)}</span>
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
      return `<div class="pro-card">Noch keine Saison vorhanden.</div>`;
    }

    const sMatches = getSeasonMatches(season.id);
    const sBrackets = getSeasonBrackets(season.id);
    const sDyp = appState.dypBySeason[String(season.id)] || [];

    // Detailansicht eines Spieltags (Tabelle inkl. Stats + Turnierbaum)
    if (appState.selectedGamedayId) {
      const gd = (season.gamedays || []).find(g => Number(g.id) === Number(appState.selectedGamedayId));
      if (!gd) {
        appState.selectedGamedayId = null;
      } else {
        const gdMatches = sMatches.filter(m => Number(m.gamedayId) === Number(gd.id));
        const gdDypMatches = sDyp.filter(m => Number(m.gamedayId) === Number(gd.id));
        const bracketEntry = sBrackets[String(gd.id)] || null;
        const standings = Engine.deriveGamedayStandings(gd, gdMatches, bracketEntry, appState.playersById);
        const aggGd = Engine.aggregatePlayers({
          players: appState.players,
          matches: gdMatches,
          gamedays: [gd],
          bracketsByGameday: sBrackets,
          filterGamedayId: gd.id,
          dypMatches: gdDypMatches
        });
        const aggMap = new Map(aggGd.map(a => [Number(a.playerId), a]));

        const bracketMatches = Object.values(bracketEntry?.koBracket?.matches || {});

        let detailBodyHtml = '';
        if (gdMatches.length === 0 && gdDypMatches.length === 0) {
          detailBodyHtml = `
            <div style="font-size:0.84rem;color:#cbd5e1;">
              Für diesen Spieltag sind noch keine Matches gespeichert.
            </div>
          `;
        } else if (gdMatches.length === 0 && gdDypMatches.length > 0) {
          detailBodyHtml = `
            <div style="font-size:0.82rem;color:#94a3b8;margin-bottom:10px;">
              Ausgewertete 2v2-Vorrunden-Matches (${gdDypMatches.length} Spiele · Antippen für Pfeile):
            </div>
            <div class="record-list">
              ${gdDypMatches.map(m => {
                const tA = (m.teamA || []).map(p => p.name).join(' & ') || 'Team A';
                const tB = (m.teamB || []).map(p => p.name).join(' & ') || 'Team B';
                const sA = typeof m.scoreA === 'number' ? m.scoreA : (m.winner === 'teamA' ? 1 : 0);
                const sB = typeof m.scoreB === 'number' ? m.scoreB : (m.winner === 'teamB' ? 1 : 0);
                const rowKey = m.key || `${m.gamedayId}:${m.matchId}`;
                return `
                  <div class="record-row" data-dyp-detail-id="${escapeHtml(rowKey)}" style="cursor:pointer;">
                    <div class="record-label">
                      <span style="${m.winner === 'teamA' ? 'color:#68d391;font-weight:800;' : ''}">${escapeHtml(tA)}</span>
                      vs.
                      <span style="${m.winner === 'teamB' ? 'color:#68d391;font-weight:800;' : ''}">${escapeHtml(tB)}</span>
                    </div>
                    <div class="record-val">${sA} : ${sB}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `;
        } else if (bracketMatches.length === 0) {
          detailBodyHtml = `
            <div style="font-size:0.82rem;color:#94a3b8;margin-bottom:10px;">
              Für diesen älteren Spieltag aus der Vor-Import-Datenbank liegt noch kein kompletter Baum vor — hier sind alle ${gdMatches.length} Einzelergebnisse:
            </div>
            <div class="record-list">
              ${gdMatches.map(m => {
                const p1 = m.players?.[0];
                const p2 = m.players?.[1];
                const hasLegs = Array.isArray(m.legs) && m.legs.length > 0;
                return `
                  <div class="record-row" ${hasLegs ? `data-match-detail-id="${escapeHtml(m.matchId)}" style="cursor:pointer;"` : ''}>
                    <div class="record-label">${escapeHtml(p1?.playerName || '?')} vs. ${escapeHtml(p2?.playerName || '?')}</div>
                    <div class="record-val">${p1?.legsWon ?? 0} : ${p2?.legsWon ?? 0}</div>
                  </div>
                `;
              }).join('')}
            </div>
          `;
        } else {
          detailBodyHtml = renderSimplifiedPwaBracketSvgHtml(bracketEntry.koBracket);
        }

        // Wenn nur 2v2-Matches vorliegen, 2v2-Spieltagsstats für die Tabelle aggregieren
        let effectiveStandings = standings;
        let effectiveAggMap = aggMap;
        if (gdMatches.length === 0 && gdDypMatches.length > 0) {
          const dypPlayerAgg = new Map();
          gdDypMatches.forEach((m) => {
            const winTeam = m.winner === 'teamA' ? (m.teamA || []) : (m.teamB || []);
            const loseTeam = m.winner === 'teamA' ? (m.teamB || []) : (m.teamA || []);
            const winIds = new Set(winTeam.map(p => Number(p.playerId || p.statsPlayerId)).filter(Boolean));
            const ensureP = (p) => {
              const pid = Number(p.playerId || p.statsPlayerId);
              if (!pid) return null;
              if (!dypPlayerAgg.has(pid)) {
                dypPlayerAgg.set(pid, {
                  playerId: pid, name: p.name || appState.playersById.get(pid)?.name || `#${pid}`,
                  wins: 0, losses: 0, darts: 0, walkVisits: 0, score: 0, f9Darts: 0, f9Score: 0,
                  coHit: 0, coAtt: 0, highestFinish: 0, bestLegDarts: null, count180: 0, count26: 0, leberhaken: 0
                });
              }
              return dypPlayerAgg.get(pid);
            };
            [...winTeam, ...loseTeam].forEach((p) => {
              const row = ensureP(p);
              if (!row) return;
              if (winIds.has(row.playerId)) row.wins += 1;
              else row.losses += 1;
            });
            const legVisitsByPid = new Map();
            const legDartsByPid = new Map();
            if (Array.isArray(m.legs) && m.legs.length > 0) {
              m.legs.forEach((legObj) => {
                (legObj?.turns || []).forEach((t) => {
                  const pid = Number(t?.pid || 0);
                  if (!pid) return;
                  const dLen = (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
                  legVisitsByPid.set(pid, (legVisitsByPid.get(pid) || 0) + 1);
                  legDartsByPid.set(pid, (legDartsByPid.get(pid) || 0) + dLen);
                });
              });
            }
            const handledWalkPids = new Set();
            (m.playerStats || []).forEach((ps) => {
              const row = ensureP({ playerId: ps.playerId, name: ps.playerName || ps.name });
              if (!row) return;
              const pid = row.playerId;
              handledWalkPids.add(pid);
              const d = legDartsByPid.has(pid) ? legDartsByPid.get(pid) : Number(ps.dartsThrown || 0);
              let v = legVisitsByPid.has(pid) ? legVisitsByPid.get(pid) : Number(ps.visits || 0);
              if (v <= 0 && d > 0) v = Math.ceil(d / 3);
              row.darts += d;
              row.walkVisits += v;
              row.score += Number(ps.score || 0);
              row.f9Darts += Number(ps.first9Darts || 0);
              row.f9Score += Number(ps.first9Score || 0);
              row.coHit += Number(ps.checkoutsHit || 0);
              row.coAtt += Number(ps.checkoutsAttempts || 0);
              row.count26 += Number(ps.count26 || 0);
              row.leberhaken += Number(ps.leberhaken || 0);
            });
            legVisitsByPid.forEach((v, pid) => {
              if (handledWalkPids.has(pid) || v <= 0) return;
              const row = ensureP({ playerId: pid });
              if (!row) return;
              row.darts += legDartsByPid.get(pid) || 0;
              row.walkVisits += v;
            });
          });
          const sortedDyp = Array.from(dypPlayerAgg.values()).map((r) => ({
            ...r,
            average: r.darts > 0 ? Math.round(((r.score * 3) / r.darts) * 100) / 100 : 0,
            first9Average: r.f9Darts > 0 ? Math.round(((r.f9Score * 3) / r.f9Darts) * 100) / 100 : 0,
            checkoutPercent: r.coAtt > 0 ? Math.round((r.coHit / r.coAtt) * 1000) / 10 : 0,
            walkedMeters: Engine.calcWalkedMeters ? Engine.calcWalkedMeters(r.walkVisits, true) : Math.round(r.walkVisits * 4.74 * 100) / 100
          })).sort((a, b) => {
            if (gd.championPlayerId && Number(a.playerId) === Number(gd.championPlayerId)) return -1;
            if (gd.championPlayerId && Number(b.playerId) === Number(gd.championPlayerId)) return 1;
            if (b.wins !== a.wins) return b.wins - a.wins;
            return b.average - a.average;
          });
          effectiveStandings = sortedDyp.map((r, i) => ({ rank: i + 1, playerId: r.playerId, name: r.name }));
          effectiveAggMap = new Map(sortedDyp.map(r => [Number(r.playerId), r]));
        }

        const renderArchiveImageCard = (imgObj) => `
          <div class="gd-archive-img-wrap">
            <div class="gd-archive-img-label">
              <span>${escapeHtml(imgObj.label)}</span>
              <span class="gd-archive-zoom-hint">Tippen zum Vergrößern 🔍</span>
            </div>
            <img src="${escapeHtml(imgObj.src)}"
                 alt="${escapeHtml(imgObj.label)}"
                 class="gd-archive-img"
                 data-lightbox-src="${escapeHtml(imgObj.src)}"
                 data-lightbox-title="${escapeHtml(imgObj.label)}"
                 loading="lazy" />
          </div>
        `;

        const tableImgs = [];
        const tblImg = gd.tableImage || gd.standingsImage;
        if (tblImg) tableImgs.push({ label: 'Spieltags-Tabelle (Originalbild)', src: tblImg });
        const bracketImgs = [];
        if (gd.bracketImage) bracketImgs.push({ label: 'Gespielter Turnierbaum (Originalbild)', src: gd.bracketImage });
        if (Array.isArray(gd.archiveImages)) {
          gd.archiveImages.forEach((im) => {
            if (!im?.src) return;
            const entry = { label: im.label || 'Turnier-Bild', src: im.src };
            if (im.kind === 'table') tableImgs.push(entry);
            else bracketImgs.push(entry);
          });
        }

        const tableHtml = effectiveStandings.length > 0 ? `
            <div class="table-scroll">
              <table class="pro-table pwa-table">
                <thead>
                  <tr>
                    <th>Platz</th><th>Spieler</th><th>S:N</th><th>Avg</th><th>F9</th><th>CO-%</th><th>HF</th><th>Best</th><th>Meter</th><th>180</th><th>26</th><th>D1</th>
                  </tr>
                </thead>
                <tbody>
                  ${effectiveStandings.map(st => {
                    const ps = effectiveAggMap.get(Number(st.playerId)) || {};
                    const gdMeters = Math.round(Number(ps.walkedMeters || (ps.walkedKm ? ps.walkedKm * 1000 : 0)));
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
                        <td>${gdMeters > 0 ? `${gdMeters} m` : '—'}</td>
                        <td>${ps.count180 || 0}</td>
                        <td>${ps.count26 || 0}</td>
                        <td>${ps.leberhaken || 0}</td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
        ` : (tableImgs.length === 0 ? `<div style="font-size:0.84rem;color:#94a3b8;">Noch keine Tabellendaten vorhanden.</div>` : '');

        const isArchiveOnly = Boolean(gd.imageArchiveOnly);
        const tableSectionContent = isArchiveOnly
          ? (tableImgs.length > 0
              ? tableImgs.map(renderArchiveImageCard).join('')
              : `<div style="font-size:0.84rem;color:#94a3b8;">Tabellen-Bild für diesen Spieltag noch nicht hinterlegt.</div>`)
          : `${tableHtml}${tableImgs.map(renderArchiveImageCard).join('')}`;
        const bracketSectionContent = isArchiveOnly
          ? (bracketImgs.length > 0
              ? bracketImgs.map(renderArchiveImageCard).join('')
              : `<div style="font-size:0.84rem;color:#94a3b8;">Turnierbaum-Bild für diesen Spieltag noch nicht hinterlegt.</div>`)
          : `${bracketImgs.map(renderArchiveImageCard).join('')}${detailBodyHtml}`;

        const gdChampName = gd.championName || effectiveStandings[0]?.name || '—';
        const gdChampId = gd.championPlayerId || effectiveStandings[0]?.playerId || null;
        const gdChampColor = (gdChampName && gdChampName !== '—') ? getPlayerColor(gdChampId, gdChampName) : '#fde047';

        return `
          <div class="pro-card" style="border-left:4px solid ${escapeHtml(gdChampColor)};background:linear-gradient(155deg, ${escapeHtml(hexToRgba(gdChampColor, 0.16))}, var(--bg-card) 58%);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
              <button type="button" class="btn-pwa-outline" id="btn-back-to-gamedays">← Alle 12 Spieltage</button>
              <span style="font-size:0.78rem;color:#94a3b8;font-weight:700;">${escapeHtml(gd.date && gd.date !== '—' ? gd.date : '')}</span>
            </div>
            <h2 style="margin:0 0 6px 0;font-size:1.15rem;">${escapeHtml(gd.name)}</h2>
            <div style="font-size:0.86rem;color:${escapeHtml(gdChampColor)};font-weight:800;margin-bottom:12px;display:flex;align-items:center;">
              <span class="gd-champ-color-dot" style="background:${escapeHtml(gdChampColor)};color:${escapeHtml(gdChampColor)};"></span>
              Grand Champion: ${escapeHtml(gdChampName)}
            </div>

            <div class="pro-sec-head-row" style="margin-top:0;">
              <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-blue);"></span>${isArchiveOnly ? 'Spieltags-Tabelle' : 'Spieltags-Tabelle &amp; Spieler-Statistiken'}</span>
            </div>
            ${tableSectionContent}
          </div>

          <div class="pro-card">
            <div class="pro-sec-head-row" style="margin-top:0;">
              <span class="pro-sec-label"><span class="pro-sec-dot" style="background:var(--sec-teal);"></span>${isArchiveOnly ? 'Gespielter Turnierbaum' : 'Gespielter Turnierbaum / Ergebnisse'}</span>
            </div>
            ${bracketSectionContent}
          </div>
        `;
      }
    }

    const MONTH_SLOT_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
    const slots12 = Engine.buildGameday12Slots(season, sMatches, sBrackets, appState.playersById);

    return `
      <div class="pro-card">
        <div style="margin-bottom: 12px;">
          <label class="pwa-label" for="gamedays-season-select">Jahr / Saison auswählen</label>
          <select id="gamedays-season-select" class="pwa-select">
            ${appState.seasons.map(s => `<option value="${s.id}" ${Number(s.id) === Number(season.id) ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        <div class="gamedays-12-grid">
          ${slots12.map(sl => {
            const champColor = sl.played && sl.championName && sl.championName !== '—' && sl.championName !== 'Ausstehend'
              ? getPlayerColor(sl.championPlayerId, sl.championName)
              : null;
            const tileStyle = champColor
              ? `background:linear-gradient(145deg, ${hexToRgba(champColor, 0.28)}, ${hexToRgba(champColor, 0.08)} 72%, rgba(15,23,42,0.94));border-color:${hexToRgba(champColor, 0.52)};border-left:4px solid ${champColor};`
              : `border-left:2.5px solid ${sl.played ? 'var(--sec-gold)' : 'transparent'};`;
            return `
            <button type="button"
                    class="gameday-tile ${sl.played ? '' : 'is-empty'}"
                    ${champColor ? `data-champ-color="${escapeHtml(champColor)}"` : ''}
                    style="${escapeHtml(tileStyle)}"
                    ${sl.played ? `data-gameday-id="${sl.gameday.id}"` : 'disabled'}>
              <div class="gameday-tile-num">${escapeHtml(MONTH_SLOT_NAMES[sl.slotNumber - 1] || `Spieltag ${sl.slotNumber}`)}</div>
              <div class="gameday-tile-champ-label" ${champColor ? `style="color:${escapeHtml(champColor)};"` : ''}>Grand Champion</div>
              <div class="gameday-tile-champ-name">
                ${champColor ? `<span class="gd-champ-color-dot" style="background:${escapeHtml(champColor)};color:${escapeHtml(champColor)};"></span>` : ''}${escapeHtml(sl.played ? sl.championName : 'Noch offen')}
              </div>
            </button>
          `;
          }).join('')}
        </div>
      </div>
    `;
  };

  const getCurrentGrandChampionInfo = () => {
    const allGds = getAllGamedays();
    const playedGds = allGds.filter(g => !g.isEmptySlot);
    const latestGd = playedGds.length > 0 ? playedGds[playedGds.length - 1] : (allGds[allGds.length - 1] || null);
    if (!latestGd) {
      return { champId: null, champName: '', gamedayLabel: '' };
    }
    const allBrackets = getAllBrackets();
    const allMatches = getAllMatches();
    const gdMatches = allMatches.filter(m => Number(m.gamedayId) === Number(latestGd.id));
    const standings = Engine.deriveGamedayStandings(latestGd, gdMatches, allBrackets[String(latestGd.id)], appState.playersById);
    let champId = Number(latestGd.championPlayerId || standings[0]?.playerId || 0) || null;
    const champName = latestGd.championName || standings[0]?.name || (champId ? appState.playersById.get(champId)?.name : '') || '';
    if (!champId && champName) {
      const matched = appState.players.find(p => String(p.name || '').toLowerCase() === champName.toLowerCase());
      if (matched) champId = Number(matched.id);
    }
    const gamedayLabel = [latestGd.name, latestGd.date].filter(Boolean).join(' • ');
    return { champId, champName, gamedayLabel };
  };

  const renderMembersPage = () => {
    if (appState.showTrophyHistory) {
      return renderTrophyHistoryPage(appState.trophyHistoryPlayerId || appState.selectedMemberId || appState.loggedPlayer?.id);
    }
    const selectedId = appState.selectedMemberId != null ? Number(appState.selectedMemberId) : null;
    if (selectedId != null) {
      const targetPlayer = appState.playersById.get(selectedId) || appState.players.find(p => Number(p.id) === selectedId);
      if (targetPlayer) {
        const filtered = getFilteredDataForStats();
        const allMatches = filtered.matches;
        const allGamedays = filtered.gamedays;
        const allDyp = filtered.dypMatches;
        const modeFilter = ['all', '1v1', '2v2'].includes(appState.statsModeFilter)
          ? appState.statsModeFilter
          : 'all';
        const modeLabel = modeFilter === 'all' ? '1v1+2v2' : modeFilter;
        const agg = Engine.aggregatePlayers({
          players: appState.players,
          matches: allMatches,
          gamedays: allGamedays,
          bracketsByGameday: filtered.bracketsByGameday,
          dypMatches: allDyp,
          modeFilter
        });
        const memberStats = agg.find(p => Number(p.playerId) === selectedId) || getEmptyPlayerAggregate(targetPlayer.name);
        const modeCompare = Engine.computeMy2v2Vs1v1Comparison(selectedId, appState.players, allMatches, allDyp);
        const dypInsights = Engine.computeDypPartnerAndOpponentInsights(selectedId, allDyp);
        const soloOpponentInsights = Engine.compute1v1OpponentInsights(selectedId, allMatches);
        const candidates = getPhotoCandidates(targetPlayer.id, targetPlayer.name);

        return `
          ${renderStatsYearFilterBarHtml({ showModeTabs: true })}
          <div class="pro-card member-detail-header-card" style="border-left:3px solid var(--sec-blue);">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
              <button type="button" class="btn-pwa-outline" id="btn-back-to-members">← Alle Mitglieder</button>
              <span style="font-size:0.78rem;color:#fbbf24;font-weight:800;">${memberStats.grandChampionTitles}× Grand Champion</span>
            </div>
            <div style="display:flex;align-items:center;gap:14px;">
              ${candidates[0] ? `
                <img class="member-thumb-img"
                     src="${escapeHtml(candidates[0])}"
                     data-candidates='${escapeHtml(JSON.stringify(candidates))}'
                     data-cidx="0"
                     data-fallback-id="member-thumb-fb-${targetPlayer.id}"
                     alt="${escapeHtml(targetPlayer.name)}" />
              ` : ''}
              <div id="member-thumb-fb-${targetPlayer.id}" class="member-thumb-fallback" style="display:${candidates[0] ? 'none' : 'flex'};">${proIcon('target', '#94a3b8', 24)}</div>
              <div>
                <div style="font-size:0.7rem;text-transform:uppercase;letter-spacing:0.06em;color:var(--sec-teal-hi);font-weight:800;">Mitglieds-Profil &amp; Haupt-Statistiken</div>
                <h2 style="margin:2px 0 4px 0;font-size:1.3rem;">${escapeHtml(targetPlayer.name)}</h2>
                <div style="font-size:0.8rem;color:#94a3b8;">
                  ${memberStats.matchesPlayed} ${escapeHtml(modeLabel)}-Matches · Avg ${memberStats.average.toFixed(2)} · Winrate ${memberStats.winRate.toFixed(1)}%
                </div>
              </div>
            </div>
          </div>

          ${renderTrophyCabinetHtml(selectedId)}
          ${renderCoreStatsCardsHtml(memberStats, { titlePrefix: 'Haupt-Statistiken', modeLabel })}
          ${render2v2Vs1v1CardHtml(modeCompare)}
          ${renderPlayerBoardVisualsSectionHtml(selectedId, allMatches, allDyp, allGamedays)}

          ${(dypInsights.partners.length > 0 || dypInsights.opponents.length > 0 || soloOpponentInsights.opponents.length > 0) ? `
            <div class="pro-card">
              <div class="pro-sec-head-row" style="margin-top:0;"><span class="pro-sec-label">Partner- &amp; Gegner-Highlights</span></div>
              ${renderDypPartnerOpponentGridHtml(dypInsights, { isSelf: false, soloInsights: soloOpponentInsights })}
            </div>
          ` : ''}
        `;
      }
      appState.selectedMemberId = null;
    }

    const champInfo = getCurrentGrandChampionInfo();
    const sortedPlayers = [...appState.players].sort((a, b) => {
      const aChamp = champInfo.champId != null && Number(a.id) === Number(champInfo.champId);
      const bChamp = champInfo.champId != null && Number(b.id) === Number(champInfo.champId);
      if (aChamp && !bChamp) return -1;
      if (!aChamp && bChamp) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'de', { sensitivity: 'base' });
    });

    if (sortedPlayers.length === 0) {
      return `
        <div class="champion-fullscreen">
          <div class="champion-fullscreen-fallback">
            <div style="font-size: 1.3rem; font-weight: 900; color: #feebc8;">Keine Mitglieder gefunden</div>
          </div>
        </div>
      `;
    }

    return `
      <div class="members-feed-stage">
        <div class="members-fullscreen-feed" id="members-fullscreen-feed">
          ${sortedPlayers.map((p, idx) => {
            const isCurrentChamp = champInfo.champId != null && Number(p.id) === Number(champInfo.champId);
            const candidates = getPhotoCandidates(p.id, p.name);
            const initialSrc = candidates[0] || '';
            const achData = getPlayerAchievements(p.id);
            const historyGroups = achData.historyByYear || [];
            const mediaHtml = `
              ${initialSrc ? `
                <img class="member-card-img"
                     src="${escapeHtml(initialSrc)}"
                     data-candidates='${escapeHtml(JSON.stringify(candidates))}'
                     data-cidx="0"
                     data-fallback-id="member-card-fb-${p.id}"
                     loading="lazy"
                     alt="Spielerkarte ${escapeHtml(p.name)}" />
              ` : ''}
              <div id="member-card-fb-${p.id}" class="member-card-fallback" style="display: ${initialSrc ? 'none' : 'flex'};">
                <div style="margin-bottom: 12px;color:#fbbf24;">${proIcon(isCurrentChamp ? 'trophy' : 'target', '#fbbf24', 44)}</div>
                <div style="font-size: 1.8rem; font-weight: 900; color: #feebc8;">${escapeHtml(p.name)}</div>
                <div style="font-size: 0.88rem; color: #94a3b8; margin-top: 8px;">Noch keine Spielerkarte hinterlegt</div>
              </div>
            `;
            const railHtml = historyGroups.length > 0 ? `
              <div class="member-rail-wrap" aria-label="Verdiente Orden nach Jahren">
                <button type="button" class="member-rail-arrow-btn" data-rail-scroll="up" aria-label="Awards nach oben scrollen">▲</button>
                <div class="member-rail-list">
                  ${historyGroups.map(yg => `
                    <div class="member-rail-year-hdr">${escapeHtml(yg.year)}</div>
                    ${yg.items.map((a) => {
                      const valTxt = (a.isSpecial || a.isQuizMaster)
                        ? (a.shortTag || 'WM 26')
                        : (a.key === 'marathon' ? `${Number(a.value).toFixed(1)}` : `${a.value}`);
                      return `
                        <div class="member-rail-medal medal-tier-${a.tier}" title="${escapeHtml(yg.year)}: ${escapeHtml(a.title)} (${escapeHtml(a.label)})">
                          ${renderMedalIconSvg(a.icon, a.tier, 24)}
                          <div class="member-rail-val">${escapeHtml(valTxt)}</div>
                          <span class="tier-tag tier-tag-${a.tier}">${escapeHtml(a.label)}</span>
                        </div>
                      `;
                    }).join('')}
                  `).join('')}
                </div>
                <button type="button" class="member-rail-arrow-btn" data-rail-scroll="down" aria-label="Awards nach unten scrollen">▼</button>
              </div>
            ` : '';
            return `
              <div class="member-card-slide ${isCurrentChamp ? 'is-current-champion' : ''}" role="button" tabindex="0" data-member-id="${p.id}" aria-label="Spielerkarte ${escapeHtml(p.name)} öffnen">
                <div class="member-stage-row">
                  <div class="member-photo-slot">
                    ${isCurrentChamp ? `<div class="champ-shimmer-frame">${mediaHtml}</div>` : mediaHtml}
                    <div class="hint-3s-banner">Klicke hier für Spielerstatistik</div>
                  </div>
                  ${railHtml}
                </div>
                ${isCurrentChamp ? `
                  <div class="member-champ-bottom-banner">
                    <div class="member-champ-banner-title">AKTUELLER GRAND CHAMPION</div>
                    <div class="member-champ-banner-sub"><strong>${escapeHtml(p.name)}</strong>${champInfo.gamedayLabel ? ` · ${escapeHtml(champInfo.gamedayLabel)}` : ''}</div>
                    <div class="member-champ-banner-hint">1 / ${sortedPlayers.length} · Tippen für Stats ${idx < sortedPlayers.length - 1 ? '· Nach unten wischen' : ''}</div>
                  </div>
                ` : `
                  <div class="member-card-hint">
                    <span>${idx + 1} / ${sortedPlayers.length} · <strong>${escapeHtml(p.name)}</strong></span>
                    <span style="color:#81e6d9;">Tippen für Stats ${idx < sortedPlayers.length - 1 ? '· Weiter' : ''}</span>
                  </div>
                `}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  };

  let memberHintTimer = null;
  const startMemberHintBannerTimer = () => {
    if (memberHintTimer) clearTimeout(memberHintTimer);
    document.querySelectorAll('.hint-3s-banner').forEach(el => el.classList.remove('is-faded'));
    memberHintTimer = setTimeout(() => {
      document.querySelectorAll('.hint-3s-banner').forEach(el => el.classList.add('is-faded'));
    }, 3000);
  };

  const renderMembersSearchList = (queryText = '') => {
    const listEl = document.getElementById('members-search-list');
    if (!listEl) return;
    const champInfo = getCurrentGrandChampionInfo();
    const myId = Number(appState.loggedPlayer?.id);
    const isCompare = appState.searchModalMode === 'compare';
    const q = String(queryText || '').trim().toLowerCase();
    const alphaPlayers = [...appState.players]
      .filter(p => (!isCompare || Number(p.id) !== myId) && (!q || String(p.name || '').toLowerCase().includes(q)))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'de', { sensitivity: 'base' }));

    if (alphaPlayers.length === 0) {
      listEl.innerHTML = `<div style="color:#94a3b8;font-size:0.84rem;padding:14px;text-align:center;">Kein Mitglied mit „${escapeHtml(queryText)}“ gefunden.</div>`;
      return;
    }

    listEl.innerHTML = alphaPlayers.map((p) => {
      const isChamp = champInfo.champId != null && Number(p.id) === Number(champInfo.champId);
      return `
        <button type="button" class="members-search-row ${isChamp ? 'is-champ' : ''}" data-jump-member-id="${p.id}">
          <span>${isChamp ? '👑 ' : ''}${escapeHtml(p.name)}</span>
          <span style="font-size:0.75rem;color:#81e6d9;font-weight:800;">${isCompare ? 'Vergleichen →' : 'Zur Karte →'}</span>
        </button>
      `;
    }).join('');
  };

  const openMembersSearchModal = (mode = 'members') => {
    const modal = document.getElementById('members-search-modal');
    const inp = document.getElementById('members-search-input');
    const titleEl = document.getElementById('members-search-modal-title');
    const subEl = document.getElementById('members-search-modal-sub');
    if (!modal || !inp) return;
    appState.searchModalMode = mode === 'compare' ? 'compare' : 'members';
    if (titleEl) titleEl.textContent = appState.searchModalMode === 'compare' ? 'Spieler für Vergleich wählen' : 'Mitglied suchen';
    if (subEl) subEl.textContent = appState.searchModalMode === 'compare'
      ? 'Alphabetische Liste — antippen zum direkten Vergleich'
      : 'Alphabetische Liste — antippen zum direkten Sprung auf die Karte';
    inp.value = '';
    renderMembersSearchList('');
    modal.style.display = 'flex';
    setTimeout(() => { try { inp.focus(); } catch (_) {} }, 30);
  };

  const renderQuizPage = () => {
    const qs = appState.quizState;
    const hasActiveQuiz = Boolean(qs && qs.active && ['intro', 'question', 'reveal', 'finished'].includes(qs.phase));
    const tab = (appState.quizActiveTab === 'live' && hasActiveQuiz) ? 'live' : 'rank';
    const pid = Number(appState.loggedPlayer?.id || 0);
    const lb = Engine.computeQuizLeaderboard
      ? Engine.computeQuizLeaderboard(appState.players, appState.quizHistory)
      : { totalQuizzes: 0, rows: [], recentQuizzes: [] };

    const pillsHtml = `
      <div class="qz-mode-pills">
        <button type="button" class="qz-mode-pill ${tab === 'live' ? 'active' : ''}" data-quiz-tab="live" ${!hasActiveQuiz ? 'disabled style="opacity:0.45;"' : ''}>
          🎯 Live-Quiz${hasActiveQuiz ? ' ●' : ''}
        </button>
        <button type="button" class="qz-mode-pill ${tab === 'rank' ? 'active' : ''}" data-quiz-tab="rank">
          🏆 Rangliste (${lb.totalQuizzes})
        </button>
      </div>
    `;

    if (tab === 'live' && hasActiveQuiz) {
      if (qs.phase === 'intro') {
        const totalP = Array.isArray(qs.participantIds) ? qs.participantIds.length : Number(qs.totalAlive || 0);
        const remIntro = Math.max(0, Math.ceil((Number(qs.introEndsAt || Date.now()) - Date.now()) / 1000));
        return `
          ${pillsHtml}
          <div class="pro-card" style="padding:26px 18px;text-align:center;border-color:rgba(251,191,36,0.48);background:radial-gradient(circle at top,rgba(56,189,248,0.16),#0f1623 68%);">
            <img src="icons/jdg-logo.png?v=7" alt="JDG" style="height:56px;width:auto;margin-bottom:10px;" />
            <div style="font-size:2.4rem;font-weight:900;letter-spacing:0.16em;color:#fde047;line-height:1;">QUIZ</div>
            <div style="font-size:0.84rem;color:#bae6fd;font-weight:800;margin-top:6px;text-transform:uppercase;letter-spacing:0.08em;">Blick auf den Beamer!</div>
            <div style="font-size:0.82rem;color:#cbd5e1;margin-top:12px;">${totalP} Teilnehmer · Experten-Fragen · Ab Runde 5 Schätzfragen</div>
            <div id="qz-phone-intro-rem" style="margin-top:14px;font-size:1.05rem;font-weight:900;color:#fbbf24;">Frage 1 startet in ${remIntro}s…</div>
          </div>
        `;
      }
      const letters = ['A', 'B', 'C', 'D'];
      const q = qs.question || {};
      const rv = qs.reveal || null;
      const isEst = q.type === 'estimate' || rv?.type === 'estimate';
      const aliveIds = Array.isArray(qs.aliveIds) ? qs.aliveIds.map(Number) : [];
      const isAlive = aliveIds.includes(pid);
      const localAns = getQuizSavedAnswer(qs, pid);
      const durMs = (Number(qs.durationSec) || 30) * 1000;
      const startMs = qs.phase === 'question' ? getQuizLocalStartMs(qs) : 0;
      const remSec = qs.phase === 'question' ? Math.max(0, (durMs - (Date.now() - startMs)) / 1000) : 0;
      const badgeTxt = isEst
        ? `📊 Schätzfrage · R${qs.roundNumber || 5}`
        : (qs.isStichfrage ? '⚡ Stichfrage' : `Runde ${qs.roundNumber || 1}${qs.isRetryQuestion1 ? ' (Neue Frage 1)' : ''}`);

      if (qs.phase === 'finished' && qs.winner) {
        const iWon = Number(qs.winner.playerId) === pid;
        return `
          ${pillsHtml}
          <div class="pro-card" style="padding:20px 16px;text-align:center;border-color:rgba(251,191,36,0.5);">
            <div style="font-size:0.74rem;font-weight:800;color:#fde047;letter-spacing:0.1em;text-transform:uppercase;margin-bottom:6px;">🏆 Quiz beendet · Champion</div>
            <div style="font-size:1.7rem;font-weight:900;color:#f8fafc;">${escapeHtml(qs.winner.name)}</div>
            <div style="font-size:0.84rem;color:#94a3b8;margin-top:6px;">${escapeHtml(rv?.summaryText || '')}</div>
            ${iWon ? `<div style="margin-top:12px;"><span class="qz-pill-pink qz-pill">🧠 Quiz-Master-Level +1!</span></div>` : ''}
            ${rv ? (isEst ? `
              <div style="margin-top:14px;padding:11px 12px;border-radius:12px;background:#0b101b;border:1px solid rgba(34,197,94,0.35);font-size:0.8rem;color:#cbd5e1;text-align:left;">
                <strong style="color:#86efac;">Exakte Zahl: ${escapeHtml(formatEstimateValue(rv.targetAnswer, rv.decimals))} ${escapeHtml(rv.unit || '')}</strong>
                ${rv.note ? `<div style="margin-top:4px;">${escapeHtml(rv.note)}</div>` : ''}
                ${Array.isArray(rv.guesses) && rv.guesses.length > 0 ? `
                  <div class="qz-est-reveal-list">
                    ${rv.guesses.map((g, idx) => `
                      <div class="qz-est-reveal-row ${idx === 0 ? 'is-best' : ''} ${Number(g.playerId) === pid ? 'is-me' : ''}">
                        <span><strong>${idx + 1}. ${escapeHtml(g.name)}</strong></span>
                        <span><strong>${escapeHtml(formatEstimateValue(g.guess, rv.decimals))} ${escapeHtml(rv.unit || '')}</strong> · Δ ${escapeHtml(formatEstimateValue(g.diff, 2))}</span>
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            ` : `
              <div style="margin-top:14px;padding:11px 12px;border-radius:12px;background:#0b101b;border:1px solid rgba(34,197,94,0.35);font-size:0.8rem;color:#cbd5e1;text-align:left;">
                <strong style="color:#86efac;">Richtige Antwort: ${letters[rv.correctIdx]}) ${escapeHtml((q.options || [])[rv.correctIdx] || '')}</strong>
                ${rv.note ? `<div style="margin-top:4px;">${escapeHtml(rv.note)}</div>` : ''}
              </div>
            `) : ''}
          </div>
        `;
      }

      const clsFor = (i) => {
        if (rv) {
          if (i === rv.correctIdx) return 'is-correct';
          if (localAns && Number(localAns.answerIdx) === i) return 'is-wrong';
          return '';
        }
        return (localAns && Number(localAns.answerIdx) === i) ? 'is-selected' : '';
      };

      const isLocked = Boolean(localAns);
      const isDisabled = !isAlive || isLocked || qs.phase !== 'question';

      let statusMsg = '';
      if (qs.phase === 'reveal' && rv) {
        statusMsg = escapeHtml(rv.summaryText || 'Auflösung');
      } else if (!isAlive) {
        statusMsg = '👀 Du bist ausgeschieden oder später dazugekommen — Zuschauermodus.';
      } else if (localAns?.timeout) {
        statusMsg = '✕ Zeit abgelaufen — ausgeschieden (Zuschauermodus).';
      } else if (localAns) {
        statusMsg = isEst
          ? `🔒 Schätzung ${escapeHtml(formatEstimateValue(localAns.guess, q.decimals))} ${escapeHtml(q.unit || '')} eingeloggt (${(Number(localAns.elapsedMs || 0) / 1000).toFixed(2)}s) — warte auf die anderen (${Number(qs.answeredCount || 0)} / ${Number(qs.totalAlive || 0)})…`
          : `🔒 Eingeloggt nach ${(Number(localAns.elapsedMs || 0) / 1000).toFixed(2)}s — warte auf die anderen (${Number(qs.answeredCount || 0)} / ${Number(qs.totalAlive || 0)})…`;
      } else {
        statusMsg = isEst
          ? `Schätze möglichst genau! Wer am nächsten dran ist, gewinnt (${Number(qs.answeredCount || 0)} / ${Number(qs.totalAlive || 0)}).`
          : `Tippe schnell: Zeit zählt lokal ab Erscheinen auf deinem Handy (${Number(qs.answeredCount || 0)} / ${Number(qs.totalAlive || 0)}).`;
      }

      const answeredSet = new Set((Array.isArray(qs.answeredIds) ? qs.answeredIds : []).map(Number));
      if (localAns && !localAns.timeout && isAlive) answeredSet.add(pid);
      const pendingPlayers = aliveIds
        .filter(id => !answeredSet.has(id))
        .map(id => qs.participantNames?.[String(id)] || `Spieler ${id}`);
      const showPendingBox = qs.phase === 'question' && (isLocked || !isAlive);
      const pendingBoxHtml = showPendingBox ? `
        <div class="qz-pending-box" id="qz-pending-box">
          <div class="qz-pending-head">
            <span>⏳ Noch nicht abgestimmt (${pendingPlayers.length})</span>
            <span id="qz-pending-timer-txt" class="qz-pending-timer" style="color:${remSec <= 8 ? '#ef4444' : '#fbbf24'};">${Math.ceil(remSec)}s</span>
          </div>
          ${pendingPlayers.length > 0 ? `
            <div class="qz-pending-chips">
              ${pendingPlayers.map(name => `<span class="qz-pending-chip">${escapeHtml(name)}</span>`).join('')}
            </div>
          ` : `
            <div class="qz-pending-done">✓ Alle haben abgestimmt — Auflösung startet…</div>
          `}
        </div>
      ` : '';

      const questionBodyHtml = isEst
        ? (qs.phase === 'question'
          ? (!isLocked && isAlive
            ? `<form id="qz-est-form" class="qz-est-form" autocomplete="off">
                 <div class="qz-est-input-row">
                   <input id="qz-est-input" type="text" inputmode="decimal" class="pwa-input qz-est-input" placeholder="Deine Zahl…" value="${escapeHtml(appState.quizEstimateDraft || '')}" />
                   ${q.unit ? `<span class="qz-est-unit">${escapeHtml(q.unit)}</span>` : ''}
                 </div>
                 <button type="submit" id="qz-est-submit-btn" class="btn-pwa-primary" data-quiz-est-submit style="width:100%;padding:13px;">🔒 Schätzung abschicken</button>
               </form>`
            : (localAns && !localAns.timeout
              ? `<div class="qz-est-locked">
                   <div style="font-size:0.74rem;color:#7dd3fc;font-weight:800;text-transform:uppercase;">Deine Schätzung</div>
                   <div style="font-size:1.7rem;font-weight:900;color:#fde047;margin-top:4px;">${escapeHtml(formatEstimateValue(localAns.guess, q.decimals))} ${escapeHtml(q.unit || '')}</div>
                 </div>`
              : ''))
          : `<div class="qz-est-reveal-box">
               <div style="font-size:0.74rem;color:#86efac;font-weight:800;text-transform:uppercase;">Exakte Zahl</div>
               <div style="font-size:1.85rem;font-weight:900;color:#fde047;margin:4px 0 8px;">${escapeHtml(formatEstimateValue(rv?.targetAnswer, rv?.decimals))} ${escapeHtml(rv?.unit || '')}</div>
               ${Array.isArray(rv?.guesses) && rv.guesses.length > 0 ? `
                 <div class="qz-est-reveal-list">
                   ${rv.guesses.map((g, idx) => `
                     <div class="qz-est-reveal-row ${idx === 0 ? 'is-best' : ''} ${Number(g.playerId) === pid ? 'is-me' : ''}">
                       <span><strong>${idx + 1}. ${escapeHtml(g.name)}</strong></span>
                       <span><strong>${escapeHtml(formatEstimateValue(g.guess, rv.decimals))} ${escapeHtml(rv.unit || '')}</strong> · Δ ${escapeHtml(formatEstimateValue(g.diff, 2))}</span>
                     </div>
                   `).join('')}
                 </div>
               ` : ''}
             </div>`)
        : `<div class="qz-a-list">
            ${(q.options || []).map((opt, i) => `
              <button type="button" class="qz-opt-btn ${clsFor(i)}" data-quiz-ans="${i}" ${isDisabled ? 'disabled' : ''}>
                <span class="qz-opt-letter">${letters[i]}</span>
                <span>${escapeHtml(opt)}</span>
              </button>
            `).join('')}
          </div>`;

      return `
        ${pillsHtml}
        <div class="pro-card" style="padding:16px;">
          <div class="qz-chip-row">
            <span class="${isEst || qs.isStichfrage ? 'qz-pill-gold qz-pill' : 'qz-pill'}">${escapeHtml(badgeTxt)} · ${escapeHtml(q.category || '')}</span>
            ${qs.phase === 'question'
              ? `<span id="qz-live-timer-txt" style="color:${remSec <= 8 ? '#ef4444' : '#38bdf8'};font-size:0.95rem;">${Math.ceil(remSec)}s</span>`
              : `<span style="color:#4ade80;font-size:0.8rem;">Auflösung</span>`}
          </div>
          ${qs.phase === 'question' ? `<div class="qz-timer-track"><div id="qz-live-timer-fill" class="qz-timer-fill ${remSec <= 8 ? 'is-warn' : ''}" style="width:${(remSec / (Number(qs.durationSec) || 30)) * 100}%;"></div></div>` : '<div style="height:10px;"></div>'}
          <div style="font-size:1.08rem;font-weight:900;line-height:1.35;color:#f8fafc;">${escapeHtml(q.text || '')}</div>
          ${questionBodyHtml}
          <div style="margin-top:12px;font-size:0.78rem;color:#94a3b8;text-align:center;">${statusMsg}</div>
          ${pendingBoxHtml}
          ${appState.quizLocalError ? `<div style="margin-top:8px;font-size:0.76rem;color:#fca5a5;text-align:center;">${escapeHtml(appState.quizLocalError)}</div>` : ''}
          ${rv ? `
            <div class="pro-card" style="margin-top:12px;padding:11px 12px;border-color:rgba(34,197,94,0.4);font-size:0.8rem;color:#cbd5e1;">
              <strong>Info:</strong> ${escapeHtml(rv.note || '')}
            </div>
            ${qs.phase === 'reveal' ? `
              <div id="qz-live-autonext" style="margin-top:10px;text-align:center;font-size:0.82rem;font-weight:800;color:#fbbf24;">
                ${qs.autoPaused ? '⏸ Quiz pausiert — Host setzt gleich fort' : (qs.autoNextAt ? `Nächste Frage automatisch in ${Math.max(0, Math.ceil((Number(qs.autoNextAt) - Date.now()) / 1000))}s…` : '')}
              </div>
            ` : ''}
          ` : ''}
        </div>
      `;
    }

    return `
      ${pillsHtml}
      <div class="pro-card" style="padding:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <div>
            <div style="font-size:0.72rem;font-weight:800;color:#fbbf24;letter-spacing:0.08em;text-transform:uppercase;">Quiz-Wertung</div>
            <h2 style="margin:2px 0 0;font-size:1.1rem;">Rangliste der schlausten Mitglieder</h2>
          </div>
          <span class="qz-pill">${lb.totalQuizzes} Quizze</span>
        </div>
        ${lb.rows.length === 0 ? `
          <div style="text-align:center;color:#94a3b8;font-size:0.84rem;padding:20px 8px;">
            Noch kein Live-Spieltags-Quiz abgeschlossen. Sobald das erste Quiz auf dem Turnier-PC gespeichert wurde, erscheint hier die Rangliste!
          </div>
        ` : `
          <div style="display:grid;grid-template-columns:30px 1fr auto auto auto;gap:10px;padding:0 12px 6px;font-size:0.68rem;font-weight:800;color:#64748b;text-transform:uppercase;">
            <span>#</span><span>Spieler</span><span>Siege</span><span>Quote</span><span>Ø Zeit</span>
          </div>
          ${lb.rows.map((r, idx) => `
            <div class="qz-rank-row ${idx === 0 ? 'is-top' : ''} ${r.playerId === pid ? 'is-me' : ''}">
              <span style="font-weight:900;color:${idx === 0 ? '#fbbf24' : '#94a3b8'};">${idx + 1}.</span>
              <div>
                <strong>${escapeHtml(r.name)}</strong>
                <div style="font-size:0.68rem;color:#94a3b8;">Quiz-Master Lv. ${r.quizMasterLevel} · ${r.correct}/${r.totalRoundsPlayed} richtig</div>
              </div>
              <span style="font-weight:900;color:#fbbf24;">${r.wins}×</span>
              <span style="font-weight:800;color:#2dd4bf;">${r.pct.toFixed(r.pct % 1 === 0 ? 0 : 1)}%</span>
              <span style="font-size:0.78rem;color:#cbd5e1;">${r.avgMs != null ? `${(r.avgMs / 1000).toFixed(1).replace('.', ',')}s` : '—'}</span>
            </div>
          `).join('')}
          <div style="font-size:0.72rem;color:#64748b;margin-top:8px;">Sortierung: 1. Quiz-Spieltags-Siege · 2. Quote richtiger Antworten (inkl. Timeout) · 3. Ø Antwortzeit</div>
        `}
      </div>

      ${lb.recentQuizzes.length > 0 ? `
        <div class="pro-card" style="padding:16px;margin-top:12px;">
          <div style="font-size:0.72rem;font-weight:800;color:#7dd3fc;letter-spacing:0.08em;text-transform:uppercase;margin-bottom:8px;">Letzte Quiz-Spieltage</div>
          ${lb.recentQuizzes.slice(0, 12).map(q => `
            <div class="qz-hist-item">
              <div>
                <strong>${escapeHtml(q.gamedayName || q.date || 'Spieltag')}</strong>
                <div style="font-size:0.72rem;color:#94a3b8;">${escapeHtml(q.date || '')} · ${Number(q.totalParticipants || 0)} Teilnehmer · ${Number(q.totalRounds || 0)} Runden</div>
              </div>
              <span class="qz-pill-gold qz-pill">🏆 ${escapeHtml(q.winnerName || '—')}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  };

  const renderCurrentPage = (opts = {}) => {
    clampCurrentPageToVisible();
    const content = document.getElementById('pwa-content');
    const page = PAGES[appState.currentPageIndex] || PAGES[1];

    if (page.id === 'live') content.innerHTML = renderLivePage();
    else if (page.id === 'stats') content.innerHTML = renderMyStatsPage();
    else if (page.id === 'best') content.innerHTML = renderRecordsPage('best');
    else if (page.id === 'worst') content.innerHTML = renderRecordsPage('worst');
    else if (page.id === 'compare') content.innerHTML = renderComparePage();
    else if (page.id === 'gamedays') content.innerHTML = renderGamedaysPage();
    else if (page.id === 'members') content.innerHTML = renderMembersPage();
    else if (page.id === 'quiz') content.innerHTML = renderQuizPage();

    syncQuizCountdownLoop();

    // Foto-Fallback-Kette für alle Spielerkarten & Thumbnails
    content.querySelectorAll('img[data-candidates]').forEach((imgEl) => {
      const fbId = imgEl.getAttribute('data-fallback-id');
      const fbEl = fbId ? document.getElementById(fbId) : imgEl.nextElementSibling;
      attachPhotoFallbackChain(imgEl, fbEl);
    });

    content.querySelectorAll('.pwa-bracket-zoom-shell, .pwa-heatmap-zoom-shell').forEach((shell) => {
      initPwaPanZoomShell(shell);
    });

    // Gespeicherte Scroll-Position im Mitglieder-Kartenfeed wiederherstellen & live mittracken + 3s-Banner Timer
    if (page.id === 'members' && !appState.selectedMemberId) {
      startMemberHintBannerTimer();
      const feed = document.getElementById('members-fullscreen-feed');
      if (feed) {
        const savedTop = Number(appState.membersFeedScrollTop) || 0;
        let isRestoringScroll = savedTop > 0;
        let scrollReplayTimer = null;
        if (savedTop > 0) {
          feed.style.scrollSnapType = 'none';
          feed.scrollTop = savedTop;
          requestAnimationFrame(() => {
            feed.scrollTop = savedTop;
            feed.style.scrollSnapType = '';
            isRestoringScroll = false;
          });
        }
        feed.addEventListener('scroll', () => {
          if (isRestoringScroll || !feed.isConnected || appState.selectedMemberId != null) return;
          appState.membersFeedScrollTop = feed.scrollTop;
          if (scrollReplayTimer) clearTimeout(scrollReplayTimer);
          scrollReplayTimer = setTimeout(() => {
            if (feed.isConnected && appState.selectedMemberId == null) startMemberHintBannerTimer();
          }, 180);
        }, { passive: true });
      }
    }

    persistViewState(opts.historyMode || 'replace', opts.historyMeta || null);
  };

  const pushThrowsModalHistory = () => {
    try {
      if (typeof history === 'undefined' || typeof history.pushState !== 'function') return;
      if (history.state && history.state.jdgModal === 'throws') return;
      syncCurrentHistoryScroll();
      const snap = buildViewSnapshot();
      history.pushState({ jdgState: snap, jdgModal: 'throws' }, '', window.location.hash || `#${snap.pageId}`);
    } catch (_) {}
  };

  // ==========================================================================
  // MATCH-PFEILE-VERLAUF MODAL (Selbst vs. Gegner)
  // ==========================================================================
  const openMatchThrowsModal = (matchId) => {
    const match = getAllMatches().find(m => String(m.matchId || m.id) === String(matchId));
    if (!match || !Array.isArray(match.players) || match.players.length < 2) return;

    const myId = Number(appState.loggedPlayer?.id);
    let myIdx = match.players.findIndex(p => Number(p.playerId) === myId);
    if (myIdx < 0) myIdx = 0;
    const oppIdx = myIdx === 0 ? 1 : 0;

    const me = match.players[myIdx];
    const opp = match.players[oppIdx];
    const gameday = getAllGamedays().find(g => Number(g.id) === Number(match.gamedayId));

    const modal = document.getElementById('match-throws-modal');
    const titleEl = document.getElementById('throws-modal-title');
    const subEl = document.getElementById('throws-modal-sub');
    const bodyEl = document.getElementById('throws-modal-body');

    titleEl.textContent = `${me.playerName || 'Du'} vs. ${opp.playerName || opp.autodartsName || 'Gegner'} (${me.legsWon || 0}:${opp.legsWon || 0})`;
    subEl.textContent = `${gameday?.name || `Spieltag ${match.gamedayId || ''}`} · ${gameday?.date || ''} · Dein Avg ${Number(me.average || 0).toFixed(2)} vs. ${Number(opp.average || 0).toFixed(2)}`;

    const legs = Array.isArray(match.legs) ? match.legs : [];
    if (legs.length === 0) {
      bodyEl.innerHTML = `
        <div class="throws-leg-box">
          <div style="font-weight:800;color:#e2e8f0;margin-bottom:8px;">Match-Zusammenfassung</div>
          <div class="throws-columns">
            <div>
              <div style="font-size:0.74rem;font-weight:800;color:#81e6d9;margin-bottom:4px;">Meine Stats (${escapeHtml(me.playerName || 'Du')})</div>
              <div class="throw-turn-line"><span>Average</span><span>${Number(me.average || 0).toFixed(2)}</span></div>
              <div class="throw-turn-line"><span>First-9</span><span>${Number(me.first9Average || 0).toFixed(2)}</span></div>
              <div class="throw-turn-line"><span>CO-Quote</span><span>${Number(me.checkoutPercent || 0).toFixed(1)}%</span></div>
              <div class="throw-turn-line"><span>Bestes Leg</span><span>${me.bestLegDarts ? `${me.bestLegDarts} Darts` : '—'}</span></div>
              <div class="throw-turn-line"><span>High Finishes</span><span>${me.highestFinish || 0}</span></div>
            </div>
            <div>
              <div style="font-size:0.74rem;font-weight:800;color:#93c5fd;margin-bottom:4px;">Gegner (${escapeHtml(opp.playerName || opp.autodartsName || 'Gegner')})</div>
              <div class="throw-turn-line"><span>Average</span><span>${Number(opp.average || 0).toFixed(2)}</span></div>
              <div class="throw-turn-line"><span>First-9</span><span>${Number(opp.first9Average || 0).toFixed(2)}</span></div>
              <div class="throw-turn-line"><span>CO-Quote</span><span>${Number(opp.checkoutPercent || 0).toFixed(1)}%</span></div>
              <div class="throw-turn-line"><span>Bestes Leg</span><span>${opp.bestLegDarts ? `${opp.bestLegDarts} Darts` : '—'}</span></div>
              <div class="throw-turn-line"><span>High Finishes</span><span>${opp.highestFinish || 0}</span></div>
            </div>
          </div>
          <p style="font-size:0.76rem;color:#94a3b8;margin:10px 0 0 0;">
            Für ältere Archiv-Spiele liegen keine einzelnen Wurf-Protokolle vor. Bei allen neuen Matches ab jetzt siehst du hier jeden einzelnen geworfenen Dart.
          </p>
        </div>
      `;
    } else {
      const renderTurns = (turns) => {
        if (!turns.length) return '<div style="font-size:0.74rem;color:#64748b;">Keine Aufnahmen</div>';
        return turns.map((t, idx) => {
          const dartsLabel = Array.isArray(t.darts) && t.darts.length
            ? t.darts.join(' · ')
            : `${t.pts} Pkt`;
          const badge = t.bust
            ? '<span style="color:#f87171;">Bust</span>'
            : (t.wm ? '<span style="color:#f6ad55;">🧺 26</span>' : (t.rem === 0 ? '<span style="color:#4ade80;">✓ Check</span>' : `${t.pts}`));
          return `
            <div class="throw-turn-line">
              <span style="color:#cbd5e1;">#${idx + 1}: <strong>${escapeHtml(dartsLabel)}</strong></span>
              <span>${badge} <span style="color:#64748b;">(R${t.rem})</span></span>
            </div>
          `;
        }).join('');
      };

      bodyEl.innerHTML = legs.map((legObj, i) => {
        const turns = Array.isArray(legObj.turns) ? legObj.turns : [];
        const myTurns = turns.filter(t => Number(t.p) === myIdx);
        const oppTurns = turns.filter(t => Number(t.p) === oppIdx);
        const legWinnerText = legObj.winnerIndex === myIdx
          ? `✅ Leg an ${me.playerName || 'dich'}`
          : (legObj.winnerIndex === oppIdx ? `❌ Leg an ${opp.playerName || 'Gegner'}` : '');
        return `
          <div class="throws-leg-box">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <span style="font-weight:800;color:#f6ad55;font-size:0.84rem;">Leg ${legObj.leg || i + 1}</span>
              <span style="font-size:0.74rem;color:#94a3b8;">${escapeHtml(legWinnerText)}</span>
            </div>
            <div class="throws-columns">
              <div>
                <div style="font-size:0.72rem;font-weight:800;color:#81e6d9;margin-bottom:4px;">Meine Pfeile</div>
                ${renderTurns(myTurns)}
              </div>
              <div>
                <div style="font-size:0.72rem;font-weight:800;color:#93c5fd;margin-bottom:4px;">${escapeHtml(opp.playerName || opp.autodartsName || 'Gegner')}</div>
                ${renderTurns(oppTurns)}
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    pushThrowsModalHistory();
    modal.style.display = 'flex';
  };

  // ==========================================================================
  // 2v2 MATCH-PFEILE-VERLAUF MODAL (alle 4 Spieler farblich getrennt)
  // ==========================================================================
  const openDypMatchThrowsModal = (dypKey) => {
    const match = getAllDypMatches().find(m => String(m.key || `${m.gamedayId}:${m.matchId}`) === String(dypKey));
    if (!match) return;

    const myId = Number(appState.loggedPlayer?.id);
    const inA = (match.teamA || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
    const myTeam = inA ? (match.teamA || []) : (match.teamB || []);
    const oppTeam = inA ? (match.teamB || []) : (match.teamA || []);
    const sA = typeof match.scoreA === 'number' ? match.scoreA : (match.winner === 'teamA' ? 1 : 0);
    const sB = typeof match.scoreB === 'number' ? match.scoreB : (match.winner === 'teamB' ? 1 : 0);
    const scoreText = inA ? `${sA}:${sB}` : `${sB}:${sA}`;
    const gameday = getAllGamedays().find(g => Number(g.id) === Number(match.gamedayId));

    // 4 klare Kontrastfarben pro Rolle: Du, Mitspieler, Gegner 1, Gegner 2
    const teamA = match.teamA || [];
    const teamB = match.teamB || [];
    const rawSlots = [
      { role: 'A1', p: teamA[0], isMyTeam: inA },
      { role: 'A2', p: teamA[1], isMyTeam: inA },
      { role: 'B1', p: teamB[0], isMyTeam: !inA },
      { role: 'B2', p: teamB[1], isMyTeam: !inA }
    ].filter(x => x.p);

    const oppPalette = ['#60a5fa', '#f472b6'];
    let oppColorIdx = 0;
    const slotStyleByRole = {};
    const slotStyleByPid = {};

    rawSlots.forEach((s) => {
      const pid = Number(s.p.playerId || s.p.statsPlayerId || 0);
      const isMe = pid && pid === myId;
      let color = '#94a3b8';
      let tag = 'Spieler';
      if (isMe) {
        color = '#2dd4bf';
        tag = 'Du';
      } else if (s.isMyTeam) {
        color = '#f6ad55';
        tag = 'Mitspieler';
      } else {
        color = oppPalette[oppColorIdx++ % oppPalette.length];
        tag = `Gegner ${oppColorIdx}`;
      }
      const stat = (match.playerStats || []).find(ps => ps.role === s.role || (pid && Number(ps.playerId) === pid)) || null;
      const entry = { role: s.role, pid, name: s.p.name || '?', color, tag, stat, isMyTeam: s.isMyTeam };
      slotStyleByRole[s.role] = entry;
      if (pid) slotStyleByPid[String(pid)] = entry;
    });

    const modal = document.getElementById('match-throws-modal');
    const titleEl = document.getElementById('throws-modal-title');
    const subEl = document.getElementById('throws-modal-sub');
    const bodyEl = document.getElementById('throws-modal-body');

    const myTeamNames = myTeam.map(p => p.name).join(' & ');
    const oppTeamNames = oppTeam.map(p => p.name).join(' & ');
    titleEl.textContent = `2v2: ${myTeamNames} vs. ${oppTeamNames} (${scoreText})`;
    subEl.textContent = `${gameday?.name || `Spieltag ${match.gamedayId || ''}`} · Runde ${match.round || 1}`;

    const legendHtml = `
      <div class="dyp-throws-legend">
        ${Object.values(slotStyleByRole).map((sl) => {
          const stM = sl.stat
            ? Math.round(Engine.calcWalkedMeters ? Engine.calcWalkedMeters(sl.stat.visits || Math.ceil((sl.stat.dartsThrown || 0) / 3), true) : 0)
            : 0;
          return `
            <div class="dyp-player-pill" style="color:${sl.color};background:${sl.color}1a;">
              ● ${escapeHtml(sl.name)} <span style="opacity:0.75;font-weight:600;">(${sl.tag}${sl.stat ? ` · Avg ${Number(sl.stat.average || 0).toFixed(1)} · CO ${Number(sl.stat.checkoutPercent || 0).toFixed(0)}%${stM > 0 ? ` · ${stM} m` : ''}` : ''})</span>
            </div>
          `;
        }).join('')}
      </div>
    `;

    const legs = Array.isArray(match.legs) ? match.legs : [];
    if (legs.length === 0) {
      bodyEl.innerHTML = `
        ${legendHtml}
        <div class="throws-leg-box">
          <div style="font-weight:800;color:#e2e8f0;margin-bottom:6px;">Keine einzelnen Wurf-Daten vorhanden</div>
          <p style="font-size:0.78rem;color:#94a3b8;margin:0;">
            Für ältere oder manuell eingetragene 2v2-Spiele liegen noch keine einzelnen Autodarts-Pfeile vor. Bei allen über Autodarts gestarteten 2v2-Matches erscheinen hier alle Aufnahmen farblich je Spieler getrennt.
          </p>
        </div>
      `;
    } else {
      bodyEl.innerHTML = `
        ${legendHtml}
        ${legs.map((legObj, i) => {
          const turns = Array.isArray(legObj.turns) ? legObj.turns : [];
          const indexedTurns = turns.map((t, idx) => ({ t, num: idx + 1 }));
          const isTurnMyTeam = (t) => {
            const sl = slotStyleByRole[t.r] || slotStyleByPid[String(t.pid)];
            if (sl) return Boolean(sl.isMyTeam);
            const roleStr = String(t.r || '').toUpperCase();
            if (roleStr.startsWith('A')) return inA;
            if (roleStr.startsWith('B')) return !inA;
            return false;
          };
          const leftTurns = indexedTurns.filter(item => isTurnMyTeam(item.t));
          const rightTurns = indexedTurns.filter(item => !isTurnMyTeam(item.t));
          const renderTeamTurnsCol = (items) => {
            if (items.length === 0) return '<div style="font-size:0.74rem;color:#64748b;">Keine Aufnahmen</div>';
            return items.map(({ t, num }) => {
              const sl = slotStyleByRole[t.r] || slotStyleByPid[String(t.pid)] || { name: t.name || '?', color: '#94a3b8', tag: '' };
              const dartsLabel = Array.isArray(t.darts) && t.darts.length ? t.darts.join(' · ') : `${t.pts} Pkt`;
              const badge = t.bust
                ? '<span style="color:#f87171;">Bust</span>'
                : (t.wm ? '<span style="color:#f6ad55;">🧺 26</span>' : (t.rem === 0 ? '<span style="color:#4ade80;">✓ Check</span>' : `${t.pts}`));
              return `
                <div class="dyp-turn-row" style="border-left-color:${sl.color};background:${sl.color}12;flex-direction:column;align-items:flex-start;gap:2px;">
                  <div style="display:flex;justify-content:space-between;width:100%;gap:4px;">
                    <span style="font-weight:800;color:${sl.color};">#${num} ${escapeHtml(sl.name)}</span>
                    <span style="white-space:nowrap;">${badge} <span style="color:#64748b;">(R${t.rem})</span></span>
                  </div>
                  <div style="color:#e2e8f0;"><strong>${escapeHtml(dartsLabel)}</strong></div>
                </div>
              `;
            }).join('');
          };
          return `
            <div class="throws-leg-box">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <span style="font-weight:800;color:#f6ad55;font-size:0.84rem;">Leg ${legObj.leg || i + 1}</span>
                <span style="font-size:0.74rem;color:#94a3b8;">${turns.length} Aufnahmen</span>
              </div>
              <div class="throws-columns">
                <div>
                  <div style="font-size:0.72rem;font-weight:800;color:#2dd4bf;margin-bottom:5px;">Team ${escapeHtml(myTeamNames)}</div>
                  ${renderTeamTurnsCol(leftTurns)}
                </div>
                <div>
                  <div style="font-size:0.72rem;font-weight:800;color:#60a5fa;margin-bottom:5px;">Team ${escapeHtml(oppTeamNames)}</div>
                  ${renderTeamTurnsCol(rightTurns)}
                </div>
              </div>
            </div>
          `;
        }).join('')}
      `;
    }

    pushThrowsModalHistory();
    modal.style.display = 'flex';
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
      appState.currentPageIndex = 1;
      appState.selectedGamedayId = null;
      appState.selectedMemberId = null;
      appState.showTrophyHistory = false;
      appState.trophyHistoryPlayerId = null;
      appState.membersFeedScrollTop = 0;
      appState.hasAppliedInitialLiveRoute = false;
      try { localStorage.removeItem(AUTH_STORAGE_KEY); } catch (_) {}
      try { sessionStorage.removeItem(VIEW_STATE_STORAGE_KEY); } catch (_) {}
      try {
        if (window.location.hash && typeof history !== 'undefined' && typeof history.replaceState === 'function') {
          history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        }
      } catch (_) {}
      renderLoginScreen();
    });

    const applyHistorySnapshot = (st) => {
      if (!st || typeof st !== 'object') return false;
      const idx = PAGES.findIndex(p => p.id === st.pageId);
      if (idx >= 0) appState.currentPageIndex = idx;
      clampCurrentPageToVisible();
      if (st.selectedSeasonId != null && appState.seasons.some(s => Number(s.id) === Number(st.selectedSeasonId))) {
        appState.selectedSeasonId = Number(st.selectedSeasonId);
      }
      appState.selectedGamedayId = st.selectedGamedayId != null ? Number(st.selectedGamedayId) : null;
      appState.selectedMemberId = st.selectedMemberId != null ? Number(st.selectedMemberId) : null;
      appState.showTrophyHistory = Boolean(st.showTrophyHistory);
      appState.trophyHistoryPlayerId = st.trophyHistoryPlayerId != null ? Number(st.trophyHistoryPlayerId) : null;
      appState.membersFeedScrollTop = Number(st.membersFeedScrollTop) || 0;
      if (typeof st.comparePlayerIndex === 'number' && Number.isFinite(st.comparePlayerIndex)) {
        appState.comparePlayerIndex = st.comparePlayerIndex;
      }
      if (typeof st.statsYearFilter === 'string' && st.statsYearFilter) {
        appState.statsYearFilter = st.statsYearFilter;
      }
      if (typeof st.statsChartGamedayFilter === 'string' && st.statsChartGamedayFilter) {
        appState.statsChartGamedayFilter = st.statsChartGamedayFilter;
      }
      if (typeof st.statsMatchesGamedayFilter === 'string' && st.statsMatchesGamedayFilter) {
        appState.statsMatchesGamedayFilter = st.statsMatchesGamedayFilter;
      }
      if (typeof st.statsDypMatchesGamedayFilter === 'string' && st.statsDypMatchesGamedayFilter) {
        appState.statsDypMatchesGamedayFilter = st.statsDypMatchesGamedayFilter;
      }
      if (st.liveStatsSortBy === 'average' || st.liveStatsSortBy === 'checkoutPercent') {
        appState.liveStatsSortBy = st.liveStatsSortBy;
      }
      if (st.boardModeFilter === 'all' || st.boardModeFilter === '1v1' || st.boardModeFilter === '2v2') {
        appState.boardModeFilter = st.boardModeFilter;
      }
      if (st.heatmapScopeFilter === 'all' || st.heatmapScopeFilter === 'gameday') {
        appState.heatmapScopeFilter = st.heatmapScopeFilter;
      }
      if (st.heatmapGamedayFilter != null && st.heatmapGamedayFilter !== '') {
        appState.heatmapGamedayFilter = Number(st.heatmapGamedayFilter);
      }

      renderHeaderAndBanner();
      renderCurrentPage({ historyMode: 'none' });

      const activePage = PAGES[appState.currentPageIndex] || PAGES[1];
      const isMembersFeed = activePage.id === 'members' && appState.selectedMemberId == null;
      if (!isMembersFeed && typeof st.windowScrollY === 'number') {
        const targetY = Math.max(0, Number(st.windowScrollY) || 0);
        window.scrollTo({ top: targetY, behavior: 'instant' });
        requestAnimationFrame(() => window.scrollTo({ top: targetY, behavior: 'instant' }));
      }
      return true;
    };

    window.addEventListener('popstate', (e) => {
      ['live-alarm-modal', 'champion-alarm-modal', 'match-throws-modal', 'members-search-modal'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
      });
      const champLayer = document.getElementById('champion-particles-layer');
      if (champLayer) champLayer.innerHTML = '';
      if (!appState.loggedPlayer) return;

      if (e.state && e.state.jdgState) {
        applyHistorySnapshot(e.state.jdgState);
        return;
      }

      const hashId = String(window.location.hash || '').replace(/^#/, '').trim();
      const idx = (hashId && getVisiblePages().some(p => p.id === hashId)) ? PAGES.findIndex(p => p.id === hashId) : -1;
      if (idx >= 0) {
        appState.currentPageIndex = idx;
        appState.selectedGamedayId = null;
        appState.selectedMemberId = null;
        appState.showTrophyHistory = false;
        appState.trophyHistoryPlayerId = null;
        renderHeaderAndBanner();
        renderCurrentPage({ historyMode: 'none' });
      }
    });

    window.addEventListener('hashchange', () => {
      if (!appState.loggedPlayer) return;
      if (typeof history !== 'undefined' && history.state && history.state.jdgState) return;
      const hashId = String(window.location.hash || '').replace(/^#/, '').trim();
      const idx = (hashId && getVisiblePages().some(p => p.id === hashId)) ? PAGES.findIndex(p => p.id === hashId) : -1;
      if (idx >= 0 && idx !== appState.currentPageIndex) {
        appState.currentPageIndex = idx;
        appState.selectedGamedayId = null;
        appState.selectedMemberId = null;
        appState.showTrophyHistory = false;
        appState.trophyHistoryPlayerId = null;
        appState.membersFeedScrollTop = 0;
        renderHeaderAndBanner();
        renderCurrentPage({ historyMode: 'none' });
      }
    });

    const navigateToWithHistory = (mutateFn, historyMeta = null) => {
      syncCurrentHistoryScroll();
      mutateFn();
      renderHeaderAndBanner();
      renderCurrentPage({ historyMode: 'push', historyMeta });
      window.scrollTo({ top: 0, behavior: 'instant' });
    };

    const navigateBy = (delta) => {
      navigateToWithHistory(() => {
        appState.selectedGamedayId = null;
        appState.selectedMemberId = null;
        appState.showTrophyHistory = false;
        appState.trophyHistoryPlayerId = null;
        appState.membersFeedScrollTop = 0;
        const visible = getVisiblePages();
        const curPage = PAGES[appState.currentPageIndex] || visible[0];
        const curVisIdx = Math.max(0, visible.findIndex(p => p.id === curPage.id));
        const nextPage = visible[(curVisIdx + delta + visible.length) % visible.length] || visible[0];
        const nextRealIdx = PAGES.findIndex(p => p.id === nextPage.id);
        appState.currentPageIndex = nextRealIdx >= 0 ? nextRealIdx : 1;
      });
    };

    document.getElementById('btn-nav-prev').addEventListener('click', () => navigateBy(-1));
    document.getElementById('btn-nav-next').addEventListener('click', () => navigateBy(1));

    // Horizontales Wischen (Links/Rechts-Swipe) zum Blättern durch die Hauptseiten
    let swipeStart = null;
    const mainAppEl = document.getElementById('main-app');
    if (mainAppEl) {
      mainAppEl.addEventListener('touchstart', (e) => {
        if (!appState.loggedPlayer || !e.touches || e.touches.length !== 1) {
          swipeStart = null;
          return;
        }
        const hasOpenModal = ['live-alarm-modal', 'champion-alarm-modal', 'match-throws-modal', 'members-search-modal'].some((id) => {
          const el = document.getElementById(id);
          return el && el.style.display !== 'none';
        });
        if (hasOpenModal) {
          swipeStart = null;
          return;
        }
        if (e.target.closest('select, input, textarea')) {
          swipeStart = null;
          return;
        }
        if (e.target.closest('.pwa-bracket-viewport')) {
          swipeStart = null;
          return;
        }
        const hScrollEl = e.target.closest('.table-scroll, .avg-chart-scroll, .pwa-bracket-rounds');
        if (hScrollEl && hScrollEl.scrollWidth > hScrollEl.clientWidth + 4) {
          swipeStart = null;
          return;
        }
        const t = e.touches[0];
        swipeStart = { x: t.clientX, y: t.clientY, time: Date.now() };
      }, { passive: true });

      mainAppEl.addEventListener('touchmove', (e) => {
        if (e.touches && e.touches.length > 1) swipeStart = null;
      }, { passive: true });

      mainAppEl.addEventListener('touchcancel', () => {
        swipeStart = null;
      }, { passive: true });

      mainAppEl.addEventListener('touchend', (e) => {
        if (!swipeStart || !appState.loggedPlayer || !e.changedTouches || e.changedTouches.length !== 1) {
          swipeStart = null;
          return;
        }
        const t = e.changedTouches[0];
        const dx = t.clientX - swipeStart.x;
        const dy = t.clientY - swipeStart.y;
        const dt = Date.now() - swipeStart.time;
        swipeStart = null;

        if (dt <= 750 && Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          navigateBy(dx < 0 ? 1 : -1);
        }
      }, { passive: true });
    }

    document.getElementById('header-dots').addEventListener('click', (e) => {
      const dot = e.target.closest('[data-pidx]');
      if (!dot) return;
      const targetIdx = Number(dot.getAttribute('data-pidx')) || 0;
      if (targetIdx === appState.currentPageIndex && appState.selectedGamedayId == null && appState.selectedMemberId == null) {
        return;
      }
      navigateToWithHistory(() => {
        appState.selectedGamedayId = null;
        appState.selectedMemberId = null;
        appState.showTrophyHistory = false;
        appState.trophyHistoryPlayerId = null;
        appState.membersFeedScrollTop = 0;
        appState.currentPageIndex = targetIdx;
      });
    });

    document.getElementById('sticky-live-banner').addEventListener('click', (e) => {
      const targetPage = e.currentTarget?.dataset?.targetPage || 'live';
      const targetIdx = PAGES.findIndex(p => p.id === targetPage);
      navigateToWithHistory(() => {
        appState.selectedGamedayId = null;
        appState.selectedMemberId = null;
        appState.showTrophyHistory = false;
        appState.trophyHistoryPlayerId = null;
        appState.membersFeedScrollTop = 0;
        appState.currentPageIndex = targetIdx >= 0 ? targetIdx : 0;
        if (targetPage === 'quiz') appState.quizActiveTab = 'live';
      });
    });

    document.getElementById('btn-close-alarm').addEventListener('click', () => {
      document.getElementById('live-alarm-modal').style.display = 'none';
    });

    const btnCloseChamp = document.getElementById('btn-close-champion-alarm');
    if (btnCloseChamp) {
      btnCloseChamp.addEventListener('click', closeChampionAlarmModal);
    }
    const btnXChamp = document.getElementById('btn-x-champion-alarm');
    if (btnXChamp) {
      btnXChamp.addEventListener('click', closeChampionAlarmModal);
    }
    const champOverlay = document.getElementById('champion-alarm-modal');
    if (champOverlay) {
      champOverlay.addEventListener('click', (e) => {
        if (e.target === champOverlay) closeChampionAlarmModal();
      });
    }

    const btnCloseAwardUnlock = document.getElementById('btn-close-award-unlock');
    if (btnCloseAwardUnlock) {
      btnCloseAwardUnlock.addEventListener('click', closeAwardUnlockModal);
    }
    const btnAwardPrev = document.getElementById('btn-award-unlock-prev');
    if (btnAwardPrev) {
      btnAwardPrev.addEventListener('click', () => {
        appState.awardUnlockIndex = (Number(appState.awardUnlockIndex) || 0) - 1;
        renderAwardUnlockSlide();
      });
    }
    const btnAwardNext = document.getElementById('btn-award-unlock-next');
    if (btnAwardNext) {
      btnAwardNext.addEventListener('click', () => {
        appState.awardUnlockIndex = (Number(appState.awardUnlockIndex) || 0) + 1;
        renderAwardUnlockSlide();
      });
    }

    const btnPlaySiren = document.getElementById('btn-play-champion-siren');
    if (btnPlaySiren) {
      btnPlaySiren.addEventListener('click', () => playSirenSound());
    }

    const throwsModal = document.getElementById('match-throws-modal');
    const btnCloseThrows = document.getElementById('btn-close-throws-modal');
    const closeThrowsModalClean = () => {
      if (typeof history !== 'undefined' && history.state && history.state.jdgModal === 'throws') {
        history.back();
        return;
      }
      if (throwsModal) throwsModal.style.display = 'none';
    };
    if (btnCloseThrows && throwsModal) {
      btnCloseThrows.addEventListener('click', closeThrowsModalClean);
      throwsModal.addEventListener('click', (e) => {
        if (e.target === throwsModal) closeThrowsModalClean();
      });
    }

    const lightboxModal = document.getElementById('image-lightbox-modal');
    const lightboxImg = document.getElementById('lightbox-img');
    const lightboxTitle = document.getElementById('lightbox-title');
    let lightboxScalePct = 100;
    const applyLightboxScale = () => {
      if (!lightboxImg) return;
      lightboxImg.style.width = `${lightboxScalePct}%`;
      const resetBtn = document.getElementById('btn-lightbox-zoom-reset');
      if (resetBtn) resetBtn.textContent = `${lightboxScalePct}%`;
    };
    const closeLightboxModal = () => {
      if (lightboxModal) lightboxModal.style.display = 'none';
    };
    if (lightboxModal) {
      document.getElementById('btn-close-lightbox')?.addEventListener('click', closeLightboxModal);
      document.getElementById('btn-lightbox-zoom-in')?.addEventListener('click', () => {
        lightboxScalePct = Math.min(350, lightboxScalePct + 40);
        applyLightboxScale();
      });
      document.getElementById('btn-lightbox-zoom-out')?.addEventListener('click', () => {
        lightboxScalePct = Math.max(100, lightboxScalePct - 40);
        applyLightboxScale();
      });
      document.getElementById('btn-lightbox-zoom-reset')?.addEventListener('click', () => {
        lightboxScalePct = 100;
        applyLightboxScale();
      });
      lightboxModal.addEventListener('click', (e) => {
        if (e.target === lightboxModal) closeLightboxModal();
      });
    }

    const btnMembersSearch = document.getElementById('btn-members-search');
    if (btnMembersSearch) {
      btnMembersSearch.addEventListener('click', () => openMembersSearchModal('members'));
    }

    const membersSearchModal = document.getElementById('members-search-modal');
    const membersSearchInput = document.getElementById('members-search-input');
    const btnCloseMembersSearch = document.getElementById('btn-close-members-search');
    if (membersSearchModal) {
      if (btnCloseMembersSearch) {
        btnCloseMembersSearch.addEventListener('click', () => {
          membersSearchModal.style.display = 'none';
        });
      }
      membersSearchModal.addEventListener('click', (e) => {
        if (e.target === membersSearchModal) {
          membersSearchModal.style.display = 'none';
          return;
        }
        const jumpBtn = e.target.closest('[data-jump-member-id]');
        if (jumpBtn) {
          const targetId = Number(jumpBtn.getAttribute('data-jump-member-id'));
          membersSearchModal.style.display = 'none';
          if (appState.searchModalMode === 'compare') {
            const { others } = getCompareOthersList();
            const foundIdx = others.findIndex(o => Number(o.playerId) === targetId);
            if (foundIdx >= 0) {
              appState.comparePlayerIndex = foundIdx;
              renderCurrentPage();
            }
            return;
          }
          const feed = document.getElementById('members-fullscreen-feed');
          const targetSlide = feed?.querySelector(`.member-card-slide[data-member-id="${targetId}"]`);
          if (feed && targetSlide) {
            const topPos = targetSlide.offsetTop;
            appState.membersFeedScrollTop = topPos;
            feed.style.scrollSnapType = 'none';
            feed.scrollTop = topPos;
            requestAnimationFrame(() => {
              feed.scrollTop = topPos;
              feed.style.scrollSnapType = '';
              startMemberHintBannerTimer();
            });
            persistViewState('replace');
          }
        }
      });
    }
    if (membersSearchInput) {
      membersSearchInput.addEventListener('input', (e) => {
        renderMembersSearchList(e.target.value || '');
      });
    }

    const content = document.getElementById('pwa-content');
    content.addEventListener('click', (e) => {
      const statsTabBtn = e.target.closest('[data-stats-tab]');
      if (statsTabBtn) {
        appState.statsActiveTab = statsTabBtn.getAttribute('data-stats-tab') || 'form';
        renderCurrentPage();
        return;
      }

      const toggleMatchesBtn = e.target.closest('[data-toggle-matches]');
      if (toggleMatchesBtn) {
        const which = toggleMatchesBtn.getAttribute('data-toggle-matches');
        if (which === '1v1') appState.stats1v1ListOpen = !appState.stats1v1ListOpen;
        else if (which === '2v2') appState.stats2v2ListOpen = !appState.stats2v2ListOpen;
        renderCurrentPage();
        return;
      }

      const statsModeBtn = e.target.closest('[data-stats-mode]');
      if (statsModeBtn) {
        const nextMode = statsModeBtn.getAttribute('data-stats-mode') || 'all';
        appState.statsModeFilter = nextMode;
        appState.boardModeFilter = nextMode;
        renderCurrentPage();
        return;
      }

      if (e.target.closest('#btn-open-compare-list')) {
        openMembersSearchModal('compare');
        return;
      }

      const sortBtn = e.target.closest('[data-live-sort]');
      if (sortBtn) {
        appState.liveStatsSortBy = sortBtn.getAttribute('data-live-sort') || 'average';
        renderCurrentPage();
        return;
      }

      const boardModeBtn = e.target.closest('[data-board-mode]');
      if (boardModeBtn) {
        const nextMode = boardModeBtn.getAttribute('data-board-mode') || 'all';
        appState.boardModeFilter = nextMode;
        appState.statsModeFilter = nextMode;
        renderCurrentPage();
        return;
      }

      const heatmapScopeBtn = e.target.closest('[data-heatmap-scope]');
      if (heatmapScopeBtn) {
        appState.heatmapScopeFilter = heatmapScopeBtn.getAttribute('data-heatmap-scope') || 'all';
        renderCurrentPage();
        return;
      }

      const matchDetailTrigger = e.target.closest('[data-match-detail-id]');
      if (matchDetailTrigger) {
        openMatchThrowsModal(matchDetailTrigger.getAttribute('data-match-detail-id'));
        return;
      }

      const dypDetailTrigger = e.target.closest('[data-dyp-detail-id]');
      if (dypDetailTrigger) {
        openDypMatchThrowsModal(dypDetailTrigger.getAttribute('data-dyp-detail-id'));
        return;
      }

      const lightboxTrigger = e.target.closest('[data-lightbox-src]');
      if (lightboxTrigger && lightboxModal && lightboxImg) {
        lightboxScalePct = 100;
        lightboxImg.src = lightboxTrigger.getAttribute('data-lightbox-src') || '';
        if (lightboxTitle) {
          lightboxTitle.textContent = lightboxTrigger.getAttribute('data-lightbox-title') || 'Turnier-Bild';
        }
        applyLightboxScale();
        lightboxModal.style.display = 'flex';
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
        const gdId = Number(gdTile.getAttribute('data-gameday-id'));
        navigateToWithHistory(() => {
          appState.selectedGamedayId = gdId;
        }, { jdgBackTarget: 'gamedays_grid' });
        return;
      }

      if (e.target.closest('#btn-back-to-gamedays')) {
        if (typeof history !== 'undefined' && history.state?.jdgBackTarget === 'gamedays_grid') {
          history.back();
          return;
        }
        navigateToWithHistory(() => {
          appState.selectedGamedayId = null;
        });
        return;
      }

      const quizTabBtn = e.target.closest('[data-quiz-tab]');
      if (quizTabBtn) {
        if (quizTabBtn.disabled) return;
        appState.quizActiveTab = quizTabBtn.getAttribute('data-quiz-tab') === 'live' ? 'live' : 'rank';
        renderCurrentPage();
        return;
      }

      const quizAnsBtn = e.target.closest('[data-quiz-ans]');
      if (quizAnsBtn) {
        if (quizAnsBtn.disabled) return;
        const ansIdx = Number(quizAnsBtn.getAttribute('data-quiz-ans'));
        if (Number.isFinite(ansIdx) && ansIdx >= 0) {
          submitQuizAnswer(ansIdx);
        }
        return;
      }

      const quizEstSubmit = e.target.closest('[data-quiz-est-submit]');
      if (quizEstSubmit) {
        if (quizEstSubmit.disabled) return;
        e.preventDefault();
        const inp = document.getElementById('qz-est-input');
        submitQuizEstimate(inp ? inp.value : appState.quizEstimateDraft);
        return;
      }

      const openTrophyHistoryBtn = e.target.closest('#btn-open-trophy-history');
      if (openTrophyHistoryBtn) {
        const pid = Number(openTrophyHistoryBtn.getAttribute('data-trophy-player-id') || appState.selectedMemberId || appState.loggedPlayer?.id);
        navigateToWithHistory(() => {
          appState.showTrophyHistory = true;
          appState.trophyHistoryPlayerId = pid;
        }, { jdgBackTarget: 'trophy_source' });
        return;
      }

      if (e.target.closest('#btn-back-from-trophy-history')) {
        if (typeof history !== 'undefined' && history.state?.jdgBackTarget === 'trophy_source') {
          history.back();
          return;
        }
        navigateToWithHistory(() => {
          appState.showTrophyHistory = false;
          appState.trophyHistoryPlayerId = null;
        });
        return;
      }

      const railScrollBtn = e.target.closest('[data-rail-scroll]');
      if (railScrollBtn) {
        e.stopPropagation();
        const wrap = railScrollBtn.closest('.member-rail-wrap');
        const listEl = wrap?.querySelector('.member-rail-list');
        if (listEl) {
          const dir = railScrollBtn.getAttribute('data-rail-scroll') === 'up' ? -1 : 1;
          const step = Math.max(96, Math.round((listEl.clientHeight || 200) * 0.65));
          const maxTop = Math.max(0, listEl.scrollHeight - listEl.clientHeight);
          listEl.scrollTop = Math.max(0, Math.min(maxTop, listEl.scrollTop + dir * step));
        }
        return;
      }

      if (e.target.closest('.member-rail-wrap')) {
        return;
      }

      const memberSlide = e.target.closest('[data-member-id]');
      if (memberSlide) {
        const memberId = Number(memberSlide.getAttribute('data-member-id'));
        navigateToWithHistory(() => {
          appState.selectedMemberId = memberId;
        }, { jdgBackTarget: 'members_feed' });
        return;
      }

      if (e.target.closest('#btn-back-to-members')) {
        if (typeof history !== 'undefined' && history.state?.jdgBackTarget === 'members_feed') {
          history.back();
          return;
        }
        navigateToWithHistory(() => {
          appState.selectedMemberId = null;
        });
      }
    });

    content.addEventListener('change', (e) => {
      if (e.target.id === 'compare-player-select') {
        appState.comparePlayerIndex = Number(e.target.value) || 0;
        renderCurrentPage();
      } else if (e.target.id === 'stats-window-select') {
        appState.statsWindowFilter = e.target.value || 'last25';
        renderCurrentPage();
      } else if (e.target.id === 'gamedays-season-select') {
        appState.selectedSeasonId = Number(e.target.value);
        appState.selectedGamedayId = null;
        renderCurrentPage();
      } else if (e.target.id === 'stats-year-filter-select') {
        appState.statsYearFilter = e.target.value || 'all';
        appState.statsChartGamedayFilter = 'all';
        appState.statsMatchesGamedayFilter = 'all';
        appState.statsDypMatchesGamedayFilter = 'all';
        appState.heatmapGamedayFilter = null;
        renderCurrentPage();
      } else if (e.target.id === 'stats-chart-gameday-select') {
        appState.statsChartGamedayFilter = e.target.value;
        renderCurrentPage();
      } else if (e.target.id === 'stats-matches-gameday-select') {
        appState.statsMatchesGamedayFilter = e.target.value;
        renderCurrentPage();
      } else if (e.target.id === 'stats-dyp-matches-gameday-select') {
        appState.statsDypMatchesGamedayFilter = e.target.value;
        renderCurrentPage();
      } else if (e.target.id === 'heatmap-year-select') {
        appState.heatmapYearFilter = e.target.value || 'all';
        appState.heatmapGamedayFilter = null;
        renderCurrentPage();
      } else if (e.target.id === 'heatmap-gameday-select') {
        appState.heatmapGamedayFilter = Number(e.target.value) || null;
        renderCurrentPage();
      }
    });

    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'qz-est-input') {
        appState.quizEstimateDraft = e.target.value || '';
      }
    });

    document.addEventListener('submit', (e) => {
      if (e.target && e.target.id === 'qz-est-form') {
        e.preventDefault();
        const inp = document.getElementById('qz-est-input');
        submitQuizEstimate(inp ? inp.value : appState.quizEstimateDraft);
      }
    });
  };

  // ==========================================================================
  // STARTUP
  // ==========================================================================
  const hideSplashScreen = () => {
    const splash = document.getElementById('pwa-splash-screen');
    if (splash) {
      splash.classList.add('is-hidden');
      setTimeout(() => {
        if (splash.parentNode) splash.style.display = 'none';
      }, 380);
    }
  };

  const boot = async () => {
    const splashStart = Date.now();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    bindEvents();
    await initData();
    renderLoginScreen();
    if (appState.loggedPlayer) {
      renderHeaderAndBanner();
      renderCurrentPage();
      checkNewlyUnlockedAwards();
    }
    connectFirebaseLive();
    connectFirebaseQuiz();

    const elapsed = Date.now() - splashStart;
    const minSplashMs = 550;
    const waitMs = Math.max(0, minSplashMs - elapsed);
    setTimeout(hideSplashScreen, waitMs);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
