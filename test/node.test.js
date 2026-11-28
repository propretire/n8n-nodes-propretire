'use strict';

// The nodes against a stand-in PropRetire on this machine: what each step
// sends, what a refusal says, and what the trigger does with a post. The
// steps themselves are steps.json, which the backend's apps test writes from
// the API spec and holds to it.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');

const { PropRetire, testing } = require('../dist/nodes/PropRetire/PropRetire.node.js');
const { PropRetireTrigger, testing: hooks } = require('../dist/nodes/PropRetire/PropRetireTrigger.node.js');
const table = require('../nodes/PropRetire/steps.json');

let server;
let site;
let seen = [];
let answer = () => ({ status: 200, body: {} });

before(async () => {
  server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks);
      const one = {
        method: request.method,
        url: request.url,
        auth: request.headers.authorization,
        type: request.headers['content-type'] || '',
        raw,
      };
      seen.push(one);
      const { status, body } = answer(one);
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(body === undefined ? '' : JSON.stringify(body));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// context is what n8n hands a node, for one item with these parameters.
const context = (parameters, extra = {}) => {
  const node = { id: 'node-1', name: 'PropRetire', type: 'propRetire', typeVersion: 1, parameters: {} };
  return {
    getInputData: () => [{ json: {} }],
    getNodeParameter: (name, _i, fallback) => (name in parameters ? parameters[name] : fallback),
    getNode: () => node,
    getExecutionId: () => extra.executionId || 'execution-1',
    getCredentials: async () => ({ apiKey: 'pr_live_test', site }),
    continueOnFail: () => false,
    helpers: {
      httpRequestWithAuthentication: async function (_name, options) {
        const url = new URL(options.url);
        for (const [k, v] of Object.entries(options.qs || {})) url.searchParams.set(k, v);
        const response = await fetch(url, {
          method: options.method,
          headers: { Authorization: 'Bearer pr_live_test', 'Content-Type': 'application/json' },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        const text = await response.text();
        return { statusCode: response.status, body: text ? JSON.parse(text) : undefined };
      },
      httpRequest: async (options) => {
        const response = await fetch(options.url, { method: options.method, body: options.body });
        return { statusCode: response.status };
      },
      assertBinaryData: () => ({ fileName: 'statement.pdf', mimeType: 'application/pdf' }),
      getBinaryDataBuffer: async () => Buffer.from('%PDF-1.7 a statement'),
      returnJsonArray: (rows) => rows.map((json) => ({ json })),
    },
    ...extra,
  };
};

const run = async (parameters, extra) => {
  const node = new PropRetire();
  return node.execute.call(context(parameters, extra));
};
const bodyOf = (one) => JSON.parse(one.raw.toString('utf8'));

test('each step of the table is an operation, and each field shows on its own step', () => {
  const { properties } = new PropRetire().description;
  const operations = properties[0].options.map((one) => one.value);
  assert.equal(properties[0].default, table.steps[0].id);
  assert.deepEqual(operations, table.steps.map((step) => step.id));
  const shown = new Set();
  for (const p of properties.slice(1)) {
    const key = `${p.displayOptions.show.operation[0]}.${p.name}`;
    assert.ok(!shown.has(key), `${key} is drawn twice`);
    shown.add(key);
  }
});

test('Add client sends one client, with an operationId a retry of the run repeats', async () => {
  seen = [];
  answer = () => ({ status: 201, body: { added: 1, rows: [{ line: 1 }], clients: [] } });
  const parameters = {
    operation: 'addClients',
    additionalFields: { name: 'Jordan', lastName: 'Lee', email: 'jordan@example.com', externalId: 'crm-1' },
  };
  const [out] = await run(parameters);
  await run(parameters);
  await run(parameters, { executionId: 'execution-2' });
  assert.equal(out[0].json.added, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].url, '/api/v1/clients');
  assert.equal(seen[0].auth, 'Bearer pr_live_test');
  const body = bodyOf(seen[0]);
  assert.deepEqual(body.clients, [{ name: 'Jordan', lastName: 'Lee', email: 'jordan@example.com', externalId: 'crm-1' }]);
  assert.match(body.operationId, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(bodyOf(seen[1]).operationId, body.operationId);
  assert.notEqual(bodyOf(seen[2]).operationId, body.operationId);
});

test('Find client asks by query, and answers one item for each client', async () => {
  seen = [];
  answer = () => ({ status: 200, body: [{ id: 'a' }, { id: 'b' }] });
  const [out] = await run({ operation: 'findClients', additionalFields: { email: 'jordan@example.com' } });
  assert.equal(seen[0].method, 'GET');
  assert.equal(seen[0].url, '/api/v1/clients?email=jordan%40example.com');
  assert.deepEqual(out.map((one) => one.json.id), ['a', 'b']);
});

test('Add drafts sends each set of rows as a list, nested rows too, and leaves out a field a row holds only as its default', async () => {
  seen = [];
  answer = () => ({ status: 201, body: { id: 'x', drafts: [] } });
  await run({
    operation: 'addDrafts',
    portfolioId: 'client-1',
    additionalFields: {
      properties: {
        items: [
          {
            address: '1 Example St',
            valueCents: 85000000,
            purchasePriceCents: 0,
            use: '',
            owners: { items: [{ name: 'Jordan Lee', sharePercent: 50 }] },
          },
        ],
      },
      livingExpenses: { items: [{ name: 'Rates', amountCents: 0, frequency: 'yearly', effectiveFrom: '' }] },
    },
  });
  assert.equal(seen[0].url, '/api/v1/clients/client-1/drafts');
  const body = bodyOf(seen[0]);
  assert.deepEqual(body.properties, [
    { address: '1 Example St', valueCents: 85000000, owners: [{ name: 'Jordan Lee', sharePercent: 50 }] },
  ]);
  assert.deepEqual(body.livingExpenses, [{ name: 'Rates', amountCents: 0, frequency: 'yearly' }], 'a required 0 is kept');
  assert.ok(body.operationId);
});

test("a refusal says PropRetire's code, what the key needs and each field", async () => {
  answer = () => ({ status: 403, body: { error: { code: 'key_cannot', params: { needs: 'send' } } } });
  await assert.rejects(
    run({ operation: 'sendReport', portfolioId: 'c', confirmedRecipientEmails: ['a@example.com'], documents: { items: [{ kind: 'portfolio_position' }] } }),
    (error) => error.message === 'PropRetire refused this: key_cannot' && error.description === 'the key needs send',
  );
  answer = () => ({ status: 422, body: { error: { code: 'validation_error', fields: { 'clients.0.email': 'invalid' } } } });
  await assert.rejects(
    run({ operation: 'addClients', additionalFields: { name: 'J', email: 'nope' } }),
    (error) => error.description === 'clients.0.email: invalid',
  );
});

test('with Continue on fail, a refusal is an item n8n can send down its error output', async () => {
  answer = () => ({ status: 403, body: { error: { code: 'key_cannot', params: { needs: 'send' } } } });
  const [items] = await run(
    { operation: 'sendReport', portfolioId: 'c', confirmedRecipientEmails: ['a@example.com'], documents: { items: [{ kind: 'portfolio_position' }] } },
    { continueOnFail: () => true },
  );
  assert.deepEqual(items, [{ json: { error: 'PropRetire refused this: key_cannot', details: 'the key needs send' }, pairedItem: { item: 0 } }]);
  assert.ok(Object.keys(items[0].json).every((key) => ['error', 'message', 'details'].includes(key)));
});

test('Add document starts an upload, posts the file with every field, and finishes it', async () => {
  seen = [];
  answer = (one) => {
    if (one.url.endsWith('/documents/uploads')) {
      return { status: 200, body: { uploadId: 'u1', url: `${site}/bucket`, fields: { key: 'k1', policy: 'p' }, expires: '2026-11-14T00:05:00Z' } };
    }
    if (one.url === '/bucket') return { status: 204 };
    return { status: 202, body: { uploadId: 'u1', status: 'reading' } };
  };
  const [out] = await run({ operation: 'startUpload', portfolioId: 'c1', binaryPropertyName: 'data', additionalFields: { kind: 'loan' } });
  const start = bodyOf(seen[0]);
  const file = Buffer.from('%PDF-1.7 a statement');
  assert.deepEqual(start, {
    name: 'statement.pdf',
    bytes: file.length,
    contentType: 'application/pdf',
    sha256: crypto.createHash('sha256').update(file).digest('hex'),
    kind: 'loan',
  });
  assert.equal(seen[1].url, '/bucket');
  assert.match(seen[1].type, /^multipart\/form-data/);
  const form = seen[1].raw.toString('latin1');
  assert.ok(form.indexOf('name="key"') < form.indexOf('name="file"'), 'the fields go before the file');
  assert.equal(seen[2].url, '/api/v1/clients/c1/documents/uploads/u1');
  assert.equal(out[0].json.status, 'reading');
});

test('the trigger adds a webhook for its one event, keeps its secret and removes it, gone or not', async () => {
  seen = [];
  const data = {};
  const trigger = new PropRetireTrigger();
  const hookContext = context(
    { event: 'report_ready' },
    { getWorkflowStaticData: () => data, getNodeWebhookUrl: () => 'https://n8n.example.com/webhook/abc' },
  );
  answer = () => ({ status: 201, body: { id: 'hook-1', secret: 'pr_whsec_x' } });
  assert.equal(await trigger.webhookMethods.default.checkExists.call(hookContext), false);
  await trigger.webhookMethods.default.create.call(hookContext);
  assert.deepEqual(bodyOf(seen[0]), { url: 'https://n8n.example.com/webhook/abc', event: 'report_ready' });
  assert.deepEqual(data, { hookId: 'hook-1', secret: 'pr_whsec_x' });
  assert.equal(await trigger.webhookMethods.default.checkExists.call(hookContext), true);
  answer = () => ({ status: 404, body: { error: { code: 'not_found' } } });
  await trigger.webhookMethods.default.delete.call(hookContext);
  assert.equal(seen[1].method, 'DELETE');
  assert.equal(seen[1].url, '/api/v1/hooks/hook-1');
  assert.deepEqual(data, {});
});

test('a post starts the workflow only when it is signed by its secret, recently, and not a test', async () => {
  const secret = 'pr_whsec_x';
  const post = (event, { key = secret, at = Math.floor(Date.now() / 1000) } = {}) => {
    const raw = JSON.stringify(event);
    const signature = `v1=${crypto.createHmac('sha256', key).update(`${at}.${raw}`).digest('hex')}`;
    let status = null;
    const headers = { 'propretire-timestamp': String(at), 'propretire-signature': signature };
    return new PropRetireTrigger().webhook.call({
      getRequestObject: () => ({ rawBody: Buffer.from(raw), header: (name) => headers[name] }),
      getResponseObject: () => ({ status: (s) => ((status = s), { end: () => status }) }),
      getWorkflowStaticData: () => ({ secret }),
      getBodyData: () => event,
      helpers: { returnJsonArray: (rows) => rows.map((json) => ({ json })) },
    });
  };
  const event = {
    id: 'e1',
    type: 'report_ready',
    test: false,
    files: [{ kind: 'pdf', name: 'Report.pdf', url: 'https://example.com/r.pdf', expiresAt: '2026-11-15T00:00:00Z' }],
  };
  const started = await post(event);
  assert.equal(started.workflowData[0][0].json.pdfUrl, 'https://example.com/r.pdf');
  assert.equal(started.workflowData[0][0].json.csvUrl, null);
  assert.deepEqual(await post({ ...event, test: true }), {});
  assert.deepEqual(await post(event, { key: 'pr_whsec_other' }), { noWebhookResponse: true });
  assert.deepEqual(await post(event, { at: Math.floor(Date.now() / 1000) - 600 }), { noWebhookResponse: true });
  assert.equal(hooks.signed('', '1', '{}', 'v1=00'), false);
});

test('each trigger is one of the events PropRetire posts, those that need read saying so', () => {
  const { options, default: first } = new PropRetireTrigger().description.properties[0];
  assert.equal(first, table.events[0].value);
  assert.equal(options.length, table.events.length);
  assert.deepEqual(
    options.filter((one) => one.description.endsWith('Find clients and results.')).map((one) => one.value),
    table.events.filter((event) => event.needsRead).map((event) => event.value),
  );
});
