import { describe, it, expect } from 'vitest';
import {
  verifyAdminCredentials,
  signAdminSessionToken,
  verifyAdminSessionToken,
} from '../utils/adminAuth';

describe('adminAuth', () => {
  it('authenticates local dev admin credentials and rejects invalid ones', () => {
    expect(verifyAdminCredentials('admin', 'admin123')).toBe(true);
    expect(verifyAdminCredentials('admin', 'wrong')).toBe(false);
    expect(verifyAdminCredentials('user@example.com', 'admin123')).toBe(false);
  });

  it('signs and verifies admin session tokens', () => {
    const token = signAdminSessionToken('admin', false);
    const payload = verifyAdminSessionToken(token);
    expect(payload?.role).toBe('admin');
    expect(payload?.uid).toBe('admin:admin');
    expect(verifyAdminSessionToken(`${token}tampered`)).toBeNull();
  });
});
