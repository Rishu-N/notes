// Dump connector for Claude: a remote MCP server (Streamable HTTP, JSON responses), served by
// the same Worker at /mcp/<token> (or /mcp with "Authorization: Bearer <token>").
//
// The token is created in the app (cloud icon → Connect to Claude). It is
//   "dmp1_" + base64url( AES key (32 bytes) || sync-space id (32 bytes) )
// i.e. the same secrets the app derives from your passphrase. The Worker stores nothing: on each
// call it reads the encrypted notes from the Durable Object, decrypts them in memory with the key
// from the token, and returns text to Claude. Anyone holding the URL can read the notes; to revoke
// it, change the passphrase in the app (new sync space, new token).
// Read-only: there is no tool that writes notes.

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'dump-notes', title: 'Dump notes', version: '1.0.0' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};
const out = (body, status = 200) => new Response(body == null ? null : JSON.stringify(body), {
  status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

/* ---------------- Token + crypto (must match web/index.html) ---------------- */
function b64urlToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
const b64ToBytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// A link can carry several spaces: "dmp1_<key+id>.<name>~dmp1_<key+id>.<name>…" (name optional).
function parseOne(tok, i) {
  if (!tok || !tok.startsWith('dmp1_')) return null;
  const [secret, nameB64] = tok.slice(5).split('.');
  let bytes, name = 'Notes ' + (i + 1);
  try { bytes = b64urlToBytes(secret); } catch { return null; }
  if (bytes.length !== 64) return null;
  if (nameB64) { try { name = new TextDecoder().decode(b64urlToBytes(nameB64)) || name; } catch {} }
  return { key: bytes.slice(0, 32), id: [...bytes.slice(32)].map(b => b.toString(16).padStart(2, '0')).join(''), name };
}
function parseToken(raw) {
  if (!raw) return null;
  const list = raw.split('~').slice(0, 20).map(parseOne);
  return list.length && list.every(Boolean) ? list : null;
}
function pickSpace(spaces, want) {
  if (want == null || String(want).trim() === '') return spaces[0];
  const n = Number(want);
  if (Number.isInteger(n) && n >= 1 && n <= spaces.length) return spaces[n - 1];
  const w = String(want).toLowerCase().trim();
  return spaces.find(s => s.name.toLowerCase() === w) || spaces.find(s => s.name.toLowerCase().includes(w)) || null;
}

async function loadNotes(env, token) {
  const stub = env.NOTES.get(env.NOTES.idFromName(token.id));
  const note = await stub.read('note:' + token.id);
  if (!note) throw new Error('No synced notes found for this connector link. Turn on sync in the Dump app, then copy the link again.');
  const [v, iv, ct] = String(note.data).split('.');
  if (v !== 'v1') throw new Error('Unknown data format');
  const key = await crypto.subtle.importKey('raw', token.key, 'AES-GCM', false, ['decrypt']);
  let doc;
  try {
    doc = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(iv) }, key, b64ToBytes(ct))));
  } catch { throw new Error('Could not unlock the notes. The connector link is out of date: copy a new one from the app.'); }
  return { lines: Array.isArray(doc.lines) ? doc.lines : [], rev: note.rev, updated: note.updated || doc.modified };
}

/* ---------------- Formatting for Claude ---------------- */
const marker = l => l.kind === 'bullet' ? '• ' : l.kind === 'check' ? (l.checked ? '☑ ' : '☐ ') : l.kind === 'number' ? l.n + '. ' : '';

function render(notes, args, spaceName) {
  const { query, section } = args || {};
  const withMeta = args && args.include_formatting === false ? false : true;
  let rows = notes.lines.map((l, i) => ({ l, i }));
  while (rows.length && rows[rows.length - 1].l.kind !== 'divider' && !(rows[rows.length - 1].l.text || '').trim()) rows.pop();

  if (section != null && String(section).trim() !== '') {
    const groups = [[]];
    for (const r of rows) { if (r.l.kind === 'divider') groups.push([]); else groups[groups.length - 1].push(r); }
    const n = Number(section);
    const q = String(section).toLowerCase();
    const pick = Number.isInteger(n) && n >= 1 ? groups[n - 1] : groups.find(g => g.some(r => (r.l.text || '').toLowerCase().includes(q)));
    if (!pick) return `No section matching "${section}". The notes have ${groups.length} sections (split by line breaks).`;
    rows = pick;
  }
  if (query && String(query).trim()) {
    const q = String(query).toLowerCase();
    rows = rows.filter(r => (r.l.text || '').toLowerCase().includes(q));
    if (!rows.length) return `No lines contain "${query}".`;
  }

  const total = notes.lines.filter(l => l.kind !== 'divider' && (l.text || '').trim()).length;
  const open = notes.lines.filter(l => l.kind === 'check' && !l.checked && (l.text || '').trim()).length;
  const when = notes.updated ? new Date(notes.updated).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'unknown';
  const body = rows.map(({ l, i }) => {
    const num = String(i + 1).padStart(3, ' ');
    if (l.kind === 'divider') return `${num}  ────────`;
    let s = `${num}  ${marker(l)}${l.text || ''}`;
    if (withMeta) {
      const tags = [];
      if (l.bold) tags.push('bold');
      if (l.color && l.color !== 'ink') tags.push(l.color);
      if (tags.length) s += `   [${tags.join(', ')}]`;
    }
    return s;
  });
  return [
    `Dump notes · space "${spaceName}" · ${total} lines with text · ${open} unticked tick boxes · last saved ${when} (version ${notes.rev})`,
    'Each line: line number, point (• dot, ☐ open tick box, ☑ ticked, "3." number), text, then [bold, colour] when set. ──── is a line break between sections.',
    '',
    ...body,
  ].join('\n');
}

