// Cloudflare KV store with automatic in-memory fallback + Anti-Farm & ELO Rating Engine
const memStore = new Map();
const MAX_RANKED_PER_PAIR_HOUR = 3;

export class TttStore {
  constructor(kv) {
    this.kv = kv || null;
  }

  async _getJson(key) {
    if (this.kv) {
      const raw = await this.kv.get(key);
      if (!raw) return null;
      try { return JSON.parse(raw); } catch { return null; }
    }
    const item = memStore.get(key);
    if (!item) return null;
    if (item.exp && Date.now() > item.exp) {
      memStore.delete(key);
      return null;
    }
    return item.val;
  }

  async _putJson(key, val, ttlSec = 0) {
    if (this.kv) {
      const opts = ttlSec > 0 ? { expirationTtl: ttlSec } : undefined;
      await this.kv.put(key, JSON.stringify(val), opts);
      return;
    }
    memStore.set(key, { val, exp: ttlSec > 0 ? Date.now() + ttlSec * 1000 : 0 });
  }

  async getGame(id) {
    return this._getJson(`g:${id}`);
  }

  async saveGame(id, state) {
    return this._putJson(`g:${id}`, state, 7200);
  }

  async getPlayer(uid, name = "Player") {
    const p = await this._getJson(`u:${uid}`);
    if (p) {
      if (name && p.name !== name) p.name = name;
      return p;
    }
    return { id: uid, name, elo: 1000, wins: 0, losses: 0, draws: 0, streak: 0, bestStreak: 0 };
  }

  // Anti-cheat: limit ranked ELO gains between the exact same pair to 3/hour
  async _consumePairQuota(uidA, uidB) {
    const pairKey = uidA < uidB ? `pair:${uidA}:${uidB}` : `pair:${uidB}:${uidA}`;
    const rec = (await this._getJson(pairKey)) || { count: 0 };
    if (rec.count >= MAX_RANKED_PER_PAIR_HOUR) return false;
    rec.count += 1;
    await this._putJson(pairKey, rec, 3600);
    return true;
  }

  /**
   * Records a finished 1v1 PvP match with standard Elo rating + anti-farm protection.
   * outcome: "X" (p1 won) | "O" (p2 won) | "D" (draw)
   */
  async recordPvpResult(p1Info, p2Info, outcome) {
    if (!p1Info?.id || !p2Info?.id || p1Info.id === p2Info.id) {
      return { ranked: false, delta1: 0, delta2: 0 };
    }

    const allowed = await this._consumePairQuota(p1Info.id, p2Info.id);
    if (!allowed) {
      return { ranked: false, delta1: 0, delta2: 0, reason: "pair_limit" };
    }

    const p1 = await this.getPlayer(p1Info.id, p1Info.name);
    const p2 = await this.getPlayer(p2Info.id, p2Info.name);

    const expected1 = 1 / (1 + Math.pow(10, (p2.elo - p1.elo) / 400));
    const score1 = outcome === "X" ? 1 : outcome === "D" ? 0.5 : 0;
    const K = 32;
    const delta1 = Math.round(K * (score1 - expected1));
    const delta2 = -delta1;

    p1.elo = Math.max(100, p1.elo + delta1);
    p2.elo = Math.max(100, p2.elo + delta2);

    if (outcome === "X") {
      p1.wins += 1;
      p1.streak += 1;
      p1.bestStreak = Math.max(p1.bestStreak || 0, p1.streak);
      p2.losses += 1;
      p2.streak = 0;
    } else if (outcome === "O") {
      p2.wins += 1;
      p2.streak += 1;
      p2.bestStreak = Math.max(p2.bestStreak || 0, p2.streak);
      p1.losses += 1;
      p1.streak = 0;
    } else {
      p1.draws += 1;
      p2.draws += 1;
    }

    await Promise.all([
      this._putJson(`u:${p1.id}`, p1),
      this._putJson(`u:${p2.id}`, p2),
    ]);
    await this._updateLeaderboard([p1, p2]);
    return { ranked: true, delta1, delta2, elo1: p1.elo, elo2: p2.elo };
  }

  async _updateLeaderboard(players) {
    const board = (await this._getJson("lb:elo")) || [];
    for (const p of players) {
      const idx = board.findIndex((e) => e.id === p.id);
      const entry = { id: p.id, name: p.name, elo: p.elo, wins: p.wins, streak: p.streak };
      if (idx >= 0) board[idx] = entry;
      else board.push(entry);
    }
    board.sort((a, b) => b.elo - a.elo || b.wins - a.wins);
    if (board.length > 25) board.length = 25;
    await this._putJson("lb:elo", board);
  }

  async getLeaderboard() {
    return (await this._getJson("lb:elo")) || [];
  }
}
