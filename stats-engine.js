/**
 * JDG Dartgarage PWA — Stats, Kilometer, Platzierungen 1–8,
 * Waschmaschinen-Counter (26er), Leberhaken-Counter (Doppel 1) & PIN-Hash Engine.
 */
(function () {
  'use strict';

  const OCHE_ROUND_TRIP_METERS = 4.74; // 2 * 2.37 m (Hin- und Rückweg Scheibe <-> Oche)

  const sha256Hex = (asciiInput) => {
    const rightRotate = (val, amount) => (val >>> amount) | (val << (32 - amount));
    const utf8 = unescape(encodeURIComponent(String(asciiInput || '')));
    const maxWord = 0x100000000;
    const words = [];
    const bitLen = utf8.length * 8;
    const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    for (let i = 0; i < utf8.length; i++) {
      words[i >> 2] = (words[i >> 2] || 0) | ((utf8.charCodeAt(i) & 0xff) << ((3 - (i % 4)) * 8));
    }
    words[utf8.length >> 2] = (words[utf8.length >> 2] || 0) | (0x80 << ((3 - (utf8.length % 4)) * 8));
    const paddedLen = (((utf8.length + 8) >> 6) + 1) * 16;
    while (words.length < paddedLen - 2) words.push(0);
    words[paddedLen - 2] = Math.floor(bitLen / maxWord);
    words[paddedLen - 1] = bitLen & 0xffffffff;

    for (let j = 0; j < words.length; j += 16) {
      const w = words.slice(j, j + 16);
      for (let i = 16; i < 64; i++) {
        const s0 = rightRotate(w[i - 15], 7) ^ rightRotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rightRotate(w[i - 2], 17) ^ rightRotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
        const ch = (e & f) ^ ((~e) & g);
        const temp1 = (hh + S1 + ch + k[i] + (w[i] | 0)) | 0;
        const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) | 0;
        hh = g; g = f; f = e; e = (d + temp1) | 0; d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
      h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    }
    return h.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  };

  const verifyPlayerPin = (player, enteredPin) => {
    if (!player) return false;
    if (!player.pinHash) return true;
    const computed = sha256Hex(`${Number(player.id)}:${String(enteredPin || '').trim()}`);
    return computed === player.pinHash;
  };

  const calcWalkedMeters = (dartsOrVisits, isVisits = false) => {
    const val = Math.max(0, Number(dartsOrVisits || 0));
    const visits = isVisits ? val : Math.ceil(val / 3);
    return Math.round(visits * OCHE_ROUND_TRIP_METERS * 100) / 100;
  };

  const calcWalkedKm = (dartsThrown) => {
    return Math.round((calcWalkedMeters(dartsThrown, false) / 1000) * 100) / 100;
  };

  const createEmptyPlayerStats = (player) => ({
    playerId: Number(player.id),
    name: player.name,
    matchesPlayed: 0,
    wins: 0,
    losses: 0,
    winRate: 0,
    legsWon: 0,
    legsLost: 0,
    legDiff: 0,
    totalDarts: 0,
    oneVoneDarts: 0,
    dypDarts: 0,
    walkedDarts: 0,
    walkVisits: 0,
    totalScore: 0,
    avgDarts: 0,
    avgScore: 0,
    first9Weighted: 0,
    first9Darts: 0,
    average: 0,
    first9Average: 0,
    checkoutsHit: 0,
    checkoutsAttempts: 0,
    checkoutPercent: 0,
    highestFinish: 0,
    bestLegDarts: null,
    worstLegDarts: null,
    count180: 0,
    count140: 0,
    count100: 0,
    count60: 0,
    count26: 0,        // Waschmaschinen-Counter
    leberhaken: 0,     // Leberhaken-Counter (max 1 pro Match auf Doppel 1)
    walkedMeters: 0,
    walkedKm: 0,
    grandChampionTitles: 0,
    placements: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, 8: 0 }
  });

  const deriveGamedayStandings = (gameday, gamedayMatches, bracketEntry, playersById) => {
    const champId = (gameday && !gameday.isEmptySlot && Number(gameday.championPlayerId) > 0)
      ? Number(gameday.championPlayerId)
      : null;
    const champName = champId
      ? (gameday.championName || playersById?.get?.(champId)?.name || `Spieler ${champId}`)
      : null;

    const applyChampPromotion = (list) => {
      if (!champId) return list;
      const idx = list.findIndex(s => Number(s.playerId) === champId);
      let reordered = [];
      if (idx >= 0) {
        reordered = [list[idx], ...list.filter((_, i) => i !== idx)];
      } else {
        reordered = [{ rank: 1, playerId: champId, name: champName }, ...list];
      }
      return reordered.map((row, i) => ({ ...row, rank: i + 1 }));
    };

    // 1. Exakte Platzierungen aus gespeichertem K.O.-Turnierbaum falls vollstaendig vorhanden (>= 2 Plaetze)
    if (bracketEntry?.standings && Array.isArray(bracketEntry.standings) && bracketEntry.standings.length >= 2) {
      const baseList = bracketEntry.standings.map(s => ({
        rank: Number(s.rank),
        playerId: Number(s.playerId || 0) || null,
        name: s.name || playersById.get(Number(s.playerId))?.name || '?'
      }));
      return applyChampPromotion(baseList);
    }

    // 2. Fallback für Altdaten ohne gespeicherten Baum: Ranking anhand Siegen, Leg-Diff, Average
    const temp = new Map();
    (gamedayMatches || []).forEach((m) => {
      (m.players || []).forEach((p) => {
        const pid = Number(p.playerId);
        if (!pid) return;
        const row = temp.get(pid) || {
          playerId: pid,
          name: p.playerName || playersById.get(pid)?.name || `Spieler ${pid}`,
          wins: 0,
          legsWon: 0,
          legsLost: 0,
          totalScore: 0,
          totalDarts: 0
        };
        if (Number(m.winnerPlayerId) === pid || Number(p.legsWon) > Number(p.legsLost)) {
          row.wins += 1;
        }
        row.legsWon += Number(p.legsWon || 0);
        row.legsLost += Number(p.legsLost || 0);
        row.totalScore += Number(p.score || 0);
        row.totalDarts += Number(p.dartsThrown || 0);
        temp.set(pid, row);
      });
    });

    const sorted = Array.from(temp.values()).sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      const diffB = b.legsWon - b.legsLost;
      const diffA = a.legsWon - a.legsLost;
      if (diffB !== diffA) return diffB - diffA;
      const avgB = b.totalDarts > 0 ? b.totalScore * 3 / b.totalDarts : 0;
      const avgA = a.totalDarts > 0 ? a.totalScore * 3 / a.totalDarts : 0;
      return avgB - avgA;
    });

    const baseStandings = sorted.map((r, idx) => ({
      rank: idx + 1,
      playerId: r.playerId,
      name: r.name
    }));
    if (baseStandings.length === 0 && bracketEntry?.standings?.length === 1 && !champId) {
      const s = bracketEntry.standings[0];
      return [{ rank: 1, playerId: Number(s.playerId || 0) || null, name: s.name || '?' }];
    }
    return applyChampPromotion(baseStandings);
  };

  const aggregatePlayers = ({
    players = [],
    matches = [],
    gamedays = [],
    bracketsByGameday = {},
    filterGamedayId = null,
    dypMatches = [],
    modeFilter = null
  }) => {
    const hasExplicitMode = modeFilter === 'all' || modeFilter === '1v1' || modeFilter === '2v2';
    const include1v1 = !hasExplicitMode || modeFilter === 'all' || modeFilter === '1v1';
    const include2v2Stats = hasExplicitMode && (modeFilter === 'all' || modeFilter === '2v2');
    const include2v2Walk = !hasExplicitMode || modeFilter === 'all' || modeFilter === '2v2';
    const playersById = new Map();
    const map = new Map();

    players.forEach((p) => {
      const pid = Number(p.id);
      playersById.set(pid, p);
      map.set(pid, createEmptyPlayerStats(p));
    });

    const filteredMatches = (include1v1 ? (filterGamedayId
      ? matches.filter(m => Number(m.gamedayId) === Number(filterGamedayId))
      : matches) : []);

    filteredMatches.forEach((m) => {
      (m.players || []).forEach((ps, pIdx) => {
        const pid = Number(ps.playerId);
        if (!pid) return;
        if (!map.has(pid)) {
          const fallbackP = { id: pid, name: ps.playerName || `Spieler ${pid}` };
          playersById.set(pid, fallbackP);
          map.set(pid, createEmptyPlayerStats(fallbackP));
        }
        const agg = map.get(pid);
        const mCount = Number(ps.matchesPlayedCount || (m.isArchiveAggregate ? (Number(ps.legsWon || 0) + Number(ps.legsLost || 0)) : 1));
        agg.matchesPlayed += mCount;
        const won = Number(m.winnerPlayerId) === pid || Number(ps.legsWon) > Number(ps.legsLost);
        if (m.isArchiveAggregate) {
          agg.wins += Number(ps.legsWon || 0);
          agg.losses += Number(ps.legsLost || 0);
        } else {
          if (won) agg.wins += 1;
          else agg.losses += 1;
        }

        agg.legsWon += Number(ps.legsWon || 0);
        agg.legsLost += Number(ps.legsLost || 0);

        const darts = Number(ps.dartsThrown || 0);
        const sc = Number(ps.score || 0) || (darts > 0 && ps.average ? Math.round(Number(ps.average) * darts / 3) : 0);
        agg.totalDarts += darts;
        agg.oneVoneDarts += darts;
        let walkVisitsForMatch = 0;
        if (!m.isArchiveAggregate && Array.isArray(m.legs) && m.legs.length > 0) {
          m.legs.forEach((legObj) => {
            (legObj?.turns || []).forEach((t) => {
              if (Number(t?.p) === pIdx) walkVisitsForMatch += 1;
            });
          });
        }
        if (walkVisitsForMatch <= 0 && darts > 0) {
          walkVisitsForMatch = Math.ceil(darts / 3);
        }
        agg.walkVisits += walkVisitsForMatch;
        agg.totalScore += sc;
        if (sc > 0 && darts > 0) {
          agg.avgDarts += darts;
          agg.avgScore += sc;
        }

        if (ps.first9Average && darts > 0) {
          agg.first9Weighted += Number(ps.first9Average) * darts;
          agg.first9Darts += darts;
        }
        agg.checkoutsHit += Number(ps.checkoutsHit || 0);
        agg.checkoutsAttempts += Number(ps.checkoutsAttempts || 0);
        agg.highestFinish = Math.max(agg.highestFinish, Number(ps.highestFinish || 0));

        if (ps.bestLegDarts && Number(ps.bestLegDarts) > 0) {
          const bl = Number(ps.bestLegDarts);
          if (agg.bestLegDarts === null || bl < agg.bestLegDarts) agg.bestLegDarts = bl;
          if (agg.worstLegDarts === null || bl > agg.worstLegDarts) agg.worstLegDarts = bl;
        }

        agg.count180 += Number(ps.count180 || 0);
        agg.count140 += Number(ps.count140 || 0);
        agg.count100 += Number(ps.count100 || 0);
        agg.count60 += Number(ps.count60 || 0);
        agg.count26 += Number(ps.count26 || 0);
        agg.leberhaken += Math.min(1, Number(ps.leberhaken || 0));
      });
    });

    // 2v2 DYP-Gänge & geworfene Darts (und bei explizitem Modus 'all'/'2v2' alle 2v2-Match-Statistiken)
    const filteredDyp = include2v2Walk
      ? (filterGamedayId
          ? (dypMatches || []).filter(dm => Number(dm?.gamedayId) === Number(filterGamedayId))
          : (dypMatches || []))
      : [];

    filteredDyp.forEach((dm) => {
      if (!dm) return;
      const turnsVisitsByPid = new Map();
      const turnsDartsByPid = new Map();
      const turnsScoreByPid = new Map();
      const turns180ByPid = new Map();
      const turns140ByPid = new Map();
      const turns100ByPid = new Map();
      const turns60ByPid = new Map();
      const turns26ByPid = new Map();
      const turnsLbByPid = new Map();
      const turnsHfByPid = new Map();

      if (Array.isArray(dm.legs) && dm.legs.length > 0) {
        dm.legs.forEach((legObj) => {
          const turns = Array.isArray(legObj?.turns) ? legObj.turns : [];
          turns.forEach((t) => {
            const pid = Number(t?.pid || 0);
            if (!pid) return;
            const dLen = (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
            const pts = t.bust ? 0 : Math.max(0, Number(t.pts || 0));
            turnsVisitsByPid.set(pid, (turnsVisitsByPid.get(pid) || 0) + 1);
            turnsDartsByPid.set(pid, (turnsDartsByPid.get(pid) || 0) + dLen);
            turnsScoreByPid.set(pid, (turnsScoreByPid.get(pid) || 0) + pts);
            if (pts === 180) turns180ByPid.set(pid, (turns180ByPid.get(pid) || 0) + 1);
            else if (pts >= 140) turns140ByPid.set(pid, (turns140ByPid.get(pid) || 0) + 1);
            else if (pts >= 100) turns100ByPid.set(pid, (turns100ByPid.get(pid) || 0) + 1);
            else if (pts >= 60) turns60ByPid.set(pid, (turns60ByPid.get(pid) || 0) + 1);
            if (isTrue26Turn(t)) turns26ByPid.set(pid, (turns26ByPid.get(pid) || 0) + 1);
            if (!t.bust && Number(t.rem) === 2) turnsLbByPid.set(pid, 1);
            if (!t.bust && Number(t.rem) === 0 && pts > 0) {
              turnsHfByPid.set(pid, Math.max(turnsHfByPid.get(pid) || 0, pts));
            }
          });
        });
      }

      const appliedPids = new Set();
      (dm.playerStats || []).forEach((ps) => {
        const pid = Number(ps?.playerId || ps?.statsPlayerId || 0);
        if (!pid) return;
        appliedPids.add(pid);
        const darts = turnsDartsByPid.has(pid) ? turnsDartsByPid.get(pid) : Number(ps.dartsThrown || 0);
        let visits = turnsVisitsByPid.has(pid) ? turnsVisitsByPid.get(pid) : Number(ps.visits || 0);
        if (visits <= 0 && darts > 0) visits = Math.ceil(darts / 3);
        if (!include2v2Stats && darts <= 0 && visits <= 0) return;

        if (!map.has(pid)) {
          const fallbackP = { id: pid, name: ps.name || ps.playerName || `Spieler ${pid}` };
          playersById.set(pid, fallbackP);
          map.set(pid, createEmptyPlayerStats(fallbackP));
        }
        const agg = map.get(pid);
        agg.dypDarts += darts;
        agg.walkVisits += visits;

        if (include2v2Stats) {
          const inA = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid) || ps.team === 'A';
          const inB = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid) || ps.team === 'B';
          const hasWinner = dm.winner === 'teamA' || dm.winner === 'teamB';
          const statDarts = Number(ps.dartsThrown || 0) || darts;
          const statScore = Number(ps.score || 0) || turnsScoreByPid.get(pid) || (statDarts > 0 && ps.average ? Math.round(Number(ps.average) * statDarts / 3) : 0);

          if ((inA || inB) && hasWinner) {
            agg.matchesPlayed += 1;
            const won = (inA && dm.winner === 'teamA') || (inB && dm.winner === 'teamB');
            if (won) agg.wins += 1;
            else agg.losses += 1;
            const sA = typeof dm.scoreA === 'number' ? dm.scoreA : (dm.winner === 'teamA' ? 1 : 0);
            const sB = typeof dm.scoreB === 'number' ? dm.scoreB : (dm.winner === 'teamB' ? 1 : 0);
            agg.legsWon += inA ? sA : sB;
            agg.legsLost += inA ? sB : sA;
          } else if (statDarts > 0 || statScore > 0) {
            agg.matchesPlayed += 1;
          }

          if ((inA || inB) || statDarts > 0 || statScore > 0) {
            agg.totalDarts += statDarts;
            agg.totalScore += statScore;
            if (statScore > 0 && statDarts > 0) {
              agg.avgDarts += statDarts;
              agg.avgScore += statScore;
            }
            const f9D = Number(ps.first9Darts || 0) || (ps.first9Average && statDarts > 0 ? statDarts : 0);
            const f9Val = Number(ps.first9Average || 0) || (Number(ps.first9Darts || 0) > 0 ? (Number(ps.first9Score || 0) * 3) / Number(ps.first9Darts) : 0);
            if (f9Val > 0 && f9D > 0) {
              agg.first9Weighted += f9Val * f9D;
              agg.first9Darts += f9D;
            }
            agg.checkoutsHit += Number(ps.checkoutsHit || 0);
            agg.checkoutsAttempts += Number(ps.checkoutsAttempts || 0);
            agg.highestFinish = Math.max(agg.highestFinish, Number(ps.highestFinish || 0), turnsHfByPid.get(pid) || 0);
            agg.count180 += ps.count180 != null ? Number(ps.count180) : (turns180ByPid.get(pid) || 0);
            agg.count140 += ps.count140 != null ? Number(ps.count140) : (turns140ByPid.get(pid) || 0);
            agg.count100 += ps.count100 != null ? Number(ps.count100) : (turns100ByPid.get(pid) || 0);
            agg.count60 += ps.count60 != null ? Number(ps.count60) : (turns60ByPid.get(pid) || 0);
            agg.count26 += ps.count26 != null ? Number(ps.count26) : (turns26ByPid.get(pid) || 0);
            agg.leberhaken += ps.leberhaken != null ? Math.min(1, Number(ps.leberhaken)) : (turnsLbByPid.get(pid) || 0);
          }
        }
      });

      turnsVisitsByPid.forEach((visits, pid) => {
        if (appliedPids.has(pid) || visits <= 0) return;
        const darts = turnsDartsByPid.get(pid) || 0;
        if (!map.has(pid)) {
          const fallbackP = { id: pid, name: playersById.get(pid)?.name || `Spieler ${pid}` };
          playersById.set(pid, fallbackP);
          map.set(pid, createEmptyPlayerStats(fallbackP));
        }
        const agg = map.get(pid);
        agg.dypDarts += darts;
        agg.walkVisits += visits;
        if (include2v2Stats && (dm.winner === 'teamA' || dm.winner === 'teamB')) {
          const inA = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
          const inB = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
          if (inA || inB) {
            agg.matchesPlayed += 1;
            const won = (inA && dm.winner === 'teamA') || (inB && dm.winner === 'teamB');
            if (won) agg.wins += 1;
            else agg.losses += 1;
            const sA = typeof dm.scoreA === 'number' ? dm.scoreA : (dm.winner === 'teamA' ? 1 : 0);
            const sB = typeof dm.scoreB === 'number' ? dm.scoreB : (dm.winner === 'teamB' ? 1 : 0);
            agg.legsWon += inA ? sA : sB;
            agg.legsLost += inA ? sB : sA;
            const sc = turnsScoreByPid.get(pid) || 0;
            agg.totalDarts += darts;
            agg.totalScore += sc;
            if (sc > 0 && darts > 0) {
              agg.avgDarts += darts;
              agg.avgScore += sc;
            }
            agg.highestFinish = Math.max(agg.highestFinish, turnsHfByPid.get(pid) || 0);
            agg.count180 += turns180ByPid.get(pid) || 0;
            agg.count140 += turns140ByPid.get(pid) || 0;
            agg.count100 += turns100ByPid.get(pid) || 0;
            agg.count60 += turns60ByPid.get(pid) || 0;
            agg.count26 += turns26ByPid.get(pid) || 0;
            agg.leberhaken += turnsLbByPid.get(pid) || 0;
          }
        }
      });
    });

    // Platzierungen 1–8 und Grand Champion Titel pro Spieltag auswerten
    const targetGamedays = filterGamedayId
      ? gamedays.filter(g => Number(g.id) === Number(filterGamedayId))
      : gamedays;

    targetGamedays.forEach((gd) => {
      const gdMatches = matches.filter(m => Number(m.gamedayId) === Number(gd.id));
      const standings = deriveGamedayStandings(gd, gdMatches, bracketsByGameday[String(gd.id)], playersById);
      standings.forEach((st) => {
        if (!st.playerId || !map.has(Number(st.playerId))) return;
        const agg = map.get(Number(st.playerId));
        if (st.rank >= 1 && st.rank <= 8) {
          agg.placements[st.rank] = (agg.placements[st.rank] || 0) + 1;
        }
        if (st.rank === 1) {
          agg.grandChampionTitles += 1;
        }
      });
    });

    const list = Array.from(map.values()).map((agg) => {
      agg.legDiff = agg.legsWon - agg.legsLost;
      agg.winRate = agg.matchesPlayed > 0 ? Math.round((agg.wins / agg.matchesPlayed) * 1000) / 10 : 0;
      agg.average = agg.avgDarts > 0 ? Math.round(((agg.avgScore * 3) / agg.avgDarts) * 100) / 100 : 0;
      agg.first9Average = agg.first9Darts > 0 ? Math.round((agg.first9Weighted / agg.first9Darts) * 100) / 100 : 0;
      agg.checkoutPercent = agg.checkoutsAttempts > 0 ? Math.round((agg.checkoutsHit / agg.checkoutsAttempts) * 1000) / 10 : 0;
      agg.walkedDarts = agg.oneVoneDarts + agg.dypDarts;
      agg.walkedMeters = calcWalkedMeters(agg.walkVisits, true);
      agg.walkedKm = Math.round((agg.walkedMeters / 1000) * 100) / 100;
      return agg;
    });

    list.sort((a, b) => {
      if (b.average !== a.average) return b.average - a.average;
      return b.wins - a.wins;
    });

    return list;
  };

  const computeBestAndWorstRecords = (aggregatedList = [], matches = [], { dypMatches = [], modeFilter = null } = {}) => {
    const active = aggregatedList.filter(p => p.matchesPlayed > 0 || p.walkedDarts > 0);
    const matchesActive = aggregatedList.filter(p => p.matchesPlayed > 0);
    const qualified = aggregatedList.filter(p => p.matchesPlayed >= 3);
    const seasonPool = qualified.length > 0 ? qualified : matchesActive;
    const include1v1 = modeFilter !== '2v2';
    const include2v2 = modeFilter === 'all' || modeFilter === '2v2';

    const pickMax = (pool, fn, minVal = 0) => {
      let holders = [];
      let bestVal = minVal;
      pool.forEach((item) => {
        const v = Number(fn(item) || 0);
        if (v > bestVal) {
          bestVal = v;
          holders = [item];
        } else if (v === bestVal && bestVal > minVal) {
          holders.push(item);
        }
      });
      return holders.length > 0
        ? { playerName: holders.map(h => h.name).join(', '), playerId: holders[0].playerId, value: bestVal }
        : null;
    };

    const pickMin = (pool, fn) => {
      let holders = [];
      let bestVal = Infinity;
      pool.forEach((item) => {
        const v = fn(item);
        if (v === null || v === undefined || Number.isNaN(Number(v))) return;
        const nv = Number(v);
        if (nv < bestVal) {
          bestVal = nv;
          holders = [item];
        } else if (nv === bestVal) {
          holders.push(item);
        }
      });
      return holders.length > 0
        ? { playerName: holders.map(h => h.name).join(', '), playerId: holders[0].playerId, value: bestVal }
        : null;
    };

    // Einzelmatch-Pannen über alle Matches
    let worstMatchAvg = null;
    let bestSingleMatchAvg = null;
    if (include1v1) {
      matches.forEach((m) => {
        if (!m || m.isArchiveAggregate) return;
        (m.players || []).forEach((ps) => {
          const avg = Number(ps.average || 0);
          if (avg > 0 && (!worstMatchAvg || avg < worstMatchAvg.value)) {
            worstMatchAvg = { playerName: ps.playerName, playerId: Number(ps.playerId), value: avg };
          }
          if (avg > 0 && (!bestSingleMatchAvg || avg > bestSingleMatchAvg.value)) {
            bestSingleMatchAvg = { playerName: ps.playerName, playerId: Number(ps.playerId), value: avg };
          }
        });
      });
    }
    if (include2v2) {
      (dypMatches || []).forEach((dm) => {
        if (!dm) return;
        (dm.playerStats || []).forEach((ps) => {
          const avg = Number(ps.average || 0);
          if (avg > 0 && (!worstMatchAvg || avg < worstMatchAvg.value)) {
            worstMatchAvg = { playerName: ps.name || ps.playerName, playerId: Number(ps.playerId), value: avg };
          }
          if (avg > 0 && (!bestSingleMatchAvg || avg > bestSingleMatchAvg.value)) {
            bestSingleMatchAvg = { playerName: ps.name || ps.playerName, playerId: Number(ps.playerId), value: avg };
          }
        });
      });
    }

    const winsLabel = modeFilter === '2v2' ? 'Meiste Siege (2v2)' : (modeFilter === 'all' ? 'Meiste Siege (1v1+2v2)' : 'Meiste Siege (1v1)');
    const bestStats = [
      { label: 'Bester Saison-Average', unit: 'Pkt', rec: pickMax(seasonPool, p => p.average) },
      { label: 'Höchster Einzelmatch-Average', unit: 'Pkt', rec: bestSingleMatchAvg },
      { label: 'Bester First-9 Average', unit: 'Pkt', rec: pickMax(seasonPool, p => p.first9Average) },
      { label: 'Beste Checkout-Quote', unit: '%', rec: pickMax(seasonPool.filter(p => p.checkoutsAttempts >= 5), p => p.checkoutPercent) },
      { label: 'Höchstes High-Finish', unit: 'Pkt', rec: pickMax(matchesActive, p => p.highestFinish) },
      { label: 'Kürzestes Best Leg', unit: 'Darts', rec: pickMin(matchesActive.filter(p => p.bestLegDarts > 0), p => p.bestLegDarts) },
      { label: 'Meiste 180er', unit: '×', rec: pickMax(matchesActive, p => p.count180) },
      { label: 'Meiste 140+ Aufnahmen', unit: '×', rec: pickMax(matchesActive, p => p.count140) },
      { label: winsLabel, unit: 'Siege', rec: pickMax(matchesActive, p => p.wins) },
      { label: 'Meiste Grand-Champion-Titel', unit: 'Titel', rec: pickMax(matchesActive, p => p.grandChampionTitles) },
      { label: 'Meiste gelaufene Kilometer', unit: 'km', rec: pickMax(active, p => p.walkedKm) }
    ];

    const coPoolWorst = seasonPool.filter(p => p.checkoutsAttempts >= 5);
    const worstStats = [
      { label: 'Waschmaschinen-König (26er)', unit: '× 26', rec: pickMax(matchesActive, p => p.count26) },
      { label: 'Leberhaken-König (Doppel 1)', unit: 'Matches', rec: pickMax(matchesActive, p => p.leberhaken) },
      { label: 'Niedrigster Saison-Avg (ab 3 Matches)', unit: 'Pkt', rec: pickMin(seasonPool.filter(p => p.average > 0), p => p.average) },
      { label: 'Niedrigster Einzelmatch-Average', unit: 'Pkt', rec: worstMatchAvg },
      { label: 'Niedrigste Checkout-Quote (ab 3 M.)', unit: '%', rec: pickMin(coPoolWorst.length ? coPoolWorst : matchesActive.filter(p => p.checkoutsAttempts > 0), p => p.checkoutPercent) },
      { label: 'Meiste Niederlagen', unit: 'Nied.', rec: pickMax(matchesActive, p => p.losses) },
      { label: 'Längstes gewonnenes Leg', unit: 'Darts', rec: pickMax(matchesActive.filter(p => p.worstLegDarts > 0), p => p.worstLegDarts) }
    ];

    return { bestStats, worstStats };
  };

  const computeHeadToHead = (myPlayerId, otherPlayerId, matches = [], { dypMatches = [], modeFilter = null } = {}) => {
    const id1 = Number(myPlayerId);
    const id2 = Number(otherPlayerId);
    let myWins = 0;
    let otherWins = 0;
    let myLegs = 0;
    let otherLegs = 0;
    const directMatches = [];
    const include1v1 = modeFilter !== '2v2';
    const include2v2 = modeFilter === 'all' || modeFilter === '2v2';

    if (include1v1) {
      matches.forEach((m) => {
        if (!m || m.isArchiveAggregate) return;
        const ps = m.players || [];
        const p1 = ps.find(x => Number(x.playerId) === id1);
        const p2 = ps.find(x => Number(x.playerId) === id2);
        if (!p1 || !p2) return;

        const iWon = Number(m.winnerPlayerId) === id1 || Number(p1.legsWon) > Number(p2.legsWon);
        if (iWon) myWins++;
        else otherWins++;
        myLegs += Number(p1.legsWon || 0);
        otherLegs += Number(p2.legsWon || 0);

        directMatches.push({
          matchId: m.matchId,
          createdAt: m.createdAt,
          won: iWon,
          scoreText: `${p1.legsWon}:${p2.legsWon}`,
          myAvg: p1.average,
          otherAvg: p2.average
        });
      });
    }

    if (include2v2) {
      (dypMatches || []).forEach((dm) => {
        if (!dm || (dm.winner !== 'teamA' && dm.winner !== 'teamB')) return;
        const inA1 = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === id1);
        const inB1 = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === id1);
        const inA2 = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === id2);
        const inB2 = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === id2);
        if (!((inA1 && inB2) || (inB1 && inA2))) return;

        const iWon = (inA1 && dm.winner === 'teamA') || (inB1 && dm.winner === 'teamB');
        if (iWon) myWins++;
        else otherWins++;
        const sA = typeof dm.scoreA === 'number' ? dm.scoreA : (dm.winner === 'teamA' ? 1 : 0);
        const sB = typeof dm.scoreB === 'number' ? dm.scoreB : (dm.winner === 'teamB' ? 1 : 0);
        myLegs += inA1 ? sA : sB;
        otherLegs += inA1 ? sB : sA;

        const st1 = (dm.playerStats || []).find(ps => Number(ps?.playerId) === id1);
        const st2 = (dm.playerStats || []).find(ps => Number(ps?.playerId) === id2);
        directMatches.push({
          matchId: dm.key || dm.id,
          createdAt: '',
          won: iWon,
          scoreText: `${inA1 ? sA : sB}:${inA1 ? sB : sA}`,
          myAvg: Number(st1?.average || 0),
          otherAvg: Number(st2?.average || 0)
        });
      });
    }

    directMatches.reverse();
    return {
      total: directMatches.length,
      myWins,
      otherWins,
      myLegs,
      otherLegs,
      directMatches
    };
  };

  const buildGameday12Slots = (season, matches = [], bracketsByGameday = {}, playersById = new Map()) => {
    const gds = Array.isArray(season?.gamedays) ? season.gamedays : [];
    const slots = [];
    for (let i = 0; i < 12; i++) {
      const gd = gds[i] || null;
      if (!gd || gd.isEmptySlot) {
        slots.push({
          slotNumber: i + 1,
          played: false,
          gameday: gd,
          dateLabel: 'Noch offen',
          championName: '—',
          championPlayerId: null
        });
        continue;
      }
      const gdMatches = matches.filter(m => Number(m.gamedayId) === Number(gd.id));
      const standings = deriveGamedayStandings(gd, gdMatches, bracketsByGameday[String(gd.id)], playersById);
      const champId = Number(gd.championPlayerId || standings[0]?.playerId || 0) || null;
      const champName = gd.championName || standings[0]?.name || (champId ? playersById.get(champId)?.name : null) || 'Ausstehend';
      slots.push({
        slotNumber: i + 1,
        played: true,
        gameday: gd,
        dateLabel: gd.date || (gd.createdAt || '').slice(0, 10) || '—',
        championName: champName,
        championPlayerId: champId,
        standings
      });
    }
    return slots;
  };

  const summarizeWinRateMap = (map, extraKey = null) => {
    const list = Array.from(map.values()).map((r) => ({
      ...r,
      ...(extraKey ? { [extraKey]: r.name, partnerId: r.playerId } : {}),
      winRate: r.games > 0 ? Math.round((r.wins / r.games) * 1000) / 10 : 0
    }));
    return list.sort((a, b) => {
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.games !== a.games) return b.games - a.games;
      return b.wins - a.wins;
    });
  };

  const pickTiedWinRate = (list, mode) => {
    if (!Array.isArray(list) || list.length === 0) return [];
    const targetWr = mode === 'max'
      ? Math.max(...list.map(x => x.winRate))
      : Math.min(...list.map(x => x.winRate));
    return list
      .filter(x => x.winRate === targetWr)
      .sort((a, b) => {
        if (b.games !== a.games) return b.games - a.games;
        return String(a.name || '').localeCompare(String(b.name || ''), 'de', { sensitivity: 'base' });
      });
  };

  const compute1v1OpponentInsights = (myPlayerId, matches = []) => {
    const myId = Number(myPlayerId);
    const oppMap = new Map();

    (matches || []).forEach((m) => {
      if (!m || m.isArchiveAggregate) return;
      const ps = m.players || [];
      const me = ps.find(p => Number(p.playerId) === myId);
      if (!me) return;
      const opp = ps.find(p => Number(p.playerId) !== myId);
      if (!opp) return;

      const pid = Number(opp.playerId || 0) || null;
      const name = opp.playerName || opp.autodartsName || '';
      if (!name) return;

      const won = Number(m.winnerPlayerId) === myId || Number(me.legsWon || 0) > Number(opp.legsWon ?? me.legsLost ?? 0);
      const key = pid ? `id:${pid}` : `name:${String(name).toLowerCase()}`;
      const cur = oppMap.get(key) || { playerId: pid, name, games: 0, wins: 0, losses: 0 };
      cur.games += 1;
      if (won) cur.wins += 1;
      else cur.losses += 1;
      oppMap.set(key, cur);
    });

    const opponents = summarizeWinRateMap(oppMap);
    const easiestOpponents = pickTiedWinRate(opponents, 'max');
    const toughestOpponents = pickTiedWinRate(opponents, 'min');

    return {
      opponents,
      easiestOpponents,
      toughestOpponents,
      easiestOpponent: easiestOpponents[0] || null,
      toughestOpponent: toughestOpponents[0] || null
    };
  };

  const computeDypPartnerAndOpponentInsights = (myPlayerId, dypMatches = []) => {
    const myId = Number(myPlayerId);
    const partnerMap = new Map();
    const oppMap = new Map();

    const record = (map, pid, name, won) => {
      if (!name) return;
      const key = pid ? `id:${pid}` : `name:${String(name).toLowerCase()}`;
      const cur = map.get(key) || { playerId: pid || null, name, games: 0, wins: 0, losses: 0 };
      cur.games += 1;
      if (won) cur.wins += 1;
      else cur.losses += 1;
      map.set(key, cur);
    };

    (dypMatches || []).forEach((m) => {
      if (!m || (m.winner !== 'teamA' && m.winner !== 'teamB')) return;
      const inA = (m.teamA || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      const inB = (m.teamB || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      if (!inA && !inB) return;

      const myTeam = inA ? (m.teamA || []) : (m.teamB || []);
      const oppTeam = inA ? (m.teamB || []) : (m.teamA || []);
      const won = (inA && m.winner === 'teamA') || (inB && m.winner === 'teamB');

      myTeam.forEach((tp) => {
        const pid = Number(tp.playerId || tp.statsPlayerId || 0);
        if (pid === myId) return;
        record(partnerMap, pid, tp.name, won);
      });

      oppTeam.forEach((op) => {
        const pid = Number(op.playerId || op.statsPlayerId || 0);
        if (pid === myId) return;
        record(oppMap, pid, op.name, won);
      });
    });

    const partners = summarizeWinRateMap(partnerMap, 'partnerName');
    const opponents = summarizeWinRateMap(oppMap);
    const bestPartners = pickTiedWinRate(partners, 'max');
    const worstPartners = pickTiedWinRate(partners, 'min');
    const easiestOpponents = pickTiedWinRate(opponents, 'max');
    const toughestOpponents = pickTiedWinRate(opponents, 'min');

    return {
      partners,
      opponents,
      bestPartners,
      worstPartners,
      easiestOpponents,
      toughestOpponents,
      bestPartner: bestPartners[0] || null,
      worstPartner: worstPartners[0] || null,
      easiestOpponent: easiestOpponents[0] || null,
      toughestOpponent: toughestOpponents[0] || null
    };
  };

  const computeDypPartnerWinrates = (myPlayerId, dypMatches = []) => (
    computeDypPartnerAndOpponentInsights(myPlayerId, dypMatches).partners
  );

  const computeMyPlayedMatches = (myPlayerId, matches = [], gamedays = []) => {
    const myId = Number(myPlayerId);
    const gdMap = new Map(gamedays.map(g => [Number(g.id), g]));
    const out = [];

    (matches || []).forEach((m) => {
      if (!m || m.isArchiveAggregate) return;
      const ps = m.players || [];
      const me = ps.find(p => Number(p.playerId) === myId);
      if (!me) return;
      const opp = ps.find(p => Number(p.playerId) !== myId) || {};
      const gd = gdMap.get(Number(m.gamedayId));
      const won = Number(m.winnerPlayerId) === myId || Number(me.legsWon) > Number(me.legsLost);
      out.push({
        matchId: m.matchId,
        gamedayId: Number(m.gamedayId),
        gamedayName: gd?.name || `Spieltag ${m.gamedayId || '?'}`,
        gamedayDate: gd?.date || (m.createdAt || '').slice(0, 10),
        createdAt: m.createdAt || '',
        opponentId: Number(opp.playerId || 0) || null,
        opponentName: opp.playerName || opp.autodartsName || '?',
        won,
        scoreText: `${me.legsWon ?? 0}:${me.legsLost ?? 0}`,
        myAvg: Number(me.average || 0),
        oppAvg: Number(opp.average || 0),
        myCo: Number(me.checkoutPercent || 0),
        bestLegDarts: me.bestLegDarts ? Number(me.bestLegDarts) : null,
        hasThrows: Boolean(Array.isArray(m.legs) && m.legs.length > 0),
        match: m
      });
    });

    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return out;
  };

  const computeMyTop10LegsAndWorstMatch = (myPlayerId, matches = [], gamedays = []) => {
    const myId = Number(myPlayerId);
    const played = computeMyPlayedMatches(myId, matches, gamedays);

    const legsPool = [];
    played.forEach((entry) => {
      const m = entry.match;
      const ps = m.players || [];
      const myIdx = ps.findIndex(p => Number(p.playerId) === myId);
      const opp = ps.find((_, i) => i !== myIdx) || {};
      const me = ps[myIdx] || {};

      if (Array.isArray(m.legs) && m.legs.length > 0) {
        let addedFromLegs = false;
        m.legs.forEach((legObj) => {
          const myTurns = (legObj.turns || []).filter(t => t.p === myIdx);
          const myWonThisLeg = legObj.winnerIndex === myIdx || (myTurns.length > 0 && myTurns[myTurns.length - 1]?.rem === 0);
          if (myWonThisLeg && myTurns.length > 0) {
            const dartsInLeg = myTurns.reduce((sum, t) => sum + ((Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3), 0);
            if (dartsInLeg > 0) {
              addedFromLegs = true;
              legsPool.push({
                matchId: m.matchId,
                gamedayName: entry.gamedayName,
                date: entry.gamedayDate,
                legNumber: legObj.leg || 1,
                darts: dartsInLeg,
                average: entry.myAvg,
                scoreText: entry.scoreText,
                opponentName: entry.opponentName,
                match: m
              });
            }
          }
        });
        if (!addedFromLegs && me.bestLegDarts && Number(me.bestLegDarts) > 0) {
          legsPool.push({
            matchId: m.matchId,
            gamedayName: entry.gamedayName,
            date: entry.gamedayDate,
            legNumber: null,
            darts: Number(me.bestLegDarts),
            average: entry.myAvg,
            scoreText: entry.scoreText,
            opponentName: opp.playerName || entry.opponentName,
            match: m
          });
        }
      } else if (me.bestLegDarts && Number(me.bestLegDarts) > 0) {
        legsPool.push({
          matchId: m.matchId,
          gamedayName: entry.gamedayName,
          date: entry.gamedayDate,
          legNumber: null,
          darts: Number(me.bestLegDarts),
          average: entry.myAvg,
          scoreText: entry.scoreText,
          opponentName: opp.playerName || entry.opponentName,
          match: m
        });
      }
    });

    legsPool.sort((a, b) => {
      if (a.darts !== b.darts) return a.darts - b.darts;
      return b.average - a.average;
    });
    const top10Legs = legsPool.slice(0, 10).map((item, idx) => ({ ...item, rank: idx + 1 }));

    let worstMatchEver = null;
    played.forEach((entry) => {
      if (entry.myAvg > 0 && (!worstMatchEver || entry.myAvg < worstMatchEver.myAvg)) {
        worstMatchEver = entry;
      }
    });

    return { top10Legs, worstMatchEver };
  };

  const computeGamedayAverageSeries = (myPlayerId, players = [], matches = [], gamedays = [], filterGamedayId = null, { dypMatches = [], modeFilter = 'all' } = {}) => {
    const agg = aggregatePlayers({ players, matches, gamedays, bracketsByGameday: {}, filterGamedayId, dypMatches, modeFilter });
    const active = agg.filter(p => (p.matchesPlayed > 0 || p.avgDarts > 0) && p.average > 0);
    let totalScore = 0;
    let totalDarts = 0;
    active.forEach((p) => {
      totalScore += Number(p.avgScore || p.totalScore || 0);
      totalDarts += Number(p.avgDarts || p.totalDarts || 0);
    });
    const overallAverage = totalDarts > 0 ? Math.round(((totalScore * 3) / totalDarts) * 100) / 100 : 0;
    return {
      bars: active.map(p => ({
        playerId: p.playerId,
        name: p.name,
        average: p.average,
        isMe: Number(p.playerId) === Number(myPlayerId)
      })),
      overallAverage
    };
  };

  const computeMy2v2Vs1v1Comparison = (myPlayerId, players = [], matches1v1 = [], dypMatches = []) => {
    const myId = Number(myPlayerId);
    const agg1v1 = aggregatePlayers({ players, matches: matches1v1, gamedays: [], bracketsByGameday: {} });
    const me1v1 = agg1v1.find(p => Number(p.playerId) === myId) || {};

    let dypPlayed = 0;
    let dypWins = 0;
    let dypLosses = 0;
    let dypAvgMatches = 0;
    let sumScore = 0;
    let sumDarts = 0;
    let sumF9Score = 0;
    let sumF9Darts = 0;
    let sumCoHit = 0;
    let sumCoAtt = 0;

    (dypMatches || []).forEach((m) => {
      if (!m || (m.winner !== 'teamA' && m.winner !== 'teamB')) return;
      const inA = (m.teamA || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      const inB = (m.teamB || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      if (!inA && !inB) return;

      dypPlayed += 1;
      const won = (inA && m.winner === 'teamA') || (inB && m.winner === 'teamB');
      if (won) dypWins += 1;
      else dypLosses += 1;

      const myStat = (m.playerStats || []).find(ps => Number(ps.playerId) === myId);
      if (myStat && Number(myStat.dartsThrown || 0) > 0) {
        dypAvgMatches += 1;
        sumDarts += Number(myStat.dartsThrown || 0);
        sumScore += Number(myStat.score || 0);
        sumF9Darts += Number(myStat.first9Darts || 0);
        sumF9Score += Number(myStat.first9Score || 0);
        sumCoHit += Number(myStat.checkoutsHit || 0);
        sumCoAtt += Number(myStat.checkoutsAttempts || 0);
      }
    });

    return {
      oneVone: {
        matchesPlayed: Number(me1v1.matchesPlayed || 0),
        wins: Number(me1v1.wins || 0),
        losses: Number(me1v1.losses || 0),
        winRate: Number(me1v1.winRate || 0),
        average: Number(me1v1.average || 0),
        first9Average: Number(me1v1.first9Average || 0),
        checkoutPercent: Number(me1v1.checkoutPercent || 0),
        checkoutsHit: Number(me1v1.checkoutsHit || 0),
        checkoutsAttempts: Number(me1v1.checkoutsAttempts || 0)
      },
      twoVtwo: {
        matchesPlayed: dypPlayed,
        avgMatchesCount: dypAvgMatches,
        wins: dypWins,
        losses: dypLosses,
        winRate: dypPlayed > 0 ? Math.round((dypWins / dypPlayed) * 1000) / 10 : 0,
        average: sumDarts > 0 ? Math.round(((sumScore * 3) / sumDarts) * 100) / 100 : 0,
        first9Average: sumF9Darts > 0 ? Math.round(((sumF9Score * 3) / sumF9Darts) * 100) / 100 : 0,
        checkoutPercent: sumCoAtt > 0 ? Math.round((sumCoHit / sumCoAtt) * 1000) / 10 : 0,
        checkoutsHit: sumCoHit,
        checkoutsAttempts: sumCoAtt
      }
    };
  };

  const computeBestAndWorst2v2Matches = (myPlayerId, dypMatches = [], gamedays = []) => {
    const myId = Number(myPlayerId);
    const gdMap = new Map((gamedays || []).map(g => [Number(g.id), g]));
    const myEntries = [];

    (dypMatches || []).forEach((m) => {
      if (!m || (m.winner !== 'teamA' && m.winner !== 'teamB')) return;
      const inA = (m.teamA || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      const inB = (m.teamB || []).some(p => Number(p.playerId || p.statsPlayerId) === myId);
      if (!inA && !inB) return;

      const myTeam = inA ? (m.teamA || []) : (m.teamB || []);
      const oppTeam = inA ? (m.teamB || []) : (m.teamA || []);
      const won = (inA && m.winner === 'teamA') || (inB && m.winner === 'teamB');
      const partnerNames = myTeam.filter(p => Number(p.playerId || p.statsPlayerId) !== myId).map(p => p.name);
      const oppNames = oppTeam.map(p => p.name);
      const sA = typeof m.scoreA === 'number' ? m.scoreA : (m.winner === 'teamA' ? 1 : 0);
      const sB = typeof m.scoreB === 'number' ? m.scoreB : (m.winner === 'teamB' ? 1 : 0);
      const scoreText = inA ? `${sA}:${sB}` : `${sB}:${sA}`;
      const gd = gdMap.get(Number(m.gamedayId));
      const myStat = (m.playerStats || []).find(ps => Number(ps.playerId) === myId) || null;
      let myVisits = myStat?.visits ? Number(myStat.visits) : 0;
      let myDarts = myStat ? Number(myStat.dartsThrown || 0) : 0;
      if (Array.isArray(m.legs) && m.legs.length > 0) {
        let tVisits = 0;
        let tDarts = 0;
        m.legs.forEach((legObj) => {
          (legObj?.turns || []).forEach((t) => {
            if (Number(t?.pid) === myId) {
              tVisits += 1;
              tDarts += (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
            }
          });
        });
        if (tVisits > 0) {
          myVisits = tVisits;
          if (!myDarts) myDarts = tDarts;
        }
      }
      if (myVisits <= 0 && myDarts > 0) myVisits = Math.ceil(myDarts / 3);
      const myWalkedMeters = calcWalkedMeters(myVisits, true);

      myEntries.push({
        key: m.key || `${m.gamedayId}:${m.matchId}`,
        gamedayId: Number(m.gamedayId),
        gamedayName: gd?.name || `Spieltag ${m.gamedayId || '?'}`,
        gamedayDate: gd?.date || '',
        round: Number(m.round || 1),
        won,
        scoreText,
        partnerNames,
        oppNames,
        myAvg: myStat ? Number(myStat.average || 0) : 0,
        myFirst9: myStat ? Number(myStat.first9Average || 0) : 0,
        myCo: myStat ? Number(myStat.checkoutPercent || 0) : 0,
        myDarts,
        myVisits,
        myWalkedMeters,
        hasThrows: Boolean(Array.isArray(m.legs) && m.legs.length > 0),
        match: m
      });
    });

    const withAvg = myEntries.filter(e => e.myAvg > 0);
    let best2v2Match = null;
    let worst2v2Match = null;

    if (withAvg.length > 0) {
      best2v2Match = [...withAvg].sort((a, b) => {
        if (b.myAvg !== a.myAvg) return b.myAvg - a.myAvg;
        if (b.won !== a.won) return b.won ? 1 : -1;
        return b.myFirst9 - a.myFirst9;
      })[0];
      worst2v2Match = [...withAvg].sort((a, b) => {
        if (a.myAvg !== b.myAvg) return a.myAvg - b.myAvg;
        if (a.won !== b.won) return a.won ? 1 : -1;
        return a.myFirst9 - b.myFirst9;
      })[0];
    } else if (myEntries.length > 0) {
      best2v2Match = myEntries.find(e => e.won) || myEntries[0];
      worst2v2Match = [...myEntries].reverse().find(e => !e.won) || myEntries[myEntries.length - 1];
    }

    return { best2v2Match, worst2v2Match, allMyDypMatches: myEntries };
  };

  const parseCompactDartLabel = (labelStr) => {
    const s = String(labelStr || '').trim().toUpperCase();
    if (!s || s === 'MISS' || s === '0') return { num: 0, mult: 0, pts: 0 };
    if (s === 'BULL' || s === 'DBULL' || s === '50') return { num: 25, mult: 2, pts: 50 };
    if (s === '25' || s === 'SBULL' || s === 'OB') return { num: 25, mult: 1, pts: 25 };
    const m = s.match(/^([SDT])(\d{1,2})$/);
    if (m) {
      const mult = m[1] === 'T' ? 3 : (m[1] === 'D' ? 2 : 1);
      const num = Number(m[2]);
      return { num, mult, pts: num * mult };
    }
    const plain = Number(s);
    if (Number.isFinite(plain) && plain >= 1 && plain <= 20) {
      return { num: plain, mult: 1, pts: plain };
    }
    return { num: 0, mult: 0, pts: 0 };
  };

  const mergeCoByDoubleMaps = (target, src) => {
    if (!src || typeof src !== 'object') return;
    Object.entries(src).forEach(([field, val]) => {
      if (!val) return;
      const att = Number(val.att ?? val.attempts ?? 0);
      const hit = Number(val.hit ?? val.hits ?? 0);
      if (att <= 0 && hit <= 0) return;
      const key = String(field).toUpperCase();
      if (!target[key]) target[key] = { att: 0, hit: 0 };
      target[key].att += att;
      target[key].hit += hit;
    });
  };

  const trackDoubleFromDartLabel = (coMap, stepRem, dartLabel) => {
    const parsed = parseCompactDartLabel(dartLabel);
    const isMiss = parsed.pts === 0 || parsed.num === 0;
    const bump = (key, isHit) => {
      if (!coMap[key]) coMap[key] = { att: 0, hit: 0 };
      coMap[key].att += 1;
      if (isHit) coMap[key].hit += 1;
    };
    if (stepRem === 50) {
      if (parsed.num === 25 && parsed.mult === 2) bump('BULL', true);
      else if ((parsed.num === 25 && parsed.mult === 1) || isMiss) bump('BULL', false);
      return parsed;
    }
    if (stepRem >= 2 && stepRem <= 40 && stepRem % 2 === 0) {
      const targetNum = stepRem / 2;
      const key = `D${targetNum}`;
      if (parsed.num === targetNum && parsed.mult === 2) bump(key, true);
      else if ((parsed.num === targetNum && parsed.mult === 1) || isMiss) bump(key, false);
    }
    return parsed;
  };

  const computePlayerBoardVisuals = (targetPlayerId, matches = [], dypMatches = [], modeFilter = 'all', gamedayIdFilter = null) => {
    const pid = Number(targetPlayerId);
    const include1v1 = modeFilter === 'all' || modeFilter === '1v1';
    const include2v2 = modeFilter === 'all' || modeFilter === '2v2';
    const hasGdFilter = gamedayIdFilter !== null && gamedayIdFilter !== undefined && gamedayIdFilter !== '' && gamedayIdFilter !== 'all';
    const targetGdId = hasGdFilter ? Number(gamedayIdFilter) : null;
    const scopedMatches = hasGdFilter ? (matches || []).filter(m => Number(m?.gamedayId) === targetGdId) : (matches || []);
    const scopedDyp = hasGdFilter ? (dypMatches || []).filter(m => Number(m?.gamedayId) === targetGdId) : (dypMatches || []);

    const scoringPoints = [];
    const coTotals = {};
    let first9LegsCount = 0;

    if (include1v1) {
      scopedMatches.forEach((m) => {
        const ps = Array.isArray(m?.players) ? m.players : [];
        const myIdx = ps.findIndex(p => Number(p?.playerId) === pid);
        if (myIdx < 0) return;
        const me = ps[myIdx];

        const hasPrecomputedCo = Boolean(me?.coByDouble && Object.keys(me.coByDouble).length > 0);
        if (hasPrecomputedCo) {
          mergeCoByDoubleMaps(coTotals, me.coByDouble);
        }

        if (Array.isArray(m.legs)) {
          const base = Number(m.baseScore || 501);
          m.legs.forEach((legObj) => {
            let myDartsInLeg = 0;
            let prevRem = base;
            let countedLegForF9 = false;
            (legObj?.turns || []).forEach((turn) => {
              if (Number(turn?.p) !== myIdx) return;
              const dartsArr = Array.isArray(turn.darts) ? turn.darts : [];
              const xyArr = Array.isArray(turn.f9xy) ? turn.f9xy : [];
              if (myDartsInLeg < 9 && xyArr.length > 0) {
                xyArr.forEach((pair, i) => {
                  if (Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1]))) {
                    scoringPoints.push({
                      x: Number(pair[0]),
                      y: Number(pair[1]),
                      label: dartsArr[i] || '',
                      mode: '1v1'
                    });
                    if (!countedLegForF9) {
                      countedLegForF9 = true;
                      first9LegsCount += 1;
                    }
                  }
                });
              }
              myDartsInLeg += dartsArr.length > 0 ? dartsArr.length : 3;

              if (!hasPrecomputedCo) {
                let stepRem = prevRem;
                const isBust = Boolean(turn.bust);
                dartsArr.forEach((lbl) => {
                  const parsed = trackDoubleFromDartLabel(coTotals, stepRem, lbl);
                  if (!isBust) stepRem -= parsed.pts;
                });
                if (typeof turn.rem === 'number') prevRem = turn.rem;
              }
            });
          });
        }
      });
    }

    if (include2v2) {
      scopedDyp.forEach((dm) => {
        const statsArr = Array.isArray(dm?.playerStats) ? dm.playerStats : [];
        const myStat = statsArr.find(ps => Number(ps?.playerId) === pid);
        const inA = (dm?.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
        const inB = (dm?.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
        if (!myStat && !inA && !inB) return;

        const hasPrecomputedCo = Boolean(myStat?.coByDouble && Object.keys(myStat.coByDouble).length > 0);
        if (hasPrecomputedCo) {
          mergeCoByDoubleMaps(coTotals, myStat.coByDouble);
        }

        if (Array.isArray(dm?.legs)) {
          dm.legs.forEach((legObj) => {
            const remByTeam = { A: 501, B: 501 };
            let myDartsInLeg = 0;
            let countedLegForF9 = false;
            (legObj?.turns || []).forEach((turn) => {
              const role = String(turn?.r || '');
              const teamKey = role.startsWith('B') ? 'B' : 'A';
              const isMe = Number(turn?.pid) === pid;
              const dartsArr = Array.isArray(turn.darts) ? turn.darts : [];

              if (isMe) {
                const xyArr = Array.isArray(turn.f9xy) ? turn.f9xy : [];
                if (myDartsInLeg < 9 && xyArr.length > 0) {
                  xyArr.forEach((pair, i) => {
                    if (Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1]))) {
                      scoringPoints.push({
                        x: Number(pair[0]),
                        y: Number(pair[1]),
                        label: dartsArr[i] || '',
                        mode: '2v2'
                      });
                      if (!countedLegForF9) {
                        countedLegForF9 = true;
                        first9LegsCount += 1;
                      }
                    }
                  });
                }
                myDartsInLeg += dartsArr.length > 0 ? dartsArr.length : 3;

                if (!hasPrecomputedCo) {
                  let stepRem = remByTeam[teamKey];
                  const isBust = Boolean(turn.bust);
                  dartsArr.forEach((lbl) => {
                    const parsed = trackDoubleFromDartLabel(coTotals, stepRem, lbl);
                    if (!isBust) stepRem -= parsed.pts;
                  });
                }
              }

              if (typeof turn.rem === 'number') {
                remByTeam[teamKey] = turn.rem;
              }
            });
          });
        }
      });
    }

    const checkoutByDouble = Object.entries(coTotals)
      .filter(([, v]) => (v.att || 0) >= 1)
      .map(([field, v]) => {
        const attempts = Number(v.att || 0);
        const hits = Number(v.hit || 0);
        const pct = attempts > 0 ? Math.round((hits / attempts) * 10000) / 100 : 0;
        return { field, hits, attempts, checkoutPercent: pct };
      })
      .sort((a, b) => {
        if (b.checkoutPercent !== a.checkoutPercent) return b.checkoutPercent - a.checkoutPercent;
        if (b.hits !== a.hits) return b.hits - a.hits;
        return b.attempts - a.attempts;
      });

    return {
      scoringPoints,
      first9LegsCount,
      checkoutByDouble,
      top3Checkouts: checkoutByDouble.slice(0, 3)
    };
  };

  const computeMultiYearAverageTrendSeries = (myPlayerId, seasons = [], matchesBySeason = {}, players = [], { dypBySeason = {}, modeFilter = 'all' } = {}) => {
    const palette = ['#38b2ac', '#63b3ed', '#f6ad55', '#f472b6', '#a78bfa', '#4ade80'];
    const myId = Number(myPlayerId);
    const include1v1 = modeFilter !== '2v2';
    const include2v2 = modeFilter === 'all' || modeFilter === '2v2';
    const orderedSeasons = [...(seasons || [])].sort((a, b) => Number(a.id) - Number(b.id));

    return orderedSeasons.map((season, sIdx) => {
      const sMatches = Array.isArray(matchesBySeason[String(season.id)]) ? matchesBySeason[String(season.id)] : [];
      const sDyp = Array.isArray(dypBySeason?.[String(season.id)]) ? dypBySeason[String(season.id)] : [];
      const gds = Array.isArray(season.gamedays) ? season.gamedays : [];
      const points = [];

      for (let slot = 1; slot <= 12; slot++) {
        const gd = gds[slot - 1] || gds.find(g => Number(g?.id) === slot) || null;
        const targetGdId = Number(gd?.id || slot);
        const gdMatches = include1v1 ? sMatches.filter(m => Number(m.gamedayId) === targetGdId) : [];
        const gdDyp = include2v2 ? sDyp.filter(dm => Number(dm.gamedayId) === targetGdId) : [];

        if (!gd || (gd.isEmptySlot && gdMatches.length === 0 && gdDyp.length === 0)) {
          points.push({ slot, hasData: false, myAvg: null, fieldAvg: null, gamedayName: gd?.name || `Spieltag ${slot}`, date: '' });
          continue;
        }
        if (gdMatches.length === 0 && gdDyp.length === 0) {
          points.push({ slot, hasData: false, myAvg: null, fieldAvg: null, gamedayName: gd.name || `Spieltag ${slot}`, date: gd.date || '' });
          continue;
        }

        let myScore = 0;
        let myDarts = 0;
        let myFallbackAvgSum = 0;
        let myFallbackAvgCnt = 0;
        let allScore = 0;
        let allDarts = 0;
        let allFallbackAvgSum = 0;
        let allFallbackAvgCnt = 0;

        const addEntry = (pidVal, dartsRaw, scoreRaw, avgRaw) => {
          const darts = Number(dartsRaw || 0);
          const avg = Number(avgRaw || 0);
          const sc = Number(scoreRaw || 0) || (darts > 0 && avg > 0 ? Math.round((avg * darts) / 3) : 0);
          if (darts > 0 && sc > 0) {
            allDarts += darts;
            allScore += sc;
          } else if (avg > 0) {
            allFallbackAvgSum += avg;
            allFallbackAvgCnt += 1;
          }
          if (Number(pidVal) === myId) {
            if (darts > 0 && sc > 0) {
              myDarts += darts;
              myScore += sc;
            } else if (avg > 0) {
              myFallbackAvgSum += avg;
              myFallbackAvgCnt += 1;
            }
          }
        };

        gdMatches.forEach((m) => {
          (m.players || []).forEach((ps) => {
            addEntry(ps.playerId, ps.dartsThrown, ps.score, ps.average);
          });
        });

        gdDyp.forEach((dm) => {
          if (!dm) return;
          const legStatsByPid = new Map();
          if (Array.isArray(dm.legs) && dm.legs.length > 0) {
            dm.legs.forEach((legObj) => {
              (legObj?.turns || []).forEach((t) => {
                const pid = Number(t?.pid || 0);
                if (!pid) return;
                const dLen = (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
                const pts = t.bust ? 0 : Math.max(0, Number(t.pts || 0));
                const cur = legStatsByPid.get(pid) || { darts: 0, score: 0 };
                cur.darts += dLen;
                cur.score += pts;
                legStatsByPid.set(pid, cur);
              });
            });
          }
          const seenPids = new Set();
          (dm.playerStats || []).forEach((ps) => {
            const pid = Number(ps?.playerId || 0);
            if (!pid) return;
            seenPids.add(pid);
            const legAlt = legStatsByPid.get(pid);
            const darts = Number(ps.dartsThrown || 0) || Number(legAlt?.darts || 0);
            const score = Number(ps.score || 0) || Number(legAlt?.score || 0);
            addEntry(pid, darts, score, ps.average);
          });
          legStatsByPid.forEach((val, pid) => {
            if (!seenPids.has(pid)) addEntry(pid, val.darts, val.score, 0);
          });
        });

        const myAvg = myDarts > 0
          ? Math.round(((myScore * 3) / myDarts) * 100) / 100
          : (myFallbackAvgCnt > 0 ? Math.round((myFallbackAvgSum / myFallbackAvgCnt) * 100) / 100 : null);
        const fieldAvg = allDarts > 0
          ? Math.round(((allScore * 3) / allDarts) * 100) / 100
          : (allFallbackAvgCnt > 0 ? Math.round((allFallbackAvgSum / allFallbackAvgCnt) * 100) / 100 : null);

        points.push({
          slot,
          hasData: myAvg !== null || fieldAvg !== null,
          myAvg,
          fieldAvg,
          gamedayName: gd.name || `Spieltag ${slot}`,
          date: gd.date || ''
        });
      }

      return {
        seasonId: season.id,
        seasonName: season.name || `Jahr ${sIdx + 1}`,
        color: palette[sIdx % palette.length],
        points
      };
    });
  };

  // ==========================================================================
  // V3: MEHRSTUFIGE ORDEN PRO JAHR/SAISON & TROPHÄEN-HISTORIE
  // ==========================================================================
  const ACHIEVEMENT_DEFS = [
    { key: 'gamedaysPlayed',   title: 'Gespielte Spieltage', icon: 'calendar',       tiers: [4, 7, 10],       unit: 'Spieltage', desc: 'Teilgenommene Spieltage im Jahr (1v1 + 2v2)' },
    { key: 'attendanceStreak', title: 'Spieltage in Folge',  icon: 'streakFlame',    tiers: [3, 5, 8],        unit: 'in Folge',  desc: 'Spieltage in Folge ohne Aussetzen (Reset bei Pause)' },
    { key: 'max180',           title: 'Maximum!',            icon: 'bullseye',       tiers: [1, 3, 6],        unit: '× 180',     desc: '180er im Jahr (1v1 + 2v2)' },
    { key: 'highFinish',       title: 'High-Finisher',       icon: 'crown',          tiers: [1, 3, 5],        unit: '× 100+',    desc: '100+ Checkouts im Jahr (1v1 + 2v2)' },
    { key: 'grandChamp',       title: 'Grand Champion',      icon: 'trophy',         tiers: [1, 3, 5],        unit: '× Sieg',    desc: 'Turniersiege im Jahr' },
    { key: 'marathon',         title: 'Dartgarage-Marathon', icon: 'footprints',     tiers: [1, 1.5, 2],       unit: 'km',        desc: 'Laufstrecke am Oche im Jahr (1v1 + 2v2)' },
    { key: 'wasch26',          title: 'Schleudergang',       icon: 'washingMachine', tiers: [3, 6, 10],       unit: '× 26',      desc: 'Echte 26er im Jahr (S1+S5+S20)' },
    { key: 'leberhaken',       title: 'Leberhaken-Veteran',  icon: 'shieldD1',       tiers: [1, 5, 10],       unit: '× D1',      desc: 'Matches auf Doppel 1 im Jahr' },
    { key: 'dartsThrown',      title: 'Geworfene Pfeile',    icon: 'darts',          tiers: [300, 800, 1200], unit: 'Darts',     desc: 'Geworfene Darts im Jahr (1v1 + 2v2)' },
    { key: 'failedCheckouts',  title: 'Failed Checkouts',    icon: 'doubleMiss',     tiers: [50, 100, 150],   unit: '× vorbei',  desc: 'Verfehlte Checkout-Versuche im Jahr (1v1 + 2v2)' },
    { key: 'bullHits',         title: 'Bull-Treffer',        icon: 'bullEye',        tiers: [2, 5, 10],       unit: '× Bull',    desc: 'Treffer auf Single- & Double-Bull im Jahr (1v1 + 2v2)' }
  ];

  const SPECIAL_AWARDS_BY_PLAYER_ID = {
    19: [
      {
        key: 'tippspielWm26',
        title: 'Tipp-Spiel WM 26',
        icon: 'wmTrophy',
        tier: 'gold',
        label: 'Sieger',
        value: 1,
        unit: 'WM-Tipp-Sieg',
        year: 2026,
        nextTarget: null,
        desc: 'Gewinner des JDG Tipp-Spiels zur Dart-WM 2026',
        isSpecial: true
      }
    ]
  };

  const evaluateAchievementTier = (val, tiers) => {
    const v = Number(val || 0);
    if (v >= tiers[2]) return { tier: 'gold',   label: 'Gold',   nextTarget: null };
    if (v >= tiers[1]) return { tier: 'silver', label: 'Silber', nextTarget: tiers[2] };
    if (v >= tiers[0]) return { tier: 'bronze', label: 'Bronze', nextTarget: tiers[1] };
    return { tier: 'none', label: 'Offen', nextTarget: tiers[0] };
  };

  const isTrue26Turn = (turn) => {
    if (!turn) return false;
    if (turn.wm === 1 || turn.wm === true) return true;
    if (Number(turn.pts) !== 26 || !Array.isArray(turn.darts) || turn.darts.length !== 3) return false;
    const vals = turn.darts.map(d => String(d || '').trim().toUpperCase()).sort();
    return vals[0] === 'S1' && vals[1] === 'S20' && vals[2] === 'S5';
  };

  const resolveSeasonYear = (season) => {
    if (!season || typeof season !== 'object') return 'Aktuell';
    if (season.year != null && String(season.year).trim()) return String(season.year).trim();
    const nameStr = String(season.name || '');
    const mName = /\b(20\d{2})\b/.exec(nameStr);
    if (mName) return mName[1];
    const gds = Array.isArray(season.gamedays) ? season.gamedays : [];
    for (const gd of gds) {
      if (!gd || gd.isEmptySlot) continue;
      const mGd = /\b(20\d{2})\b/.exec(String(gd.date || gd.createdAt || gd.name || ''));
      if (mGd) return mGd[1];
    }
    const mCreated = /\b(20\d{2})\b/.exec(String(season.createdAt || ''));
    if (mCreated) return mCreated[1];
    return nameStr.trim() || (season.id != null ? `Saison ${season.id}` : 'Aktuell');
  };

  const resolveSpecialAwardYear = (sa, fallbackYear) => {
    if (sa?.year != null && String(sa.year).trim()) return String(sa.year).trim();
    const txt = `${sa?.title || ''} ${sa?.desc || ''}`;
    const mFull = /\b(20\d{2})\b/.exec(txt);
    if (mFull) return mFull[1];
    const mShort = /\bWM\s*(\d{2})\b/i.exec(txt);
    if (mShort) return `20${mShort[1]}`;
    return String(fallbackYear || 'Sonder');
  };

  const computeSingleSeasonAchievements = (pid, {
    players = [],
    season = null,
    seasonMatches = [],
    seasonBrackets = {},
    seasonDyp = []
  } = {}) => {
    const seasonGamedays = Array.isArray(season?.gamedays) ? season.gamedays : [];
    const gdById = new Map(seasonGamedays.map(g => [Number(g?.id), g]));
    const yearLabel = resolveSeasonYear(season);
    const seasonId = season?.id != null ? season.id : null;
    const seasonName = String(season?.name || yearLabel || 'Saison');

    const aggSeason = aggregatePlayers({
      players,
      matches: seasonMatches,
      gamedays: seasonGamedays,
      bracketsByGameday: seasonBrackets,
      dypMatches: seasonDyp
    });
    const base = aggSeason.find(p => Number(p.playerId) === pid) || createEmptyPlayerStats({ id: pid, name: '' });

    // Gespielte Spieltage in dieser Saison/diesem Jahr (1v1 + 2v2 + Bracket + Champion)
    const playedGamedayIds = new Set();
    const markGamedayPlayed = (gdId) => {
      const idNum = Number(gdId);
      if (!Number.isFinite(idNum) || idNum <= 0) return;
      const gdObj = gdById.get(idNum);
      if (gdObj?.isEmptySlot) return;
      playedGamedayIds.add(idNum);
    };

    seasonMatches.forEach((m) => {
      if (!m || !Array.isArray(m.players)) return;
      if (m.players.some(p => Number(p?.playerId) === pid)) {
        markGamedayPlayed(m.gamedayId);
      }
    });
    seasonDyp.forEach((dm) => {
      if (!dm) return;
      const inA = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
      const inB = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
      const inPs = (dm.playerStats || []).some(ps => Number(ps?.playerId) === pid);
      if (inA || inB || inPs) markGamedayPlayed(dm.gamedayId);
    });
    Object.entries(seasonBrackets || {}).forEach(([gdIdKey, br]) => {
      const stList = Array.isArray(br?.standings) ? br.standings : [];
      if (stList.some(s => Number(s?.playerId) === pid)) markGamedayPlayed(gdIdKey);
    });
    seasonGamedays.forEach((gd) => {
      if (gd && !gd.isEmptySlot && Number(gd.championPlayerId) === pid) {
        markGamedayPlayed(gd.id);
      }
    });

    // Spieltage in Folge ohne Aussetzen berechnen (nur tatsächlich ausgetragene Spieltage werten)
    const heldGamedayIds = new Set();
    seasonMatches.forEach((m) => {
      if (m?.gamedayId && Number(m.gamedayId) > 0) heldGamedayIds.add(Number(m.gamedayId));
    });
    seasonDyp.forEach((dm) => {
      if (dm?.gamedayId && Number(dm.gamedayId) > 0) heldGamedayIds.add(Number(dm.gamedayId));
    });
    Object.entries(seasonBrackets || {}).forEach(([gdIdKey, br]) => {
      if (Array.isArray(br?.standings) && br.standings.length > 0 && Number(gdIdKey) > 0) {
        heldGamedayIds.add(Number(gdIdKey));
      }
    });
    seasonGamedays.forEach((gd) => {
      if (gd && !gd.isEmptySlot && !gd.isExcelArchive && Number(gd.championPlayerId) > 0) {
        heldGamedayIds.add(Number(gd.id));
      }
    });
    const chronologicalHeldGamedays = seasonGamedays
      .filter(gd => gd && !gd.isEmptySlot && !gd.isExcelArchive && heldGamedayIds.has(Number(gd.id)))
      .map(gd => Number(gd.id));
    if (chronologicalHeldGamedays.length === 0 && heldGamedayIds.size > 0) {
      Array.from(heldGamedayIds).sort((a, b) => a - b).forEach(id => chronologicalHeldGamedays.push(id));
    }

    let currentAttendanceStreak = 0;
    let maxAttendanceStreak = 0;
    chronologicalHeldGamedays.forEach((gdId) => {
      if (playedGamedayIds.has(gdId)) {
        currentAttendanceStreak += 1;
        if (currentAttendanceStreak > maxAttendanceStreak) maxAttendanceStreak = currentAttendanceStreak;
      } else {
        currentAttendanceStreak = 0;
      }
    });

    let total180 = Number(base.count180 || 0);
    let totalHighFinishes = 0;
    let total26 = Number(base.count26 || 0);
    let totalLeberhaken = Number(base.leberhaken || 0);
    let totalFailedCheckouts = Math.max(0, Number(base.checkoutsAttempts || 0) - Number(base.checkoutsHit || 0));
    let totalBullHits = 0;

    const countBullDarts = (dartsArr) => {
      if (!Array.isArray(dartsArr)) return 0;
      let cnt = 0;
      dartsArr.forEach((lbl) => {
        const parsed = parseCompactDartLabel(lbl);
        if (parsed.num === 25 && (parsed.mult === 1 || parsed.mult === 2)) cnt += 1;
      });
      return cnt;
    };

    // 1v1 High Finishes (100+) & Bull-Treffer exakt aus gewonnenen Legs / Wurfwegen zählen
    seasonMatches.forEach((m) => {
      if (!m) return;
      const psList = Array.isArray(m.players) ? m.players : [];
      const myIdx = psList.findIndex(p => Number(p?.playerId) === pid);
      if (myIdx < 0) return;
      const me = psList[myIdx];

      if (me.bullHits != null) {
        totalBullHits += Number(me.bullHits || 0);
      } else if (Array.isArray(m.legs) && m.legs.length > 0) {
        m.legs.forEach((legObj) => {
          (legObj?.turns || []).forEach((t) => {
            if (Number(t?.p) === myIdx) totalBullHits += countBullDarts(t.darts);
          });
        });
      }

      if (m.isArchiveAggregate) {
        if (Number(me.highFinishes || 0) > 0) totalHighFinishes += Number(me.highFinishes);
        else if (Number(me.highestFinish || 0) >= 100) totalHighFinishes += 1;
        return;
      }

      if (Number(me.highFinishes || 0) > 0) {
        totalHighFinishes += Number(me.highFinishes);
      } else if (Array.isArray(m.legs) && m.legs.length > 0) {
        let countedFromLegs = 0;
        m.legs.forEach((legObj) => {
          const turns = Array.isArray(legObj?.turns) ? legObj.turns : [];
          const myTurns = turns.filter(t => Number(t?.p) === myIdx);
          const lastMy = myTurns[myTurns.length - 1];
          const wonLeg = legObj?.winnerIndex === myIdx || (lastMy && Number(lastMy.rem) === 0 && !lastMy.bust);
          if (wonLeg && lastMy && Number(lastMy.pts) >= 100 && !lastMy.bust) {
            countedFromLegs += 1;
          }
        });
        if (countedFromLegs > 0) totalHighFinishes += countedFromLegs;
        else if (Number(me.highestFinish || 0) >= 100) totalHighFinishes += 1;
      } else if (Number(me.highestFinish || 0) >= 100) {
        totalHighFinishes += 1;
      }
    });

    // 2v2 DYP-Matches in dieser Saison für Maximum!, High-Finisher, Schleudergang, Leberhaken, Failed Checkouts & Bull-Treffer
    seasonDyp.forEach((dm) => {
      if (!dm) return;
      const myStat = (dm.playerStats || []).find(ps => Number(ps?.playerId) === pid) || null;
      let match180 = myStat && myStat.count180 != null ? Number(myStat.count180) : null;
      let matchHf = myStat && myStat.highFinishes != null ? Number(myStat.highFinishes) : null;
      let match26 = myStat && myStat.count26 != null ? Number(myStat.count26) : null;
      let matchLh = myStat && myStat.leberhaken != null ? Math.min(1, Number(myStat.leberhaken)) : null;
      let matchBulls = myStat && myStat.bullHits != null ? Number(myStat.bullHits) : null;

      if (Array.isArray(dm.legs) && dm.legs.length > 0) {
        let leg180 = 0;
        let legHf = 0;
        let leg26 = 0;
        let legLh = 0;
        let legBulls = 0;
        dm.legs.forEach((legObj) => {
          (legObj?.turns || []).forEach((t) => {
            if (Number(t?.pid) !== pid) return;
            if (!t.bust && Number(t.pts) === 180) leg180 += 1;
            if (!t.bust && Number(t.rem) === 0 && Number(t.pts) >= 100) legHf += 1;
            if (isTrue26Turn(t)) leg26 += 1;
            if (!t.bust && Number(t.rem) === 2) legLh = 1;
            legBulls += countBullDarts(t.darts);
          });
        });
        if (match180 === null) match180 = leg180;
        if (matchHf === null) matchHf = legHf;
        if (match26 === null) match26 = leg26;
        if (matchLh === null) matchLh = legLh;
        if (matchBulls === null) matchBulls = legBulls;
      }

      if (matchHf === null && myStat && Number(myStat.highestFinish || 0) >= 100) {
        matchHf = 1;
      }
      if (myStat) {
        totalFailedCheckouts += Math.max(0, Number(myStat.checkoutsAttempts || 0) - Number(myStat.checkoutsHit || 0));
      }

      total180 += Number(match180 || 0);
      totalHighFinishes += Number(matchHf || 0);
      total26 += Number(match26 || 0);
      totalLeberhaken += Number(matchLh || 0);
      totalBullHits += Number(matchBulls || 0);
    });

    const valuesByKey = {
      gamedaysPlayed: playedGamedayIds.size,
      attendanceStreak: currentAttendanceStreak,
      max180: total180,
      highFinish: totalHighFinishes,
      grandChamp: Number(base.grandChampionTitles || 0),
      marathon: Number((base.walkedKm || 0).toFixed(2)),
      wasch26: total26,
      leberhaken: totalLeberhaken,
      dartsThrown: Number(base.walkedDarts || (Number(base.oneVoneDarts || 0) + Number(base.dypDarts || 0)) || 0),
      failedCheckouts: totalFailedCheckouts,
      bullHits: totalBullHits
    };

    const tieredItems = ACHIEVEMENT_DEFS.map((def) => {
      const value = valuesByKey[def.key] ?? 0;
      const tierRes = evaluateAchievementTier(value, def.tiers);
      return {
        ...def,
        value,
        maxStreak: def.key === 'attendanceStreak' ? maxAttendanceStreak : undefined,
        ...tierRes,
        year: yearLabel,
        seasonId,
        seasonName
      };
    });

    return {
      seasonId,
      seasonName,
      year: yearLabel,
      isActive: Boolean(season?.isActive),
      tieredItems,
      totals: valuesByKey
    };
  };

  const evaluateQuizMasterTier = (wins) => {
    const lv = Math.max(0, Number(wins || 0));
    if (lv >= 10) return { tier: 'platinum', label: `Platin · Lv. ${lv}`, nextTarget: null };
    if (lv >= 5)  return { tier: 'gold',     label: `Gold · Lv. ${lv}`,   nextTarget: 10 };
    if (lv >= 3)  return { tier: 'silver',   label: `Silber · Lv. ${lv}`, nextTarget: 5 };
    if (lv >= 1)  return { tier: 'bronze',   label: `Bronze · Lv. ${lv}`, nextTarget: 3 };
    return { tier: 'none', label: 'Lv. 0', nextTarget: 1 };
  };

  const computeQuizLeaderboard = (players = [], quizHistory = null) => {
    const quizzes = Array.isArray(quizHistory?.quizzes) ? quizHistory.quizzes : [];
    const byPid = new Map();

    const ensureRow = (pid, fallbackName = '') => {
      const id = Number(pid);
      if (!Number.isFinite(id) || id <= 0) return null;
      if (!byPid.has(id)) {
        const pObj = (players || []).find(p => Number(p?.id) === id);
        byPid.set(id, {
          playerId: id,
          name: pObj?.name || fallbackName || `Spieler ${id}`,
          wins: 0,
          correct: 0,
          answered: 0,
          totalRoundsPlayed: 0,
          totalElapsedMs: 0,
          quizzesPlayed: 0
        });
      }
      return byPid.get(id);
    };

    quizzes.forEach((q) => {
      const results = Array.isArray(q?.playerResults) ? q.playerResults : [];
      const seenWinPid = new Set();
      results.forEach((pr) => {
        const row = ensureRow(pr?.playerId, pr?.name);
        if (!row) return;
        row.quizzesPlayed += 1;
        row.correct += Number(pr?.correct || 0);
        row.answered += Number(pr?.answered || 0);
        row.totalRoundsPlayed += Number(pr?.totalRoundsPlayed || 0);
        row.totalElapsedMs += Number(pr?.totalElapsedMs || 0);
        if (pr?.won || Number(q?.winnerPlayerId) === row.playerId) {
          if (!seenWinPid.has(row.playerId)) {
            row.wins += 1;
            seenWinPid.add(row.playerId);
          }
        }
      });
      if (q?.winnerPlayerId && !seenWinPid.has(Number(q.winnerPlayerId))) {
        const wRow = ensureRow(q.winnerPlayerId, q.winnerName);
        if (wRow) wRow.wins += 1;
      }
    });

    const rows = Array.from(byPid.values()).map((r) => {
      const pct = r.totalRoundsPlayed > 0
        ? Math.round((r.correct / r.totalRoundsPlayed) * 1000) / 10
        : 0;
      const avgMs = r.answered > 0
        ? Math.round(r.totalElapsedMs / r.answered)
        : null;
      const qm = evaluateQuizMasterTier(r.wins);
      return {
        ...r,
        pct,
        avgMs,
        quizMasterLevel: r.wins,
        quizMasterTier: qm.tier,
        quizMasterLabel: qm.label
      };
    });

    rows.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.pct !== a.pct) return b.pct - a.pct;
      const aMs = a.avgMs === null ? Number.POSITIVE_INFINITY : a.avgMs;
      const bMs = b.avgMs === null ? Number.POSITIVE_INFINITY : b.avgMs;
      if (aMs !== bMs) return aMs - bMs;
      return String(a.name || '').localeCompare(String(b.name || ''), 'de', { sensitivity: 'base' });
    });

    const recentQuizzes = [...quizzes].sort((a, b) => String(b?.date || '').localeCompare(String(a?.date || '')));
    return {
      totalQuizzes: quizzes.length,
      rows,
      recentQuizzes
    };
  };

  const computeQuizMasterAward = (targetPlayerId, quizHistory = null) => {
    const pid = Number(targetPlayerId);
    const quizzes = Array.isArray(quizHistory?.quizzes) ? quizHistory.quizzes : [];
    let wins = 0;
    let lastWinYear = null;
    quizzes.forEach((q) => {
      const wonByList = Array.isArray(q?.playerResults) && q.playerResults.some(pr => Number(pr?.playerId) === pid && pr?.won);
      if (Number(q?.winnerPlayerId) === pid || wonByList) {
        wins += 1;
        const yr = String(q?.year || String(q?.date || '').slice(0, 4) || '');
        if (yr && (!lastWinYear || yr >= lastWinYear)) lastWinYear = yr;
      }
    });
    const tierRes = evaluateQuizMasterTier(wins);
    return {
      key: 'quizMasterLevel',
      title: 'Quiz-Master-Level',
      icon: 'quizBrain',
      tier: tierRes.tier,
      label: wins > 0 ? `Lv. ${wins}` : 'Lv. 0',
      level: wins,
      value: wins,
      unit: wins === 1 ? 'Quiz-Sieg' : 'Quiz-Siege',
      shortTag: `Lv. ${wins}`,
      nextTarget: tierRes.nextTarget,
      year: lastWinYear || String(new Date().getFullYear()),
      isQuizMaster: true,
      desc: 'Level steigt pro Quiz-Spieltags-Sieg um +1 (Bronze 1–2, Silber 3–4, Gold 5–9, Platin 10+)'
    };
  };

  const computePlayerAchievements = (targetPlayerId, {
    players = [],
    seasons = [],
    matchesBySeason = {},
    bracketsBySeason = {},
    dypBySeason = {},
    quizHistory = null,
    seasonId = null
  } = {}) => {
    const pid = Number(targetPlayerId);
    let seasonsList = Array.isArray(seasons) && seasons.length > 0 ? [...seasons] : [];
    if (seasonsList.length === 0) {
      const fallbackKeys = new Set([
        ...Object.keys(matchesBySeason || {}),
        ...Object.keys(bracketsBySeason || {}),
        ...Object.keys(dypBySeason || {})
      ]);
      if (fallbackKeys.size === 0) fallbackKeys.add('1');
      seasonsList = Array.from(fallbackKeys).map((k, idx) => ({
        id: Number(k) || (idx + 1),
        name: `Saison ${k}`,
        isActive: idx === fallbackKeys.size - 1,
        gamedays: []
      }));
    }

    const seasonResults = seasonsList.map((s) => {
      const sKey = String(s?.id != null ? s.id : '1');
      return computeSingleSeasonAchievements(pid, {
        players,
        season: s,
        seasonMatches: Array.isArray(matchesBySeason?.[sKey]) ? matchesBySeason[sKey] : [],
        seasonBrackets: (bracketsBySeason?.[sKey] && typeof bracketsBySeason[sKey] === 'object') ? bracketsBySeason[sKey] : {},
        seasonDyp: Array.isArray(dypBySeason?.[sKey]) ? dypBySeason[sKey] : []
      });
    });

    const activeSeasonResult = seasonResults.find(sr => sr.isActive) || seasonResults[seasonResults.length - 1];
    const primarySeasonResult = (seasonId != null && seasonResults.find(sr => String(sr.seasonId) === String(seasonId)))
      || activeSeasonResult;

    const playerObj = (players || []).find(p => Number(p?.id) === pid) || null;
    const rawSpecials = [
      ...(SPECIAL_AWARDS_BY_PLAYER_ID[pid] || []),
      ...(Array.isArray(playerObj?.specialAwards) ? playerObj.specialAwards : [])
    ];
    const specialMap = new Map();
    rawSpecials.forEach((sa) => {
      if (!sa || !sa.title) return;
      const key = String(sa.key || sa.title);
      if (!specialMap.has(key)) {
        const saYear = resolveSpecialAwardYear(sa, activeSeasonResult.year);
        specialMap.set(key, {
          key,
          title: sa.title,
          icon: sa.icon || 'wmTrophy',
          tier: sa.tier || 'gold',
          label: sa.label || 'Sieger',
          value: sa.value ?? 1,
          unit: sa.unit || 'Auszeichnung',
          year: saYear,
          shortTag: sa.shortTag || null,
          nextTarget: null,
          desc: sa.desc || '',
          isSpecial: true
        });
      }
    });
    const allSpecials = Array.from(specialMap.values());

    // Historie gruppiert nach Jahreszahl (neuestes Jahr zuerst)
    const yearGroupsMap = new Map();
    const ensureYearGroup = (yr, sName = '') => {
      const yKey = String(yr || 'Aktuell');
      if (!yearGroupsMap.has(yKey)) {
        yearGroupsMap.set(yKey, { year: yKey, seasonNames: [], specials: [], tiered: [] });
      }
      const grp = yearGroupsMap.get(yKey);
      if (sName && !grp.seasonNames.includes(sName)) grp.seasonNames.push(sName);
      return grp;
    };

    allSpecials.forEach((sa) => {
      ensureYearGroup(sa.year).specials.push(sa);
    });
    seasonResults.forEach((sr) => {
      const earned = sr.tieredItems.filter(a => a.tier !== 'none');
      if (earned.length > 0) {
        const grp = ensureYearGroup(sr.year, sr.seasonName);
        grp.tiered.push(...earned);
      }
    });

    const historyByYear = Array.from(yearGroupsMap.values())
      .map(g => ({
        year: g.year,
        seasonNames: g.seasonNames,
        items: [...g.specials, ...g.tiered]
      }))
      .filter(g => g.items.length > 0)
      .sort((a, b) => {
        const na = Number(a.year);
        const nb = Number(b.year);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return nb - na;
        return String(b.year).localeCompare(String(a.year), 'de', { numeric: true });
      });

    const qmAward = computeQuizMasterAward(pid, quizHistory);
    const earnedHistoryCount = historyByYear.reduce((sum, g) => sum + g.items.length, 0) + (qmAward.level > 0 ? 1 : 0);
    const primarySpecials = allSpecials.filter(sa => String(sa.year) === String(primarySeasonResult.year));

    if (qmAward.level > 0) {
      const qmGrp = ensureYearGroup(qmAward.year);
      qmGrp.specials.unshift({ ...qmAward, isSpecial: true });
    }
    const finalHistoryByYear = Array.from(yearGroupsMap.values())
      .map(g => ({
        year: g.year,
        seasonNames: g.seasonNames,
        items: [...g.specials, ...g.tiered]
      }))
      .filter(g => g.items.length > 0)
      .sort((a, b) => {
        const na = Number(a.year);
        const nb = Number(b.year);
        if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return nb - na;
        return String(b.year).localeCompare(String(a.year), 'de', { numeric: true });
      });

    const sortedSeasonsDesc = [...seasonResults].sort((a, b) => Number(b.seasonId || 0) - Number(a.seasonId || 0));

    return {
      activeSeasonId: activeSeasonResult.seasonId,
      activeYear: activeSeasonResult.year,
      activeSeasonName: activeSeasonResult.seasonName,
      year: primarySeasonResult.year,
      seasonName: primarySeasonResult.seasonName,
      quizMasterAward: qmAward,
      items: [qmAward, ...primarySpecials, ...primarySeasonResult.tieredItems],
      totals: primarySeasonResult.totals,
      seasons: sortedSeasonsDesc,
      historyByYear: finalHistoryByYear,
      earnedHistoryCount
    };
  };

  const TIER_RANK = { none: 0, bronze: 1, silver: 2, gold: 3, platinum: 4 };

  /**
   * Vergleicht die Awards der aktiven (bzw. neuesten) Saison vor dem letzten ausgetragenen
   * Spieltag mit dem Stand nach dem letzten ausgetragenen Spieltag, sodass beim erstmaligen
   * App-Öffnen nur echte Neu-Freischaltungen dieses Spieltags angezeigt werden.
   */
  const computeNewlyUnlockedAwardsOnLatestGameday = (targetPlayerId, {
    players = [],
    seasons = [],
    matchesBySeason = {},
    bracketsBySeason = {},
    dypBySeason = {}
  } = {}) => {
    const pid = Number(targetPlayerId);
    const seasonsList = Array.isArray(seasons) ? seasons : [];
    const activeSeason = seasonsList.find(s => s?.isActive) || seasonsList[seasonsList.length - 1] || null;
    if (!activeSeason) {
      return { latestGamedayKey: '', activeSeasonId: null, unlocked: [], afterItems: [] };
    }

    const sKey = String(activeSeason.id != null ? activeSeason.id : '1');
    const seasonMatches = Array.isArray(matchesBySeason?.[sKey]) ? matchesBySeason[sKey] : [];
    const seasonBrackets = (bracketsBySeason?.[sKey] && typeof bracketsBySeason[sKey] === 'object') ? bracketsBySeason[sKey] : {};
    const seasonDyp = Array.isArray(dypBySeason?.[sKey]) ? dypBySeason[sKey] : [];
    const seasonGamedays = Array.isArray(activeSeason.gamedays) ? activeSeason.gamedays : [];

    const heldGdIds = new Set();
    seasonMatches.forEach(m => { if (m?.gamedayId) heldGdIds.add(Number(m.gamedayId)); });
    seasonDyp.forEach(dm => { if (dm?.gamedayId) heldGdIds.add(Number(dm.gamedayId)); });
    Object.entries(seasonBrackets).forEach(([gid, br]) => {
      if (Array.isArray(br?.standings) && br.standings.length > 0) heldGdIds.add(Number(gid));
    });
    seasonGamedays.forEach(gd => {
      if (gd && !gd.isEmptySlot && !gd.isExcelArchive && Number(gd.championPlayerId) > 0) heldGdIds.add(Number(gd.id));
    });

    const chronologicalHeld = seasonGamedays
      .filter(gd => gd && !gd.isEmptySlot && !gd.isExcelArchive && heldGdIds.has(Number(gd.id)))
      .map(gd => Number(gd.id));

    const latestGdId = chronologicalHeld.length > 0
      ? chronologicalHeld[chronologicalHeld.length - 1]
      : (heldGdIds.size > 0 ? Math.max(...Array.from(heldGdIds)) : null);

    const afterRes = computeSingleSeasonAchievements(pid, {
      players,
      season: activeSeason,
      seasonMatches,
      seasonBrackets,
      seasonDyp
    });

    if (!latestGdId) {
      return {
        latestGamedayKey: '',
        activeSeasonId: activeSeason.id,
        unlocked: [],
        afterItems: afterRes.tieredItems
      };
    }

    const latestGamedayKey = `${sKey}:${latestGdId}`;

    const beforeSeason = {
      ...activeSeason,
      gamedays: seasonGamedays.filter(gd => Number(gd?.id) !== latestGdId)
    };
    const beforeMatches = seasonMatches.filter(m => Number(m?.gamedayId) !== latestGdId);
    const beforeDyp = seasonDyp.filter(dm => Number(dm?.gamedayId) !== latestGdId);
    const beforeBrackets = {};
    Object.entries(seasonBrackets).forEach(([gid, br]) => {
      if (Number(gid) !== latestGdId) beforeBrackets[gid] = br;
    });

    const beforeRes = computeSingleSeasonAchievements(pid, {
      players,
      season: beforeSeason,
      seasonMatches: beforeMatches,
      seasonBrackets: beforeBrackets,
      seasonDyp: beforeDyp
    });

    const beforeByKey = new Map(beforeRes.tieredItems.map(it => [it.key, it]));
    const unlocked = afterRes.tieredItems.filter((afterItem) => {
      const prevTier = beforeByKey.get(afterItem.key)?.tier || 'none';
      return (TIER_RANK[afterItem.tier] || 0) > (TIER_RANK[prevTier] || 0);
    });

    return {
      latestGamedayKey,
      activeSeasonId: activeSeason.id,
      unlocked,
      afterItems: afterRes.tieredItems
    };
  };

  const DOUBLE_CLOCKWISE_20 = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

  const computePlayerProDashboard = (targetPlayerId, {
    players = [],
    matches = [],
    gamedays = [],
    bracketsByGameday = {},
    dypMatches = [],
    modeFilter = 'all',
    windowFilter = 'last25'
  } = {}) => {
    const pid = Number(targetPlayerId);
    const include1v1 = modeFilter === 'all' || modeFilter === '1v1';
    const include2v2 = modeFilter === 'all' || modeFilter === '2v2';
    const gdMap = new Map((gamedays || []).map(g => [Number(g.id), g]));

    const legRecords = [];
    const trendRecords = [];
    const checkoutsList = [];
    const scoringBuckets = { b0_59: 0, b60_99: 0, b100_139: 0, b140_169: 0, b170_179: 0, b180: 0 };
    const dartsByGameday = new Map();

    let totalLegsPlayed = 0;
    let totalLegsWon = 0;
    let matches1v1Count = 0;
    let matches2v2Count = 0;
    let winsCount = 0;
    let totalDarts = 0;
    let oneVoneDarts = 0;
    let dypDarts = 0;
    let walkVisits = 0;
    let totalScore = 0;
    let bestMatchAvg = 0;
    let total180 = 0;
    let highestFinish = 0;
    let highFinishCount = 0;
    let totalCoHit = 0;
    let totalCoAtt = 0;

    const addGamedayDarts = (gdId, darts) => {
      if (!gdId || darts <= 0) return;
      dartsByGameday.set(Number(gdId), (dartsByGameday.get(Number(gdId)) || 0) + darts);
    };

    const classifyTurnBucket = (pts, bust) => {
      const val = bust ? 0 : Math.max(0, Number(pts || 0));
      if (val === 180) scoringBuckets.b180 += 1;
      else if (val >= 170) scoringBuckets.b170_179 += 1;
      else if (val >= 140) scoringBuckets.b140_169 += 1;
      else if (val >= 100) scoringBuckets.b100_139 += 1;
      else if (val >= 60) scoringBuckets.b60_99 += 1;
      else scoringBuckets.b0_59 += 1;
      return val;
    };

    const sorted1v1 = [...(matches || [])].sort((a, b) => String(a?.createdAt || '').localeCompare(String(b?.createdAt || '')));
    if (include1v1) {
      sorted1v1.forEach((m) => {
        if (!m) return;
        const psList = Array.isArray(m.players) ? m.players : [];
        const myIdx = psList.findIndex(p => Number(p?.playerId) === pid);
        if (myIdx < 0) return;
        const me = psList[myIdx];
        const opp = psList.find((_, i) => i !== myIdx) || {};
        const gd = gdMap.get(Number(m.gamedayId));
        const gdName = gd?.name || `Spieltag ${m.gamedayId || '?'}`;
        const dateStr = gd?.date || (m.createdAt || '').slice(0, 10) || '';
        const oppName = opp.playerName || opp.autodartsName || 'Gegner';

        const mCount = m.isArchiveAggregate ? Number(me.matchesPlayedCount || (Number(me.legsWon || 0) + Number(me.legsLost || 0)) || 0) : 1;
        matches1v1Count += mCount;
        const wonMatch = Number(m.winnerPlayerId) === pid || Number(me.legsWon || 0) > Number(me.legsLost || 0);
        if (m.isArchiveAggregate) winsCount += Number(me.legsWon || 0);
        else if (wonMatch) winsCount += 1;

        const mLegsWon = Number(me.legsWon || 0);
        const mLegsLost = Number(me.legsLost || 0);
        const mDarts = Number(me.dartsThrown || 0);
        const mAvg = Number(me.average || 0);
        const mScore = Number(me.score || 0) || (mDarts > 0 && mAvg > 0 ? Math.round((mAvg * mDarts) / 3) : 0);
        const mF9 = Number(me.first9Average || 0);
        const mCoHit = Number(me.checkoutsHit || 0);
        const mCoAtt = Number(me.checkoutsAttempts || 0);
        const mHf = Number(me.highestFinish || 0);

        if (!m.isArchiveAggregate && mAvg > bestMatchAvg) bestMatchAvg = mAvg;
        total180 += Number(me.count180 || 0);
        highestFinish = Math.max(highestFinish, mHf);
        totalDarts += mDarts;
        oneVoneDarts += mDarts;
        totalScore += mScore;
        totalCoHit += mCoHit;
        totalCoAtt += mCoAtt;
        addGamedayDarts(m.gamedayId, mDarts);

        let matchWalkVisits = 0;
        let matchLegsCheckedCount = 0;
        if (!m.isArchiveAggregate && Array.isArray(m.legs) && m.legs.length > 0) {
          const baseScore = Number(m.baseScore || 501);
          m.legs.forEach((legObj) => {
            totalLegsPlayed += 1;
            const myTurns = (legObj?.turns || []).filter(t => Number(t?.p) === myIdx);
            const lastTurn = myTurns[myTurns.length - 1];
            const wonThisLeg = legObj?.winnerIndex === myIdx || (lastTurn && Number(lastTurn.rem) === 0 && !lastTurn.bust);
            if (wonThisLeg) totalLegsWon += 1;

            let legScore = 0;
            let legDarts = 0;
            let legF9Score = 0;
            let legF9Darts = 0;
            let b60 = 0;
            let b100 = 0;
            let b140 = 0;
            let b170 = 0;
            let b180 = 0;
            let prevRem = baseScore;
            const doubleStatsLeg = {};

            myTurns.forEach((t) => {
              matchWalkVisits += 1;
              const dLen = (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
              const pts = classifyTurnBucket(t.pts, t.bust);
              if (pts === 180) b180 += 1;
              else if (pts >= 170) b170 += 1;
              else if (pts >= 140) b140 += 1;
              else if (pts >= 100) b100 += 1;
              else if (pts >= 60) b60 += 1;

              if (legDarts < 9) {
                legF9Darts += dLen;
                legF9Score += pts;
              }
              legDarts += dLen;
              legScore += pts;

              if (Array.isArray(t.darts) && t.darts.length > 0) {
                let stepRem = prevRem;
                t.darts.forEach((lbl) => {
                  const parsed = trackDoubleFromDartLabel(doubleStatsLeg, stepRem, lbl);
                  if (!t.bust) stepRem -= parsed.pts;
                });
              }
              if (typeof t.rem === 'number') prevRem = t.rem;
            });

            let legCoHit = 0;
            let legCoAtt = 0;
            Object.values(doubleStatsLeg).forEach((dv) => {
              legCoHit += Number(dv.hit || 0);
              legCoAtt += Number(dv.att || 0);
            });
            if (wonThisLeg && legCoHit === 0) {
              legCoHit = 1;
              legCoAtt = Math.max(1, legCoAtt);
            }

            let coPts = 0;
            if (wonThisLeg && lastTurn && !lastTurn.bust && Number(lastTurn.pts) > 0) {
              coPts = Number(lastTurn.pts);
              if (coPts > highestFinish) highestFinish = coPts;
              matchLegsCheckedCount += 1;
              if (coPts >= 100) highFinishCount += 1;
              checkoutsList.push({
                finish: coPts,
                routeText: Array.isArray(lastTurn.darts) && lastTurn.darts.length > 0 ? lastTurn.darts.join(' · ') : `${coPts} Pkt`,
                date: dateStr,
                gamedayName: gdName,
                opponentLabel: `vs. ${oppName}`,
                matchId: m.matchId,
                dypKey: null,
                mode: '1v1',
                isArchiveNoRoute: !(Array.isArray(lastTurn.darts) && lastTurn.darts.length > 0)
              });
            }

            legRecords.push({
              score: legScore,
              darts: legDarts,
              first9Score: legF9Score,
              first9Darts: legF9Darts,
              coHit: legCoHit,
              coAtt: legCoAtt,
              coPtsSum: coPts,
              coPtsCount: wonThisLeg && coPts > 0 ? 1 : 0,
              b60, b100, b140, b170, b180,
              won: wonThisLeg
            });
          });
        } else {
          const legsCnt = Math.max(1, mLegsWon + mLegsLost);
          totalLegsPlayed += mLegsWon + mLegsLost;
          totalLegsWon += mLegsWon;
          if (Number(me.highFinishes || 0) > 0) highFinishCount += Number(me.highFinishes);
          else if (mHf >= 100) highFinishCount += 1;

          // Schätzung der Aufnahmen für ältere Spiele ohne `legs[]` anhand `count60/100/140/180`
          const estTurnsTotal = mDarts > 0 ? Math.ceil(mDarts / 3) : 0;
          const c180 = Number(me.count180 || 0);
          const c140 = Number(me.count140 || 0);
          const c100 = Number(me.count100 || 0);
          const c60 = Number(me.count60 || 0);
          if (estTurnsTotal > 0) {
            scoringBuckets.b180 += c180;
            scoringBuckets.b140_169 += c140;
            scoringBuckets.b100_139 += c100;
            scoringBuckets.b60_99 += c60;
            scoringBuckets.b0_59 += Math.max(0, estTurnsTotal - (c180 + c140 + c100 + c60));
          }

          if (mHf > 0 && !m.isArchiveAggregate) {
            checkoutsList.push({
              finish: mHf,
              routeText: 'Archiv-Match (ohne Wurfweg)',
              date: dateStr,
              gamedayName: gdName,
              opponentLabel: `vs. ${oppName}`,
              matchId: m.matchId,
              dypKey: null,
              mode: '1v1',
              isArchiveNoRoute: true
            });
          }

          if (mDarts > 0 && !m.isArchiveAggregate) {
            legRecords.push({
              score: mScore,
              darts: mDarts,
              first9Score: mF9 > 0 ? Math.round((mF9 * Math.min(9, mDarts)) / 3) : 0,
              first9Darts: mF9 > 0 ? Math.min(9, mDarts) : 0,
              coHit: mCoHit,
              coAtt: mCoAtt,
              coPtsSum: mHf > 0 && wonMatch ? mHf : 0,
              coPtsCount: mHf > 0 && wonMatch ? 1 : 0,
              b60: c60, b100: c100, b140: c140, b170: 0, b180: c180,
              won: wonMatch
            });
          }
        }

        if (matchWalkVisits <= 0 && mDarts > 0) matchWalkVisits = Math.ceil(mDarts / 3);
        walkVisits += matchWalkVisits;

        const effectiveMAvg = mAvg > 0
          ? mAvg
          : (mDarts > 0 && mScore > 0 ? Math.round(((mScore * 3) / mDarts) * 100) / 100 : 0);
        if (!m.isArchiveAggregate && effectiveMAvg > 0) {
          trendRecords.push({
            gamedayId: Number(m.gamedayId || 0),
            gamedayLabel: gdName,
            sortTs: String(m.createdAt || ''),
            sortMode: 1,
            sortRound: trendRecords.length,
            label: `${gdName} · 1v1`,
            avg: effectiveMAvg,
            first9: mF9 > 0 ? mF9 : effectiveMAvg,
            coPct: Number(me.checkoutPercent || (mCoAtt > 0 ? (mCoHit / mCoAtt) * 100 : 0)),
            finishes: mCoHit
          });
        }
      });
    }

    const sortedDyp = [...(dypMatches || [])].sort((a, b) => {
      if (Number(a?.gamedayId || 0) !== Number(b?.gamedayId || 0)) return Number(a?.gamedayId || 0) - Number(b?.gamedayId || 0);
      return Number(a?.round || 0) - Number(b?.round || 0);
    });

    if (include2v2) {
      sortedDyp.forEach((dm) => {
        if (!dm) return;
        const inA = (dm.teamA || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
        const inB = (dm.teamB || []).some(p => Number(p?.playerId || p?.statsPlayerId) === pid);
        const inStats = (dm.playerStats || []).some(ps => Number(ps?.playerId || ps?.statsPlayerId) === pid);
        if (!inA && !inB && !inStats) return;

        const hasWinner = dm.winner === 'teamA' || dm.winner === 'teamB';
        matches2v2Count += 1;
        const wonMatch = hasWinner && ((inA && dm.winner === 'teamA') || (inB && dm.winner === 'teamB'));
        if (wonMatch) winsCount += 1;

        const gd = gdMap.get(Number(dm.gamedayId));
        const gdName = gd?.name || `Spieltag ${dm.gamedayId || '?'}`;
        const dateStr = gd?.date || '';
        const myTeam = inA ? (dm.teamA || []) : (dm.teamB || []);
        const oppTeam = inA ? (dm.teamB || []) : (dm.teamA || []);
        const partnerNames = myTeam.filter(p => Number(p?.playerId || p?.statsPlayerId) !== pid).map(p => p.name);
        const oppNames = oppTeam.map(p => p.name);
        const myStat = (dm.playerStats || []).find(ps => Number(ps?.playerId) === pid) || null;
        const dypKey = dm.key || `${dm.gamedayId}:${dm.matchId || dm.id}`;

        const sA = typeof dm.scoreA === 'number' ? dm.scoreA : (dm.winner === 'teamA' ? 1 : 0);
        const sB = typeof dm.scoreB === 'number' ? dm.scoreB : (dm.winner === 'teamB' ? 1 : 0);
        const legsW = inA ? sA : sB;
        const legsL = inA ? sB : sA;

        let dmDarts = myStat ? Number(myStat.dartsThrown || 0) : 0;
        let dmVisits = myStat && myStat.visits != null ? Number(myStat.visits) : 0;
        let dmScore = myStat ? Number(myStat.score || 0) : 0;
        const dmAvg = myStat ? Number(myStat.average || 0) : 0;
        const dmF9 = myStat ? Number(myStat.first9Average || 0) : 0;
        const dmCoHit = myStat ? Number(myStat.checkoutsHit || 0) : 0;
        const dmCoAtt = myStat ? Number(myStat.checkoutsAttempts || 0) : 0;
        const dmHf = myStat ? Number(myStat.highestFinish || 0) : 0;

        if (dmAvg > bestMatchAvg) bestMatchAvg = dmAvg;
        highestFinish = Math.max(highestFinish, dmHf);

        if (Array.isArray(dm.legs) && dm.legs.length > 0) {
          let legVisits = 0;
          let legDartsSum = 0;
          let legScoreSum = 0;
          let leg180Sum = 0;
          let legHfSum = 0;

          dm.legs.forEach((legObj) => {
            totalLegsPlayed += 1;
            const myTurns = (legObj?.turns || []).filter(t => Number(t?.pid) === pid);
            const lastTurn = myTurns[myTurns.length - 1];
            const myTeamChecked = (legObj?.winnerIndex === 0 && inA) || (legObj?.winnerIndex === 1 && inB);
            const iChecked = Boolean(lastTurn && !lastTurn.bust && Number(lastTurn.rem) === 0);
            if (myTeamChecked || iChecked) totalLegsWon += 1;

            if (myTurns.length === 0) return;

            let lDarts = 0;
            let lScore = 0;
            let lF9Darts = 0;
            let lF9Score = 0;
            let b60 = 0;
            let b100 = 0;
            let b140 = 0;
            let b170 = 0;
            let b180 = 0;

            myTurns.forEach((t) => {
              legVisits += 1;
              const dLen = (Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3;
              const pts = classifyTurnBucket(t.pts, t.bust);
              if (pts === 180) { b180 += 1; leg180Sum += 1; }
              else if (pts >= 170) b170 += 1;
              else if (pts >= 140) b140 += 1;
              else if (pts >= 100) b100 += 1;
              else if (pts >= 60) b60 += 1;

              if (lDarts < 9) {
                lF9Darts += dLen;
                lF9Score += pts;
              }
              lDarts += dLen;
              lScore += pts;
            });

            legDartsSum += lDarts;
            legScoreSum += lScore;

            let coPts = 0;
            if (iChecked && Number(lastTurn.pts) > 0) {
              coPts = Number(lastTurn.pts);
              if (coPts > highestFinish) highestFinish = coPts;
              if (coPts >= 100) legHfSum += 1;
              checkoutsList.push({
                finish: coPts,
                routeText: Array.isArray(lastTurn.darts) && lastTurn.darts.length > 0 ? lastTurn.darts.join(' · ') : `${coPts} Pkt`,
                date: dateStr,
                gamedayName: gdName,
                opponentLabel: `2v2 mit ${partnerNames.join(', ') || '—'} vs. ${oppNames.join(' & ') || '—'}`,
                matchId: null,
                dypKey,
                mode: '2v2',
                isArchiveNoRoute: !(Array.isArray(lastTurn.darts) && lastTurn.darts.length > 0)
              });
            }

            legRecords.push({
              score: lScore,
              darts: lDarts,
              first9Score: lF9Score,
              first9Darts: lF9Darts,
              coHit: iChecked ? 1 : dmCoHit,
              coAtt: dmCoAtt,
              coPtsSum: coPts,
              coPtsCount: iChecked && coPts > 0 ? 1 : 0,
              b60, b100, b140, b170, b180,
              won: myTeamChecked || iChecked
            });
          });

          if (!dmDarts) dmDarts = legDartsSum;
          if (!dmScore) dmScore = legScoreSum;
          if (!dmVisits) dmVisits = legVisits;
          total180 += myStat && myStat.count180 != null ? Number(myStat.count180) : leg180Sum;
          highFinishCount += myStat && myStat.highFinishes != null ? Number(myStat.highFinishes) : legHfSum;
        } else {
          totalLegsPlayed += Math.max(1, legsW + legsL);
          totalLegsWon += legsW;
          if (dmDarts > 0 && dmVisits <= 0) dmVisits = Math.ceil(dmDarts / 3);
          total180 += Number(myStat?.count180 || 0);
          if (myStat && myStat.highFinishes != null) highFinishCount += Number(myStat.highFinishes);
          else if (dmHf >= 100) highFinishCount += 1;
          if (dmHf > 0) {
            checkoutsList.push({
              finish: dmHf,
              routeText: 'Archiv-Match (ohne Wurfweg)',
              date: dateStr,
              gamedayName: gdName,
              opponentLabel: `2v2 vs. ${oppNames.join(' & ') || '—'}`,
              matchId: null,
              dypKey,
              mode: '2v2',
              isArchiveNoRoute: true
            });
          }
          if (dmDarts > 0) {
            legRecords.push({
              score: dmScore,
              darts: dmDarts,
              first9Score: dmF9 > 0 ? Math.round((dmF9 * Math.min(9, dmDarts)) / 3) : 0,
              first9Darts: dmF9 > 0 ? Math.min(9, dmDarts) : 0,
              coHit: dmCoHit,
              coAtt: dmCoAtt,
              coPtsSum: dmHf,
              coPtsCount: dmHf > 0 ? 1 : 0,
              b60: 0, b100: 0, b140: 0, b170: 0, b180: Number(myStat?.count180 || 0),
              won: wonMatch
            });
          }
        }

        if (dmVisits <= 0 && dmDarts > 0) dmVisits = Math.ceil(dmDarts / 3);
        totalDarts += dmDarts;
        dypDarts += dmDarts;
        walkVisits += dmVisits;
        totalScore += dmScore;
        totalCoHit += dmCoHit;
        totalCoAtt += dmCoAtt;
        addGamedayDarts(dm.gamedayId, dmDarts);

        const effectiveDmAvg = dmAvg > 0
          ? dmAvg
          : (dmDarts > 0 && dmScore > 0 ? Math.round(((dmScore * 3) / dmDarts) * 100) / 100 : 0);
        if (effectiveDmAvg > 0) {
          trendRecords.push({
            gamedayId: Number(dm.gamedayId || 0),
            gamedayLabel: gdName,
            sortTs: String(dm.createdAt || ''),
            sortMode: 0,
            sortRound: Number(dm.round || trendRecords.length),
            label: `${gdName} · R${dm.round || 1}`,
            avg: effectiveDmAvg,
            first9: dmF9 > 0 ? dmF9 : effectiveDmAvg,
            coPct: Number(myStat?.checkoutPercent || (dmCoAtt > 0 ? (dmCoHit / dmCoAtt) * 100 : 0)),
            finishes: dmCoHit
          });
        }
      });
    }

    trendRecords.sort((a, b) => {
      if (a.gamedayId !== b.gamedayId) return a.gamedayId - b.gamedayId;
      if (a.sortMode !== b.sortMode) return a.sortMode - b.sortMode;
      if (a.sortTs && b.sortTs && a.sortTs !== b.sortTs) return a.sortTs.localeCompare(b.sortTs);
      return a.sortRound - b.sortRound;
    });

    const summarizeLegsSlice = (slice) => {
      if (!slice || slice.length === 0) return null;
      let lWon = 0;
      let sc = 0;
      let d = 0;
      let f9Sc = 0;
      let f9D = 0;
      let coH = 0;
      let coA = 0;
      let coPtSum = 0;
      let coPtCnt = 0;
      let b60 = 0;
      let b100 = 0;
      let b140 = 0;
      let b170 = 0;
      let b180 = 0;
      slice.forEach((l) => {
        if (l.won) lWon += 1;
        sc += Number(l.score || 0);
        d += Number(l.darts || 0);
        f9Sc += Number(l.first9Score || 0);
        f9D += Number(l.first9Darts || 0);
        coH += Number(l.coHit || 0);
        coA += Number(l.coAtt || 0);
        coPtSum += Number(l.coPtsSum || 0);
        coPtCnt += Number(l.coPtsCount || 0);
        b60 += Number(l.b60 || 0);
        b100 += Number(l.b100 || 0);
        b140 += Number(l.b140 || 0);
        b170 += Number(l.b170 || 0);
        b180 += Number(l.b180 || 0);
      });
      const n = slice.length;
      return {
        legsCount: n,
        legsWon: lWon,
        average: d > 0 ? Math.round(((sc * 3) / d) * 100) / 100 : 0,
        first9Average: f9D > 0 ? Math.round(((f9Sc * 3) / f9D) * 100) / 100 : 0,
        checkoutPercent: coA > 0 ? Math.round((coH / coA) * 1000) / 10 : 0,
        checkoutsHit: coH,
        checkoutsAttempts: coA,
        avgCheckoutPts: coPtCnt > 0 ? Math.round((coPtSum / coPtCnt) * 10) / 10 : 0,
        count60: b60,
        count100: b100,
        count140: b140,
        count170: b170,
        count180: b180,
        perLeg: {
          c60: (b60 / n).toFixed(2),
          c100: (b100 / n).toFixed(2),
          c140: (b140 / n).toFixed(2),
          c170: (b170 / n).toFixed(2),
          c180: (b180 / n).toFixed(2)
        }
      };
    };

    const windowSize = windowFilter === 'last10' ? 10 : (windowFilter === 'last25' ? 25 : (windowFilter === 'last50' ? 50 : null));
    let curSlice = legRecords;
    let prevSlice = [];
    if (windowSize && legRecords.length > 0) {
      curSlice = legRecords.slice(-windowSize);
      const prevStart = Math.max(0, legRecords.length - windowSize * 2);
      const prevEnd = Math.max(0, legRecords.length - windowSize);
      prevSlice = legRecords.slice(prevStart, prevEnd);
    }

    const curBreakdown = summarizeLegsSlice(curSlice);
    const prevBreakdown = summarizeLegsSlice(prevSlice);

    // Doppel-Leistung 1..20 polar array
    const boardVis = computePlayerBoardVisuals(pid, matches, dypMatches, modeFilter, null);
    const doubleMap = new Map((boardVis.checkoutByDouble || []).map(d => [String(d.field).toUpperCase(), d]));
    const doublePerf = DOUBLE_CLOCKWISE_20.map((num) => {
      const entry = doubleMap.get(`D${num}`) || { hits: 0, attempts: 0, checkoutPercent: 0 };
      return {
        n: num,
        field: `D${num}`,
        pct: Number(entry.checkoutPercent || 0),
        hits: Number(entry.hits || 0),
        attempts: Number(entry.attempts || 0)
      };
    });
    const attemptedDoubles = doublePerf.filter(d => d.attempts > 0);
    const bestDouble = attemptedDoubles.length > 0
      ? [...attemptedDoubles].sort((a, b) => b.pct - a.pct || b.hits - a.hits)[0]
      : null;
    const worstDouble = attemptedDoubles.length > 0
      ? [...attemptedDoubles].sort((a, b) => a.pct - b.pct || b.attempts - a.attempts)[0]
      : null;

    // Worst 3 Legs (längste gewonnene Legs oder schlechteste Matches in 1v1)
    const myPlayed = computeMyPlayedMatches(pid, matches, gamedays);
    const allWonLegs = [];
    myPlayed.forEach((entry) => {
      const m = entry.match;
      const ps = m.players || [];
      const myIdx = ps.findIndex(p => Number(p.playerId) === pid);
      if (Array.isArray(m.legs) && m.legs.length > 0) {
        m.legs.forEach((legObj) => {
          const myTurns = (legObj.turns || []).filter(t => Number(t.p) === myIdx);
          const wonThisLeg = legObj.winnerIndex === myIdx || (myTurns.length > 0 && myTurns[myTurns.length - 1]?.rem === 0);
          if (wonThisLeg && myTurns.length > 0) {
            const dartsInLeg = myTurns.reduce((sum, t) => sum + ((Array.isArray(t.darts) && t.darts.length > 0) ? t.darts.length : 3), 0);
            if (dartsInLeg > 0) {
              allWonLegs.push({
                matchId: m.matchId,
                gamedayName: entry.gamedayName,
                date: entry.gamedayDate,
                opponentName: entry.opponentName,
                scoreText: entry.scoreText,
                darts: dartsInLeg,
                average: entry.myAvg
              });
            }
          }
        });
      }
    });
    allWonLegs.sort((a, b) => b.darts - a.darts || a.average - b.average);
    const worst3Legs = allWonLegs.slice(0, 3);
    if (worst3Legs.length < 3) {
      const seenMatchIds = new Set(worst3Legs.map(x => String(x.matchId)));
      const fallbackMatches = [...myPlayed]
        .filter(e => e.myAvg > 0 && !seenMatchIds.has(String(e.matchId)))
        .sort((a, b) => a.myAvg - b.myAvg);
      for (const fm of fallbackMatches) {
        if (worst3Legs.length >= 3) break;
        worst3Legs.push({
          matchId: fm.matchId,
          gamedayName: fm.gamedayName,
          date: fm.gamedayDate,
          opponentName: fm.opponentName,
          scoreText: fm.scoreText,
          darts: fm.bestLegDarts || null,
          average: fm.myAvg,
          isMatchFallback: true
        });
      }
    }

    // Top 5 Checkouts
    checkoutsList.sort((a, b) => b.finish - a.finish || String(b.date).localeCompare(String(a.date)));
    const top5Checkouts = checkoutsList.slice(0, 5);

    // Darts pro Spieltag (nur Spieltage mit Daten oder alle gespielten in Saison)
    const dartsPerGameday = (gamedays || [])
      .filter(g => g && !g.isEmptySlot && !g.isExcelArchive)
      .map((gd, idx) => ({
        gamedayId: Number(gd.id),
        label: gd.name || `Spieltag ${idx + 1}`,
        shortLabel: gd.date ? gd.date.slice(5) : `S${idx + 1}`,
        darts: dartsByGameday.get(Number(gd.id)) || 0
      }))
      .filter(x => x.darts > 0);
    const avgDartsPerGameday = dartsPerGameday.length > 0
      ? Math.round(dartsPerGameday.reduce((s, x) => s + x.darts, 0) / dartsPerGameday.length)
      : 0;

    const walkedMeters = calcWalkedMeters(walkVisits, true);
    const walkedKm = Math.round((walkedMeters / 1000) * 100) / 100;

    return {
      summary: {
        totalLegsPlayed,
        totalLegsWon,
        totalMatchesPlayed: matches1v1Count + matches2v2Count,
        matches1v1: matches1v1Count,
        matches2v2: matches2v2Count
      },
      breakdown: {
        cur: curBreakdown,
        prev: prevBreakdown,
        hasPrev: Boolean(prevBreakdown)
      },
      activity: {
        totalDarts,
        oneVoneDarts,
        dypDarts,
        walkVisits,
        walkedMeters,
        walkedKm,
        matchesPlayed: matches1v1Count + matches2v2Count,
        wins: winsCount,
        dartsPerGameday,
        avgDartsPerGameday
      },
      scoring: {
        bestMatchAvg,
        total180,
        buckets: scoringBuckets,
        matchTrendSeries: trendRecords,
        worst3Legs
      },
      checkouts: {
        highestFinish,
        highFinishCount,
        checkoutPercent: totalCoAtt > 0 ? Math.round((totalCoHit / totalCoAtt) * 1000) / 10 : 0,
        checkoutsHit: totalCoHit,
        checkoutsAttempts: totalCoAtt,
        doublePerf,
        bestDouble,
        worstDouble,
        top3Checkouts: boardVis.top3Checkouts || [],
        allAttemptedDoubles: boardVis.checkoutByDouble || [],
        checkoutTrendSeries: trendRecords,
        top5Checkouts
      }
    };
  };

  window.JdgStatsEngine = {
    OCHE_ROUND_TRIP_METERS,
    ACHIEVEMENT_DEFS,
    sha256Hex,
    verifyPlayerPin,
    calcWalkedMeters,
    calcWalkedKm,
    deriveGamedayStandings,
    aggregatePlayers,
    computeBestAndWorstRecords,
    computeHeadToHead,
    buildGameday12Slots,
    compute1v1OpponentInsights,
    computeDypPartnerAndOpponentInsights,
    computeDypPartnerWinrates,
    computeMy2v2Vs1v1Comparison,
    computeBestAndWorst2v2Matches,
    computeMyPlayedMatches,
    computeMyTop10LegsAndWorstMatch,
    computeGamedayAverageSeries,
    computeMultiYearAverageTrendSeries,
    computePlayerBoardVisuals,
    evaluateAchievementTier,
    evaluateQuizMasterTier,
    computeQuizLeaderboard,
    computeQuizMasterAward,
    computePlayerAchievements,
    computeNewlyUnlockedAwardsOnLatestGameday,
    computePlayerProDashboard
  };
})();
