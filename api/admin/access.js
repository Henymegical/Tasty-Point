import { adminAccessConfigured, isAdminUser } from '../../lib/serverAdmin.js';
import { getAuthenticatedUser } from '../../lib/serverPush.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ isAdmin: false, error: 'Нужно войти в аккаунт.' });
    return res.status(200).json({
      isAdmin: isAdminUser(user),
      configured: adminAccessConfigured()
    });
  } catch (error) {
    console.error('Admin access check failed:', error);
    return res.status(500).json({ isAdmin: false, error: 'Не удалось проверить права доступа.' });
  }
}
