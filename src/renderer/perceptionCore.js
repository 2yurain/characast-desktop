// 不依賴 DOM，測試和桌面使用相同的排隊、判讀邏輯。
const perceptionCore = (() => {
  // 限制等待中的音訊，處理不及時先略過最舊片段，避免延遲一直累積。
  function createSpeechQueue(run, onDrop, onError, capacity = 3) {
    let active = false;
    const waiting = [];
    async function drain() {
      if (active) return;
      active = true;
      try {
        while (waiting.length) {
          const job = waiting.shift();
          try { await run(job); } catch (e) { onError(e); }
        }
      } finally { active = false; }
    }
    return {
      add(job) {
        if (waiting.length >= capacity) onDrop(waiting.shift());
        waiting.push(job);
        return drain();
      },
      clear() { waiting.length = 0; },
    };
  }

  // 每個標籤只留最高分。第一、二名太近時維持粗分類，避免誤判勝負。
  function matchScene(vec, profile, minScore = 0.86, minMargin = 0.04) {
    if (!vec?.length || !profile) return null;
    const scores = [];
    for (const [label, samples] of Object.entries(profile)) {
      let sim = -1;
      for (const sample of samples) {
        if (sample.length !== vec.length) continue;
        let score = 0;
        for (let i = 0; i < vec.length; i++) score += vec[i] * sample[i];
        if (score > sim) sim = score;
      }
      scores.push({ label, sim });
    }
    scores.sort((a, b) => b.sim - a.sim);
    const [best, next] = scores;
    if (!best || best.sim < minScore || (next && best.sim - next.sim < minMargin)) return null;
    return best;
  }

  function canSendMoments(cfg, local) {
    return Boolean(local.allowPictures && local.vision && local.speech && cfg?.visionAvailable !== false
      && cfg?.visionEnabled && cfg?.sttEnabled && cfg?.momentsEnabled);
  }

  // 這是額外的「沒有主播語音也可送畫面」同意；舊版同意不能推定成已同意。
  function canSendGameplayMoments(cfg, local, game) {
    return canSendMoments(cfg, local) && local.allowGameplayPictures === true
      && cfg.gameplayMomentsSupported === true && matchesModule(game, cfg.gameModule);
  }

  // 一張較早的脈絡、兩張事件前、末張結果；最多四張，避免固定間隔大量上傳。
  function selectMomentFrames(frames, t0) {
    const candidates = frames.filter(f => f.at >= t0 - 25_000 && f.at <= t0 + 1800)
      .sort((a,b) => a.at - b.at);
    const recent = candidates.filter(f => f.at >= t0 - 6500);
    if (recent.length < 2) return [];
    const pick = (list, at) => list.reduce((a,b) => Math.abs(a.at-at) <= Math.abs(b.at-at) ? a : b);
    return [...new Set([
      pick(candidates, t0-20_000), pick(candidates, t0-10_000),
      pick(recent, t0-3000), recent.at(-1)
    ])].sort((a,b)=>a.at-b.at);
  }

  // 本地低成本候選，不是判定高光。分數沒有個人變化時只接受可信的掉血再恢復。
  // 讀不到、陣亡、換局或樣本不連續就放棄；交由雲端看前後畫面決定 NONE 或接話。
  function createArenaMomentTracker() {
    let prev = null, history = [], wound = null;
    function reset() { prev = null; history = []; wound = null; }
    function observe(board, hp, now) {
      const keys = ['人頭-我','人頭-敵','K','D','A'];
      const complete = board && keys.every(k=>Number.isInteger(board[k]));
      if (!complete) { reset(); return false; }
      if (prev && (now-prev.at > 8000 || keys.some(k=>board[k]<prev.board[k]))) reset();
      const death = prev && board.D > prev.board.D;
      if (death) { reset(); prev={board,at:now}; return false; }
      const start = history.find(x=>now-x.at<=9000);
      const burst = start && board['人頭-我']-start.board['人頭-我'] >= 2
        && (board.K-start.board.K + board.A-start.board.A >= 2);
      const valid = Number.isFinite(hp) && hp >= 0 && hp <= 1;
      history = history.filter(x=>now-x.at<=24000);
      if (!valid) {
        if (wound && now-wound.lastSeen>8000) wound=null;
      } else {
        if (wound && (now-wound.at>22000 || now-wound.lastSeen>8000)) wound=null;
        const recent = history.filter(x=>now-x.at<=9000 && x.hp!=null);
        const peak = recent.length ? Math.max(...recent.map(x=>x.hp)) : hp;
        if (!wound && peak-hp >= .30 && hp <= .50) wound={low:hp,at:now,lastSeen:now,k:board.K};
        else if (wound) {
          wound.low=Math.min(wound.low,hp); wound.lastSeen=now;
          if ((now-wound.at>=2500 && hp-wound.low>=.16) || board.K>wound.k) {
            reset(); prev={board,at:now}; history.push({board,at:now,hp}); return true;
          }
        }
      }
      history.push({board,at:now,hp:valid?hp:null}); prev={board,at:now};
      if (burst) { reset(); prev={board,at:now}; history.push({board,at:now,hp:valid?hp:null}); return true; }
      return false;
    }
    return {observe, reset};
  }

  const scoreLabels = ['人頭-我', '人頭-敵', 'K', 'D', 'A'];
  const isArena = name => /^(?:(?:garena|傳說對決)\s*)?(?:arena of valor|aov|傳說對決)$/i.test(String(name || '').normalize('NFKC').trim());

  function gameKey(name, existing) {
    const game = String(name || '').trim();
    if (!isArena(game) || existing.includes(game)) return game;
    return existing.find(isArena) || 'Arena of Valor';
  }

  // 框一次「我方到助攻」整排。已校準過的五欄保留原來的相對間距和 ID。
  function fitScoreboard(zones, rect) {
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)
      || rect.x < 0 || rect.y < 0 || rect.w < 0.08 || rect.h < 0.015
      || rect.x + rect.w > 1.00001 || rect.y + rect.h > 1.00001) return null;
    const fields = scoreLabels.map(label => zones.find(z => z.mode === 'ocr' && z.label === label));
    const rest = zones.filter(z => !fields.includes(z));
    if (rest.length > 7) return null;
    const old = fields.every(Boolean) && fields.map(z => z.rect);
    const left = old && Math.min(...old.map(r => r.x));
    const top = old && Math.min(...old.map(r => r.y));
    const w = old && Math.max(...old.map(r => r.x + r.w)) - left;
    const h = old && Math.max(...old.map(r => r.y + r.h)) - top;
    // 沒有個人框位時使用傳說對決的橫排版型，各欄避開中間的圖示。
    const slots = [[0, 0, .15, 1], [.24, .05, .12, .9], [.49, .18, .15, .65],
      [.66, .18, .14, .65], [.83, .18, .17, .65]];
    return rest.concat(scoreLabels.map((label, i) => {
      const r = old && old[i];
      const [x, y, width, height] = w && h ? [(r.x-left)/w, (r.y-top)/h, r.w/w, r.h/h] : slots[i];
      return { id: fields[i]?.id || 'score-' + i, mode: 'ocr', label, rect: {
        x: rect.x + x * rect.w, y: rect.y + y * rect.h, w: width * rect.w, h: height * rect.h,
      } };
    }));
  }

  // 只讀主播手動標記的兩隊總經濟，兩次連續、同框且合理遞增才接受，避免把商店餘額當成總經濟。
  function createGoldTracker() {
    let prev;
    return (values, now) => {
      const gold = ['我方經濟', '敵方經濟'].map(key => values?.[key]);
      const last = prev;
      if (!gold.every(v => /^[1-9]\d{3,5}$/.test(v) && Number(v) <= 200000)) {
        prev = null;
        return null;
      }
      prev = { gold, now };
      if (!last || now - last.now > 7500 || gold.some((v, i) => v - last.gold[i] < 0 || v - last.gold[i] > 3000)) return null;
      return gold.join('/');
    };
  }

  function matchesModule(game, mod) {
    const key = v => String(v || '').normalize('NFKC').trim().toLowerCase();
    if (mod?.profile === 'manual') return !!game && mod.names.some(n => key(n) === key(game));
    return mod !== null && isArena(game);
  }

  function manualLineup(mine, allies, enemies, heroes, match) {
    const split = s => [...new Set(s.split(/[、,，]/).map(n => n.trim()).filter(Boolean))];
    const ours = [...new Set([mine, ...split(allies)])], theirs = split(enemies);
    if (!mine || [...ours, ...theirs].some(n => !heroes.includes(n))) return null;
    if (ours.length > 5 || theirs.length > 5) return null;
    return { match, mine, allies: ours, enemies: theirs };
  }

  function usesScoreboard(game, zones, mod) {
    return matchesModule(game, mod) && scoreLabels.every(label => zones.some(z => z.mode === 'ocr' && z.label === label));
  }

  // 至少讀到兩隊比分和一個個人數字，避免選單、地圖或圖示上的零星數字進入戰況。
  function readScoreboard(values) {
    const out = {};
    for (const key of scoreLabels) {
      const v = values[key];
      if (/^\d{1,2}$/.test(v)) out[key] = Number(v);
    }
    const own = out['人頭-我'], other = out['人頭-敵'];
    if (own == null || other == null || Object.keys(out).length < 3) return null;
    if (out.K > own || out.A > own || out.D > other || (out.K || 0) + (out.A || 0) > own) return null;
    return out;
  }

  // 對局中的地形、走位和草叢都會變，不用全畫面相似度猜動作。
  function arenaScene(match, scoreVisible) {
    if (scoreVisible) return '對戰中';
    if (!match || /蹲草|草叢|走位|移動|會戰|戰鬥|團戰|對線|打野|推塔|埋伏/.test(match.label)) return null;
    return match.label;
  }

  // 開口/停頓立刻通知，其餘每秒一次。沒有音訊回呼時不製造假的安靜訊號。
  function createMicReporter(send) {
    let current = null, at = 0, quietAt = 0;
    function note(value, now = Date.now()) {
      if (value === current && (value == null || now - at < 1000)) return;
      if (value !== current || now - at >= 4000) quietAt = now;
      current = value;
      at = now;
      send(value);
    }
    return { note, quiet: (now = Date.now()) => current === false && now - at < 4000 && now - quietAt >= 2500 };
  }

  return { createMicReporter, createSpeechQueue, matchScene, canSendMoments, gameKey, isArena, fitScoreboard,
    matchesModule, manualLineup, usesScoreboard, readScoreboard, scoreLabels, arenaScene, canSendGameplayMoments, selectMomentFrames, createArenaMomentTracker, createGoldTracker };
})();

if (typeof module !== 'undefined') module.exports = perceptionCore;
