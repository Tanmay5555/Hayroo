import request from 'supertest';
import { describe, it, expect } from '@jest/globals';
import app from '../app.js';

describe('Phase 0 Security — Strict CORS Origin Allowlist (BUG-02)', () => {
  it('allows exact whitelisted production origin https://hayroo-mocha.vercel.app', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://hayroo-mocha.vercel.app');

    expect(res.statusCode).toEqual(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://hayroo-mocha.vercel.app');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('rejects lookalike domain https://evil-vercel.app.com with 403', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://evil-vercel.app.com');

    expect(res.statusCode).toEqual(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects arbitrary third-party vercel app https://attacker.vercel.app with 403', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://attacker.vercel.app');

    expect(res.statusCode).toEqual(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects subdomain spoofing https://vercel.app.attacker.com with 403', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://vercel.app.attacker.com');

    expect(res.statusCode).toEqual(403);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
