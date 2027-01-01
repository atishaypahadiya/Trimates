// A file store for an app that keeps its files in MinIO or S3 and asks for it at start: the calls those clients make
// most, answered from memory. It checks no key and no policy, so nothing seen through it proves anything of the app.
//   node store.mjs <port>
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_OBJECT = 32 * 1024 * 1024;
const MAX_ALL = 256 * 1024 * 1024;
const NAMED = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' };
const xml = (s) => String(s).replace(/[<>&"']/g, (c) => NAMED[c]);
const NS = 'xmlns="http://s3.amazonaws.com/doc/2006-03-01/"';
const md5 = (b) => `"${createHash('md5').update(b).digest('hex')}"`;

// A body signed in pieces: each has its length in hex and its signature on a line before it.
export function unchunked(body) {
  const out = [];
  for (let at = 0; at < body.length; ) {
    const end = body.indexOf('\r\n', at);
    const size = end < 0 ? NaN : parseInt(body.toString('latin1', at, end), 16);
    if (!(size > 0)) break;
    out.push(body.subarray(end + 2, end + 2 + size));
    at = end + 2 + size + 2;
  }
  return Buffer.concat(out);
}

// What answers a request, for one server or for two that hold the same files.
export function store() {
  const buckets = new Map();
  const uploads = new Map();
  let held = 0;
  let writes = 0;
  const fail = (res, status, code, head) => {
    const body = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`;
    res.writeHead(status, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body) });
    res.end(head ? undefined : body);
  };
  const say = (res, inner, headers = {}) => {
    const body = `<?xml version="1.0" encoding="UTF-8"?>${inner}`;
    res.writeHead(200, { 'content-type': 'application/xml', 'content-length': Buffer.byteLength(body), ...headers });
    res.end(body);
  };
  const keep = (bucket, key, body, type) => {
    held += body.length - (bucket.get(key)?.body.length ?? 0);
    const o = { body, type: type ?? 'application/octet-stream', at: new Date(), etag: md5(body) };
    bucket.set(key, o);
    return o;
  };
  const drop = (bucket, key) => {
    held -= bucket.get(key)?.body.length ?? 0;
    bucket.delete(key);
  };

  function answer(req, res, body) {
    const url = new URL(req.url, 'http://store');
    const q = url.searchParams;
    // bucket.localhost: how the AWS client names a bucket unless it is told to use the path.
    const byHost = /^(.+)\.localhost(?::\d+)?$/i.exec(req.headers.host ?? '')?.[1];
    const parts = decodeURIComponent(url.pathname).slice(1).split('/');
    const name = byHost ?? parts.shift();
    const key = parts.join('/');
    const m = req.method;
    if (m !== 'GET' && m !== 'HEAD') writes++;
    if (!name) return m === 'GET' ? say(res, `<ListAllMyBucketsResult ${NS}><Owner><ID>trimates</ID></Owner><Buckets>${[...buckets].map(([n, b]) => `<Bucket><Name>${xml(n)}</Name><CreationDate>${b.made.toISOString()}</CreationDate></Bucket>`).join('')}</Buckets></ListAllMyBucketsResult>`, { 'x-trimates-writes': String(writes) }) : fail(res, 405, 'MethodNotAllowed');
    const bucket = buckets.get(name);
    if (!key && m === 'PUT' && ![...q.keys()].some((k) => k !== 'x-id')) {
      if (bucket) return fail(res, 409, 'BucketAlreadyOwnedByYou');
      buckets.set(name, Object.assign(new Map(), { made: new Date(), told: new Map() }));
      res.writeHead(200, { location: `/${name}`, 'content-length': 0 });
      return res.end();
    }
    if (!bucket) return fail(res, 404, 'NoSuchBucket', m === 'HEAD');
    if (!key) {
      const about = ['policy', 'cors', 'lifecycle', 'versioning', 'tagging', 'encryption', 'notification', 'publicAccessBlock', 'ownershipControls', 'acl'].find((k) => q.has(k));
      if (about) {
        if (m === 'PUT') bucket.told.set(about, body);
        else if (m === 'DELETE') bucket.told.delete(about);
        else {
          const told = bucket.told.get(about);
          if (told) return res.writeHead(200, { 'content-type': about === 'policy' ? 'application/json' : 'application/xml', 'content-length': told.length }).end(told);
          if (about === 'versioning') return say(res, `<VersioningConfiguration ${NS}/>`);
          return fail(res, 404, about === 'policy' ? 'NoSuchBucketPolicy' : about === 'cors' ? 'NoSuchCORSConfiguration' : 'NoSuchConfiguration');
        }
        return m === 'DELETE' || about === 'policy' ? res.writeHead(204).end() : res.writeHead(200, { 'content-length': 0 }).end();
      }
      if (m === 'HEAD') return res.writeHead(200, { 'x-amz-bucket-region': 'us-east-1', 'content-length': 0 }).end();
      if (m === 'GET' && q.has('location')) return say(res, `<LocationConstraint ${NS}/>`);
      // A client asks for an upload it left unfinished before a new one: here it never finds one.
      if (m === 'GET' && q.has('uploads')) return say(res, `<ListMultipartUploadsResult ${NS}><Bucket>${xml(name)}</Bucket><IsTruncated>false</IsTruncated></ListMultipartUploadsResult>`);
      if (m === 'GET') {
        const prefix = q.get('prefix') ?? '';
        const cut = q.get('delimiter');
        const max = Math.min(Number(q.get('max-keys') ?? 1000) || 0, 1000);
        const after = q.get('continuation-token') ?? q.get('start-after') ?? q.get('marker') ?? '';
        const folders = new Set();
        const found = [];
        let more = false;
        for (const k of [...bucket.keys()].filter((x) => x.startsWith(prefix) && x > after).sort()) {
          const to = cut ? k.indexOf(cut, prefix.length) : -1;
          if (found.length + folders.size >= max && !(to >= 0 && folders.has(k.slice(0, to + cut.length)))) {
            more = true;
            break;
          }
          if (to >= 0) folders.add(k.slice(0, to + cut.length));
          else found.push(k);
        }
        const last = found.at(-1) ?? '';
        return say(res, `<ListBucketResult ${NS}><Name>${xml(name)}</Name><Prefix>${xml(prefix)}</Prefix><MaxKeys>${max}</MaxKeys><KeyCount>${found.length + folders.size}</KeyCount><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${xml(last)}</NextContinuationToken><NextMarker>${xml(last)}</NextMarker>` : ''}${found.map((k) => { const o = bucket.get(k); return `<Contents><Key>${xml(k)}</Key><LastModified>${o.at.toISOString()}</LastModified><ETag>${xml(o.etag)}</ETag><Size>${o.body.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`; }).join('')}${[...folders].map((f) => `<CommonPrefixes><Prefix>${xml(f)}</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`);
      }
      if (m === 'POST' && q.has('delete')) {
        const plain = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        const keys = [...body.toString('utf8').matchAll(/<Key>([^<]*)<\/Key>/g)].map((k) => plain(k[1]));
        keys.forEach((k) => drop(bucket, k));
        return say(res, `<DeleteResult ${NS}>${keys.map((k) => `<Deleted><Key>${xml(k)}</Key></Deleted>`).join('')}</DeleteResult>`);
      }
      if (m === 'DELETE') {
        if (bucket.size) return fail(res, 409, 'BucketNotEmpty');
        buckets.delete(name);
        return res.writeHead(204).end();
      }
      return fail(res, 501, 'NotImplemented');
    }
    if (m === 'POST' && q.has('uploads')) {
      const id = randomUUID();
      uploads.set(id, { type: req.headers['content-type'], parts: new Map() });
      return say(res, `<InitiateMultipartUploadResult ${NS}><Bucket>${xml(name)}</Bucket><Key>${xml(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    const upload = q.has('uploadId') ? uploads.get(q.get('uploadId')) : undefined;
    if (q.has('uploadId') && !upload) return fail(res, 404, 'NoSuchUpload');
    if (upload && m === 'PUT') {
      held += body.length;
      upload.parts.set(Number(q.get('partNumber')), body);
      return res.writeHead(200, { etag: md5(body), 'content-length': 0 }).end();
    }
    if (upload) {
      const all = [...upload.parts].sort((a, b) => a[0] - b[0]).map((p) => p[1]);
      held -= all.reduce((n, p) => n + p.length, 0);
      uploads.delete(q.get('uploadId'));
      if (m === 'DELETE') return res.writeHead(204).end();
      const o = keep(bucket, key, Buffer.concat(all), upload.type);
      return say(res, `<CompleteMultipartUploadResult ${NS}><Location>http://${xml(req.headers.host)}/${xml(name)}/${xml(key)}</Location><Bucket>${xml(name)}</Bucket><Key>${xml(key)}</Key><ETag>${xml(o.etag)}</ETag></CompleteMultipartUploadResult>`);
    }
    if (m === 'PUT' && ['acl', 'tagging'].some((k) => q.has(k))) return res.writeHead(200, { 'content-length': 0 }).end();
    if (m === 'PUT' && req.headers['x-amz-copy-source']) {
      const [from, ...rest] = decodeURIComponent(req.headers['x-amz-copy-source']).replace(/^\//, '').split('?')[0].split('/');
      const old = buckets.get(from)?.get(rest.join('/'));
      if (!old) return fail(res, 404, 'NoSuchKey');
      const o = keep(bucket, key, old.body, old.type);
      return say(res, `<CopyObjectResult ${NS}><LastModified>${o.at.toISOString()}</LastModified><ETag>${xml(o.etag)}</ETag></CopyObjectResult>`);
    }
    if (m === 'PUT') {
      const o = keep(bucket, key, body, req.headers['content-type']);
      return res.writeHead(200, { etag: o.etag, 'content-length': 0 }).end();
    }
    if (m === 'DELETE') {
      drop(bucket, key);
      return res.writeHead(204).end();
    }
    const o = bucket.get(key);
    if ((m !== 'GET' && m !== 'HEAD') || !o) return o ? fail(res, 501, 'NotImplemented') : fail(res, 404, 'NoSuchKey', m === 'HEAD');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const from = range ? Number(range[1]) : 0;
    if (range && from >= o.body.length) return fail(res, 416, 'InvalidRange', m === 'HEAD');
    const part = o.body.subarray(from, range?.[2] ? Number(range[2]) + 1 : undefined);
    res.writeHead(range ? 206 : 200, { 'content-type': o.type, 'content-length': part.length, etag: o.etag, 'last-modified': o.at.toUTCString(), 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${from}-${from + part.length - 1}/${o.body.length}` } : {}) });
    res.end(m === 'HEAD' ? undefined : part);
  }

  return (req, res) => {
    const got = [];
    let size = 0;
    req.on('data', (d) => {
      size += d.length;
      if (size <= MAX_OBJECT) got.push(d);
    });
    req.on('end', () => {
      if (size > MAX_OBJECT || held + size > MAX_ALL) return fail(res, 400, 'EntityTooLarge');
      const body = Buffer.concat(got);
      const pieces = /^STREAMING-/.test(req.headers['x-amz-content-sha256'] ?? '') || /aws-chunked/.test(req.headers['content-encoding'] ?? '');
      try {
        answer(req, res, pieces ? unchunked(body) : body);
      } catch {
        if (!res.headersSent) fail(res, 400, 'InvalidRequest');
      }
    });
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]);
  const files = store();
  createServer(files).listen(port, '127.0.0.1');
  // localhost is either of the two, by what the client asks first; a machine without the second does without.
  createServer(files).on('error', () => {}).listen(port, '::1');
}
