// Build-time sanity check for DATABASE_URL. Prints a diagnosis WITHOUT revealing the password.
const raw = process.env.DATABASE_URL;
const fail = (msg) => { console.error(`DATABASE_URL check failed: ${msg}`); process.exit(1); };
if (!raw) fail('not set');
if (/^\s|\s$/.test(raw)) fail('has leading or trailing spaces');
if (/^["']|["']$/.test(raw)) fail('is wrapped in quotes; remove the quotes');
if (!raw.startsWith('mysql://')) fail(`must start with "mysql://" (it starts with "${raw.slice(0, 6).replace(/[^a-z:/]/gi, '?')}…")`);
const rest = raw.slice('mysql://'.length);
const at = rest.lastIndexOf('@');
if (at < 0) fail('missing "user:password@" part');
const cred = rest.slice(0, at);
const colon = cred.indexOf(':');
const user = colon < 0 ? cred : cred.slice(0, colon);
const pass = colon < 0 ? '' : cred.slice(colon + 1);
const reserved = pass.match(/[@:/?#\[\]%\s"']/g);
if (reserved && !/%[0-9A-Fa-f]{2}/.test(pass)) fail(`password contains characters that must be URL-encoded (${[...new Set(reserved)].map((c) => JSON.stringify(c)).join(', ')}). Use a password with only letters and digits, or URL-encode it.`);
let u;
try { u = new URL(raw); } catch { fail('cannot be parsed as a URL'); }
console.log(`DATABASE_URL ok: user=${decodeURIComponent(user)} host=${u.hostname}:${u.port || 3306} db=${u.pathname.slice(1)} password=${pass ? `${pass.length} chars (hidden)` : 'EMPTY'}`);
if (!pass) fail('password is empty');
