import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { signRequest } from './sigv4.ts';

describe('signRequest', () => {
  const input = {
    method: 'POST',
    host: 'webservices.amazon.in',
    path: '/paapi5/getitems',
    region: 'eu-west-1',
    service: 'ProductAdvertisingAPI',
    accessKey: 'AKIDEXAMPLE',
    secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    headers: {
      'content-encoding': 'amz-1.0',
      'content-type': 'application/json; charset=utf-8',
      'x-amz-target': 'com.amazon.paapi5.v1.ProductAdvertisingAPIv1.GetItems',
    },
    payload: '{"ItemIds":["B0CHX1W1XY"]}',
    now: new Date('2024-05-01T12:34:56.789Z'),
  };

  test('produces a stable, well-formed SigV4 authorization header', () => {
    const signed = signRequest(input);
    const auth = signed.headers['authorization'] ?? '';
    assert.ok(auth.startsWith('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20240501/eu-west-1/ProductAdvertisingAPI/aws4_request'), auth);
    assert.match(auth, /SignedHeaders=content-encoding;content-type;host;x-amz-date;x-amz-target/);
    assert.match(auth, /Signature=[0-9a-f]{64}$/);
    assert.equal(signed.headers['x-amz-date'], '20240501T123456Z');
    assert.equal(signed.url, 'https://webservices.amazon.in/paapi5/getitems');
  });

  test('is deterministic for identical input', () => {
    assert.equal(signRequest(input).headers['authorization'], signRequest(input).headers['authorization']);
  });

  test('a changed payload changes the signature', () => {
    const other = signRequest({ ...input, payload: '{"ItemIds":["B0DIFFERENT"]}' });
    assert.notEqual(other.headers['authorization'], signRequest(input).headers['authorization']);
  });

  test('a changed secret changes the signature', () => {
    const other = signRequest({ ...input, secretKey: 'different-secret-key' });
    assert.notEqual(other.headers['authorization'], signRequest(input).headers['authorization']);
  });
});
