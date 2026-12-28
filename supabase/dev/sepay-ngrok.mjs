/**
 * Chạy hàm `sepay-webhook` trên máy này và mở ra Internet bằng ngrok, để thử SePay (Test mode) khi chưa đưa hàm lên Supabase.
 * Tiền thử vẫn ghi vào project Supabase mà app đang dùng (.env.local).
 *
 *   npm run sepay:ngrok      Hướng dẫn: supabase/setup/SEPAY.md, phần "Thử bằng ngrok"
 *
 * Chỉ nhận khóa thử (SEPAY_TEST_SECRET). Tiền thật phải đi qua hàm trên Supabase, vì máy này tắt thì không ai nhận thông báo.
 */
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { parseEnv } from 'node:util';

import { handle } from '../functions/sepay-webhook/index.ts';

const PATH = '/functions/v1/sepay-webhook'; // giống địa chỉ trên Supabase, nên sau này chỉ đổi tên miền
const PORT = Number(process.env.PORT) || 8788;
const MAX_BODY = 64 * 1024;

function stop(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function readEnv(path) {
  try {
    return parseEnv(readFileSync(new URL(path, import.meta.url), 'utf8'));
  } catch {
    return {};
  }
}

const app = readEnv('../../.env.local');
const readSecrets = () => ({ ...readEnv('../functions/.env'), ...process.env });
const secrets = readSecrets();
const url = (secrets.SUPABASE_URL || app.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const key = secrets.SUPABASE_SECRET_KEY?.trim() ?? '';

if (!url) stop('Thiếu EXPO_PUBLIC_SUPABASE_URL trong .env.local.');
if (!key) stop('Điền SUPABASE_SECRET_KEY vào file supabase/functions/.env rồi chạy lại.');
if (key.startsWith('sb_publishable_')) stop('SUPABASE_SECRET_KEY phải là Secret key (sb_secret_…), không phải Publishable key.');

const values = {
  SUPABASE_URL: url,
  // Khóa kiểu cũ (service_role) là một JWT.
  ...(key.startsWith('eyJ') ? { SUPABASE_SERVICE_ROLE_KEY: key } : { SUPABASE_SECRET_KEYS: JSON.stringify({ default: key }) }),
};
// Đọc lại file ở mỗi lần gọi: SePay cần URL trước rồi mới cho Secret Key, nên khóa thường được điền khi script đang chạy.
const env = { get: (name) => (name === 'SEPAY_TEST_SECRET' ? readSecrets()[name] : values[name]) };

async function answer(req) {
  if (new URL(req.url, 'http://localhost').pathname !== PATH) return Response.json({ error: 'not_found' }, { status: 404 });
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return Response.json({ success: false, error: 'too_large' }, { status: 413 });
    chunks.push(chunk);
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks);
  return handle(new Request(`http://localhost${PATH}`, { method: req.method, headers: req.headers, body }), env);
}

const server = createServer(async (req, res) => {
  const response = await answer(req).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    return Response.json({ success: false, error: 'local_error' }, { status: 500 });
  });
  console.log(`${new Date().toLocaleTimeString('vi-VN')}  ${req.method} ${req.url} → ${response.status}`);
  res.writeHead(response.status, { 'content-type': 'application/json', connection: 'close' });
  res.end(await response.text());
});

server.on('error', (error) => stop(error.code === 'EADDRINUSE' ? `Cổng ${PORT} đang được dùng. Đóng cửa sổ đang chạy lệnh này rồi thử lại.` : error.message));
server.listen(PORT, '127.0.0.1', () => {
  const ngrok = spawn('ngrok', ['http', `127.0.0.1:${PORT}`, '--log=stdout', '--log-format=json'], { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => ngrok.kill());
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

  ngrok.on('error', () => stop('Chưa có ngrok trên máy. Cài bằng lệnh: winget install ngrok -s msstore'));
  ngrok.on('exit', () => stop('ngrok đã dừng.'));
  let rest = '';
  ngrok.stdout.setEncoding('utf8').on('data', (text) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      let log;
      try {
        log = JSON.parse(line);
      } catch {
        continue;
      }
      if (log.msg === 'started tunnel') {
        console.log(`\nURL nhận webhook (dán vào SePay):\n\n  ${log.url}${PATH}\n\nGiữ cửa sổ này mở trong lúc thử. Bấm Ctrl+C để dừng.\n`);
        if (!env.get('SEPAY_TEST_SECRET')) console.log('Chưa có khóa: sau khi tạo webhook, dán Secret Key vào SEPAY_TEST_SECRET trong supabase/functions/.env rồi lưu.\n');
      } else if (/ERR_NGROK_(4018|105|107)\b/.test(log.err ?? '')) {
        stop('ngrok chưa có authtoken, hoặc authtoken sai. Lấy tại https://dashboard.ngrok.com/get-started/your-authtoken rồi chạy:\n\n  ngrok config add-authtoken <authtoken>');
      } else if ((log.lvl === 'eror' || log.lvl === 'crit') && log.err && log.err !== '<nil>') {
        console.error(`ngrok: ${log.err}`);
      }
    }
  });
});
