import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseApiJsonResponse,
  ApiResponseError,
  HTML_FALLBACK_ERROR_MESSAGE,
} from '../src/utils/apiResponse';

async function runTests() {
  console.log('=== RUNNING API RESPONSE & BACKEND CONFIG REGRESSION TESTS ===');

  // 1. Detect HTTP 200 HTML SPA fallback response (root cause of "Server Status 200")
  {
    const htmlRes = new Response('<!doctype html><html><body><div id="root"></div></body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
    await assert.rejects(
      () => parseApiJsonResponse(htmlRes, 'Failed to create user'),
      (err: any) => {
        assert.ok(err instanceof ApiResponseError);
        assert.equal(err.message, HTML_FALLBACK_ERROR_MESSAGE);
        assert.equal(err.code, 'HTML_INSTEAD_OF_JSON');
        return true;
      }
    );
    console.log('✓ PASSED: HTTP 200 HTML fallback explicitly rejected with clear error');
  }

  // 2. Detect HTML body even if Content-Type header is omitted
  {
    const htmlNoCtRes = new Response('<!DOCTYPE html><html></html>', { status: 200 });
    await assert.rejects(
      () => parseApiJsonResponse(htmlNoCtRes, 'Failed to create user'),
      (err: any) => err.code === 'HTML_INSTEAD_OF_JSON'
    );
    console.log('✓ PASSED: HTML body without Content-Type rejected');
  }

  // 3. Reject empty body on HTTP 200 instead of silently creating {}
  {
    const emptyRes = new Response('', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(
      () => parseApiJsonResponse(emptyRes, 'Failed to create user'),
      (err: any) => err.code === 'EMPTY_RESPONSE'
    );
    console.log('✓ PASSED: Empty response body rejected');
  }

  // 4. Reject malformed JSON instead of returning {}
  {
    const badJsonRes = new Response('{not-valid-json', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(
      () => parseApiJsonResponse(badJsonRes, 'Failed to create user'),
      (err: any) => err.code === 'MALFORMED_JSON'
    );
    console.log('✓ PASSED: Malformed JSON rejected');
  }

  // 5. Preserve structured backend error message and error code on HTTP 4xx/5xx
  {
    const errRes = new Response(
      JSON.stringify({
        success: false,
        error: 'The email address is already registered.',
        code: 'auth/email-already-in-use',
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
    await assert.rejects(
      () => parseApiJsonResponse(errRes, 'Failed to change Login ID'),
      (err: any) => {
        assert.equal(err.status, 400);
        assert.equal(err.code, 'auth/email-already-in-use');
        assert.equal(err.message, 'The email address is already registered.');
        return true;
      }
    );
    console.log('✓ PASSED: Structured backend JSON error and code preserved');
  }

  // 6. Accept valid HTTP 200 JSON success payload
  {
    const okRes = new Response(
      JSON.stringify({ success: true, uid: 'u123', message: 'User created successfully.' }),
      { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
    const parsed = await parseApiJsonResponse(okRes, 'Failed to create user');
    assert.equal(parsed.success, true);
    assert.equal(parsed.uid, 'u123');
    console.log('✓ PASSED: Valid JSON success payload parsed cleanly');
  }

  // 7. Verify firebase.json has /api/** Cloud Run rewrite BEFORE ** SPA fallback
  {
    const firebaseJson = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'firebase.json'), 'utf8')
    );
    const rewrites = firebaseJson?.hosting?.rewrites || [];
    assert.ok(Array.isArray(rewrites) && rewrites.length >= 2, 'Expected at least 2 hosting rewrites');
    const apiIdx = rewrites.findIndex((r: any) => r.source === '/api/**');
    const spaIdx = rewrites.findIndex((r: any) => r.source === '**');
    assert.ok(apiIdx !== -1, 'Missing /api/** rewrite');
    assert.ok(spaIdx !== -1, 'Missing ** SPA rewrite');
    assert.ok(apiIdx < spaIdx, '/api/** rewrite MUST appear before ** rewrite');
    assert.equal(rewrites[apiIdx]?.run?.serviceId, 'kns-gp-lms-api');
    assert.equal(rewrites[apiIdx]?.run?.region, 'asia-east1');
    assert.equal(rewrites[spaIdx]?.destination, '/index.html');
    console.log('✓ PASSED: firebase.json rewrite ordering and Cloud Run target verified');
  }

  console.log('=== ALL API RESPONSE & BACKEND CONFIG TESTS PASSED ===');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
