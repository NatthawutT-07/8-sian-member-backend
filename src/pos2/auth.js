import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { digest, hashPassword, sessionToken, verifyPassword } from '../shared/security.js';
import { parseBody } from '../shared/http-validation.js';

// Share staff credentials with POS1, but keep POS2 cookies and sessions separate.
const present = (user) => ({
  id: user.id,
  username: user.username,
  displayName: user.displayName,
  role: user.role,
});
export async function mountPos2Auth(router, db, config) {
  const name = config.production ? '__Host-pos2_session' : 'pos2_session';
  const cookie = config.cookieOptions;
  const tokenFrom = (req) =>
    req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(`${name}=`))
      ?.slice(name.length + 1);
  const dummy = await hashPassword(sessionToken());
  const loginInput = z
    .object({
      username: z.string().trim().min(1).max(80),
      password: z.string().min(1).max(128),
    })
    .strict();
  router.post(
    '/login',
    rateLimit({
      windowMs: 15 * 60000,
      limit: 5,
      skipSuccessfulRequests: true,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { message: 'เข้าสู่ระบบบ่อยเกินไป กรุณารอ 15 นาที' },
    }),
    async (req, res) => {
      const data = parseBody(loginInput, req.body, res);
      if (!data) return;
      const user = await db.posUser.findUnique({ where: { username: data.username } });
      const matches = await verifyPassword(data.password, user?.passwordHash || dummy);
      if (!user?.active || !['USER', 'CHEF'].includes(user.role) || !matches) {
        return res.status(401).json({ message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
      }
      const token = sessionToken();
      const expiresAt = new Date(Date.now() + 8 * 3600000);
      await db.$transaction(async (tx) => {
        await tx.pos2StaffSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
        await tx.pos2StaffSession.create({
          data: { tokenHash: digest(token), userId: user.id, expiresAt },
        });
      });
      res.cookie(name, token, { ...cookie, expires: expiresAt });
      res.json({ user: present(user) });
    },
  );
  router.use(async (req, res, next) => {
    const token = tokenFrom(req);
    if (!token) return res.status(401).json({ message: 'กรุณาเข้าสู่ระบบ POS V2' });
    const session = await db.pos2StaffSession.findUnique({
      where: { tokenHash: digest(token) },
      include: { user: true },
    });
    if (
      !session ||
      session.expiresAt <= new Date() ||
      !session.user.active ||
      !['USER', 'CHEF'].includes(session.user.role)
    ) {
      return res.status(401).json({ message: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
    }
    req.pos2User = session.user;
    next();
  });
  router.get('/me', (req, res) => res.json({ user: present(req.pos2User) }));
  router.post('/logout', async (req, res) => {
    await db.pos2StaffSession.deleteMany({ where: { tokenHash: digest(tokenFrom(req)) } });
    res.clearCookie(name, cookie);
    res.json({ message: 'ออกจากระบบแล้ว' });
  });
  router.use((req, res, next) => {
    if (req.pos2User.role !== 'CHEF') return next();
    const kitchen =
      (req.method === 'GET' && req.path === '/kitchen') ||
      (req.method === 'GET' && req.path === '/kitchen/reasons') ||
      (req.method === 'POST' && /^\/kitchen\/[a-fA-F0-9-]{36}\/cancel$/.test(req.path)) ||
      (req.method === 'PATCH' && /^\/kitchen\/[a-fA-F0-9-]{36}$/.test(req.path));
    const testPrint =
      req.method === 'POST' && req.path === '/hardware/prints' && req.body?.kind === 'TEST';
    const printResult =
      req.method === 'PATCH' && /^\/hardware\/prints\/[a-fA-F0-9-]{36}$/.test(req.path);
    if (kitchen || testPrint || printResult) return next();
    res.status(403).json({ message: 'บัญชีครัวใช้งานได้เฉพาะคิวครัวและทดสอบเครื่องพิมพ์' });
  });
}
