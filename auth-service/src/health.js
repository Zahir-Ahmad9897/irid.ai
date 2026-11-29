// Dependency readiness is separate from process liveness. Never expose DB errors.
export function createReadinessHandler(database) {
  return async (_request, response) => {
    try {
      await database.query({ text: 'SELECT 1 AS ready', query_timeout: 3000 });
      return response.json({ status: 'healthy', databaseReady: true });
    } catch {
      response.set('Retry-After', '5');
      return response.status(503).json({ status: 'degraded', databaseReady: false });
    }
  };
}
