import { describe, expect, test } from 'bun:test';
import { emailDomainAllowed, instanceRoleFromClaims } from './auth-policy.ts';

describe('emailDomainAllowed', () => {
  test('an empty allow-list admits every domain', () => {
    expect(emailDomainAllowed('a@anywhere.test', [])).toBe(true);
  });

  test('only exact listed domains are admitted, ignoring case', () => {
    const allowed = ['example.com'];
    expect(emailDomainAllowed('Ada@Example.COM', allowed)).toBe(true);
    expect(emailDomainAllowed('ada@mail.example.com', allowed)).toBe(false);
    expect(emailDomainAllowed('ada@example.com.evil.test', allowed)).toBe(false);
    expect(emailDomainAllowed('not-an-email', allowed)).toBe(false);
  });
});

describe('instanceRoleFromClaims', () => {
  const admin = { claim: 'groups', values: ['tail-admins'] };

  test('a matching value in an array or string claim grants admin', () => {
    expect(instanceRoleFromClaims({ groups: ['staff', 'tail-admins'] }, admin)).toBe('admin');
    expect(instanceRoleFromClaims({ groups: 'tail-admins' }, admin)).toBe('admin');
  });

  test('a missing, different, or non-string claim gives a plain user', () => {
    expect(instanceRoleFromClaims({}, admin)).toBe('user');
    expect(instanceRoleFromClaims({ groups: ['staff'] }, admin)).toBe('user');
    expect(instanceRoleFromClaims({ groups: [{ name: 'tail-admins' }] }, admin)).toBe('user');
    expect(instanceRoleFromClaims({ roles: ['tail-admins'] }, admin)).toBe('user');
  });
});
