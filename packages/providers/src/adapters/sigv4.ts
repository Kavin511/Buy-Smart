import { createHash, createHmac } from 'node:crypto';

/**
 * AWS Signature Version 4 for Amazon's Product Advertising API.
 *
 * PA-API is the only marketplace integration here that needs request signing,
 * and it is worth doing properly: PA-API is the sanctioned, ToS-clean way to
 * read Amazon prices, so the alternative to these ~60 lines is scraping a site
 * that does not want to be scraped.
 */

export interface SignInput {
  readonly method: string;
  readonly host: string;
  readonly path: string;
  readonly region: string;
  readonly service: string;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly payload: string;
  /** Injectable so the signature is deterministic under test. */
  readonly now?: Date;
}

const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key: Buffer | string, value: string): Buffer => createHmac('sha256', key).update(value, 'utf8').digest();

export interface SignedRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export function signRequest(input: SignInput): SignedRequest {
  const now = input.now ?? new Date();
  const amzDate = `${now.toISOString().replace(/[:-]|\.\d{3}/g, '').slice(0, 15)}Z`;
  const dateStamp = amzDate.slice(0, 8);

  // The signed header set must include host and x-amz-date.
  const headers: Record<string, string> = {
    ...Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])),
    host: input.host,
    'x-amz-date': amzDate,
  };

  const sortedNames = Object.keys(headers).sort();
  const canonicalHeaders = sortedNames.map((name) => `${name}:${headers[name]}\n`).join('');
  const signedHeaders = sortedNames.join(';');
  const payloadHash = sha256Hex(input.payload);

  const canonicalRequest = [
    input.method.toUpperCase(),
    input.path,
    '', // PA-API takes no query string
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${input.secretKey}`, dateStamp), input.region), input.service),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `https://${input.host}${input.path}`,
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    body: input.payload,
  };
}
