import { AsyncLocalStorage } from 'node:async_hooks';

const context = new AsyncLocalStorage();

export function withDatabaseScope(organizationId, work) {
  if (typeof organizationId !== 'string' || !organizationId.trim()) throw new Error('Organization scope is required.');
  return context.run({ tenant: organizationId.trim() }, work);
}

// Trusted authentication/bootstrap/maintenance paths only. Never derive this
// privilege from a request header, a request body, or client-side roles.
export function withControlDatabase(work) { return context.run({ control: true }, work); }

export function scopedDatabase(runtime, control) {
  return {
    async connect() {
      const scope = context.getStore();
      const client = await (scope?.control ? control : runtime).connect();
      if (!scope?.tenant) return client;
      let active = false;
      const query = async (...args) => {
        try { return await client.query(...args); }
        catch (error) {
          if (error.code === '42501') throw Object.assign(new Error('Operation is outside your organization scope.'), { status: 403, code: '42501' });
          throw error;
        }
      };
      const begin = async (sql = 'BEGIN', params) => {
        const result = await query(sql, params);
        active = true;
        await query("SELECT set_config('iridai.tenant_id', $1, true)", [scope.tenant]);
        return result;
      };
      const scopedClient = {
        async query(sql, params) {
          const text = typeof sql === 'string' ? sql : sql.text;
          if (/^\s*(BEGIN|START TRANSACTION)\b/i.test(text)) {
            const result = await begin(sql, params);
            scope.transactionClient = scopedClient;
            return result;
          }
          if (/^\s*(COMMIT|ROLLBACK)\s*;?\s*$/i.test(text)) {
            const result = await query(sql, params);
            active = false;
            if (scope.transactionClient === scopedClient) delete scope.transactionClient;
            return result;
          }
          if (active) return query(sql, params);
          try {
            await begin();
            const result = await query(sql, params);
            await query('COMMIT');
            active = false;
            return result;
          } catch (error) {
            try { await client.query('ROLLBACK'); active = false; }
            catch { active = true; } // destroy if cleanup did not clear scope
            throw error;
          }
        },
        // Destroy an abandoned transaction instead of returning tenant state to
        // another request. Normal commits use transaction-local scope only.
        release(error) {
          if (scope.transactionClient === scopedClient) delete scope.transactionClient;
          client.release(error || active);
        },
      };
      return scopedClient;
    },
    async query(sql, params) {
      // Helpers called from an explicit request transaction must share its
      // connection; opening another can exhaust a pool and break atomicity.
      const transaction = context.getStore()?.transactionClient;
      if (transaction) return transaction.query(sql, params);
      const client = await this.connect();
      try { return await client.query(sql, params); }
      finally { client.release(); }
    },
    async end() { await runtime.end(); if (control !== runtime) await control.end(); },
  };
}
