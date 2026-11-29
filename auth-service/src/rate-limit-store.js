import { createHmac } from 'node:crypto';

// Atomic PostgreSQL upserts share a limit across processes and replicas.
export class PostgresRateLimitStore {
  localKeys = false;
  constructor(database, scope, secret) {
    if (!secret) throw new Error('A secret is required for rate-limit key hashing.');
    this.database = database;
    this.scope = scope;
    this.secret = secret;
    this.prefix = `${scope}:`;
  }
  init(options) { this.windowMs = options.windowMs; }
  hash(key) { return createHmac('sha256', this.secret).update(String(key)).digest('hex'); }
  async increment(key) {
    const result = await this.database.query(`
      INSERT INTO auth_rate_limit_counters(scope,key_hash,hits,expires_at)
      VALUES($1,$2,1,clock_timestamp()+$3*interval '1 millisecond')
      ON CONFLICT(scope,key_hash) DO UPDATE SET
        hits=CASE WHEN auth_rate_limit_counters.expires_at<=clock_timestamp()
          THEN 1 ELSE auth_rate_limit_counters.hits+1 END,
        expires_at=CASE WHEN auth_rate_limit_counters.expires_at<=clock_timestamp()
          THEN clock_timestamp()+$3*interval '1 millisecond'
          ELSE auth_rate_limit_counters.expires_at END
      RETURNING hits,expires_at`, [this.scope, this.hash(key), this.windowMs]);
    return { totalHits: result.rows[0].hits, resetTime: new Date(result.rows[0].expires_at) };
  }
  async decrement(key) {
    await this.database.query('UPDATE auth_rate_limit_counters SET hits=GREATEST(0,hits-1) WHERE scope=$1 AND key_hash=$2', [this.scope, this.hash(key)]);
  }
  async resetKey(key) {
    await this.database.query('DELETE FROM auth_rate_limit_counters WHERE scope=$1 AND key_hash=$2', [this.scope, this.hash(key)]);
  }
}

export async function purgeExpiredAuthRateLimits(database) {
  // Bounded cleanup: a hostile source cannot turn a sweep into a huge delete.
  await database.query(`DELETE FROM auth_rate_limit_counters WHERE (scope,key_hash) IN
    (SELECT scope,key_hash FROM auth_rate_limit_counters WHERE expires_at<clock_timestamp()
     ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
}
