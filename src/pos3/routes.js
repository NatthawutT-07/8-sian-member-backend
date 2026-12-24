import { Router } from 'express';

export function mountPos3(app) {
  const router = Router();
  // Read-only scaffold; no access to POS1 sessions, sales, or database models.
  router.get('/status', (_req, res) => {
    res.json({ pos: 'pos3', status: 'scaffold' });
  });
  app.use('/api/pos3', router);
}
