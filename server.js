import express from 'express';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  next();
});

const rawPort = process.env.APP_PORT || process.env.PORT;
const PORT = Number(rawPort && rawPort !== '8080' ? rawPort : 3000);
const HOST = '0.0.0.0';

app.use('/assets', express.static(path.join(__dirname, 'assets')));
app.use('/dist', express.static(path.join(__dirname, 'dist')));
app.use('/src', express.static(path.join(__dirname, 'src')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

function refreshStylesAsync() {
  const stylesOut = path.join(__dirname, 'dist', 'styles.css');
  const stylesIn = path.join(__dirname, 'src', 'styles', 'input.css');
  const isDev = process.env.npm_lifecycle_event === 'dev';
  if (!isDev && fs.existsSync(stylesOut)) return;
  if (!fs.existsSync(stylesIn)) return;
  const bin = path.join(__dirname, 'node_modules', '.bin', process.platform === 'win32' ? 'tailwindcss.cmd' : 'tailwindcss');
  if (!fs.existsSync(bin)) return;
  const child = spawn(bin, ['-i', './src/styles/input.css', '-o', './dist/styles.css', '--minify'], {
    cwd: __dirname,
    stdio: 'ignore'
  });
  child.on('error', () => {});
}

app.listen(PORT, HOST, () => {
  console.log(`Wellness app running at http://${HOST}:${PORT}`);
  refreshStylesAsync();
});