const TOOLS = [{
  name: 'list_spaces',
  title: 'List Dump spaces',
  description: 'List the user\'s Dump spaces (separate sets of notes, one per passphrase, e.g. "My notes", "Work") that this connector can read. The first one is the default.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { title: 'List Dump spaces', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}, {
  name: 'read_notes',
  title: 'Read Dump notes',
  description: 'Load the user\'s Dump notes from ALL their spaces (one per passphrase) by default: thoughts, ideas, shopping lists and to-dos (tick boxes). ' +
    'Returns every line with its line number, point style (dot, open/ticked tick box, number) and bold/colour tags. ' +
    'Use it whenever the user mentions "my notes", "my dump", their lists or to-dos. Optional filters narrow the result. Read-only.',
  inputSchema: {
    type: 'object',
    properties: {
      space: { type: 'string', description: 'Only read this space: its name (e.g. "Work") or 1-based number from list_spaces. Default: ALL spaces.' },
      query: { type: 'string', description: 'Only return lines containing this text (case-insensitive).' },
      section: { type: 'string', description: 'Only return one section (sections are separated by line breaks): a 1-based number, or text that appears in it, e.g. "Shopping".' },
      include_formatting: { type: 'boolean', description: 'Include [bold, colour] tags. Default true.' },
    },
    additionalProperties: false,
  },
  annotations: { title: 'Read Dump notes', readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}];

/* ---------------- JSON-RPC ---------------- */
async function rpc(msg, env, token) {
  const { id, method, params } = msg || {};
  const isRequest = id !== undefined && id !== null;
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const err = (code, message) => ({ jsonrpc: '2.0', id: isRequest ? id : null, error: { code, message } });

  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: 'Call read_notes to load the user\'s Dump notes (pass space to pick a set of notes; list_spaces shows them), then focus on what the user asks about them.',
      });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call': {
      const name = params && params.name;
      if (name === 'list_spaces') {
        const text = 'Dump spaces this connector can read:\n' + token.map((s, i) => `${i + 1}. ${s.name}${i === 0 ? ' (default)' : ''}`).join('\n');
        return ok({ content: [{ type: 'text', text }] });
      }
      if (name !== 'read_notes') return err(-32602, 'Unknown tool: ' + name);
      const args = params.arguments || {};
      // Default: every space in the link. `space` narrows it to one.
      let chosen = token;
      if (args.space != null && String(args.space).trim() !== '') {
        const sp = pickSpace(token, args.space);
        if (!sp) return ok({ content: [{ type: 'text', text: `No space called "${args.space}". Available: ${token.map(s => s.name).join(', ')}.` }], isError: true });
        chosen = [sp];
      }
      try {
        const parts = await Promise.all(chosen.map(async sp => {
          try { return render(await loadNotes(env, sp), args, sp.name); }
          catch (e) { return `Dump notes · space "${sp.name}" · could not load: ${e.message || e}`; }
        }));
        const head = chosen.length > 1 ? `${chosen.length} spaces: ${chosen.map(s => s.name).join(', ')}. Each starts with its own header; line numbers are per space.\n\n` : '';
        return ok({ content: [{ type: 'text', text: head + parts.join('\n\n════════════════════\n\n') }] });
      } catch (e) {
        return ok({ content: [{ type: 'text', text: 'Could not load Dump notes: ' + (e.message || e) }], isError: true });
      }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default:
      return isRequest ? err(-32601, 'Method not found: ' + method) : null;   // notifications: no answer
  }
}

/** Handles /mcp and /mcp/<token>. Returns null if the path isn't the connector's. */
export async function handleMcp(request, env, url) {
  if (url.pathname !== '/mcp' && !url.pathname.startsWith('/mcp/')) return null;
  if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (!env.NOTES) return out({ error: 'The connector needs the NOTES Durable Object' }, 501);

  const fromPath = url.pathname.startsWith('/mcp/') ? decodeURIComponent(url.pathname.slice(5)) : '';
  const auth = request.headers.get('Authorization') || '';
  const token = parseToken(fromPath || (auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''));
  if (!token) return out({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid connector link. Copy it from the Dump app: cloud icon → Connect to Claude.' } }, 401);

  if (request.method === 'GET') return new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST' } });   // no server-initiated stream
  if (request.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST' } });

  let body;
  try { body = await request.json(); } catch { return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  if (Array.isArray(body)) {
    const results = (await Promise.all(body.map(m => rpc(m, env, token)))).filter(Boolean);
    return results.length ? out(results) : new Response(null, { status: 202, headers: CORS });
  }
  const result = await rpc(body, env, token);
  return result ? out(result) : new Response(null, { status: 202, headers: CORS });
}
