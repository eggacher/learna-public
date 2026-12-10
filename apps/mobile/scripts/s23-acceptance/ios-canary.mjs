/** 接收隔离 iOS 桥探针消息，仅监听本机回环地址。 */
import http from 'node:http';
import fs from 'node:fs';
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/event') {
      fs.appendFileSync('/tmp/s23-ios-canary-events.log', body + '\n');
    }
    res.writeHead(204);
    res.end();
  });
});
server.listen(43127, '127.0.0.1');
