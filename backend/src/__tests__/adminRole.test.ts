import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { resolveAdminRole } from '../middleware/auth';
import { env } from '../config/env';

describe('resolveAdminRole (ADMIN_EMAILS allowlist)', () => {
  const original = env.adminEmailsList;

  beforeEach(() => {
    env.adminEmailsList = ['ahireom2137@gmail.com', 'mod@example.com'];
  });

  afterEach(() => {
    env.adminEmailsList = original;
  });

  it('grants admin to a verified allowlisted Google account', () => {
    expect(
      resolveAdminRole({
        email: 'ahireom2137@gmail.com',
        emailVerified: true,
      })
    ).toBe('admin');
  });

  it('grants admin to a custom-claim admin regardless of allowlist', () => {
    expect(
      resolveAdminRole({ email: 'someone@gmail.com', emailVerified: true, customAdmin: true })
    ).toBe('admin');
  });

  it('grants admin to a Firestore role=admin user', () => {
    expect(
      resolveAdminRole({ email: 'someone@gmail.com', emailVerified: true, firestoreRole: 'admin' })
    ).toBe('admin');
  });

  it('does NOT grant admin to an unverified allowlisted email', () => {
    expect(
      resolveAdminRole({ email: 'ahireom2137@gmail.com', emailVerified: false })
    ).toBe('user');
  });

  it('does NOT grant admin to a non-allowlisted verified user', () => {
    expect(resolveAdminRole({ email: 'normal@gmail.com', emailVerified: true })).toBe('user');
  });

  it('matches the allowlist case-insensitively', () => {
    expect(
      resolveAdminRole({ email: 'AhireOM2137@GMAIL.com', emailVerified: true })
    ).toBe('admin');
  });

  it('restores original env after tests', () => {
    env.adminEmailsList = original;
  });
});