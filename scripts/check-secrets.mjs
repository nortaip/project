#!/usr/bin/env node
// Sirr yoxlaması — açar brauzerə (sayta) və ya git-ə düşməsin.
//
// 2025-06 … 2026-05 arası Epoint-in gizli açarı (private key) birbaşa React
// kodunda yazılmışdı və saytın JS faylı ilə hər ziyarətçiyə gedirdi. Bu skript
// həmin səhvin təkrarını build-i dayandıraraq qarşısını alır:
//
//   node scripts/check-secrets.mjs            src/ və public/ (build-dən əvvəl)
//   node scripts/check-secrets.mjs dist       hazır sayt faylları (build-dən sonra)
//   node scripts/check-secrets.mjs --staged   git-ə əlavə olunan fayllar (commit-dən əvvəl)
//   node scripts/check-secrets.mjs --tracked  git-dəki bütün fayllar (GitHub yoxlaması)
//
// Tapılan sirrin dəyəri heç vaxt çap olunmur — yalnız fayl və sətir.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const staged = args.includes('--staged');
const tracked = args.includes('--tracked');
const dirs = args.filter((a) => !a.startsWith('--'));
const targets = staged || tracked ? [] : dirs.length ? dirs : ['src', 'public'];

/** Brauzerə gedən kodda olmamalı olan şeylər. */
const RULES = [
  {
    name: 'kodda yazılmış gizli açar (privateKey = "...")',
    re: /\b(private_?key|secret_?key|api_?secret|client_?secret)\s*[:=]\s*['"`][A-Za-z0-9+/=_\-]{12,}['"`]/i,
  },
  {
    // .env üslubu: EPOINT_PRIVATE_KEY=abc...  (sətirin əvvəlində)
    name: 'sirr dəyişəni dəyəri ilə (EPOINT_PRIVATE_KEY=..., *_SECRET=..., *_PASSWORD=...)',
    re: /^\s*(export\s+)?[A-Z0-9_]*(PRIVATE_KEY|SECRET|PASSWORD|SERVICE_ROLE_KEY)[A-Z0-9_]*\s*=\s*['"]?(?!\$|<|your_|change_?me|CHANGE_?ME|xxx)[A-Za-z0-9+/=_\-]{12,}/,
  },
  {
    // kodda: const EPOINT_PRIVATE_KEY = 'abc...'  /  { JWT_SECRET: "abc..." }
    name: 'kodda yazılmış sirr (… _SECRET / _PASSWORD / PRIVATE_KEY = "...")',
    re: /\b[A-Z0-9_]*(PRIVATE_KEY|SECRET|PASSWORD|SERVICE_ROLE_KEY)[A-Z0-9_]*\s*[:=]\s*['"`](?!your_|change_?me|CHANGE_?ME|xxx)[A-Za-z0-9+/=_\-]{12,}['"`]/,
  },
  {
    name: 'PEM gizli açar bloku',
    re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----\s*[A-Za-z0-9+/]{20,}/,
  },
  {
    name: 'parollu verilənlər bazası ünvanı',
    re: /\bpostgres(ql)?(\+asyncpg)?:\/\/[^:@/\s'"]+:(?!\$\{|<|\*)[^@/\s'"]{6,}@/i,
  },
  {
    // kodda: SOFT10_API_KEY = 'abc...'  /  { BOT_TOKEN: "abc..." }  /  api_key = "..."
    // (dəyərdə rəqəm və hərf olmalıdır — 'ellit_access_token' kimi ad/açar sözləri tutulmur)
    name: 'kodda yazılmış API açarı / token (… _API_KEY / _TOKEN = "...")',
    re: /(\b[A-Z0-9_]*(API_KEY|_TOKEN)[A-Z0-9_]*|\bapi_?key)\s*[:=]\s*['"`](?!your_|change_?me|CHANGE_?ME|xxx|test|fake|dummy)(?=[^'"`\s]*\d)(?=[^'"`\s]*[A-Za-z])[A-Za-z0-9+/=_.\-]{16,}['"`]/,
  },
  {
    // .env üslubu: SOFT10_API_KEY=abc...  /  TELEGRAM_BOT_TOKEN=123:abc...
    name: 'API açarı / token dəyişəni dəyəri ilə (*_API_KEY=..., *_TOKEN=...)',
    re: /^\s*(export\s+)?[A-Z0-9_]*(API_KEY|_TOKEN)[A-Z0-9_]*\s*=\s*['"]?(?!\$|<|your_|change_?me|CHANGE_?ME|xxx|https?:)(?=\S*\d)(?=\S*[A-Za-z])[A-Za-z0-9+/=_.:\-]{16,}/,
  },
];

// JWT kimi görünən dəyər (eyJ….eyJ….imza). Supabase anon açarı brauzer üçündür
// (açıq olması normaldır) — yalnız payload-da role=anon yazılıbsa və ya sətirdə
// açıq-aşkar ANON_KEY adı varsa buraxılır; service_role və s. həmişə tutulur.
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;
const ANON_LABEL_RE = /anon_?key/i;

function jwtRole(payloadB64) {
  try {
    const json = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    return json && typeof json === 'object' ? (json.role ?? null) : null;
  } catch {
    return null;
  }
}

function jwtHit(line) {
  for (const m of line.matchAll(JWT_RE)) {
    const role = jwtRole(m[1]);
    if (role === 'anon') continue;
    if (role == null && ANON_LABEL_RE.test(line)) continue;
    return true;
  }
  return false;
}

// Açar faylları (Apple .p8, sertifikat .p12/.pem, Android .jks/.keystore)
const KEY_FILE_RE = /\.(p8|p12|pfx|pem|key|jks|keystore)$/i;

// Bu fayllarda qaydaların özü və ya saxta test dəyərləri var
const ALLOW = new Set(['scripts/check-secrets.mjs']);
const ALLOW_RE = [/\.env\.example$/, /(^|\/)backend\/tests\//, /(^|\/)node_modules\//];
const TEXT_EXT = /\.(m?[jt]sx?|cjs|json|html?|css|txt|xml|svg|map|md|ya?ml|toml|env|ini|sh|py|sql|dart)$/i;

const found = [];

function scanText(file, text) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const r of RULES) {
      if (r.re.test(line)) {
        found.push(`${file}:${i + 1}  ${r.name}`);
        return; // sətir başına bir qeyd kifayətdir
      }
    }
    if (line.includes('eyJ') && jwtHit(line)) found.push(`${file}:${i + 1}  JWT token (anon açarı deyil)`);
  });
  // Build vaxtı açar mühitdədirsə, onun dəyərinin özü faylda olmamalıdır
  for (const key of ['EPOINT_PRIVATE_KEY', 'JWT_SECRET', 'POSTGRES_PASSWORD']) {
    const v = process.env[key];
    if (v && v.length >= 8 && text.includes(v)) found.push(`${file}  ${key} dəyəri faylın içindədir`);
  }
}

function walk(path) {
  let st;
  try {
    st = statSync(path);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    for (const name of readdirSync(path)) {
      if (name === 'node_modules' || name === '.git') continue;
      walk(join(path, name));
    }
    return;
  }
  const rel = relative(ROOT, path).split('\\').join('/');
  if (ALLOW.has(rel) || ALLOW_RE.some((re) => re.test(rel))) return;
  if (KEY_FILE_RE.test(rel)) {
    found.push(`${rel}  açar faylı sayt fayllarının içindədir`);
    return;
  }
  if (!TEXT_EXT.test(path) && !/(^|\/)\.env(\.|$)/.test(rel)) return;
  if (st.size > 5 * 1024 * 1024) return;
  scanText(rel, readFileSync(path, 'utf8'));
}

// 1) VITE_ ilə başlayan hər dəyişən sayta (brauzerə) yazılır — sirr ola bilməz
for (const name of Object.keys(process.env)) {
  if (name.startsWith('VITE_') && /PRIVATE|SECRET|PASSWORD|SERVICE_ROLE/i.test(name)) {
    found.push(`mühit dəyişəni ${name}: VITE_ dəyişənləri sayta yazılır, sirr burada saxlanmamalıdır`);
  }
}

if (staged || tracked) {
  // 2) Git-ə .env / açar faylı düşməsin və sətirlərdə sirr olmasın
  const gitArgs = staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR']
    : ['ls-files'];
  const names = execFileSync('git', gitArgs, {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  })
    .split('\n')
    .filter(Boolean);
  for (const n of names) {
    // --staged və --tracked hər ikisi: .env, açar faylları, deploy/secrets/
    if (/(^|\/)\.env(\.(?!example$)[^/]*)?$/.test(n) || KEY_FILE_RE.test(n)
      || /(^|\/)deploy\/secrets\/(?!\.gitkeep$)/.test(n) || /(^|\/)supabase\/\.temp\//.test(n)) {
      found.push(`${n}  sirr faylı ${staged ? 'commit-ə əlavə olunur' : 'git-dədir'}`);
      continue;
    }
    if (ALLOW.has(n) || ALLOW_RE.some((re) => re.test(n)) || !TEXT_EXT.test(n)) continue;
    const text = staged
      ? execFileSync('git', ['show', `:${n}`], { encoding: 'utf8', maxBuffer: 64 << 20 })
      : readFileSync(join(ROOT, n), 'utf8');
    scanText(n, text);
  }
} else {
  for (const t of targets) walk(join(ROOT, t));
}

if (found.length) {
  console.error('\n✗ SİRR TAPILDI — dayandırıldı (dəyərlər göstərilmir):');
  for (const f of found) console.error('  • ' + f);
  console.error(
    '\nGizli açarlar yalnız serverdə saxlanır: deploy/.env (./set-env.sh AÇAR) və ya deploy/secrets/.\n' +
      'Sayt koduna (src/), public/ qovluğuna, VITE_ dəyişənlərinə və git-ə yazılmır.\n',
  );
  process.exit(1);
}
console.log(`✓ sirr yoxlaması: ${staged ? 'commit' : tracked ? 'git faylları' : targets.join(', ')} təmizdir`);
