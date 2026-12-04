import { describe, expect, it } from 'vitest';
import { EMPTY_PAYLOAD_SHA256, sha256Hex, signRequest, uriEncode } from '../../src/storage/sigv4';

// Published examples of "Signature Calculations for the Authorization Header" in the AWS S3 docs.
const ACCESS = 'AKIAIOSFODNN7EXAMPLE';
const SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
const DATE = new Date('2013-05-24T00:00:00Z');

describe('signRequest (AWS test vectors)', () => {
  it('signs GET Object with a Range header', () => {
    const headers = signRequest({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { Range: 'bytes=0-9' },
      payloadHash: EMPTY_PAYLOAD_SHA256,
      accessKey: ACCESS,
      secretKey: SECRET,
      region: 'us-east-1',
      date: DATE,
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
    expect(headers['x-amz-date']).toBe('20130524T000000Z');
  });

  it('signs PUT Object with an encoded key, a body hash and a storage class', () => {
    const body = 'Welcome to Amazon S3.';
    expect(sha256Hex(body)).toBe(
      '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    );
    const headers = signRequest({
      method: 'PUT',
      url: new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'),
      headers: {
        Date: 'Fri, 24 May 2013 00:00:00 GMT',
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
      },
      payloadHash: sha256Hex(body),
      accessKey: ACCESS,
      secretKey: SECRET,
      region: 'us-east-1',
      date: DATE,
    });
    expect(headers.authorization).toContain(
      'Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd',
    );
  });

  it('signs a list request with a query string', () => {
    const headers = signRequest({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
      payloadHash: EMPTY_PAYLOAD_SHA256,
      accessKey: ACCESS,
      secretKey: SECRET,
      region: 'us-east-1',
      date: DATE,
    });
    expect(headers.authorization).toContain(
      'Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
    );
  });

  it('changes the signature when the secret changes', () => {
    const base = {
      method: 'GET',
      url: new URL('http://minio:9000/bucket/key'),
      payloadHash: EMPTY_PAYLOAD_SHA256,
      accessKey: 'a',
      region: 'us-east-1',
      date: DATE,
    };
    const one = signRequest({ ...base, secretKey: 'secret-one' }).authorization;
    const two = signRequest({ ...base, secretKey: 'secret-two' }).authorization;
    expect(one).not.toBe(two);
  });
});

describe('uriEncode', () => {
  it('encodes everything but the unreserved characters', () => {
    expect(uriEncode("a b/c$d*e!f(g)h'i~j-k_l.m")).toBe(
      'a%20b%2Fc%24d%2Ae%21f%28g%29h%27i~j-k_l.m',
    );
  });
});
