// Mock OpenAI-compatible upstream for local gateway testing.
import http from 'node:http';

const port = Number(process.env.MOCK_PORT || 8899);
const KEY = process.env.MOCK_UPSTREAM_KEY || 'dummy-upstream-key-for-tests';

http
  .createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const auth = req.headers.authorization || '';

    if (req.url.startsWith('/v1/models')) {
      if (auth !== `Bearer ${KEY}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad upstream key', type: 'invalid_request_error' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'mock-gpt-4o', object: 'model', owned_by: 'mock' }] }));
      return;
    }

    if (req.url.endsWith('/chat/completions')) {
      if (auth !== `Bearer ${KEY}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad upstream key', type: 'invalid_request_error' } }));
        return;
      }
      if (body && body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        for (const word of ['Привет', ', ', 'мир', '!']) {
          res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: word } }] })}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (body && body.model === 'boom') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `upstream exploded, key=${KEY}`, type: 'server_error' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-mock',
          object: 'chat.completion',
          created: 1,
          model: body.model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'ответ от mock upstream' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'mock upstream: not found ' + req.url } }));
  })
  .listen(port, '0.0.0.0', () => console.log('mock upstream on', port));
